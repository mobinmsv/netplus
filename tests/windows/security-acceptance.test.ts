import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { connectAndAuthenticate, connectPipe, closed, startWorkerTestRig, waitFor, type WorkerTestRig } from "./ipc-test-client.js";
import { encodeWorkerFrame } from "../../apps/host-agent/src/worker-protocol.js";
import { currentUserSid, currentWindowsSessionId, processAlive, processCreationTime } from "../../apps/host-agent/src/wts-session.js";

/**
 * Independent Windows isolation/security acceptance.
 *
 * Levels:
 *  1 process isolation (Job stats, crash cleanup, orphan guard)
 *  2 security context (token integrity/groups/privileges, SYSTEM process/file/
 *    registry denial, pipe ACL)
 *  3 session isolation (identity, active-session count, cross-session blocked)
 *
 * Run:
 *   pnpm --filter @netplus/host-agent build
 *   NETPLUS_WINDOWS_SECURITY=1 pnpm exec vitest run --config vitest.windows.config.ts tests/windows/security-acceptance.test.ts
 */

const RUN = process.platform === "win32" && process.env.NETPLUS_WINDOWS_SECURITY === "1";
const rigs: WorkerTestRig[] = [];

const powershell = (command: string, timeout = 15_000): string =>
  execFileSync("powershell", ["-NoProfile", "-Command", command], { encoding: "utf8", timeout }).trim();

const activeSessions = (): number[] => {
  const output = execFileSync("qwinsta", [], { encoding: "utf8", timeout: 15_000 });
  const ids: number[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (!/\bActive\b/i.test(line) || /services/i.test(line)) continue;
    const match = line.match(/\s(\d+)\s+Active\b/i);
    if (match) ids.push(Number(match[1]));
  }
  return ids;
};

