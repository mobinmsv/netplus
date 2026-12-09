import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchIsolatedProcess } from "../../apps/host-agent/src/isolation.js";

/**
 * S0 private-desktop go/no-go:
 * a process attached to a private desktop creates a window and tries to capture
 * it with PrintWindow and a screen BitBlt. It must never switch the input
 * desktop or inject input. Opt-in, harmless built-in compiler only.
 */
const WINDOWS = process.platform === "win32";
const WINDIR = process.env.WINDIR ?? "C:\\Windows";
const CSC = [
  join(WINDIR, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
  join(WINDIR, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
].find((candidate) => existsSync(candidate));
const SOURCE = fileURLToPath(
  new URL("../../apps/host-agent/native/desktop-probe/DesktopProbe.cs", import.meta.url),
);
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    catch { /* best effort */ }
  }
});

describe.skipIf(!WINDOWS || !CSC)("private desktop capture probe (opt-in)", () => {
  it("captures a window created on a non-input private desktop", async () => {
    const root = mkdtempSync(join(tmpdir(), "netplus-desktop-probe-"));
    roots.push(root);
    const exe = join(root, "DesktopProbe.exe");
    const result = join(root, "result.json");
    execFileSync(CSC!, [
      "/nologo",
      "/target:winexe",
      `/out:${exe}`,
      "/r:System.Windows.Forms.dll",
      "/r:System.Drawing.dll",
      SOURCE,
    ], { encoding: "utf8", windowsHide: true });

    const launched = launchIsolatedProcess({
      executablePath: exe,
      arguments: ["--out", result],
      workingDirectory: root,
      environment: {},
      sessionDirectory: root,
      desktopMode: "private",
      limits: { activeProcessLimit: 2, processMemoryMb: 512, jobMemoryMb: 1024, uiRestrictions: false },
    });
    try {
      const code = await launched.wait();
      expect(code, "probe exit code").toBe(0);
      const observed = JSON.parse(readFileSync(result, "utf8")) as {
        desktopName: string;
        printWindowOk: boolean;
        printWindowNonBlack: number;
        screenNonBlack: number;
        openInputDesktop: boolean;
      };
      expect(launched.privateDesktop, "launcher must report the private desktop").toBeTruthy();
      expect(observed.desktopName).toMatch(/^NetPlus-/);
      expect(observed.printWindowOk, JSON.stringify(observed)).toBe(true);
      console.log("private-desktop-probe", JSON.stringify(observed));
      expect(observed.printWindowNonBlack, JSON.stringify(observed)).toBeGreaterThan(0);
      // OpenInputDesktop is recorded, not asserted: a handle here is the known
      // F-001 residual and must be addressed separately.
    } finally {
      await launched.terminate().catch(() => undefined);
    }
  }, 120_000);
});
