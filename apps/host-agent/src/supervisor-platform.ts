import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import type { WriteStream } from "node:fs";
import { connect, type Socket } from "node:net";
import { dirname, join } from "node:path";
import {
  decodeWorkerFrame,
  encodeWorkerContext,
  encodeWorkerFrame,
  MAX_WORKER_FRAME_BYTES,
  openWorkerMessagesV3,
  sealWorkerMessageV3,
  type SecureParseState,
  type WorkerContext,
} from "./worker-protocol.js";
import type {
  SupervisorPlatform,
  SupervisorSession,
  WorkerConnection,
  WorkerJobStats,
  WorkerRegistryRecord,
} from "./session-supervisor.js";
import {
  closeJob,
  closeNativeHandle,
  currentUserSid,
  currentWindowsSessionId,
  enumerateWtsSessions,
  processAlive,
  directoryOwnerSid,
  protectDirectoryForSystem,
  queryUserToken,
  readJobStats,
  spawnWorkerProcess,
  terminateJob,
  terminateProcess,
  tokenUserSid,
} from "./wts-session.js";
export interface SupervisorConfig {
  hostId: string;
  server: string;
  controlPublicKeyPem: string;
}

/**
 * Windows implementation of the Session Supervisor platform. Session 0 can
 * enumerate sessions, obtain user tokens and spawn workers; it never imports
 * capture or input code. No token, secret or credential is logged.
 */

export interface WindowsSupervisorPlatformOptions {
  config: SupervisorConfig;
  workerScript: string;
  nodePath: string;
  stateDir: string;
  logFile?: string | null;
  /** Optional worker-side JSON log (diagnostics; no secrets are ever written). */
  workerLogFile?: string | null;
  allowUsers?: string[] | null;
  /** Sensitive worker capabilities; both default false (fail closed). */
  allowCapture?: boolean;
  allowInput?: boolean;
}

class SocketConnection implements WorkerConnection {
  private buffer: Buffer = Buffer.alloc(0);
  private messageHandler: ((message: unknown) => void) | null = null;
  private closeHandler: (() => void) | null = null;
  private closed = false;
  private sendKey: Buffer | null = null;
  private recvKey: Buffer | null = null;
  private outSeq = 0;
  private inState: SecureParseState = { lastSeq: 0 };
  private inboundWindowAt = Date.now();
  private inboundCount = 0;

  constructor(private readonly socket: Socket) {
    socket.on("data", (chunk: Buffer) => {
      if (this.buffer.length + chunk.length > MAX_WORKER_FRAME_BYTES * 4) {
        this.failClosed();
        return;
      }
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drain();
    });
    socket.on("error", () => this.failClosed());
    socket.on("close", () => this.failClosed());
  }

  private drain(): void {
    try {
      while (this.buffer.length > 0) {
        const before = this.buffer.length;
        if (this.recvKey) {
          const { messages, rest } = openWorkerMessagesV3(this.recvKey, this.inState, this.buffer, "w2s", 64);
          this.buffer = rest;
          for (const message of messages) {
            if (!this.acceptInbound()) return;
            this.messageHandler?.(message);
          }
          if (messages.length >= 64) {
            // Yield between batches; the inbound rate cap still closes an
            // actual flood, but one data event cannot monopolise the loop.
            setImmediate(() => this.drain());
            return;
          }
        } else {
          const decoded = decodeWorkerFrame(this.buffer);
          if (!decoded) break;
          this.buffer = decoded.rest;
          if (!this.acceptInbound()) return;
          this.messageHandler?.(decoded.message);
        }
        if (this.buffer.length === before) break;
      }
    } catch {
      this.failClosed();
    }
  }

  /** Switch to authenticated ordered frames after the plain hello-ok. */
  secure(keys: { sendKey: Buffer; recvKey: Buffer }): void {
    if (this.sendKey) return;
    this.sendKey = keys.sendKey;
    this.recvKey = keys.recvKey;
    this.outSeq = 0;
    this.inState = { lastSeq: 0 };
    // A secure frame may already sit in the buffer after hello-ok; the next
    // drain pass (or this call, if it is not re-entrant) handles it.
  }

  send(message: unknown): void {
    if (this.closed) throw new Error("worker connection is closed");
    if (this.sendKey) {
      this.outSeq += 1;
      this.socket.write(sealWorkerMessageV3(this.sendKey, this.outSeq, message, "s2w"));
      return;
    }
    this.socket.write(encodeWorkerFrame(message));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.socket.destroy();
  }

  onMessage(handler: (message: unknown) => void): void {
    this.messageHandler = handler;
  }

  onClose(handler: () => void): void {
    this.closeHandler = handler;
  }

  private acceptInbound(): boolean {
    const now = Date.now();
    if (now - this.inboundWindowAt > 1_000) {
      this.inboundWindowAt = now;
      this.inboundCount = 0;
    }
    this.inboundCount += 1;
    if (this.inboundCount > 500) {
      this.failClosed();
      return false;
    }
    return true;
  }

