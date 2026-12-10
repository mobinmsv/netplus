import { randomBytes, randomUUID } from "node:crypto";
import {
  decodeWorkerFrames,
  encodeWorkerFrame,
  verifyWorkerHandshake,
  workerHandshakeProof,
  type WorkerContext,
} from "./worker-protocol.js";

/**
 * Session Supervisor state machine.
 *
 * The supervisor runs in Session 0 as LocalSystem. It owns worker lifecycle
 * only: discovery, ownership, spawn, authenticated IPC, heartbeat, crash
 * recovery, resource accounting and shutdown. It never captures a desktop and
 * never injects input. The Windows-specific spawn/token/job work is behind
 * `SupervisorPlatform`, so this file is fully unit-testable on any OS.
 */

export interface SupervisorSession {
  windowsSessionId: number;
  station: string;
  username: string;
  domain: string;
  /** Null when the supervisor cannot resolve a token for that session. */
  userSid: string | null;
  active: boolean;
}

export interface SpawnedWorker {
  pid: number;
  creationTime: bigint;
  windowsSessionId: number;
  userSid: string;
  tokenSource: string;
  job: unknown | null;
}

export interface WorkerConnection {
  send(message: unknown): void;
  close(): void;
  onMessage(handler: (message: unknown) => void): void;
  onClose(handler: () => void): void;
}

export interface WorkerJobStats {
  activeProcesses: number;
  totalProcesses: number;
  totalTerminatedProcesses: number;
  cpuTime100ns: bigint;
  peakJobMemoryBytes: bigint;
  peakProcessMemoryBytes: bigint;
}

export interface WorkerRegistryRecord {
  windowsSessionId: number;
  pid: number;
  creationTime: string;
  startedAt: string;
}

export interface SupervisorPlatform {
  enumerateSessions(): SupervisorSession[];
  currentWindowsSessionId(): number;
  spawnWorker(input: { session: SupervisorSession; context: WorkerContext }): SpawnedWorker;
  connectWorker(pipeName: string, timeoutMs: number): Promise<WorkerConnection>;
  processAlive(pid: number, creationTime: bigint): boolean;
  terminateWorker(worker: SpawnedWorker, reason: string): void;
  closeWorker(worker: SpawnedWorker): void;
  jobStats(worker: SpawnedWorker): WorkerJobStats | null;
  recordWorker(record: WorkerRegistryRecord): void;
  clearWorkerRecord(windowsSessionId: number): void;
  scanOrphanRecords(): WorkerRegistryRecord[];
  removeOrphanRecord(record: WorkerRegistryRecord): void;
  createContext(input: {
    session: SupervisorSession;
    remoteSessionId: string;
    workerSecret: string;
    challenge: string;
    pipeName: string;
  }): WorkerContext;
  now(): number;
  log(event: Record<string, unknown>): void;
}

export interface SupervisorOptions {
  handshakeTimeoutMs: number;
  heartbeatTimeoutMs: number;
  reconcileIntervalMs: number;
  statsIntervalMs: number;
  shutdownGraceMs: number;
  maxConsecutiveFailures: number;
  backoffMs: number[];
  /** Optional allow-list of Windows session ids (tests and single-session hosts). */
  sessionFilter?: number[] | null;
}

export const DEFAULT_SUPERVISOR_OPTIONS: SupervisorOptions = {
  handshakeTimeoutMs: 15_000,
  heartbeatTimeoutMs: 7_000,
  reconcileIntervalMs: 2_000,
  statsIntervalMs: 10_000,
  shutdownGraceMs: 5_000,
  maxConsecutiveFailures: 5,
  backoffMs: [1_000, 2_000, 4_000, 8_000, 16_000, 30_000],
  sessionFilter: null,
};

type WorkerPhase = "starting" | "running" | "stopping" | "backoff" | "failed" | "stopped";

interface HandshakeWaiter {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  settled: boolean;
}