describe.skipIf(!RUN)("Windows isolation/security acceptance", () => {
  afterAll(async () => {
    for (const rig of rigs) await rig.dispose();
  });

  it("verifies process, token, pipe and session boundaries with real evidence", async () => {
    const rig = await startWorkerTestRig();
    rigs.push(rig);
    const workerCreation = processCreationTime(rig.worker.pid);
    const endpoint = rig.endpoint;

    // 2a. Unauthorized worker access before the real supervisor: wrong proof.
    const rogue = await connectPipe(endpoint);
    rogue.write(
      encodeWorkerFrame({
        type: "hello",
        role: "supervisor",
        ipcVersion: 2,
        pid: process.pid,
        windowsSessionId: rig.windowsSessionId,
        sessionId: rig.context.sessionId,
        userSid: rig.userSid,
        challenge: rig.challenge,
        proof: "f".repeat(64),
      }),
    );
    expect(await closed(rogue, 5_000)).toBe(true);
    expect(processAlive(rig.worker.pid, workerCreation)).toBe(true);

    // 1. Process isolation: the worker + native guard are in the job.
    const stats = rig.platform.jobStats(rig.worker);
    expect(stats).not.toBeNull();
    expect(stats!.activeProcesses).toBeGreaterThanOrEqual(2);
    expect(stats!.totalProcesses).toBeGreaterThanOrEqual(2);

    const client = await connectAndAuthenticate(rig);

    // 2b. Token/context acceptance. winlogon is SYSTEM; the user must not be
    // able to open it for termination.
    const winlogon = powershell("(Get-Process winlogon -ErrorAction Stop | Select-Object -First 1).Id");
    expect(winlogon).toMatch(/^[0-9]+$/);
    const snapshot = (await client.request("security.probe", { targetPid: Number(winlogon) })) as {
      identity: { windowsSessionId: number; userSid: string; station: string; desktop: string; pid: number };
      token: {
        integrityRid: number | null;
        appContainer: boolean;
        elevated: boolean | null;
        elevationType: number | null;
        groupsCount: number;
        adminGroup: string;
        privilegesCount: number;
        debugPrivilege: boolean;
      };
      process: { query: boolean; terminate: boolean; terminateError: number | null } | null;
      ownProcess: { query: boolean; terminate: boolean };
      file: { samReadable: boolean; tempReadable: boolean; tempWritable: boolean };
      registry: { hklmSecurityOk: boolean; hkcuEnvironmentOk: boolean };
      clipboard: { textAvailable: boolean };
    };

    expect(snapshot.identity.windowsSessionId).toBe(currentWindowsSessionId());
    expect(snapshot.identity.userSid).toBe(currentUserSid());
    expect(snapshot.identity.station).toBe("WinSta0");
    expect(snapshot.identity.desktop.length).toBeGreaterThan(0);
    expect(snapshot.token.integrityRid).toBe(8192); // Medium mandatory level
    expect(snapshot.token.appContainer).toBe(false);
    expect(snapshot.token.elevated).toBe(false);
    expect(snapshot.token.elevationType).toBe(3); // Limited
    expect(snapshot.token.groupsCount).toBeGreaterThan(0);
    expect(snapshot.token.privilegesCount).toBeGreaterThan(0);
    expect(["deny_only", "absent"]).toContain(snapshot.token.adminGroup);
    expect(snapshot.token.debugPrivilege).toBe(false);

    expect(snapshot.ownProcess.query).toBe(true);
    expect(snapshot.ownProcess.terminate).toBe(true);
    expect(snapshot.process).not.toBeNull();
    expect(snapshot.process!.terminate).toBe(false); // SYSTEM process
    expect(snapshot.file.samReadable).toBe(false);
    expect(snapshot.file.tempReadable).toBe(true);
    expect(snapshot.file.tempWritable).toBe(true);
    expect(snapshot.registry.hklmSecurityOk).toBe(false);
    expect(snapshot.registry.hkcuEnvironmentOk).toBe(true);
    expect(typeof snapshot.clipboard.textAvailable).toBe("boolean");

    // 2c. Public pipe ACL: SYSTEM + session user, Network/Anonymous denied.
    const aclFile = join(process.cwd(), "apps", "host-agent", "dist", "native", `worker-${rig.worker.pid}.acl.txt`);
    expect(await waitFor(() => existsSync(aclFile), 5_000)).toBe(true);
    const acl = readFileSync(aclFile, "utf8");
    expect(acl).toMatch(/\(A;;[^)]*;;;SY\)/);
    expect(acl).toContain(rig.userSid);
    expect(acl).toMatch(/\(D;;[^)]*;;;(NU|AN)\)/);
    expect(acl).not.toMatch(/\(A;;[^)]*;;;(WD|AN|BU|AU|IU)\)/);

    // 3. Session isolation: this host has one interactive session; the worker
    // is in it. Cross-session acceptance is impossible here (no RDS/VM).
    const sessions = activeSessions();
    expect(sessions).toContain(rig.windowsSessionId);
    console.log(
      "EVIDENCE_SECURITY",
      JSON.stringify({
        windowSession: snapshot.identity.windowsSessionId,
        activeSessions: sessions,
        station: snapshot.identity.station,
        desktop: snapshot.identity.desktop,
        integrityRid: snapshot.token.integrityRid,
        adminGroup: snapshot.token.adminGroup,
        appContainer: snapshot.token.appContainer,
        groups: snapshot.token.groupsCount,
        privileges: snapshot.token.privilegesCount,
        debugPrivilege: snapshot.token.debugPrivilege,
        systemProcessTerminate: snapshot.process!.terminate,
        samReadable: snapshot.file.samReadable,
        hklmSecurity: snapshot.registry.hklmSecurityOk,
        hkcuEnvironment: snapshot.registry.hkcuEnvironmentOk,
        jobActiveProcesses: stats!.activeProcesses,
      }),
    );
    console.log("EVIDENCE_PIPE_ACL", acl);

    // 1b. Crash containment: terminate the worker; the guard must be gone and
    // the test (stand-in for the supervisor) must stay alive.
    client.close();
    rig.platform.terminateWorker(rig.worker, "security_acceptance");
    rig.platform.closeWorker(rig.worker);
    expect(await waitFor(() => !processAlive(rig.worker.pid, workerCreation), 8_000)).toBe(true);
    const guardsLeft = powershell(
      `@(Get-CimInstance Win32_Process -Filter "Name='NetPlusPipeGuard.exe'" | Where-Object { $_.CommandLine -like '*${endpoint}*' }).Count`,
    );
    expect(guardsLeft).toBe("0");
    expect(processAlive(process.pid, processCreationTime(process.pid))).toBe(true);
  }, 180_000);
});
