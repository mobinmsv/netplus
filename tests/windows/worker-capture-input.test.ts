import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { connectAndAuthenticate, startWorkerTestRig, sleep, waitFor, type SecureClient, type WorkerTestRig } from "./ipc-test-client.js";
import { processAlive, processCreationTime } from "../../apps/host-agent/src/wts-session.js";

/**
 * Opt-in real-Windows worker capture/input integration.
 *
 * The test drives the worker only through the authenticated IPC (the same
 * channel the supervisor uses). Every window handle is owned by the worker's
 * session; keyboard/mouse use SendInput in that session.
 *
 * Run:
 *   pnpm --filter @netplus/host-agent build
 *   NETPLUS_WINDOWS_CAPTURE_INPUT=1 pnpm exec vitest run --config vitest.windows.config.ts tests/windows/worker-capture-input.test.ts
 */

const RUN = process.platform === "win32" && process.env.NETPLUS_WINDOWS_CAPTURE_INPUT === "1";
const rigs: WorkerTestRig[] = [];

interface DesktopWindow {
  hwnd: string;
  pid: number;
  title: string;
  className: string;
  visible: boolean;
  iconic: boolean;
  zoomed: boolean;
  foreground: boolean;
  rect: { x: number; y: number; width: number; height: number };
}

const windowsOf = async (client: SecureClient): Promise<DesktopWindow[]> => {
  const result = (await client.request("windows", { limit: 64 })) as { windows: DesktopWindow[] };
  return result.windows;
};

const targetWindow = (windows: DesktopWindow[], hwnd: number): DesktopWindow | undefined =>
  windows.find((window) => Number.parseInt(window.hwnd, 16) === hwnd);

const foregroundWindow = async (client: SecureClient): Promise<DesktopWindow | undefined> => {
  const windows = await windowsOf(client);
  return windows.find((window) => window.foreground) ?? windows.find((window) => window.visible);
};

