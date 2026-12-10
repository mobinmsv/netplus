import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SessionSupervisor,
  type SupervisorPlatform,
  type SupervisorSession,
  type WorkerConnection,
  type WorkerJobStats,
  type WorkerRegistryRecord,
} from "../../apps/host-agent/src/session-supervisor.js";
import {
  generateConnectionNonce,
  supervisorHelloProofV3,
  verifyWorkerHandshake,
  workerHandshakeProofV3,
  type WorkerContext,
} from "../../apps/host-agent/src/worker-protocol.js";

const USER_SID = "S-1-5-21-100-200-300-1001";

class FakeConnection implements WorkerConnection {
  sent: Array<Record<string, unknown>> = [];
  closed = false;
  private messageHandler: ((message: unknown) => void) | null = null;
  private closeHandler: (() => void) | null = null;

  constructor(
    private readonly platform: FakePlatform,
    private readonly windowsSessionId: number,
  ) {}

  send(message: unknown): void {
    const record = message as Record<string, unknown>;
    this.sent.push(record);
    if (record.type === "shutdown") {
      const worker = [...this.platform.workers.values()]
        .filter((entry) => entry.windowsSessionId === this.windowsSessionId)
        .at(-1);
      if (worker) worker.alive = false;
      this.closeHandler?.();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeHandler?.();
  }

  onMessage(handler: (message: unknown) => void): void {
    this.messageHandler = handler;
  }

  onClose(handler: () => void): void {
    this.closeHandler = handler;
  }

  emit(message: unknown): void {
    this.messageHandler?.(message);
  }
}

interface FakeWorker {
  pid: number;
  creationTime: bigint;
  windowsSessionId: number;
  userSid: string;
  tokenSource: string;
  job: unknown;
  alive: boolean;
  terminated: boolean;
}

class FakePlatform implements SupervisorPlatform {
  sessions: SupervisorSession[] = [];
  workers = new Map<number, FakeWorker>();
  connections = new Map<number, FakeConnection>();
  contexts = new Map<number, WorkerContext>();
  registry = new Map<number, WorkerRegistryRecord>();
  orphanRecords: WorkerRegistryRecord[] = [];
  logs: Array<Record<string, unknown>> = [];
  nextPid = 5000;
  spawns = 0;
  terminations = 0;
  closes = 0;
  failNextConnect = false;
  failNextSpawn = false;
  stats: WorkerJobStats = {
    activeProcesses: 1,
    totalProcesses: 2,
    totalTerminatedProcesses: 0,
    cpuTime100ns: 12_000_000n,
    peakJobMemoryBytes: 64n * 1_048_576n,
    peakProcessMemoryBytes: 48n * 1_048_576n,
  };

  constructor(session: SupervisorSession) {
    this.sessions = [session];
  }

  enumerateSessions(): SupervisorSession[] {
    return this.sessions;
  }

  currentWindowsSessionId(): number {
    return 2;
  }

  createEndpoint(session: SupervisorSession): string {
    return `C:\fake\np-${session.windowsSessionId}-0123456789abcdef.sock`;
  }

  cleanupEndpoint(): void {
    /* no-op */
  }

  spawnWorker(input: { session: SupervisorSession; context: WorkerContext }) {
    if (this.failNextSpawn) {
      this.failNextSpawn = false;
      throw new Error("spawn_failed_for_test");
    }
    this.spawns += 1;
    const pid = this.nextPid++;
    const worker: FakeWorker = {
      pid,
      creationTime: BigInt(pid),
      windowsSessionId: input.session.windowsSessionId,
      userSid: input.session.userSid ?? USER_SID,
      tokenSource: "fake",
      job: { id: pid },
      alive: true,
      terminated: false,
    };
    this.workers.set(pid, worker);
    this.contexts.set(input.session.windowsSessionId, input.context);
    return {
      pid,
      creationTime: worker.creationTime,
      windowsSessionId: worker.windowsSessionId,
      userSid: worker.userSid,
      tokenSource: worker.tokenSource,
      job: worker.job,
    };
  }

  async connectWorker(): Promise<WorkerConnection> {
    if (this.failNextConnect) {
      this.failNextConnect = false;
      throw new Error("connect_failed_for_test");
    }
    const session = [...this.contexts.entries()].at(-1);
    if (!session) throw new Error("no worker to connect");
    const connection = new FakeConnection(this, session[0]);
    this.connections.set(session[0], connection);
    return connection;
  }

