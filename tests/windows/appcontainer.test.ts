import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchAppContainerProcess, deleteAppContainerProfileByName } from "../../apps/host-agent/src/appcontainer.js";
import { waitForWindow } from "../../apps/host-agent/src/capture.js";

/**
 * Opt-in real-Windows AppContainer tests. They create a per-user AppContainer
 * profile, launch harmless built-in processes (or the compiled probe), verify
 * the measured child token and delete the profile. They do not install
 * services, change machine policy, elevate or reboot.
 *
 * Run with:
 *   pnpm exec vitest run --config vitest.windows.config.ts tests/windows/appcontainer.test.ts
 */

const WINDOWS = process.platform === "win32";
const WINDIR = process.env.WINDIR ?? "C:\\Windows";
const CSC = [
  join(WINDIR, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
  join(WINDIR, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
].find((candidate) => existsSync(candidate));
const PROBE_SOURCE = fileURLToPath(
  new URL("../../apps/host-agent/native/appcontainer-probe/AppContainerProbe.cs", import.meta.url),
);
const roots: string[] = [];
const profiles = new Set<string>();

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "netplus-ac-"));
  roots.push(root);
  return root;
}

function compileProbe(output: string): void {
  if (!CSC) throw new Error("in-box C# compiler is unavailable");
  const result = spawnSync(CSC, ["/nologo", "/optimize+", "/target:exe", `/out:${output}`, PROBE_SOURCE], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.status !== 0) {
    throw new Error(`AppContainer probe compilation failed:\n${result.stdout ?? ""}\n${result.stderr ?? ""}`);
  }
}

interface ProbeCheck {
  ok: boolean;
  win32: number;
  hresult: number;
  detail: string;
}

interface ProbeResult {
  identity: string;
  isAppContainer: boolean;
  appContainerSid: string;
  insideWrite: ProbeCheck;
  outsideRead: ProbeCheck;
  outsideWrite: ProbeCheck;
  registryReadHkcu: ProbeCheck;
  registryReadHklmSam: ProbeCheck;
  registryWriteHkcu: ProbeCheck;
  spawn: ProbeCheck;
  shellWindow: string;
  postMessageShell: ProbeCheck;
  openInputDesktop: ProbeCheck;
  network: ProbeCheck;
  createDesktop: ProbeCheck;
  privileges: ProbeCheck;
  integrity: ProbeCheck;
  parentProcess: ProbeCheck;
  namedPipe: ProbeCheck;
  serviceManager: ProbeCheck;
  clipboard: ProbeCheck;
  junctionRead: ProbeCheck;
}

afterAll(() => {
  for (const profile of profiles) {
    try {
      deleteAppContainerProfileByName(profile);
    } catch {
      /* best effort; the launch path already tried to delete it */
    }
  }
  for (const root of roots) {
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* best effort; a failed ACL/probe may leave a protected directory */
    }
  }
});

