import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  launchIsolatedProcess,
  provisionSessionDirectory,
  runIsolationHealthCheck,
} from "../../apps/host-agent/src/isolation.js";
import { pidAlive, sleep } from "../helpers/processes.js";

/**
 * Opt-in real-Windows isolation tests. They launch harmless built-in Windows
 * processes only, never install services, never change firewall/UAC/AppLocker
 * machine policy and never reboot. Run with:
 *   pnpm test:windows -- tests/windows/isolation.test.ts
 */

const WINDOWS = process.platform === "win32";
const dirs: string[] = [];
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "netplus-iso-"));
  roots.push(root);
  dirs.push(root);
  return root;
}

function writeVbs(directory: string, name: string, lines: string[]): string {
  const path = join(directory, name);
  writeFileSync(path, lines.join("\r\n"), "utf8");
  return path;
}

function writeFileProbe(directory: string, target: string): string {
  return writeVbs(directory, "write-probe.vbs", [
    "On Error Resume Next",
    "Dim fso, f",
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    `Set f = fso.CreateTextFile("${target.replace(/\\/g, "\\\\")}", True)`,
    'If Err.Number = 0 Then f.WriteLine "ok"',
    "If Not f Is Nothing Then f.Close",
    "WScript.Quit 0",
  ]);
}

function writeSpawnProbe(directory: string, resultPath: string): string {
  return writeVbs(directory, "spawn-probe.vbs", [
    "On Error Resume Next",
    "Dim sh, exec, fso, f, result",
    'Set sh = CreateObject("WScript.Shell")',
    'Set exec = sh.Exec("cmd.exe /c exit 0")',
    'If Err.Number <> 0 Then result = "denied:" & Err.Number Else result = "spawned"',
    "Err.Clear",
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    `Set f = fso.CreateTextFile("${resultPath.replace(/\\/g, "\\\\")}", True)`,
    "f.WriteLine result",
    "f.Close",
  ]);
}

function launchVbs(script: string, directory: string, options: { privateDesktop?: boolean; activeProcessLimit?: number } = {}) {
  return launchIsolatedProcess({
    executablePath: "C:\\Windows\\System32\\wscript.exe",
    arguments: ["//B", "//NoLogo", script],
    workingDirectory: directory,
    environment: { TEMP: directory, TMP: directory },
    sessionDirectory: directory,
    desktopMode: options.privateDesktop ? "private" : "none",
    limits: {
      activeProcessLimit: options.activeProcessLimit ?? 2,
      processMemoryMb: 512,
      jobMemoryMb: 1024,
      // WScript/COM is not guaranteed to tolerate the full headless UI policy;
      // the token and Job limits are still applied. Capture/input isolation is
      // tested separately and is explicitly not claimed here.
      uiRestrictions: false,
    },
  });
}

afterAll(async () => {
  await sleep(200);
  for (const dir of dirs) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* best effort; a failed test may leave an ACL-protected directory */
    }
  }
});