describe.skipIf(!RUN)("worker capture and input (real Windows session)", () => {
  afterAll(async () => {
    for (const rig of rigs) await rig.dispose();
    // Return focus to the operator's editor after the input test.
    try {
      execFileSync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          "$o=Get-Process OpenCode -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if($o){(New-Object -ComObject WScript.Shell).AppActivate($o.Id) | Out-Null}",
        ],
        { timeout: 10_000 },
      );
    } catch {
      /* best effort */
    }
  });

  it("captures from the worker, injects keyboard/mouse, controls real windows and reconnects", async () => {
    const rig = await startWorkerTestRig();
    rigs.push(rig);
    const workerCreation = processCreationTime(rig.worker.pid);
    let client = await connectAndAuthenticate(rig);

    // 1. Real capture from the worker process.
    const frame = (await client.request("frame", { scale: 0.25, quality: 50 }, 20_000)) as {
      windowsSessionId: number;
      width: number;
      height: number;
      bytes: number;
      source: string;
      format: string;
      jpegBase64: string;
    };
    expect(frame.windowsSessionId).toBe(rig.windowsSessionId);
    expect(frame.width).toBeGreaterThan(0);
    expect(frame.height).toBeGreaterThan(0);
    expect(frame.bytes).toBeGreaterThan(0);
    expect(["wgc-monitor", "desktop"]).toContain(frame.source);
    const jpeg = Buffer.from(frame.jpegBase64, "base64");
    expect(jpeg[0]).toBe(0xff);
    expect(jpeg[1]).toBe(0xd8);
    console.log(
      "EVIDENCE_FRAME",
      JSON.stringify({ session: frame.windowsSessionId, source: frame.source, width: frame.width, height: frame.height, bytes: frame.bytes }),
    );

    // 2. Window enumeration includes real session-2 windows.
    const initialWindows = await windowsOf(client);
    expect(initialWindows.length).toBeGreaterThan(0);
    expect(initialWindows.every((window) => Number.isInteger(window.pid))).toBe(true);
    const beforeForeground = await foregroundWindow(client);

    // 3. Keyboard: Win+R, type notepad, Enter. The launch must change the
    // foreground to a real Notepad window and be visible in the host process
    // list, not just in the worker's view.
    await client.request("input", { kind: "key", action: "down", code: "MetaLeft" });
    await client.request("input", { kind: "key", action: "press", code: "KeyR" });
    await client.request("input", { kind: "key", action: "up", code: "MetaLeft" });
    await sleep(700);
    await client.request("input", { kind: "text", text: "cmd" });
    await client.request("input", { kind: "key", action: "press", code: "Enter" });
    await sleep(3_000);

    const afterLaunch = await windowsOf(client);
    const launched = afterLaunch.find(
      (window) =>
        window.foreground &&
        (/command prompt|cmd\.exe/i.test(window.title) || /ConsoleWindowClass/i.test(window.className)),
    );
    expect(launched, `cmd did not become foreground: ${JSON.stringify(afterLaunch.slice(0, 8))}`).toBeTruthy();
    console.log(
      "EVIDENCE_LAUNCH",
      JSON.stringify({ hwnd: launched!.hwnd, pid: launched!.pid, title: launched!.title, className: launched!.className, rect: launched!.rect }),
    );
    expect(launched!.hwnd).not.toBe(beforeForeground?.hwnd);
    const notepadHwnd = Number.parseInt(launched!.hwnd, 16);

    const hostProcess = execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Get-Process -Id ${launched!.pid} -ErrorAction Stop | Select-Object -ExpandProperty Id`,
      ],
      { encoding: "utf8", timeout: 15_000 },
    ).trim();
    expect(hostProcess).toBe(String(launched!.pid));

    // 4. Focus and state transitions.
    await client.request("window", { action: "focus", hwnd: notepadHwnd });
    let state = (await client.request("window", { action: "state", hwnd: notepadHwnd })) as { state: string };
    expect(["normal", "maximized"]).toContain(state.state);
    await client.request("window", { action: "minimize", hwnd: notepadHwnd });
    state = (await client.request("window", { action: "state", hwnd: notepadHwnd })) as { state: string };
    expect(state.state).toBe("minimized");
    await client.request("window", { action: "maximize", hwnd: notepadHwnd });
    state = (await client.request("window", { action: "state", hwnd: notepadHwnd })) as { state: string };
    expect(state.state).toBe("maximized");
    await client.request("window", { action: "restore", hwnd: notepadHwnd });
    state = (await client.request("window", { action: "state", hwnd: notepadHwnd })) as { state: string };
    expect(state.state).toBe("normal");

    // 5. Move and resize are real window-manager operations.
    const beforeMove = targetWindow(await windowsOf(client), notepadHwnd);
    expect(beforeMove).toBeTruthy();
    const targetX = beforeMove!.rect.x + 100;
    const targetY = beforeMove!.rect.y + 80;
    await client.request("window", { action: "move", hwnd: notepadHwnd, x: targetX, y: targetY });
    await sleep(300);
    const afterMove = targetWindow(await windowsOf(client), notepadHwnd);
    expect(afterMove).toBeTruthy();
    expect(Math.abs(afterMove!.rect.x - targetX)).toBeLessThanOrEqual(4);
    expect(Math.abs(afterMove!.rect.y - targetY)).toBeLessThanOrEqual(4);

    await client.request("window", { action: "resize", hwnd: notepadHwnd, width: 820, height: 620 });
    await sleep(400);
    const afterResize = targetWindow(await windowsOf(client), notepadHwnd);
    expect(afterResize).toBeTruthy();
    expect(afterResize!.rect.width).toBeGreaterThan(600);
    expect(afterResize!.rect.height).toBeGreaterThan(400);
    console.log(
      "EVIDENCE_WINDOW",
      JSON.stringify({ beforeMove: beforeMove!.rect, afterMove: afterMove!.rect, afterResize: afterResize!.rect }),
    );

    // 6. Mouse injection moves the OS cursor in this session and clicks.
    const target = targetWindow(await windowsOf(client), notepadHwnd)!;
    const clickX = target.rect.x + Math.round(target.rect.width / 2);
    const clickY = target.rect.y + 18;
    const moved = (await client.request("input", { kind: "mouse", action: "move", x: clickX, y: clickY })) as {
      cursor?: { x: number; y: number };
    };
    expect(moved.cursor).toBeTruthy();
    expect(Math.abs(moved.cursor!.x - clickX)).toBeLessThanOrEqual(2);
    expect(Math.abs(moved.cursor!.y - clickY)).toBeLessThanOrEqual(2);
    await client.request("input", { kind: "mouse", action: "click", x: clickX, y: clickY, button: 0 });
    await sleep(200);

    // 7. Alt+Tab changes the real foreground window.
    const beforeTab = await foregroundWindow(client);
    await client.request("input", { kind: "key", action: "down", code: "AltLeft" });
    await client.request("input", { kind: "key", action: "press", code: "Tab" });
    await client.request("input", { kind: "key", action: "up", code: "AltLeft" });
    await sleep(800);
    const afterTab = await foregroundWindow(client);
    expect(afterTab).toBeTruthy();
    expect(afterTab!.hwnd).not.toBe(beforeTab?.hwnd);
    console.log("EVIDENCE_ALTTAB", JSON.stringify({ before: beforeTab?.hwnd, after: afterTab!.hwnd }));
    await client.request("window", { action: "focus", hwnd: notepadHwnd });

    // 8. A foreign/invalid handle is rejected and the worker stays alive.
    const rejected = await client.requestRaw("window", { action: "minimize", hwnd: 0xdeadbeef });
    expect(rejected.ok).toBe(false);
    expect(["invalid_window", "foreign_session"]).toContain((rejected.error as { code?: string }).code);
    const stillAlive = (await client.request("identity")) as { windowsSessionId?: number };
    expect(stillAlive.windowsSessionId).toBe(rig.windowsSessionId);
    expect(processAlive(rig.worker.pid, workerCreation)).toBe(true);

    // Close the test-launched console window (safe: no user document).
    try {
      await client.request("window", { action: "close", hwnd: notepadHwnd });
    } catch {
      /* best-effort cleanup */
    }

    // 9. Reconnect: close the authenticated channel, wait for the worker to
    // exit, start a fresh worker and repeat capture/identity on the same session.
    client.close();
    expect(await waitFor(() => !processAlive(rig.worker.pid, workerCreation), 8_000)).toBe(true);
    await rig.dispose();
    const secondRig = await startWorkerTestRig();
    rigs.push(secondRig);
    const secondClient = await connectAndAuthenticate(secondRig);
    const secondIdentity = (await secondClient.request("identity")) as { windowsSessionId?: number; userSid?: string };
    expect(secondIdentity.windowsSessionId).toBe(rig.windowsSessionId);
    const secondFrame = (await secondClient.request("frame", { scale: 0.25, quality: 50 }, 20_000)) as {
      windowsSessionId?: number;
      bytes?: number;
    };
    expect(secondFrame.windowsSessionId).toBe(rig.windowsSessionId);
    expect(secondFrame.bytes).toBeGreaterThan(0);
    console.log("EVIDENCE_RECONNECT", JSON.stringify({ session: secondFrame.windowsSessionId }));
    secondClient.close();
    await secondRig.dispose();
  }, 180_000);
});
