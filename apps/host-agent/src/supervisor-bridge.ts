import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { dirname, resolve } from "node:path";
import type { WorkerSessionInfo } from "./session-supervisor.js";

/**
 * Loopback bridge between the interactive host agent and the LocalSystem
 * session supervisor. The supervisor owns the worker pipes and WTS tokens; the
 * agent asks for a ready worker bound to the linked Windows SID and forwards
 * per-session frame/input requests. The 256-bit token file is ACL-restricted
 * to SYSTEM + the configured agent user SID.
 */

const TOKEN = /^[0-9a-f]{64}$/i;
const SID = /^S-1-\d+(-\d+)*$/i;
const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const ALLOWED_WORKER_OPS = new Set(["identity", "frame", "input", "window"]);

export interface SupervisorBridgeTarget {
  getWorkerSessions(): WorkerSessionInfo[];
  waitForWorkerBySid(userSid: string, timeoutMs?: number): Promise<WorkerSessionInfo>;
  requestWorker(
    windowsSessionId: number,
    op: string,
    args?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<unknown>;
}

export interface SupervisorBridgeOptions {
  supervisor: SupervisorBridgeTarget;
  hostId: string;
  file: string;
  /** Windows SID of the only interactive user allowed to read the token file. */
  ownerSid?: string | null;
  log?: (event: Record<string, unknown>) => void;
}

export interface SupervisorBridgeServer {
  port: number;
  file: string;
  close(): Promise<void>;
}

export class SupervisorBridgeError extends Error {
  constructor(
    readonly code: string,
    message = code,
  ) {
    super(message);
    this.name = "SupervisorBridgeError";
  }
}

function bridgeErrorCode(error: unknown): string {
  if (error instanceof SupervisorBridgeError) return error.code;
  const message = error instanceof Error ? error.message : "";
  return /^[a-z0-9_.:-]{1,80}$/i.test(message) ? message : "bridge_error";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validTimeout(value: unknown, fallback: number, max: number): number {
  const number = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.max(100, Math.min(max, number));
}

function publicWorker(worker: WorkerSessionInfo): WorkerSessionInfo {
  return {
    windowsSessionId: worker.windowsSessionId,
    userSid: worker.userSid,
    username: worker.username,
    domain: worker.domain,
    pid: worker.pid,
    phase: worker.phase,
    tokenSource: worker.tokenSource,
    readyAt: worker.readyAt,
  };
}

/**
 * Start the supervisor-owned loopback service. Only 127.0.0.1 is bound and on
 * Windows the token file is unreadable by other local users.
 */
export async function startSupervisorBridge(options: SupervisorBridgeOptions): Promise<SupervisorBridgeServer> {
  if (!/^[0-9a-f-]{36}$/i.test(options.hostId)) throw new Error("invalid_host_id");
  const ownerSid = (options.ownerSid ?? "").trim();
  if (process.platform === "win32" && !SID.test(ownerSid)) {
    throw new Error("bridge_owner_sid_required");
  }
  const token = randomBytes(32).toString("hex");
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    handleBridgeConnection(socket, token, options.supervisor);
  });
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const port = (server.address() as AddressInfo).port;
  const file = resolve(options.file);
  mkdirSync(dirname(file), { recursive: true });
  // Create an empty file first so the ACL is restrictive before the token is
  // written; another local user must never be able to race the token.
  writeFileSync(file, "", { encoding: "utf8", mode: 0o600 });
  if (process.platform === "win32") {
    const acl = spawnSync(
      "icacls.exe",
      [file, "/inheritance:r", "/grant:r", "*S-1-5-18:F", `*${ownerSid}:F`],
      { encoding: "utf8", windowsHide: true },
    );
    if (acl.status !== 0) {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      rmSync(file, { force: true });
      throw new Error("bridge_acl_failed");
    }
  }
  const metadata = {
    version: 1,
    hostId: options.hostId,
    pid: process.pid,
    port,
    token,
    startedAt: new Date().toISOString(),
  };
  writeFileSync(file, JSON.stringify(metadata), { encoding: "utf8", mode: 0o600 });
  options.log?.({ event: "supervisor_bridge_started", port, file, pid: process.pid });
  let closed = false;
  return {
    port,
    file,
    async close() {
      if (closed) return;
      closed = true;
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      rmSync(file, { force: true });
      options.log?.({ event: "supervisor_bridge_stopped" });
    },
  };
}