  private failClosed(): void {
    if (this.closed) return;
    this.closed = true;
    this.socket.destroy();
    this.closeHandler?.();
  }
}

export class WindowsSupervisorPlatform implements SupervisorPlatform {
  private readonly stateDir: string;
  private readonly logFile: string | null;
  private readonly allowUsers: string[] | null;
  private readonly logStream: WriteStream | null;
  private readonly isSystem: boolean;

  constructor(private readonly options: WindowsSupervisorPlatformOptions) {
    this.stateDir = options.stateDir;
    this.logFile = options.logFile ?? null;
    this.allowUsers = options.allowUsers ?? null;
    const currentSid = currentUserSid();
    if (!currentSid) throw new Error("cannot resolve the current user SID");
    this.isSystem = currentSid === "S-1-5-18";
    mkdirSync(this.stateDir, { recursive: true });
    // The state directory feeds a SYSTEM-level orphan kill. A standard user
    // must not be able to create records in it.
    if (this.isSystem) {
      if (existsSync(this.stateDir)) {
        const owner = directoryOwnerSid(this.stateDir);
        if (owner !== "S-1-5-18" && owner !== "S-1-5-32-544") {
          throw new Error(`supervisor state directory is not owned by SYSTEM/Administrators (owner ${owner ?? "unknown"})`);
        }
      }
      protectDirectoryForSystem(this.stateDir);
    }
    if (this.logFile) mkdirSync(dirname(this.logFile), { recursive: true });
    this.logStream = this.logFile ? createWriteStream(this.logFile, { flags: "a" }) : null;
    this.logStream?.on("error", () => {
      /* logging must not kill supervision */
    });
    if (this.logStream) process.once("exit", () => this.logStream?.end());
  }

  enumerateSessions(): SupervisorSession[] {
    const current = this.currentWindowsSessionId();
    return enumerateWtsSessions()
      .filter((session) => session.windowsSessionId > 0 && session.active)
      .filter((session) => {
        if (!this.allowUsers || this.allowUsers.length === 0) return true;
        const label = `${session.domain}\\${session.username}`;
        return this.allowUsers.some((allowed) => allowed.toLowerCase() === label.toLowerCase() || allowed.toLowerCase() === session.username.toLowerCase());
      })
      .map((session) => {
        let userSid: string | null = null;
        if (session.windowsSessionId === current) {
          try {
            userSid = currentUserSid();
          } catch {
            userSid = null;
          }
        } else {
          const token = queryUserToken(session.windowsSessionId);
          if (token) {
            try {
              userSid = tokenUserSid(token);
            } finally {
              closeNativeHandle(token);
            }
          }
        }
        return {
          windowsSessionId: session.windowsSessionId,
          station: session.station,
          username: session.username,
          domain: session.domain,
          userSid,
          active: session.active,
        };
      });
  }

  currentWindowsSessionId(): number {
    return currentWindowsSessionId();
  }

  /**
   * Public named pipe. The worker-side pipe guard creates it with an explicit
   * SDDL (SYSTEM + the session user only), because Node/libuv cannot set a
   * named-pipe DACL from JavaScript.
   */
  createEndpoint(session: SupervisorSession): string {
    if (!session.userSid) throw new Error("session user SID is unavailable");
    return `\\\\.\\pipe\\netplus-worker-${session.windowsSessionId}-${randomBytes(16).toString("hex")}`;
  }

  cleanupEndpoint(): void {
    /* the guard/worker owns the pipe lifetime */
  }

  spawnWorker(input: { session: SupervisorSession; context: WorkerContext }) {
    if (!input.session.userSid) throw new Error("session user SID is unavailable");
    const worker = spawnWorkerProcess({
      windowsSessionId: input.session.windowsSessionId,
      expectedUserSid: input.session.userSid,
      workerScript: this.options.workerScript,
      nodePath: this.options.nodePath,
      environment: {
        NETPLUS_WORKER_CONTEXT: encodeWorkerContext(input.context),
        ...(this.options.workerLogFile ? { NETPLUS_WORKER_LOG_FILE: this.options.workerLogFile } : {}),
      },
      workingDirectory: dirname(this.options.workerScript),
    });
    return {
      pid: worker.pid,
      creationTime: worker.creationTime,
      windowsSessionId: worker.windowsSessionId,
      userSid: worker.userSid,
      tokenSource: worker.tokenSource,
      job: worker.job,
    };
  }

