import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { connectAndAuthenticate, connectPipe, closed, startWorkerTestRig, waitFor, type WorkerTestRig } from "./ipc-test-client.js";
import { encodeWorkerFrame, generateConnectionNonce } from "../../apps/host-agent/src/worker-protocol.js";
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
        ipcVersion: 3,
        pid: process.pid,
        windowsSessionId: rig.windowsSessionId,
        sessionId: rig.context.sessionId,
        userSid: rig.userSid,
        challenge: rig.challenge,
        nonce: generateConnectionNonce(),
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
        debugPrivilegePresent: boolean;
        debugPrivilegeEnabled: boolean;
      };
      process: { query: boolean; terminate: boolean; terminateError: number | null } | null;
      ownProcess: { query: boolean; terminate: boolean };
      file: { samReadable: boolean; tempReadable: boolean; tempWritable: boolean };
      registry: { hklmSecurityOk: boolean; hkcuEnvironmentOk: boolean };
      clipboard: { textAvailable: boolean };
    };

    expect(snapshot.identity.pid).toBe(rig.worker.pid);
    expect(snapshot.identity.windowsSessionId).toBe(currentWindowsSessionId());
    expect(snapshot.identity.userSid).toBe(currentUserSid());
    expect(snapshot.identity.userSid).toBe(rig.userSid);
    expect(snapshot.identity.station).toBe("WinSta0");
    expect(snapshot.identity.desktop.length).toBeGreaterThan(0);

    // Independent token facts (whoami) rather than trusting the worker probe
    // alone. The current host user is a UAC-filtered administrator and must
    // not carry SeDebugPrivilege.
    const groupOutput = powershell('& "$env:SystemRoot/System32/whoami.exe" /groups');
    const adminLine = groupOutput.split(/\r?\n/).find((line) => line.includes("S-1-5-32-544"));
    expect(adminLine, "current user must be a member of Administrators").toBeTruthy();
    expect(adminLine!.toLowerCase()).toContain("deny");
    const privOutput = powershell('& "$env:SystemRoot/System32/whoami.exe" /priv');
    expect(privOutput.toLowerCase()).not.toContain("sedebugprivilege");

    expect(snapshot.token.integrityRid).toBe(8192); // Medium mandatory level
    expect(snapshot.token.appContainer).toBe(false);
    expect(snapshot.token.elevated).toBe(false);
    expect(snapshot.token.elevationType).toBe(3); // Limited
    expect(snapshot.token.groupsCount).toBeGreaterThan(0);
    expect(snapshot.token.privilegesCount).toBeGreaterThan(0);
    expect(snapshot.token.adminGroup).toBe("deny_only");
    expect(snapshot.token.debugPrivilegePresent).toBe(false);
    expect(snapshot.token.debugPrivilegeEnabled).toBe(false);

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
    const acl = readFileSync(aclFile, "utf8").trim();
    // Exact masks: SYSTEM and the session user get ReadWrite (0x12019b), never
    // FullControl; Network and Anonymous are explicitly denied. A regression to
    // FullControl must fail this test.
    expect(acl).toContain("D:P");
    expect(acl).toContain("(A;;0x12019b;;;SY)");
    expect(acl).toContain(`(A;;0x12019b;;;${rig.userSid})`);
    expect(acl).toContain("(D;;0x1f019f;;;NU)");
    expect(acl).toContain("(D;;0x1f019f;;;AN)");
    const allows = [...acl.matchAll(/\(A;;[^)]*;;;([^)]+)\)/g)].map((match) => match[1]);
    expect(new Set(allows)).toEqual(new Set(["SY", rig.userSid]));
    // NOTE: an external second open of the public pipe is impossible while its
    // single instance is serving the supervisor (CreateFile/GetNamedPipeSecurityDescriptor
    // fails with ERROR_PIPE_BUSY=231), so the exact SDDL above is the guard's live
    // readback of the DACL it applied. See SECURITY_TEST_RESULTS.md for this
    // limitation (S-03 single-instance residual).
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
        debugPrivilegePresent: snapshot.token.debugPrivilegePresent,
        debugPrivilegeEnabled: snapshot.token.debugPrivilegeEnabled,
        systemProcessTerminate: snapshot.process!.terminate,
        samReadable: snapshot.file.samReadable,
        hklmSecurity: snapshot.registry.hklmSecurityOk,
        hkcuEnvironment: snapshot.registry.hkcuEnvironmentOk,
        jobActiveProcesses: stats!.activeProcesses,
      }),
    );
    console.log("EVIDENCE_PIPE_ACL", acl);

    // 1b. Crash containment while the authenticated channel is still open: a
    // graceful client close would let the worker stop itself, so keep the
    // client connected and force-kill the worker instead.
    const guardQuery = `@(Get-CimInstance Win32_Process -Filter "Name='NetPlusPipeGuard.exe'" | Where-Object { $_.CommandLine -like '*${endpoint}*' }).Count`;
    expect(Number(powershell(guardQuery))).toBeGreaterThanOrEqual(1);
    rig.platform.terminateWorker(rig.worker, "security_acceptance");
    rig.platform.closeWorker(rig.worker);
    expect(await waitFor(() => !processAlive(rig.worker.pid, workerCreation), 8_000)).toBe(true);
    expect(await waitFor(() => powershell(guardQuery) === "0", 8_000)).toBe(true);
    client.close();
    expect(processAlive(process.pid, processCreationTime(process.pid))).toBe(true);
  }, 180_000);

  it("denies capture/input/probe operations when capabilities are not granted", async () => {
    const rig = await startWorkerTestRig({ capabilities: { capture: false, input: false } });
    rigs.push(rig);
    const client = await connectAndAuthenticate(rig);
    const cases: { op: string; args?: Record<string, unknown> }[] = [
      { op: "frame" },
      { op: "capture" },
      { op: "security.probe" },
      { op: "input", args: { kind: "key", action: "down", code: "KeyA" } },
      { op: "window", args: { action: "minimize" } },
    ];
    for (const entry of cases) {
      await expect(client.request(entry.op, entry.args ?? {})).rejects.toThrow("capability_denied");
    }
    const status = (await client.request("status", { includeCapture: true })) as { capture: unknown };
    expect(status.capture).toBeNull();
    client.close();
  }, 120_000);
});