function handleBridgeConnection(socket: Socket, expectedToken: string, supervisor: SupervisorBridgeTarget): void {
  let buffer = "";
  let handled = false;
  socket.setTimeout(65_000, () => {
    if (!handled) socket.destroy();
  });
  socket.on("error", () => {
    /* client went away */
  });
  socket.on("data", (chunk) => {
    if (handled) return;
    buffer += chunk.toString("utf8");
    if (Buffer.byteLength(buffer, "utf8") > MAX_REQUEST_BYTES) {
      handled = true;
      socket.destroy();
      return;
    }
    const newline = buffer.indexOf("\n");
    if (newline < 0) return;
    handled = true;
    void answerBridgeRequest(buffer.slice(0, newline), expectedToken, supervisor)
      .then((response) => {
        if (!socket.destroyed) socket.end(`${JSON.stringify(response)}\n`);
      })
      .catch(() => {
        if (!socket.destroyed) socket.destroy();
      });
  });
}

async function answerBridgeRequest(
  line: string,
  expectedToken: string,
  supervisor: SupervisorBridgeTarget,
): Promise<Record<string, unknown>> {
  let message: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(line);
    if (!isPlainObject(parsed)) return { ok: false, error: { code: "invalid_request" } };
    message = parsed;
  } catch {
    return { ok: false, error: { code: "invalid_json" } };
  }
  const id = typeof message.id === "string" && message.id.length <= 64 ? message.id : "";
  const reply = (result: Record<string, unknown>) => ({ id, ...result });
  const supplied = typeof message.token === "string" ? message.token : "";
  if (
    supplied.length !== expectedToken.length ||
    !timingSafeEqual(Buffer.from(supplied, "utf8"), Buffer.from(expectedToken, "utf8"))
  ) {
    return reply({ ok: false, error: { code: "unauthorized" } });
  }
  const op = String(message.op ?? "");
  try {
    if (op === "list") {
      return reply({
        ok: true,
        result: { workers: supervisor.getWorkerSessions().map(publicWorker) },
      });
    }
    if (op === "wait") {
      const userSid = String(message.userSid ?? "");
      if (!SID.test(userSid)) return reply({ ok: false, error: { code: "invalid_sid" } });
      const timeoutMs = validTimeout(message.timeoutMs, 5_000, 30_000);
      const worker = await supervisor.waitForWorkerBySid(userSid, timeoutMs);
      return reply({ ok: true, result: { worker: publicWorker(worker) } });
    }
    if (op === "request") {
      const windowsSessionId = Number(message.windowsSessionId);
      if (!Number.isInteger(windowsSessionId) || windowsSessionId <= 0 || windowsSessionId > 100_000) {
        return reply({ ok: false, error: { code: "invalid_windows_session" } });
      }
      const workerOp = String(message.workerOp ?? "");
      if (!ALLOWED_WORKER_OPS.has(workerOp)) {
        return reply({ ok: false, error: { code: "unsupported_worker_op" } });
      }
      const args = isPlainObject(message.args) ? message.args : {};
      const timeoutMs = validTimeout(message.timeoutMs, 5_000, 30_000);
      const result = await supervisor.requestWorker(windowsSessionId, workerOp, args, timeoutMs);
      return reply({ ok: true, result });
    }
    return reply({ ok: false, error: { code: "unsupported_operation" } });
  } catch (error) {
    return reply({ ok: false, error: { code: bridgeErrorCode(error) } });
  }
}

interface BridgeEndpoint {
  port: number;
  token: string;
  hostId?: string;
}

/** Client used by the interactive host agent to reach its supervisor bridge. */
export class SupervisorBridgeClient {
  constructor(
    private readonly filePath: string | null,
    private readonly expectedHostId?: string,
  ) {}