describe.skipIf(!WINDOWS)("AppContainer launch adapter (opt-in)", () => {
  it("launches a built-in executable inside a measured AppContainer and deletes the profile", async () => {
    const root = tempRoot();
    const sessionDirectory = join(root, "session-launch");
    mkdirSync(sessionDirectory, { recursive: true });

    const launched = launchAppContainerProcess({
      executablePath: "C:\\Windows\\System32\\cmd.exe",
      arguments: ["/c", "echo inside>inside.txt"],
      sessionDirectory,
      environment: {},
      limits: { activeProcessLimit: 2, processMemoryMb: 256, jobMemoryMb: 512, uiRestrictions: false },
    });

    profiles.add(launched.profileName);
    expect(launched.appContainerSid).toMatch(/^S-1-15-2-/);
    expect(launched.boundary.tokenIsAppContainer).toBe(true);
    expect(launched.boundary.tokenAppContainerSid).toBe(launched.appContainerSid);
    expect(launched.boundary.profileCreated).toBe(true);
    expect(launched.fileBoundary).toBe("appcontainer");
    expect(launched.boundary.measuredCapabilitySids).toEqual([]);

    const code = await launched.wait();
    expect(code).toBe(0);
    expect(readFileSync(join(sessionDirectory, "inside.txt"), "utf8").trim()).toBe("inside");
    await launched.cleanupProfile();
    expect(launched.boundary.cleanup).toBe("deleted");
  }, 120_000);

  it("creates and launches with an explicitly allowed capability", async () => {
    const root = tempRoot();
    const sessionDirectory = join(root, "session-capability");
    mkdirSync(sessionDirectory, { recursive: true });

    const launched = launchAppContainerProcess({
      executablePath: "C:\\Windows\\System32\\cmd.exe",
      arguments: ["/c", "exit 0"],
      sessionDirectory,
      environment: {},
      policy: { version: 1, capabilities: ["internetClient"] },
      limits: { activeProcessLimit: 2, processMemoryMb: 256, jobMemoryMb: 512, uiRestrictions: false },
    });

    profiles.add(launched.profileName);
    expect(launched.boundary.capabilityNames).toEqual(["internetClient"]);
    expect(launched.boundary.capabilitySids).toEqual(["S-1-15-3-1"]);
    expect(launched.boundary.measuredCapabilitySids).toContain("S-1-15-3-1");
    expect(launched.boundary.tokenIsAppContainer).toBe(true);
    expect(await launched.wait()).toBe(0);
    await launched.cleanupProfile();
    expect(launched.boundary.cleanup).toBe("deleted");
  }, 120_000);

  it("shows an interactive window the host agent can discover", async () => {
    const root = tempRoot();
    const sessionDirectory = join(root, "session-window");
    mkdirSync(sessionDirectory, { recursive: true });

    // winver is a small Win32 dialog that runs inside an AppContainer; notepad
    // and charmap crash or exit without a window, so compatibility is per app.
    const launched = launchAppContainerProcess({
      executablePath: "C:\\Windows\\System32\\winver.exe",
      arguments: [],
      workingDirectory: sessionDirectory,
      sessionDirectory,
      environment: {},
      limits: { activeProcessLimit: 2, processMemoryMb: 256, jobMemoryMb: 512, uiRestrictions: false },
    });
    profiles.add(launched.profileName);
    try {
      const window = await waitForWindow(launched.pid, 20_000, () => false, "C:\\Windows\\System32\\winver.exe");
      expect(window, "the AppContainer process must expose a visible window for capture").not.toBeNull();
      expect(window?.title()).toMatch(/About Windows/i);
    } finally {
      await launched.terminate().catch(() => undefined);
      await launched.cleanupProfile();
    }
  }, 120_000);
});