interface WorkerRecord {
  session: SupervisorSession;
  remoteSessionId: string;
  context: WorkerContext;
  worker: SpawnedWorker;
  connection: WorkerConnection | null;
  phase: WorkerPhase;
  startedAt: number;
  readyAt: number | null;
  lastHeartbeatAt: number;
  heartbeatSeq: number;
  failures: number;
  nextAttemptAt: number;
  lastReason: string;
  finalized: boolean;
  handshake: HandshakeWaiter | null;
  stats: WorkerJobStats | null;
}

interface AttemptState {
  failures: number;
  nextAttemptAt: number;
  failed: boolean;
}

export interface SupervisorSnapshot {
  started: boolean;
  stopping: boolean;
  supervisorSessionId: number;
  workers: Array<{
    windowsSessionId: number;
    pid: number;
    phase: WorkerPhase;
    tokenSource: string;
    startedAt: number;
    readyAt: number | null;
    lastHeartbeatAt: number;
    heartbeatSeq: number;
    failures: number;
    lastReason: string;
    stats: WorkerJobStats | null;
  }>;
  attempts: Array<{ windowsSessionId: number; failures: number; nextAttemptAt: number; failed: boolean }>;
}

function safeSend(connection: WorkerConnection | null, message: unknown): void {
  try {
    connection?.send(message);
  } catch {
    /* the close handler owns failure handling */
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function asRecord(message: unknown): Record<string, unknown> | null {
  return message && typeof message === "object" ? (message as Record<string, unknown>) : null;
}

function cleanString(value: unknown, max = 256): string {
  return typeof value === "string" && value.length <= max ? value : "";
}

export class SessionSupervisor {
  private readonly options: SupervisorOptions;
  private readonly workers = new Map<number, WorkerRecord>();
  private readonly attempts = new Map<number, AttemptState>();
  private readonly pending = new Set<number>();
  private reconcileTimer: NodeJS.Timeout | null = null;
  private statsTimer: NodeJS.Timeout | null = null;
  private started = false;
  private stopping = false;
  private reconciling = false;
  private supervisorSessionId = -1;

  constructor(
    private readonly platform: SupervisorPlatform,
    options: Partial<SupervisorOptions> = {},
  ) {
    this.options = { ...DEFAULT_SUPERVISOR_OPTIONS, ...options };
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.stopping = false;
    try {
      this.supervisorSessionId = this.platform.currentWindowsSessionId();
    } catch {
      this.supervisorSessionId = -1;
    }
    this.platform.log({
      event: "supervisor_started",
      windowsSessionId: this.supervisorSessionId,
      platform: process.platform,
      pid: process.pid,
    });
    this.scanOrphans();
    await this.reconcile();
    this.reconcileTimer = setInterval(() => void this.reconcile(), this.options.reconcileIntervalMs);
    this.statsTimer = setInterval(() => this.collectStats(), this.options.statsIntervalMs);
    this.statsTimer.unref();
  }

  async stop(reason = "supervisor_shutdown"): Promise<void> {
    if (!this.started || this.stopping) return;
    this.stopping = true;
    if (this.reconcileTimer) clearInterval(this.reconcileTimer);
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.reconcileTimer = null;
    this.statsTimer = null;
    const records = [...this.workers.values()];
    await Promise.all(records.map((record) => this.stopWorker(record, reason)));
    this.platform.log({ event: "supervisor_stopped", reason });
  }

  /** One reconcile pass, exposed for tests and single-shot operation. */
  async reconcile(): Promise<void> {
    if (this.stopping) return;
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const sessions = this.platform
        .enumerateSessions()
        .filter((session) => session.active && session.windowsSessionId > 0)
        .filter(
          (session) =>
            !this.options.sessionFilter || this.options.sessionFilter.includes(session.windowsSessionId),
        );
      const activeIds = new Set(sessions.map((session) => session.windowsSessionId));
      const now = this.platform.now();

      for (const record of [...this.workers.values()]) {
        if (!activeIds.has(record.session.windowsSessionId)) {
          void this.stopWorker(record, "session_inactive");
          continue;
        }
        if (record.phase === "running" || record.phase === "starting") {
          if (!this.platform.processAlive(record.worker.pid, record.worker.creationTime)) {
            void this.fail(record, "process_exited");
            continue;
          }
          if (record.phase === "running" && now - record.lastHeartbeatAt > this.options.heartbeatTimeoutMs) {
            void this.fail(record, "heartbeat_timeout");
          }
        }
      }

      for (const session of sessions) {
        if (!session.userSid) {
          this.logOnce(`no_sid:${session.windowsSessionId}`, {
            event: "session_skipped",
            windowsSessionId: session.windowsSessionId,
            reason: "user_sid_unavailable",
          });
          continue;
        }
        if (this.workers.has(session.windowsSessionId) || this.pending.has(session.windowsSessionId)) continue;
        const attempt = this.attempts.get(session.windowsSessionId);
        if (attempt?.failed) continue;
        if (attempt && attempt.nextAttemptAt > now) continue;
        this.pending.add(session.windowsSessionId);
        void this.launch(session)
          .catch((error: unknown) => {
            this.platform.log({
              event: "worker_launch_failed",
              windowsSessionId: session.windowsSessionId,
              error: (error as Error).message,
            });
          })
          .finally(() => this.pending.delete(session.windowsSessionId));
      }
    } catch (error) {
      this.platform.log({ event: "reconcile_failed", error: (error as Error).message });
    } finally {
      this.reconciling = false;
    }
  }

  getSnapshot(): SupervisorSnapshot {
    return {
      started: this.started,
      stopping: this.stopping,
      supervisorSessionId: this.supervisorSessionId,
      workers: [...this.workers.values()].map((record) => ({
        windowsSessionId: record.session.windowsSessionId,
        pid: record.worker.pid,
        phase: record.phase,
        tokenSource: record.worker.tokenSource,
        startedAt: record.startedAt,
        readyAt: record.readyAt,
        lastHeartbeatAt: record.lastHeartbeatAt,
        heartbeatSeq: record.heartbeatSeq,
        failures: record.failures,
        lastReason: record.lastReason,
        stats: record.stats,
      })),
      attempts: [...this.attempts.entries()].map(([windowsSessionId, attempt]) => ({
        windowsSessionId,
        failures: attempt.failures,
        nextAttemptAt: attempt.nextAttemptAt,
        failed: attempt.failed,
      })),
    };
  }

  /** Clears a failure cap so an operator (or test) can retry a session. */
  resetSession(windowsSessionId: number): void {
    this.attempts.delete(windowsSessionId);
  }

  private readonly loggedKeys = new Set<string>();
  private logOnce(key: string, event: Record<string, unknown>): void {
    if (this.loggedKeys.has(key)) return;
    this.loggedKeys.add(key);
    this.platform.log(event);
  }

  private scanOrphans(): void {
    let records: WorkerRegistryRecord[] = [];
    try {
      records = this.platform.scanOrphanRecords();
    } catch (error) {
      this.platform.log({ event: "orphan_scan_failed", error: (error as Error).message });
      return;
    }
    for (const record of records) {
      const creationTime = BigInt(record.creationTime || "0");
      const alive = this.platform.processAlive(record.pid, creationTime);
      if (alive) {
        this.platform.log({
          event: "orphan_detected",
          windowsSessionId: record.windowsSessionId,
          pid: record.pid,
        });
        try {
          this.platform.terminateWorker(
            {
              pid: record.pid,
              creationTime,
              windowsSessionId: record.windowsSessionId,
              userSid: "",
              tokenSource: "orphan-scan",
              job: null,
            },
            "orphan",
          );
        } catch (error) {
          this.platform.log({
            event: "orphan_kill_failed",
            windowsSessionId: record.windowsSessionId,
            pid: record.pid,
            error: (error as Error).message,
          });
        }
      }
      try {
        this.platform.removeOrphanRecord(record);
      } catch {
        /* best effort */
      }
    }
  }

  private async launch(session: SupervisorSession): Promise<void> {
    const now = this.platform.now();
    const remoteSessionId = randomUUID();
    const workerSecret = randomBytes(32).toString("hex");
    const challenge = randomBytes(32).toString("hex");
    const pipeName = `\\\\.\\pipe\\netplus-worker-${session.windowsSessionId}-${randomBytes(16).toString("hex")}`;
    let context: WorkerContext;
    try {
      context = this.platform.createContext({ session, remoteSessionId, workerSecret, challenge, pipeName });
    } catch (error) {
      this.scheduleFailure(session.windowsSessionId, "context_failed", (error as Error).message);
      return;
    }

    let worker: SpawnedWorker;
    try {
      worker = this.platform.spawnWorker({ session, context });
    } catch (error) {
      this.scheduleFailure(session.windowsSessionId, "spawn_failed", (error as Error).message);
      return;
    }

    if (worker.windowsSessionId !== session.windowsSessionId) {
      this.platform.log({
        event: "worker_rejected",
        windowsSessionId: session.windowsSessionId,
        pid: worker.pid,
        reason: "wrong_session",
      });
      this.platform.terminateWorker(worker, "wrong_session");
      this.platform.closeWorker(worker);
      this.scheduleFailure(session.windowsSessionId, "wrong_session", "worker started in the wrong Windows session");
      return;
    }

    const priorAttempt = this.attempts.get(session.windowsSessionId);
    const record: WorkerRecord = {
      session,
      remoteSessionId,
      context,
      worker,
      connection: null,
      phase: "starting",
      startedAt: now,
      readyAt: null,
      lastHeartbeatAt: now,
      heartbeatSeq: 0,
      failures: priorAttempt?.failures ?? 0,
      nextAttemptAt: 0,
      lastReason: "",
      finalized: false,
      handshake: null,
      stats: null,
    };
    this.workers.set(session.windowsSessionId, record);
    try {
      this.platform.recordWorker({
        windowsSessionId: session.windowsSessionId,
        pid: worker.pid,
        creationTime: worker.creationTime.toString(),
        startedAt: new Date(now).toISOString(),
      });
    } catch (error) {
      this.platform.log({ event: "worker_record_failed", windowsSessionId: session.windowsSessionId, error: (error as Error).message });
    }
    this.platform.log({
      event: "worker_spawned",
      windowsSessionId: session.windowsSessionId,
      pid: worker.pid,
      tokenSource: worker.tokenSource,
      userSid: worker.userSid,
    });

    let connection: WorkerConnection;
    try {
      connection = await this.platform.connectWorker(pipeName, this.options.handshakeTimeoutMs);
    } catch (error) {
      await this.fail(record, `connect_failed:${(error as Error).message}`);
      return;
    }
    if (record.finalized) {
      try {
        connection.close();
      } catch {
        /* already gone */
      }
      return;
    }
    record.connection = connection;

    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (record.handshake) record.handshake.settled = true;
        reject(new Error("handshake_timeout"));
      }, this.options.handshakeTimeoutMs);
      timer.unref();
      record.handshake = { resolve, reject, timer, settled: false };
    });

    connection.onMessage((message) => this.handleMessage(record, message));
    connection.onClose(() => {
      if (record.finalized) return;
      if (record.phase === "starting") {
        this.rejectHandshake(record, new Error("connection_closed_before_hello"));
      } else {
        void this.fail(record, "connection_closed");
      }
    });

    const proof = workerHandshakeProof({
      secretHex: workerSecret,
      challengeHex: challenge,
      role: "supervisor",
      pid: process.pid,
      windowsSessionId: session.windowsSessionId,
      sessionId: remoteSessionId,
      userSid: worker.userSid,
    });
    safeSend(connection, {
      type: "hello",
      role: "supervisor",
      pid: process.pid,
      windowsSessionId: session.windowsSessionId,
      sessionId: remoteSessionId,
      userSid: worker.userSid,
      challenge,
      proof,
      heartbeatIntervalMs: 2_000,
    });

    try {
      await ready;
    } catch (error) {
      await this.fail(record, (error as Error).message);
      return;
    }
    if (record.finalized) return;
    record.phase = "running";
    record.readyAt = this.platform.now();
    record.lastHeartbeatAt = record.readyAt;
    record.failures = 0;
    this.attempts.delete(session.windowsSessionId);
    this.platform.log({
      event: "worker_ready",
      windowsSessionId: session.windowsSessionId,
      pid: worker.pid,
      setupMs: record.readyAt - record.startedAt,
    });
  }

  private rejectHandshake(record: WorkerRecord, error: Error): void {
    const waiter = record.handshake;
    if (!waiter || waiter.settled) return;
    waiter.settled = true;
    clearTimeout(waiter.timer);
    waiter.reject(error);
  }

  private resolveHandshake(record: WorkerRecord): void {
    const waiter = record.handshake;
    if (!waiter || waiter.settled) return;
    waiter.settled = true;
    clearTimeout(waiter.timer);
    waiter.resolve();
  }

  private handleMessage(record: WorkerRecord, raw: unknown): void {
    const message = asRecord(raw);
    if (!message) return;
    const type = cleanString(message.type, 32);
    if (type === "hello-ok") {
      if (record.phase !== "starting") return;
      const pid = Number(message.pid);
      const sessionId = cleanString(message.sessionId, 80);
      const userSid = cleanString(message.userSid, 256);
      const windowsSessionId = Number(message.windowsSessionId);
      const proof = cleanString(message.proof, 128);
      const valid =
        pid === record.worker.pid &&
        windowsSessionId === record.session.windowsSessionId &&
        sessionId === record.remoteSessionId &&
        userSid.toUpperCase() === record.worker.userSid.toUpperCase() &&
        verifyWorkerHandshake(
          workerHandshakeProof({
            secretHex: record.context.workerSecret,
            challengeHex: record.context.challenge,
            role: "worker",
            pid,
            windowsSessionId,
            sessionId,
            userSid,
          }),
          proof,
        );
      if (!valid) {
        this.platform.log({
          event: "worker_auth_failed",
          windowsSessionId: record.session.windowsSessionId,
          pid: record.worker.pid,
        });
        void this.fail(record, "worker_auth_failed");
        return;
      }
      this.resolveHandshake(record);
      return;
    }
    if (type === "heartbeat") {
      if (record.phase !== "running") return;
      const pid = Number(message.pid);
      const windowsSessionId = Number(message.windowsSessionId);
      const sessionId = cleanString(message.sessionId, 80);
      const userSid = cleanString(message.userSid, 256);
      if (
        pid !== record.worker.pid ||
        windowsSessionId !== record.session.windowsSessionId ||
        sessionId !== record.remoteSessionId ||
        userSid.toUpperCase() !== record.worker.userSid.toUpperCase()
      ) {
        void this.fail(record, "heartbeat_identity_mismatch");
        return;
      }
      record.lastHeartbeatAt = this.platform.now();
      record.heartbeatSeq = Number(message.seq) || record.heartbeatSeq + 1;
      return;
    }
    if (type === "log") {
      // Only a fixed allow-list of fields is re-logged; worker messages are
      // untrusted and must not be able to inject secrets or arbitrary payloads.
      this.platform.log({
        event: "worker_log",
        windowsSessionId: record.session.windowsSessionId,
        pid: record.worker.pid,
        workerEvent: cleanString(message.event, 80),
        level: cleanString(message.level, 16) || "info",
      });
      return;
    }
    if (type === "error") {
      void this.fail(record, `worker_error:${cleanString(message.code, 80) || "unknown"}`);
    }
  }

  private async fail(record: WorkerRecord, reason: string): Promise<void> {
    if (record.finalized) return;
    record.finalized = true;
    record.phase = "backoff";
    record.lastReason = reason;
    record.failures += 1;
    this.rejectHandshake(record, new Error(reason));
    try {
      record.connection?.close();
    } catch {
      /* best effort */
    }
    try {
      this.platform.terminateWorker(record.worker, reason);
    } catch {
      /* best effort */
    }
    try {
      this.platform.closeWorker(record.worker);
    } catch {
      /* best effort */
    }
    try {
      this.platform.clearWorkerRecord(record.session.windowsSessionId);
    } catch {
      /* best effort */
    }
    this.workers.delete(record.session.windowsSessionId);
    this.scheduleFailure(record.session.windowsSessionId, "worker_failed", reason, record.failures);
  }

  private scheduleFailure(
    windowsSessionId: number,
    event: string,
    reason: string,
    explicitFailures?: number,
  ): void {
    const previous = this.attempts.get(windowsSessionId);
    const failures = explicitFailures ?? (previous?.failures ?? 0) + 1;
    const failed = failures >= this.options.maxConsecutiveFailures;
    const backoff = this.options.backoffMs[Math.min(failures - 1, this.options.backoffMs.length - 1)] ?? 30_000;
    const nextAttemptAt = failed ? 0 : this.platform.now() + backoff;
    this.attempts.set(windowsSessionId, { failures, nextAttemptAt, failed });
    this.platform.log({
      event,
      windowsSessionId,
      reason,
      failures,
      failed,
      nextAttemptAt: failed ? null : nextAttemptAt,
    });
  }

  private async stopWorker(record: WorkerRecord, reason: string): Promise<void> {
    if (record.finalized) return;
    record.finalized = true;
    record.phase = "stopping";
    safeSend(record.connection, { type: "shutdown", reason });
    const deadline = this.platform.now() + this.options.shutdownGraceMs;
    while (this.platform.now() < deadline) {
      if (!this.platform.processAlive(record.worker.pid, record.worker.creationTime)) break;
      await sleep(Math.min(200, Math.max(0, deadline - this.platform.now())));
    }
    try {
      record.connection?.close();
    } catch {
      /* best effort */
    }
    this.platform.terminateWorker(record.worker, reason);
    this.platform.closeWorker(record.worker);
    this.platform.clearWorkerRecord(record.session.windowsSessionId);
    this.workers.delete(record.session.windowsSessionId);
    // A clean stop (session inactive/logoff/supervisor shutdown) is not a
    // failure; clear the backoff state so a returning session starts at once.
    this.attempts.delete(record.session.windowsSessionId);
    this.platform.log({
      event: "worker_stopped",
      windowsSessionId: record.session.windowsSessionId,
      pid: record.worker.pid,
      reason,
      uptimeMs: this.platform.now() - record.startedAt,
    });
  }

  private collectStats(): void {
    for (const record of this.workers.values()) {
      if (record.phase !== "running") continue;
      try {
        const stats = this.platform.jobStats(record.worker);
        record.stats = stats;
        if (stats) {
          this.platform.log({
            event: "worker_stats",
            windowsSessionId: record.session.windowsSessionId,
            pid: record.worker.pid,
            activeProcesses: stats.activeProcesses,
            totalProcesses: stats.totalProcesses,
            cpuSeconds: Number(stats.cpuTime100ns / 10_000_000n),
            peakJobMemoryMb: Math.round(Number(stats.peakJobMemoryBytes / 1_048_576n)),
            peakProcessMemoryMb: Math.round(Number(stats.peakProcessMemoryBytes / 1_048_576n)),
          });
        }
      } catch (error) {
        this.platform.log({
          event: "worker_stats_failed",
          windowsSessionId: record.session.windowsSessionId,
          pid: record.worker.pid,
          error: (error as Error).message,
        });
      }
    }
  }
}

/** Re-exported so the transport adapter and tests share one framing path. */
export { decodeWorkerFrames, encodeWorkerFrame };