  get configured(): boolean {
    return Boolean(this.filePath);
  }

  private endpoint(): BridgeEndpoint {
    if (!this.filePath) throw new SupervisorBridgeError("bridge_not_configured");
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.filePath, "utf8"));
    } catch {
      throw new SupervisorBridgeError("bridge_unavailable");
    }
    if (!isPlainObject(parsed)) throw new SupervisorBridgeError("bridge_unavailable");
    const port = Number(parsed.port);
    const token = typeof parsed.token === "string" ? parsed.token : "";
    const hostId = typeof parsed.hostId === "string" ? parsed.hostId : undefined;
    if (!Number.isInteger(port) || port <= 0 || port > 65535 || !TOKEN.test(token)) {
      throw new SupervisorBridgeError("bridge_unavailable");
    }
    if (this.expectedHostId && hostId && hostId !== this.expectedHostId) {
      throw new SupervisorBridgeError("bridge_host_mismatch");
    }
    return { port, token, ...(hostId ? { hostId } : {}) };
  }

  private call<T>(request: Record<string, unknown>, timeoutMs: number): Promise<T> {
    let endpoint: BridgeEndpoint;
    try {
      endpoint = this.endpoint();
    } catch (error) {
      return Promise.reject(error);
    }
    return new Promise<T>((resolveCall, rejectCall) => {
      const id = randomBytes(8).toString("hex");
      const socket = connect({ host: "127.0.0.1", port: endpoint.port });
      let settled = false;
      let buffer = "";
      const finish = (error: Error | null, value?: T) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (error) rejectCall(error);
        else resolveCall(value as T);
      };
      const timer = setTimeout(() => finish(new SupervisorBridgeError("bridge_timeout")), timeoutMs + 1_000);
      socket.setTimeout(timeoutMs);
      socket.on("timeout", () => finish(new SupervisorBridgeError("bridge_timeout")));
      socket.on("error", () => finish(new SupervisorBridgeError("bridge_unavailable")));
      socket.on("close", () => {
        if (!settled) finish(new SupervisorBridgeError("bridge_closed"));
      });
      socket.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        if (Buffer.byteLength(buffer, "utf8") > MAX_RESPONSE_BYTES) {
          finish(new SupervisorBridgeError("bridge_response_too_large"));
          return;
        }
        const newline = buffer.indexOf("\n");
        if (newline < 0) return;
        let response: unknown;
        try {
          response = JSON.parse(buffer.slice(0, newline));
        } catch {
          finish(new SupervisorBridgeError("bridge_invalid_response"));
          return;
        }
        if (!isPlainObject(response) || response.id !== id) {
          finish(new SupervisorBridgeError("bridge_invalid_response"));
          return;
        }
        if (response.ok === true) {
          finish(null, response.result as T);
        } else {
          const error = isPlainObject(response.error) ? response.error : {};
          const code = typeof error.code === "string" ? error.code : "bridge_error";
          finish(new SupervisorBridgeError(code));
        }
      });
      socket.on("connect", () => {
        socket.write(
          `${JSON.stringify({
            ...request,
            id,
            token: endpoint.token,
          })}\n`,
        );
      });
    });
  }

  async available(): Promise<boolean> {
    try {
      await this.call({ op: "list" }, 1_500);
      return true;
    } catch {
      return false;
    }
  }

  listWorkers(timeoutMs = 3_000): Promise<{ workers: WorkerSessionInfo[] }> {
    return this.call({ op: "list" }, timeoutMs);
  }

  waitForWorkerBySid(userSid: string, timeoutMs = 6_000): Promise<{ worker: WorkerSessionInfo }> {
    return this.call({ op: "wait", userSid, timeoutMs }, timeoutMs + 1_000);
  }

  requestWorker(
    windowsSessionId: number,
    workerOp: string,
    args: Record<string, unknown> = {},
    timeoutMs = 7_000,
  ): Promise<unknown> {
    return this.call({ op: "request", windowsSessionId, workerOp, args, timeoutMs }, timeoutMs + 1_000);
  }
}