describe.skipIf(!WINDOWS)("Windows isolation primitives (opt-in, harmless built-ins)", () => {
  it("measures restricted token, Job Object, private desktop and directory ACL health", () => {
    const root = tempRoot();
    const health = runIsolationHealthCheck({ mode: "restricted", root, allowAclOnlyFileBoundary: true });
    const byId = new Map(health.checks.map((check) => [check.id, check]));
    expect(byId.get("restricted-token")?.ok, byId.get("restricted-token")?.detail).toBe(true);
    expect(byId.get("job-object")?.ok, byId.get("job-object")?.detail).toBe(true);
    expect(byId.get("private-desktop")?.ok, byId.get("private-desktop")?.detail).toBe(true);
    expect(byId.get("session-directory")?.ok, byId.get("session-directory")?.detail).toBe(true);
    expect(byId.get("foreground-query")?.ok, byId.get("foreground-query")?.detail).toBe(true);
    // The measured AppContainer launch probe applies the profile SID to a real
    // child token, so the host may report the stronger boundary. If the probe
    // fails, the adapter keeps the ACL-only value and the production gate
    // refuses restricted launches.
    expect(byId.get("appcontainer-boundary")?.ok, byId.get("appcontainer-boundary")?.detail).toBe(true);
    expect(health.fileBoundary).toBe("appcontainer");
    // The lab flag keeps the unconfigured approved-executables policy as a
    // warning, so the healthy primitives are degraded rather than unhealthy.
    expect(health.status).toBe("degraded");
  }, 60_000);

  it("provisions a protected per-session directory with an explicit DACL", () => {
    const root = tempRoot();
    const directory = provisionSessionDirectory(root, "session-acl-test");
    const acl = execFileSync("icacls.exe", [directory], { encoding: "utf8", windowsHide: true });
    // icacls resolves well-known SIDs to localized account names depending on
    // the system locale. Accept either the SID or the English/localized name,
    // but require that the protected DACL still names SYSTEM, Administrators
    // and the current user and does not fall back to Everyone.
    expect(acl, acl).toMatch(/S-1-5-18|NT AUTHORITY\\SYSTEM|SYSTEM/i);
    expect(acl, acl).toMatch(/S-1-5-32-544|BUILTIN\\Administrators|Administrators/i);
    expect(acl, acl).toContain(process.env.USERNAME ?? process.env.USER ?? "");
    expect(acl).not.toMatch(/Everyone/i);
    expect(acl).not.toMatch(/Authenticated Users/i);
  }, 60_000);

  it("launches a least-privilege child that can write inside its session directory", async () => {
    const root = tempRoot();
    const directory = provisionSessionDirectory(root, "session-write-test");
    const target = join(directory, "inside.txt");
    const script = writeFileProbe(directory, target);
    const launched = launchVbs(script, directory);
    const code = await launched.wait();
    expect(code).toBe(0);
    expect(existsSync(target)).toBe(true);
    expect(readFileSync(target, "utf8").trim()).toBe("ok");
  }, 60_000);

  it("creates a private desktop and runs the child on it", async () => {
    const root = tempRoot();
    const directory = provisionSessionDirectory(root, "session-desktop-test");
    const target = join(directory, "desktop.txt");
    const script = writeFileProbe(directory, target);
    const launched = launchVbs(script, directory, { privateDesktop: true });
    expect(launched.privateDesktop).toBeTruthy();
    const code = await launched.wait();
    expect(code).toBe(0);
    expect(readFileSync(target, "utf8").trim()).toBe("ok");
  }, 60_000);

  it("denies child-process creation through the Job Object active-process limit", async () => {
    const root = tempRoot();
    const directory = provisionSessionDirectory(root, "session-child-test");
    const result = join(directory, "spawn-result.txt");
    const script = writeSpawnProbe(directory, result);
    const launched = launchVbs(script, directory, { activeProcessLimit: 1 });
    const code = await launched.wait();
    expect(code).toBe(0);
    const text = readFileSync(result, "utf8").trim();
    expect(text, `child-process probe returned "${text}"`).toMatch(/^denied:/);
  }, 60_000);

  it("terminates the job and leaves no surviving process", async () => {
    const root = tempRoot();
    const directory = provisionSessionDirectory(root, "session-kill-test");
    const launched = launchIsolatedProcess({
      executablePath: "C:\\Windows\\System32\\ping.exe",
      arguments: ["-n", "30", "127.0.0.1"],
      workingDirectory: directory,
      environment: {},
      sessionDirectory: directory,
      limits: { activeProcessLimit: 2, processMemoryMb: 256, jobMemoryMb: 512, uiRestrictions: false },
    });
    expect(pidAlive(launched.pid)).toBe(true);
    await launched.terminate();
    await sleep(500);
    expect(pidAlive(launched.pid)).toBe(false);
  }, 60_000);
});
