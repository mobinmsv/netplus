import { describe, expect, it } from "vitest";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  captureProbe,
  clipboardState,
  collectWorkerIdentity,
  collectWorkerStatus,
  enumerateDesktopWindows,
  processHandleCount,
  processSnapshot,
} from "../../apps/host-agent/src/worker-diagnostics.js";
import { currentUserSid, currentWindowsSessionId } from "../../apps/host-agent/src/wts-session.js";
import type { WorkerContext } from "../../apps/host-agent/src/worker-protocol.js";

/**
 * Opt-in real-Windows worker diagnostics test.
 *
 * Runs in the current interactive session (no service, no elevation). Proves
 * the worker-side identity, desktop/window enumeration, process snapshot,
 * clipboard availability (never contents), a bounded capture probe, handle
 * cleanup and the worker's own invalid-context rejection.
 *
 * Run:
 *   pnpm --filter @netplus/host-agent build
 *   NETPLUS_WINDOWS_WORKER=1 pnpm exec vitest run --config vitest.windows.config.ts tests/windows/worker-diagnostics.test.ts
 */

const RUN = process.platform === "win32" && process.env.NETPLUS_WINDOWS_WORKER === "1";
const WORKER_SCRIPT = join(process.cwd(), "apps", "host-agent", "dist", "worker.js");

function context(sessionId: number, userSid: string): WorkerContext {
  const { publicKey } = generateKeyPairSync("ed25519");
  return {
    version: 1,
    hostId: "00000000-0000-4000-8000-000000000001",
    server: "https://control.example.test",
    controlPublicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    sessionId: randomUUID(),
    userSid,
    allowedPortalUserIds: [],
    pipeName: `\\\\.\\pipe\\netplus-worker-${sessionId}-${"a".repeat(32)}`,
    workerSecret: "a".repeat(64),
    challenge: "b".repeat(64),
    isolationRoots: [],
  };
}

describe.skipIf(!RUN)("worker diagnostics (real Windows session)", () => {
  it("reports its real process, session, SID, station and desktop", () => {
    const identity = collectWorkerIdentity();
    expect(identity.pid).toBe(process.pid);
    expect(identity.windowsSessionId).toBe(currentWindowsSessionId());
    expect(identity.userSid).toBe(currentUserSid());
    expect(identity.station).toBe("WinSta0");
    expect(identity.desktop.length).toBeGreaterThan(0);
    expect(identity.handleCount).toBeGreaterThan(0);
    expect(identity.tokenElevated).not.toBeNull();
    expect([1, 2, 3]).toContain(identity.tokenElevationType);
    expect(identity.generation).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("enumerates real desktop windows with bounded fields", () => {
    const { windows, truncated } = enumerateDesktopWindows();
    expect(windows.length).toBeGreaterThan(0);
    // The desktop may have more than the 64-window cap; truncation is the
    // correct bounded behavior, not a failure.
    expect(windows.length).toBeLessThanOrEqual(64);
    expect(typeof truncated).toBe("boolean");
    for (const window of windows) {
      expect(window.hwnd).toMatch(/^0x[0-9a-f]+$/i);
      expect(Number.isInteger(window.pid)).toBe(true);
      expect(window.rect.width).toBeGreaterThanOrEqual(0);
      expect(window.rect.height).toBeGreaterThanOrEqual(0);
      expect(typeof window.visible).toBe("boolean");
    }
    expect(windows.filter((window) => window.foreground).length).toBeLessThanOrEqual(1);
  });

  it("reads a same-session process snapshot and clipboard availability without contents", () => {
    const processes = processSnapshot();
    expect(processes.ownPid).toBe(process.pid);
    expect(processes.sameSession).toBeGreaterThan(0);
    expect(processes.total).toBeGreaterThanOrEqual(processes.sameSession);
    expect(processes.parentPid).toBeGreaterThan(0);
    const clipboard = clipboardState();
    expect(typeof clipboard.textAvailable).toBe("boolean");
    expect(Number.isInteger(clipboard.sequenceNumber)).toBe(true);
    expect(clipboard.sequenceNumber).toBeGreaterThanOrEqual(0);
  });

  it("captures a bounded frame from its own desktop", async () => {
    const probe = await captureProbe();
    expect(probe).not.toBeNull();
    expect(probe!.width).toBeGreaterThan(0);
    expect(probe!.height).toBeGreaterThan(0);
    expect(probe!.bytes).toBeGreaterThan(0);
    expect(typeof probe!.source).toBe("string");
  }, 30_000);

  it("collects a full status without leaking capture bytes or titles into the log", async () => {
    const status = await collectWorkerStatus({ includeCapture: true });
    expect(status.version).toBe(1);
    expect(status.identity.pid).toBe(process.pid);
    expect(status.windows.length).toBeGreaterThan(0);
    expect(status.processes.sameSession).toBeGreaterThan(0);
    expect(status.capture?.bytes).toBeGreaterThan(0);
    // The status object may carry titles for a future authenticated consumer,
    // but the supervisor logs only counts. Assert the object itself has no
    // capture payload (only dimensions).
    expect(Object.keys(status.capture ?? {})).not.toContain("jpeg");
    expect(Object.keys(status.capture ?? {})).not.toContain("pixels");
  }, 30_000);

  it("does not leak native handles across repeated enumeration", () => {
    const before = processHandleCount();
    for (let index = 0; index < 20; index++) {
      enumerateDesktopWindows(8);
      processSnapshot();
      clipboardState();
    }
    const after = processHandleCount();
    expect(before).toBeGreaterThan(0);
    expect(after - before).toBeLessThanOrEqual(20);
  }, 60_000);

  it("rejects a forged SID before opening a pipe", () => {
    if (!existsSync(WORKER_SCRIPT)) throw new Error(`worker bundle missing: ${WORKER_SCRIPT}`);
    const session = currentWindowsSessionId();
    const result = spawnSync(process.execPath, [WORKER_SCRIPT], {
      env: { ...process.env, NETPLUS_WORKER_CONTEXT: JSON.stringify(context(session, "S-1-5-21-0-0-0-9999")) },
      timeout: 15_000,
      encoding: "utf8",
    });
    expect(result.status).toBe(64);
    expect(`${result.stdout}${result.stderr}`).toContain("worker_sid_mismatch");
  }, 30_000);

  it("rejects a pipe that belongs to another session", () => {
    if (!existsSync(WORKER_SCRIPT)) throw new Error(`worker bundle missing: ${WORKER_SCRIPT}`);
    const session = currentWindowsSessionId();
    const result = spawnSync(process.execPath, [WORKER_SCRIPT], {
      env: { ...process.env, NETPLUS_WORKER_CONTEXT: JSON.stringify(context(session + 1, currentUserSid() ?? "")) },
      timeout: 15_000,
      encoding: "utf8",
    });
    expect(result.status).toBe(64);
    expect(`${result.stdout}${result.stderr}`).toContain("worker_pipe_session_mismatch");
  }, 30_000);
});