  processAlive(pid: number): boolean {
    return this.workers.get(pid)?.alive ?? false;
  }

  terminateWorker(worker: { pid: number }): void {
    const record = this.workers.get(worker.pid);
    if (record && !record.terminated) {
      record.terminated = true;
      record.alive = false;
      this.terminations += 1;
    }
  }

  closeWorker(): void {
    this.closes += 1;
  }

  jobStats(): WorkerJobStats | null {
    return this.stats;
  }

  recordWorker(record: WorkerRegistryRecord): void {
    this.registry.set(record.windowsSessionId, record);
  }

  clearWorkerRecord(windowsSessionId: number): void {
    this.registry.delete(windowsSessionId);
  }

  scanOrphanRecords(): WorkerRegistryRecord[] {
    return [...this.orphanRecords];
  }

  removeOrphanRecord(record: WorkerRegistryRecord): void {
    this.orphanRecords = this.orphanRecords.filter((entry) => entry.windowsSessionId !== record.windowsSessionId);
  }

  createContext(input: {
    session: SupervisorSession;
    remoteSessionId: string;
    workerSecret: string;
    challenge: string;
    pipeName: string;
  }): WorkerContext {
    return {
      version: 1,
      hostId: "00000000-0000-4000-8000-000000000001",
      server: "https://control.example.test",
      controlPublicKeyPem: "-----BEGIN PUBLIC KEY-----\nZmFrZQ==\n-----END PUBLIC KEY-----",
      sessionId: input.remoteSessionId,
      userSid: input.session.userSid ?? USER_SID,
      allowedPortalUserIds: [],
      pipeName: input.pipeName,
      workerSecret: input.workerSecret,
      challenge: input.challenge,
      isolationRoots: [],
    };
  }

  log(event: Record<string, unknown>): void {
    this.logs.push(event);
  }

  now(): number {
    return Date.now();
  }

  find(event: string): Array<Record<string, unknown>> {
    return this.logs.filter((entry) => entry.event === event);
  }
}

function session(overrides: Partial<SupervisorSession> = {}): SupervisorSession {
  return {
    windowsSessionId: 2,
    station: "Console",
    username: "alice",
    domain: "LAB",
    userSid: USER_SID,
    active: true,
    ...overrides,
  };
}

function hello(platform: FakePlatform, windowsSessionId = 2): void {
  const context = platform.contexts.get(windowsSessionId);
  const connection = platform.connections.get(windowsSessionId);
  const worker = [...platform.workers.values()].filter((entry) => entry.windowsSessionId === windowsSessionId).at(-1);
  if (!context || !connection || !worker) throw new Error("worker not spawned");
  const helloMessage = connection.sent.find((message) => message.type === "hello");
  const supervisorNonce = String(helloMessage?.nonce ?? "");
  const workerNonce = generateConnectionNonce();
  const proof = workerHandshakeProofV3({
    secretHex: context.workerSecret,
    challengeHex: context.challenge,
    role: "worker",
    peerRole: "supervisor",
    pid: worker.pid,
    windowsSessionId,
    sessionId: context.sessionId,
    userSid: context.userSid,
    supervisorNonceHex: supervisorNonce,
    workerNonceHex: workerNonce,
  });
  connection.emit({
    type: "hello-ok",
    ipcVersion: 3,
    pid: worker.pid,
    windowsSessionId,
    sessionId: context.sessionId,
    userSid: context.userSid,
    nonce: workerNonce,
    proof,
  });
}

function heartbeat(platform: FakePlatform, windowsSessionId = 2, seq = 1): void {
  const context = platform.contexts.get(windowsSessionId);
  const connection = platform.connections.get(windowsSessionId);
  const worker = [...platform.workers.values()].filter((entry) => entry.windowsSessionId === windowsSessionId).at(-1);
  if (!context || !connection || !worker) throw new Error("worker not spawned");
  connection.emit({
    type: "heartbeat",
    seq,
    ts: Date.now(),
    pid: worker.pid,
    windowsSessionId,
    sessionId: context.sessionId,
    userSid: context.userSid,
  });
}

const options = {
  handshakeTimeoutMs: 500,
  heartbeatTimeoutMs: 600,
  reconcileIntervalMs: 100,
  statsIntervalMs: 1_000,
  shutdownGraceMs: 200,
  maxConsecutiveFailures: 3,
  backoffMs: [100, 200, 400],
  sessionFilter: null,
};

async function tick(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

describe("SessionSupervisor", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("spawns one worker per active session, authenticates it and does not duplicate", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    expect(platform.spawns).toBe(1);
    expect(platform.find("worker_spawned")).toHaveLength(1);

    const context = platform.contexts.get(2)!;
    const sentHello = platform.connections.get(2)!.sent.find((message) => message.type === "hello")!;
    expect(sentHello.ipcVersion).toBe(3);
    expect(String(sentHello.nonce)).toMatch(/^[0-9a-f]{64}$/);
    expect(
      verifyWorkerHandshake(
        supervisorHelloProofV3({
          secretHex: context.workerSecret,
          challengeHex: context.challenge,
          nonceHex: String(sentHello.nonce),
          pid: Number(sentHello.pid),
          windowsSessionId: 2,
          sessionId: context.sessionId,
          userSid: context.userSid,
        }),
        String(sentHello.proof ?? ""),
      ),
    ).toBe(true);

    hello(platform);
    await tick(1);
    const snapshot = supervisor.getSnapshot();
    expect(snapshot.workers[0]?.phase).toBe("running");
    expect(snapshot.workers[0]?.pid).toBe(5000);

    await supervisor.reconcile();
    expect(platform.spawns).toBe(1);
    await supervisor.stop();
  });

  it("accepts exactly one spawn when reconciles overlap", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await Promise.all([supervisor.reconcile(), supervisor.reconcile(), supervisor.reconcile()]);
    await tick(1);
    expect(platform.spawns).toBe(1);
    await supervisor.stop();
  });