  async connectWorker(pipeName: string, timeoutMs: number): Promise<WorkerConnection> {
    const deadline = Date.now() + timeoutMs;
    let lastError: Error | null = null;
    while (Date.now() < deadline) {
      const socket = await new Promise<Socket | null>((resolve) => {
        const candidate = connect(pipeName);
        const onError = (error: Error) => {
          candidate.destroy();
          lastError = error;
          resolve(null);
        };
        candidate.once("error", onError);
        candidate.once("connect", () => {
          candidate.off("error", onError);
          resolve(candidate);
        });
      });
      if (socket) return new SocketConnection(socket);
      await sleep(150);
    }
    throw lastError ?? new Error("worker pipe connection timed out");
  }

  processAlive(pid: number, creationTime: bigint): boolean {
    return processAlive(pid, creationTime);
  }

  terminateWorker(worker: { pid: number; creationTime: bigint; job: unknown | null }, reason: string): void {
    // The job is the primary control, but a hung/fallback process may not be
    // in it or may survive TerminateJobObject. Always terminate the exact PID
    // (creation-time checked) as well.
    try {
      if (worker.job) terminateJob(worker.job, reason);
    } finally {
      terminateProcess(worker.pid, worker.creationTime);
    }
  }

  closeWorker(worker: { job: unknown | null }): void {
    if (worker.job) closeJob(worker.job);
  }

  jobStats(worker: { job: unknown | null }): WorkerJobStats | null {
    if (!worker.job) return null;
    return readJobStats(worker.job);
  }

  recordWorker(record: WorkerRegistryRecord): void {
    const path = this.recordPath(record.windowsSessionId);
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, JSON.stringify(record), { encoding: "utf8", mode: 0o600 });
    renameSync(temporary, path);
  }

  clearWorkerRecord(windowsSessionId: number): void {
    rmSync(this.recordPath(windowsSessionId), { force: true });
  }

  scanOrphanRecords(): WorkerRegistryRecord[] {
    if (!existsSync(this.stateDir)) return [];
    const records: WorkerRegistryRecord[] = [];
    for (const entry of readdirSync(this.stateDir)) {
      if (!entry.startsWith("worker-") || !entry.endsWith(".json")) continue;
      try {
        const parsed = JSON.parse(readFileSync(join(this.stateDir, entry), "utf8")) as WorkerRegistryRecord;
        if (
          Number.isInteger(parsed.windowsSessionId) &&
          Number.isInteger(parsed.pid) &&
          typeof parsed.creationTime === "string"
        ) {
          records.push(parsed);
        }
      } catch {
        /* corrupt/stale file: leave it for the next pass or manual cleanup */
      }
    }
    return records;
  }

  removeOrphanRecord(record: WorkerRegistryRecord): void {
    rmSync(this.recordPath(record.windowsSessionId), { force: true });
  }

  createContext(input: {
    session: SupervisorSession;
    remoteSessionId: string;
    workerSecret: string;
    challenge: string;
    pipeName: string;
  }): WorkerContext {
    if (!input.session.userSid) throw new Error("session user SID is unavailable");
    const config = this.options.config;
    return {
      version: 1,
      hostId: config.hostId,
      server: config.server,
      controlPublicKeyPem: config.controlPublicKeyPem,
      sessionId: input.remoteSessionId,
      userSid: input.session.userSid,
      allowedPortalUserIds: [],
      pipeName: input.pipeName,
      workerSecret: input.workerSecret,
      challenge: input.challenge,
      isolationRoots: [],
      capabilities: {
        capture: this.options.allowCapture === true,
        input: this.options.allowInput === true,
      },
    };
  }

  now(): number {
    return Date.now();
  }

  monotonicNow(): number {
    // Heartbeats/backoff must not be broken by an NTP step.
    return performance.now();
  }

  log(event: Record<string, unknown>): void {
    const line = JSON.stringify({ ts: new Date().toISOString(), component: "session-supervisor", ...event });
    console.log(line);
    if (this.logFile) {
      try {
        this.logStream?.write(`${line}\n`);
      } catch {
        /* logging must not kill supervision */
      }
    }
  }

  private recordPath(windowsSessionId: number): string {
    return join(this.stateDir, `worker-${windowsSessionId}.json`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Default state directory for a SYSTEM service; the per-user fallback is in the entry. */
export function defaultStateDir(): string {
  const base = process.env.ProgramData ?? "C:\\ProgramData";
  return join(base, "NetPlusHostAgent", "supervisor");
}

/** Diagnostic helper used by `--print-sessions`. */
export function printSessions(): void {
  const current = currentWindowsSessionId();
  const sessions = enumerateWtsSessions().map((session) => {
    let userSid: string | null = null;
    if (session.windowsSessionId === current) {
      try {
        userSid = currentUserSid();
      } catch {
        userSid = null;
      }
    } else {
      const token = queryUserToken(session.windowsSessionId);
      if (token) {
        try {
          userSid = tokenUserSid(token);
        } finally {
          closeNativeHandle(token);
        }
      }
    }
    return { ...session, userSid };
  });
  console.log(JSON.stringify({ current, sessions }, null, 2));
}