describe.skipIf(!WINDOWS || !CSC)("AppContainer adversarial probe (opt-in)", () => {
  it("shows the Job object, not AppContainer alone, is the child-process limit", async () => {
    const root = tempRoot();
    const sessionDirectory = join(root, "session-spawn");
    mkdirSync(sessionDirectory, { recursive: true });
    const probeExe = join(sessionDirectory, "AppContainerProbe.exe");
    compileProbe(probeExe);
    const resultPath = join(sessionDirectory, "probe-result.json");

    const launched = launchAppContainerProcess({
      executablePath: probeExe,
      arguments: ["--session", sessionDirectory, "--result", resultPath],
      sessionDirectory,
      environment: {},
      // Deliberately allow a second process. If the child starts, the denial
      // measured in the other test is attributable to the Job limit, not to an
      // AppContainer process-creation rule.
      limits: { activeProcessLimit: 2, processMemoryMb: 512, jobMemoryMb: 1024, uiRestrictions: true },
    });
    profiles.add(launched.profileName);
    expect(await launched.wait()).toBe(0);
    const result = JSON.parse(readFileSync(resultPath, "utf8")) as ProbeResult;
    expect(result.spawn.ok, JSON.stringify(result.spawn)).toBe(true);
    expect(result.spawn.detail, JSON.stringify(result.spawn)).toBe("exit=0");
    await launched.cleanupProfile();
    expect(launched.boundary.cleanup).toBe("deleted");
  }, 120_000);

  it("measures file, registry, shell and desktop denials for a sandboxed process", async () => {
    const root = tempRoot();
    const sessionDirectory = join(root, "session-probe");
    mkdirSync(sessionDirectory, { recursive: true });
    const outsideRead = join(root, "outside-secret.txt");
    const outsideWrite = join(root, "outside-write.txt");
    writeFileSync(outsideRead, "secret-outside-the-boundary", "utf8");
    const probeExe = join(sessionDirectory, "AppContainerProbe.exe");
    compileProbe(probeExe);
    const resultPath = join(sessionDirectory, "probe-result.json");

    let connections = 0;
    const server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const port = (server.address() as AddressInfo).port;
    // Control: prove the listener is reachable from the unsandboxed parent
    // before asserting that the AppContainer never reaches it.
    await new Promise<void>((resolve, reject) => {
      const socket = connect(port, "127.0.0.1", () => {
        socket.end();
        resolve();
      });
      socket.once("error", reject);
    });
    const controlDeadline = Date.now() + 5_000;
    while (connections === 0 && Date.now() < controlDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const controlConnections = connections;
    expect(controlConnections).toBeGreaterThan(0);

    const pipeName = `netplus-probe-${process.pid}-${Date.now()}`;
    const pipePath = `\\\\.\\pipe\\${pipeName}`;
    const pipeServer = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve, reject) => {
      pipeServer.once("error", reject);
      pipeServer.listen(pipePath, () => resolve());
    });
    await new Promise<void>((resolve, reject) => {
      const socket = connect(pipePath, () => {
        socket.end();
        resolve();
      });
      socket.once("error", reject);
    });

    // A junction inside the granted session directory points at the parent
    // root, which the AppContainer cannot read directly. Reading the same
    // secret through the junction must still be denied: the boundary is the
    // DACL, not a path prefix.
    const junction = join(sessionDirectory, "escape");
    symlinkSync(root, junction, "junction");
    // Positive controls: the parent can read the same secret directly and
    // through the junction before the sandbox is asked to do so.
    expect(readFileSync(outsideRead, "utf8")).toContain("secret-outside-the-boundary");
    expect(readFileSync(join(junction, "outside-secret.txt"), "utf8")).toContain("secret-outside-the-boundary");
    // The service used by the SCM probe must exist; otherwise a missing service
    // would look like an AppContainer denial.
    const serviceQuery = spawnSync("sc.exe", ["query", "AppIDSvc"], { encoding: "utf8", windowsHide: true });
    expect(serviceQuery.status, serviceQuery.stdout ?? "").toBe(0);

    try {
      const launched = launchAppContainerProcess({
        executablePath: probeExe,
        arguments: [
          "--session",
          sessionDirectory,
          "--outside-read",
          outsideRead,
          "--outside-write",
          outsideWrite,
          "--result",
          resultPath,
          "--network-host",
          "127.0.0.1",
          "--network-port",
          String(port),
          "--parent-pid",
          String(process.pid),
          "--pipe-name",
          pipeName,
          "--junction-read",
          join(junction, "outside-secret.txt"),
        ],
        sessionDirectory,
        environment: {},
        limits: { activeProcessLimit: 1, processMemoryMb: 512, jobMemoryMb: 1024, uiRestrictions: true },
      });

      profiles.add(launched.profileName);
      const code = await launched.wait();
      expect(code, `probe exited ${code}; boundary=${JSON.stringify(launched.boundary)}`).toBe(0);
      expect(existsSync(resultPath)).toBe(true);
      const result = JSON.parse(readFileSync(resultPath, "utf8")) as ProbeResult;
      const observed = JSON.stringify(result);

      expect(result.isAppContainer, observed).toBe(true);
      expect(result.appContainerSid, observed).toBe(launched.appContainerSid);
      expect(result.identity).toContain("\\");

      // The only writable location granted to the AppContainer SID.
      expect(result.insideWrite.ok, observed).toBe(true);

      // Broad user-profile access is denied by the AppContainer token.
      expect(result.outsideRead.ok, observed).toBe(false);
      expect(result.outsideRead.win32, observed).toBe(5);
      expect(result.outsideWrite.ok, observed).toBe(false);
      expect(existsSync(outsideWrite), "the sandboxed process wrote outside its session directory").toBe(false);

      // User/profile registry access is denied; the AppContainer has its own
      // package registry view instead.
      expect(result.registryReadHkcu.ok, observed).toBe(false);
      expect(result.registryReadHklmSam.ok, observed).toBe(false);
      expect(result.registryWriteHkcu.ok, observed).toBe(false);

      // No network capability is granted by default, so a loopback connect to
      // the parent process's listener is denied and never reaches the listener.
      expect(result.network.ok, observed).toBe(false);
      expect(connections, "the sandboxed process reached the network listener").toBe(controlConnections);

      // The Job active-process limit (1) denies the child shell. AppContainer
      // alone does not stop a sandboxed process from spawning another sandboxed
      // process; the measured denial comes from the Job. This is labelled here
      // so the probe does not over-claim AppContainer enforcement.
      expect(result.spawn.ok, observed).toBe(false);
      expect(result.spawn.win32, observed).toBe(1816);

      // AppContainer cannot create a new desktop on this host. The interactive
      // desktop handle probe is recorded but is not asserted: AppContainer does
      // not provide a private desktop (that remains P-041/P-042).
      expect(result.createDesktop.ok, observed).toBe(false);
      // Adding JOB_OBJECT_UILIMIT_HANDLES means the sandboxed process cannot
      // post to the shell window; the probe records the refused call.
      expect(result.postMessageShell.detail, observed).toContain("sent=False");

      // Privilege and integrity boundary: the restricted token must not carry
      // any of the dangerous privileges, and it must run at low integrity.
      expect(result.privileges.ok, observed).toBe(true);
      expect(result.privileges.detail, observed).toContain("SeChangeNotifyPrivilege");
      expect(
        result.privileges.detail.split(",").map((entry) => entry.trim()).sort(),
        `the AppContainer token exposed unexpected privileges: ${observed}`,
      ).toEqual(["SeChangeNotifyPrivilege"]);
      for (const privilege of [
        "SeDebugPrivilege",
        "SeTcbPrivilege",
        "SeCreateTokenPrivilege",
        "SeAssignPrimaryTokenPrivilege",
        "SeImpersonatePrivilege",
        "SeTakeOwnershipPrivilege",
        "SeLoadDriverPrivilege",
        "SeBackupPrivilege",
        "SeRestorePrivilege",
      ]) {
        expect(result.privileges.detail, `${privilege} must not be present: ${observed}`).not.toContain(privilege);
      }
      expect(result.integrity.ok, observed).toBe(true);
      expect(result.integrity.detail, observed).toMatch(/^S-1-16-(0|4096)$/);

      // Cross-process, IPC and service-control boundaries. Each control was
      // proven reachable from the unsandboxed parent first (listener, pipe).
      expect(result.parentProcess.ok, `AppContainer opened the parent process: ${observed}`).toBe(false);
      expect(result.namedPipe.ok, `AppContainer connected to the parent named pipe: ${observed}`).toBe(false);
      expect(result.serviceManager.ok, `AppContainer opened the service manager/AppIDSvc: ${observed}`).toBe(false);
      expect(result.junctionRead.ok, `AppContainer read through a junction to the parent root: ${observed}`).toBe(false);
      expect(result.clipboard.ok, `AppContainer opened the clipboard: ${observed}`).toBe(false);

      await launched.cleanupProfile();
      expect(launched.boundary.cleanup).toBe("deleted");
    } finally {
      try { rmdirSync(junction); } catch { /* best effort */ }
      await new Promise<void>((resolve) => pipeServer.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 180_000);
});