  it("restarts after a heartbeat timeout once the backoff expires", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    hello(platform);
    await tick(1);
    expect(supervisor.getSnapshot().workers[0]?.phase).toBe("running");

    await tick(700);
    expect(platform.terminations).toBe(1);
    expect(supervisor.getSnapshot().workers).toHaveLength(0);
    expect(platform.find("worker_failed")[0]?.reason).toBe("heartbeat_timeout");

    await tick(300);
    expect(platform.spawns).toBe(2);
    await supervisor.stop();
  });

  it("restarts after a process exit and eventually stops at the failure cap", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    for (let attempt = 0; attempt < 3; attempt++) {
      const worker = [...platform.workers.values()].at(-1);
      if (worker) worker.alive = false;
      await tick(150);
      await tick(500);
      if (attempt < 2) expect(platform.spawns).toBe(attempt + 2);
    }
    const attempt = supervisor.getSnapshot().attempts[0];
    expect(attempt?.failed).toBe(true);
    expect(platform.find("worker_failed").length).toBeGreaterThanOrEqual(3);
    const spawns = platform.spawns;
    await tick(2_000);
    expect(platform.spawns).toBe(spawns);
    await supervisor.stop();
  });

  it("rejects a forged hello-ok and terminates the worker", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    const context = platform.contexts.get(2)!;
    const connection = platform.connections.get(2)!;
    const worker = [...platform.workers.values()][0]!;
    connection.emit({
      type: "hello-ok",
      ipcVersion: 3,
      pid: worker.pid,
      windowsSessionId: 2,
      sessionId: context.sessionId,
      userSid: context.userSid,
      nonce: generateConnectionNonce(),
      proof: "f".repeat(64),
    });
    await tick(1);
    expect(supervisor.getSnapshot().workers).toHaveLength(0);
    expect(platform.terminations).toBe(1);
    expect(platform.find("worker_auth_failed")).toHaveLength(1);
    await supervisor.stop();
  });

  it("rejects a v2 hello-ok even with a structurally valid proof", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    const context = platform.contexts.get(2)!;
    const connection = platform.connections.get(2)!;
    const worker = [...platform.workers.values()][0]!;
    const supervisorNonce = String(connection.sent.find((message) => message.type === "hello")!.nonce);
    const workerNonce = generateConnectionNonce();
    connection.emit({
      type: "hello-ok",
      ipcVersion: 2,
      pid: worker.pid,
      windowsSessionId: 2,
      sessionId: context.sessionId,
      userSid: context.userSid,
      nonce: workerNonce,
      proof: workerHandshakeProofV3({
        secretHex: context.workerSecret,
        challengeHex: context.challenge,
        role: "worker",
        peerRole: "supervisor",
        pid: worker.pid,
        windowsSessionId: 2,
        sessionId: context.sessionId,
        userSid: context.userSid,
        supervisorNonceHex: supervisorNonce,
        workerNonceHex: workerNonce,
      }),
    });
    await tick(1);
    expect(supervisor.getSnapshot().workers).toHaveLength(0);
    expect(platform.terminations).toBe(1);
    expect(platform.find("worker_auth_failed")).toHaveLength(1);
    await supervisor.stop();
  });

  it("rejects a hello-ok bound to the wrong worker nonce", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    const context = platform.contexts.get(2)!;
    const connection = platform.connections.get(2)!;
    const worker = [...platform.workers.values()][0]!;
    const supervisorNonce = String(connection.sent.find((message) => message.type === "hello")!.nonce);
    connection.emit({
      type: "hello-ok",
      ipcVersion: 3,
      pid: worker.pid,
      windowsSessionId: 2,
      sessionId: context.sessionId,
      userSid: context.userSid,
      nonce: generateConnectionNonce(),
      proof: workerHandshakeProofV3({
        secretHex: context.workerSecret,
        challengeHex: context.challenge,
        role: "worker",
        peerRole: "supervisor",
        pid: worker.pid,
        windowsSessionId: 2,
        sessionId: context.sessionId,
        userSid: context.userSid,
        supervisorNonceHex: supervisorNonce,
        workerNonceHex: generateConnectionNonce(),
      }),
    });
    await tick(1);
    expect(supervisor.getSnapshot().workers).toHaveLength(0);
    expect(platform.terminations).toBe(1);
    expect(platform.find("worker_auth_failed")).toHaveLength(1);
    await supervisor.stop();
  });

  it("ignores a replayed hello-ok after the worker is running", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    hello(platform);
    await tick(1);
    expect(supervisor.getSnapshot().workers[0]?.phase).toBe("running");

    hello(platform);
    await tick(1);
    expect(platform.terminations).toBe(0);
    expect(supervisor.getSnapshot().workers[0]?.phase).toBe("running");
    await supervisor.stop();
  });

  it("kills a worker whose heartbeat claims another session", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    hello(platform);
    await tick(1);
    const context = platform.contexts.get(2)!;
    const connection = platform.connections.get(2)!;
    const worker = [...platform.workers.values()][0]!;
    connection.emit({
      type: "heartbeat",
      pid: worker.pid,
      windowsSessionId: 3,
      sessionId: context.sessionId,
      userSid: context.userSid,
    });
    await tick(1);
    expect(platform.terminations).toBe(1);
    expect(platform.find("worker_failed")[0]?.reason).toBe("heartbeat_identity_mismatch");
    await supervisor.stop();
  });

  it("stops without restart when the session disappears", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    hello(platform);
    await tick(1);
    platform.sessions = [];
    await supervisor.reconcile();
    await tick(300);
    expect(platform.terminations).toBe(1);
    expect(platform.spawns).toBe(1);
    expect(supervisor.getSnapshot().workers).toHaveLength(0);
    await supervisor.stop();
  });

  it("skips session 0 and sessions without a resolvable SID", async () => {
    const platform = new FakePlatform(session({ windowsSessionId: 2, userSid: null }));
    platform.sessions.push(session({ windowsSessionId: 0, station: "Services", userSid: "S-1-5-18" }));
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    expect(platform.spawns).toBe(0);
    expect(platform.find("session_skipped")).toHaveLength(1);
    await supervisor.stop();
  });

  it("honours the session filter", async () => {
    const platform = new FakePlatform(session());
    platform.sessions.push(session({ windowsSessionId: 3, station: "RDP-Tcp#1", username: "bob" }));
    const supervisor = new SessionSupervisor(platform, { ...options, sessionFilter: [3] });
    await supervisor.start();
    await tick(1);
    expect(platform.spawns).toBe(1);
    expect(platform.contexts.has(3)).toBe(true);
    expect(platform.contexts.has(2)).toBe(false);
    await supervisor.stop();
  });

  it("sends shutdown and terminates the worker on stop", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    hello(platform);
    await tick(1);
    const connection = platform.connections.get(2)!;
    const stopping = supervisor.stop("test_shutdown");
    await tick(400);
    await stopping;
    expect(connection.sent.some((message) => message.type === "shutdown")).toBe(true);
    expect(platform.terminations).toBe(1);
    expect(supervisor.getSnapshot().workers).toHaveLength(0);
    expect(platform.find("worker_stopped")).toHaveLength(1);
  });

  it("kills an alive orphan from a previous supervisor and removes stale records", async () => {
    const platform = new FakePlatform(session());
    platform.workers.set(777, {
      pid: 777,
      creationTime: 777n,
      windowsSessionId: 2,
      userSid: USER_SID,
      tokenSource: "fake",
      job: null,
      alive: true,
      terminated: false,
    });
    platform.orphanRecords = [
      { windowsSessionId: 2, pid: 777, creationTime: "777", startedAt: new Date().toISOString() },
      { windowsSessionId: 3, pid: 999, creationTime: "999", startedAt: new Date().toISOString() },
    ];
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    expect(platform.terminations).toBe(1);
    expect(platform.find("orphan_detected")).toHaveLength(1);
    expect(platform.orphanRecords).toHaveLength(0);
    await supervisor.stop();
  });

  it("records resource accounting for running workers", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, { ...options, heartbeatTimeoutMs: 5_000 });
    await supervisor.start();
    await tick(1);
    hello(platform);
    await tick(1);
    await tick(1_100);
    const stats = platform.find("worker_stats");
    expect(stats).toHaveLength(1);
    expect(stats[0]?.activeProcesses).toBe(1);
    expect(stats[0]?.peakJobMemoryMb).toBe(64);
    await supervisor.stop();
  });

  it("retries after a spawn failure and counts the attempt", async () => {
    const platform = new FakePlatform(session());
    platform.failNextSpawn = true;
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    expect(platform.spawns).toBe(0);
    expect(platform.find("spawn_failed")).toHaveLength(1);
    await tick(150);
    expect(platform.spawns).toBe(1);
    await supervisor.stop();
  });

  it("correlates concurrent worker requests by id", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    hello(platform);
    await tick(1);
    const connection = platform.connections.get(2)!;
    const first = supervisor.requestWorker(2, "identity", {}, 1_000);
    const second = supervisor.requestWorker(2, "windows", { limit: 8 }, 1_000);
    const requests = connection.sent.filter((message) => message.type === "request");
    expect(requests).toHaveLength(2);
    const identityRequest = requests.find((message) => message.op === "identity")!;
    const windowsRequest = requests.find((message) => message.op === "windows")!;
    expect(identityRequest.id).not.toBe(windowsRequest.id);
    optimistic: {
      connection.emit({ type: "response", id: windowsRequest.id, ok: true, result: { windows: 2 } });
      connection.emit({ type: "response", id: identityRequest.id, ok: true, result: { sid: "S-1-5-21-x" } });
    }
    await expect(first).resolves.toEqual({ sid: "S-1-5-21-x" });
    await expect(second).resolves.toEqual({ windows: 2 });
    await supervisor.stop();
  });

  it("times out an unanswered request and sends a cancel", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    hello(platform);
    await tick(1);
    const connection = platform.connections.get(2)!;
    const pending = supervisor.requestWorker(2, "status", {}, 100);
    const failure = pending.catch((error: Error) => error);
    const request = connection.sent.find((message) => message.type === "request")!;
    await tick(150);
    const error = await failure;
    expect((error as Error).message).toBe("request_timeout");
    expect(connection.sent.some((message) => message.type === "cancel" && message.id === request.id)).toBe(true);
    await supervisor.stop();
  });

  it("cancels an in-flight request locally", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    hello(platform);
    await tick(1);
    const connection = platform.connections.get(2)!;
    const pending = supervisor.requestWorker(2, "capture", {}, 5_000);
    const failure = pending.catch((error: Error) => error);
    const request = connection.sent.find((message) => message.type === "request")!;
    expect(supervisor.cancelWorkerRequest(2, String(request.id))).toBe(true);
    expect((await failure as Error).message).toBe("request_cancelled");
    expect(connection.sent.some((message) => message.type === "cancel" && message.id === request.id)).toBe(true);
    await supervisor.stop();
  });

  it("accepts a worker status and logs only bounded fields", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    hello(platform);
    await tick(1);
    const connection = platform.connections.get(2)!;
    const worker = [...platform.workers.values()][0]!;
    connection.emit({
      type: "status",
      identity: {
        pid: worker.pid,
        windowsSessionId: 2,
        userSid: USER_SID,
        station: "WinSta0",
        desktop: "Default",
        handleCount: 120,
      },
      windows: [{ title: "secret title" }, { title: "another" }],
      windowsTruncated: false,
      processes: { sameSession: 42 },
      clipboard: { textAvailable: true },
      capture: { width: 400, height: 225, bytes: 9000, source: "desktop" },
    });
    await tick(1);
    const entry = platform.find("worker_status")[0];
    expect(entry).toBeTruthy();
    expect(entry?.windows).toBe(2);
    expect(entry?.station).toBe("WinSta0");
    expect(entry?.desktop).toBe("Default");
    expect(entry?.sameSessionProcesses).toBe(42);
    expect(entry?.clipboardTextAvailable).toBe(true);
    expect(entry?.captureWidth).toBe(400);
    expect(JSON.stringify(entry)).not.toContain("secret title");
    expect(worker.alive).toBe(true);
    await supervisor.stop();
  });

  it("kills a worker whose status identity does not match", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    hello(platform);
    await tick(1);
    const connection = platform.connections.get(2)!;
    connection.emit({
      type: "status",
      identity: { pid: 999999, windowsSessionId: 2 },
    });
    await tick(1);
    expect(platform.terminations).toBe(1);
    expect(platform.find("worker_failed")[0]?.reason).toBe("status_identity_mismatch");
    await supervisor.stop();
  });

  it("ignores application messages before authentication", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    const connection = platform.connections.get(2)!;
    connection.emit({ type: "log", event: "forged", level: "error" });
    connection.emit({ type: "status", identity: { pid: 1, windowsSessionId: 2 } });
    await tick(1);
    expect(platform.find("worker_log")).toHaveLength(0);
    expect(platform.find("worker_status")).toHaveLength(0);
    expect(platform.terminations).toBe(0);
    await supervisor.stop();
  });

  it("stops a starting worker without waiting for the shutdown grace", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, { ...options, shutdownGraceMs: 30_000 });
    await supervisor.start();
    await tick(1);
    // No hello-ok: the worker is still starting.
    const stopping = supervisor.stop("test");
    await tick(1);
    await stopping;
    expect(platform.terminations).toBe(1);
    expect(platform.find("worker_stopped")).toHaveLength(1);
  });

  it("re-probes after the time-bounded failure circuit breaker", async () => {
    const platform = new FakePlatform(session());
    const supervisor = new SessionSupervisor(platform, {
      ...options,
      maxConsecutiveFailures: 2,
      failureResetMs: 500,
      backoffMs: [10],
    });
    await supervisor.start();
    await tick(1);
    for (let attempt = 0; attempt < 2; attempt++) {
      const worker = [...platform.workers.values()].at(-1);
      if (worker) worker.alive = false;
      await tick(150);
      await tick(100);
    }
    expect(supervisor.getSnapshot().attempts[0]?.failed).toBe(true);
    const spawns = platform.spawns;
    await tick(600);
    expect(platform.spawns).toBe(spawns + 1);
    await supervisor.stop();
  });

  it("does not crash on a poisoned orphan record and removes it", async () => {
    const platform = new FakePlatform(session());
    platform.orphanRecords = [
      { windowsSessionId: 2, pid: 1234, creationTime: "not-a-number", startedAt: new Date().toISOString() },
    ];
    const supervisor = new SessionSupervisor(platform, options);
    await supervisor.start();
    await tick(1);
    expect(platform.find("orphan_record_invalid")).toHaveLength(1);
    expect(platform.orphanRecords).toHaveLength(0);
    await supervisor.stop();
  });
});

describe("supervisor import guard", () => {
  it("never imports capture/input/agent modules into the Session-0 supervisor", () => {
    const files = [
      "session-supervisor.ts",
      "wts-session.ts",
      "supervisor-platform.ts",
      "supervisor.ts",
    ];
    for (const file of files) {
      const source = readFileSync(join(process.cwd(), "apps", "host-agent", "src", file), "utf8");
      const imports = [...source.matchAll(/from\s+"(\.\/[^"]+)"/g)].map((match) => match[1]);
      for (const specifier of imports) {
        expect(specifier, `${file} must not import ${specifier}`).not.toMatch(
          /^\.\/(capture|win32|agent|isolation|appcontainer|isolation-policy|worker-diagnostics)\.js$/,
        );
      }
    }
  });
});
