import { afterAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../../apps/host-agent/src/config.js";
import { getCurrentWindowsUserSid } from "../../apps/host-agent/src/isolation.js";
import { SessionSupervisor } from "../../apps/host-agent/src/session-supervisor.js";
import { WindowsSupervisorPlatform } from "../../apps/host-agent/src/supervisor-platform.js";
import {
  currentUserSid,
  currentWindowsSessionId,
  processAlive,
  processCreationTime,
  spawnWorkerProcess,
} from "../../apps/host-agent/src/wts-session.js";

/**
 * Opt-in real-Windows supervisor lifecycle test.
 *
 * It runs the supervisor in the current user session (no service install, no
 * elevation, no machine policy change). WTSQueryUserToken is unavailable to a
 * standard user, so the platform uses the current user's duplicated token; a
 * SYSTEM service path is the same code with `wts-token`.
 *
 * Run:
 *   pnpm --filter @netplus/host-agent build
 *   NETPLUS_WINDOWS_SUPERVISOR=1 pnpm exec vitest run --config vitest.windows.config.ts tests/windows/session-supervisor.test.ts
 */

const RUN = process.platform === "win32" && process.env.NETPLUS_WINDOWS_SUPERVISOR === "1";
const CONFIG_PATH =
  process.env.NETPLUS_AGENT_CONFIG ?? join(process.env.LOCALAPPDATA ?? "", "NetPlus", "agent", "agent.json");
const WORKER_SCRIPT = join(process.cwd(), "apps", "host-agent", "dist", "worker.js");
const SUPERVISOR_SCRIPT = join(process.cwd(), "apps", "host-agent", "dist", "supervisor.js");
const dirs: string[] = [];

const waitFor = async (predicate: () => Promise<boolean> | boolean, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
};

const readLines = (path: string): Array<Record<string, unknown>> =>
  readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe.skipIf(!RUN)("SessionSupervisor (real Windows session)", () => {
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it("spawns, authenticates, heartbeats, survives a worker kill, and shuts down cleanly", async () => {
    if (!existsSync(WORKER_SCRIPT)) throw new Error(`worker bundle missing: ${WORKER_SCRIPT} (run the host-agent build)`);
    if (!existsSync(CONFIG_PATH)) throw new Error(`agent config missing: ${CONFIG_PATH}`);
    const config = await loadConfig(CONFIG_PATH);
    if (!config) throw new Error("cannot load the agent config");
    const stateDir = mkdtempSync(join(tmpdir(), "netplus-supervisor-"));
    dirs.push(stateDir);
    const logFile = join(stateDir, "supervisor.jsonl");
    const platform = new WindowsSupervisorPlatform({
      config,
      workerScript: WORKER_SCRIPT,
      nodePath: process.execPath,
      stateDir,
      logFile,
    });
    const windowsSessionId = currentWindowsSessionId();
    const supervisor = new SessionSupervisor(platform, {
      sessionFilter: [windowsSessionId],
      handshakeTimeoutMs: 10_000,
      heartbeatTimeoutMs: 6_000,
      reconcileIntervalMs: 250,
      statsIntervalMs: 1_000,
      shutdownGraceMs: 3_000,
      maxConsecutiveFailures: 3,
      backoffMs: [200, 400],
    });

    try {
      await supervisor.start();
      const ready = await waitFor(() => supervisor.getSnapshot().workers[0]?.phase === "running", 20_000);
      expect(ready).toBe(true);
      const first = supervisor.getSnapshot().workers[0];
      expect(first?.windowsSessionId).toBe(windowsSessionId);
      expect(["current-token", "current-process", "wts-token"]).toContain(first?.tokenSource);
      expect(first?.pid).toBeGreaterThan(0);
      expect(processAlive(first!.pid, processCreationTime(first!.pid))).toBe(true);

      // The native pipe guard creates the public pipe with SYSTEM + the session
      // user only; it reports the measured SDDL for the test.
      const aclFile = join(process.cwd(), "apps", "host-agent", "dist", "native", `worker-${first!.pid}.acl.txt`);
      const aclReady = await waitFor(() => existsSync(aclFile), 8_000);
      expect(aclReady).toBe(true);
      const acl = readFileSync(aclFile, "utf8");
      expect(acl).toMatch(/;;;SY\)/);
      expect(acl).toContain(currentUserSid() ?? "");
      expect(acl).not.toMatch(/\(A;;[^)]*;;;(WD|AN|BU|AU|IU)\)/);

      const heartbeat = await waitFor(() => (supervisor.getSnapshot().workers[0]?.heartbeatSeq ?? 0) >= 1, 8_000);
      expect(heartbeat).toBe(true);

      const status = await waitFor(() => {
        if (!existsSync(logFile)) return false;
        return readFileSync(logFile, "utf8").includes("worker_status");
      }, 15_000);
      expect(status).toBe(true);
      const statusLine = readLines(logFile).find((entry) => entry.event === "worker_status");
      expect(Number(statusLine?.windows)).toBeGreaterThan(0);
      expect(String(statusLine?.station ?? "")).toBe("WinSta0");

      const identity = (await supervisor.requestWorker(windowsSessionId, "identity", {}, 8_000)) as {
        windowsSessionId?: number;
        station?: string;
        userSid?: string;
      };
      expect(identity.windowsSessionId).toBe(windowsSessionId);
      expect(identity.station).toBe("WinSta0");
      expect(identity.userSid).toBe(currentUserSid());

      const [identityAgain, windows] = await Promise.all([
        supervisor.requestWorker(windowsSessionId, "identity", {}, 8_000) as Promise<{ pid?: number }>,
        supervisor.requestWorker(windowsSessionId, "windows", { limit: 8 }, 8_000) as Promise<{ windows?: unknown[] }>,
      ]);
      expect(identityAgain.pid).toBe(first!.pid);
      expect(Array.isArray(windows.windows)).toBe(true);

      const forbidden = await supervisor
        .requestWorker(windowsSessionId, "service.elevate", {}, 8_000)
        .then(() => null)
        .catch((error: Error) => error);
      expect(forbidden?.message).toBe("forbidden_op");

      process.kill(first!.pid);
      const replaced = await waitFor(() => {
        const worker = supervisor.getSnapshot().workers[0];
        return Boolean(worker && worker.pid !== first!.pid && worker.phase === "running");
      }, 25_000);
      expect(replaced).toBe(true);
      const second = supervisor.getSnapshot().workers[0];
      expect(second?.pid).not.toBe(first?.pid);
      expect(second?.windowsSessionId).toBe(windowsSessionId);

      await supervisor.stop("test_shutdown");
      const stopped = await waitFor(() => !processAlive(second!.pid, processCreationTime(second!.pid)), 5_000);
      expect(stopped).toBe(true);
      expect(readdirSync(stateDir).filter((entry) => entry.startsWith("worker-") && entry.endsWith(".json"))).toHaveLength(0);
      const lines = readLines(logFile);
      expect(lines.some((entry) => entry.event === "worker_ready")).toBe(true);
      expect(lines.some((entry) => entry.event === "worker_stopped")).toBe(true);
      expect(lines.some((entry) => entry.event === "worker_stats")).toBe(true);
    } finally {
      await supervisor.stop("test_cleanup").catch(() => undefined);
    }
  }, 120_000);

  it("leaves no worker when the supervisor is killed, and restarts cleanly", async () => {
    if (!existsSync(CONFIG_PATH) || !existsSync(SUPERVISOR_SCRIPT)) {
      throw new Error("supervisor bundle or agent config missing");
    }
    const stateDir = mkdtempSync(join(tmpdir(), "netplus-supervisor-crash-"));
    dirs.push(stateDir);
    const logFile = join(stateDir, "crash.jsonl");
    const windowsSessionId = currentWindowsSessionId();
    const child = spawn(
      process.execPath,
      [
        SUPERVISOR_SCRIPT,
        "--config", CONFIG_PATH,
        "--session", String(windowsSessionId),
        "--state-dir", stateDir,
        "--log", logFile,
        "--worker-script", WORKER_SCRIPT,
      ],
      { stdio: "ignore", windowsHide: true },
    );
    try {
      const ready = await waitFor(() => existsSync(logFile) && readFileSync(logFile, "utf8").includes("worker_ready"), 20_000);
      expect(ready).toBe(true);
      const lines = readLines(logFile);
      const spawned = [...lines].reverse().find((entry) => entry.event === "worker_ready") as { pid?: number };
      const workerPid = Number(spawned?.pid);
      expect(workerPid).toBeGreaterThan(0);
      const creationTime = processCreationTime(workerPid);
      expect(processAlive(workerPid, creationTime)).toBe(true);

      // Force-kill the supervisor (not a graceful shutdown).
      process.kill(child.pid!);
      const workerGone = await waitFor(() => !processAlive(workerPid, creationTime), 10_000);
      expect(workerGone).toBe(true);

      // A restarted supervisor must clean the stale record and start a new worker.
      const config = await loadConfig(CONFIG_PATH);
      if (!config) throw new Error("cannot load the agent config");
      const platform = new WindowsSupervisorPlatform({
        config,
        workerScript: WORKER_SCRIPT,
        nodePath: process.execPath,
        stateDir,
        logFile: null,
      });
      const supervisor = new SessionSupervisor(platform, {
        sessionFilter: [windowsSessionId],
        handshakeTimeoutMs: 10_000,
        heartbeatTimeoutMs: 6_000,
        reconcileIntervalMs: 250,
        shutdownGraceMs: 3_000,
        backoffMs: [200, 400],
      });
      try {
        await supervisor.start();
        const restarted = await waitFor(() => supervisor.getSnapshot().workers[0]?.phase === "running", 20_000);
        expect(restarted).toBe(true);
        const replacement = supervisor.getSnapshot().workers[0];
        expect(replacement?.pid).not.toBe(workerPid);
      } finally {
        await supervisor.stop("crash_test_cleanup").catch(() => undefined);
      }
      expect(existsSync(join(stateDir, `worker-${windowsSessionId}.json`))).toBe(false);
    } finally {
      try {
        process.kill(child.pid!);
      } catch {
        /* already gone */
      }
      rmSync(stateDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("refuses a token whose SID does not match the target session", () => {
    const windowsSessionId = currentWindowsSessionId();
    const stateDir = mkdtempSync(join(tmpdir(), "netplus-supervisor-token-"));
    dirs.push(stateDir);
    expect(() =>
      spawnWorkerProcess({
        windowsSessionId,
        expectedUserSid: "S-1-5-21-0-0-0-9999",
        workerScript: WORKER_SCRIPT,
        nodePath: process.execPath,
        environment: { NETPLUS_WORKER_CONTEXT: "{}" },
        workingDirectory: stateDir,
      }),
    ).toThrow(/SID does not match|SYSTEM service|SE_TCB/);
  });

  it("rejects an unknown Windows session without spawning", () => {
    const sid = getCurrentWindowsUserSid();
    expect(() =>
      spawnWorkerProcess({
        windowsSessionId: 999,
        expectedUserSid: sid,
        workerScript: WORKER_SCRIPT,
        nodePath: process.execPath,
        environment: {},
        workingDirectory: tmpdir(),
      }),
    ).toThrow(/SYSTEM service|SE_TCB|TOKEN_UNAVAILABLE/);
  });

  it("detects and removes a stale orphan record on start", async () => {
    if (!existsSync(CONFIG_PATH)) throw new Error(`agent config missing: ${CONFIG_PATH}`);
    const config = await loadConfig(CONFIG_PATH);
    if (!config) throw new Error("cannot load the agent config");
    const stateDir = mkdtempSync(join(tmpdir(), "netplus-supervisor-orphan-"));
    dirs.push(stateDir);
    writeFileSync(
      join(stateDir, "worker-3.json"),
      JSON.stringify({
        windowsSessionId: 3,
        pid: 999_999,
        creationTime: "1",
        startedAt: new Date().toISOString(),
      }),
    );
    const platform = new WindowsSupervisorPlatform({
      config,
      workerScript: WORKER_SCRIPT,
      nodePath: process.execPath,
      stateDir,
      logFile: null,
    });
    const supervisor = new SessionSupervisor(platform, { sessionFilter: [999] });
    await supervisor.start();
    await supervisor.stop("orphan_test");
    expect(existsSync(join(stateDir, "worker-3.json"))).toBe(false);
  }, 60_000);
});
