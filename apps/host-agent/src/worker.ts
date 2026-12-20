import { createServer, type Server, type Socket } from "node:net";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import {
  IPC_PROTOCOL_VERSION_V3,
  decodeWorkerContext,
  decodeWorkerFrame,
  deriveDirectionalKeys,
  encodeWorkerFrame,
  generateConnectionNonce,
  openWorkerMessagesV3,
  sealWorkerMessageV3,
  supervisorHelloProofV3,
  verifyWorkerHandshake,
  workerHandshakeProofV3,
  type SecureParseState,
  type WorkerContext,
} from "./worker-protocol.js";
import {
  captureProbe,
  collectWorkerIdentity,
  collectWorkerStatus,
  enumerateDesktopWindows,
} from "./worker-diagnostics.js";
import { captureWorkerFrame, closeWorkerCapture } from "./worker-capture.js";
import { WorkerInputError, executeInput, executeWindow } from "./worker-input.js";
import { collectSecuritySnapshot } from "./worker-security.js";
import { currentUserSid, currentWindowsSessionId } from "./wts-session.js";

/**
 * Session worker bootstrap.
 *
 * Runs inside the user's real Windows session with that user's token. The IPC
 * channel is an AF_UNIX socket in a supervisor-created directory ACL'd to
 * SYSTEM + the session user. After the mutual HMAC hello, every message is an
 * authenticated, ordered frame (HMAC-SHA256 + sequence); requests are
 * correlated by UUID, allow-listed, rate-limited, time-limited and
 * cancellable. Diagnostic full-desktop frame capture and input/window
 * operations are capability-gated; browser/control-plane streaming is not
 * attached.
 */

const EXIT_INVALID_CONTEXT = 64;
const EXIT_AUTH_FAILED = 65;
const EXIT_PIPE_FAILED = 66;
const AUTH_DEADLINE_MS = 8_000;
const STATUS_INTERVAL_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const REQUESTS_PER_SECOND = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NONCE = /^[0-9a-f]{64}$/i;
const ALLOWED_OPS = new Set(["identity", "windows", "status", "capture", "frame", "input", "window", "security.probe"]);

function log(event: Record<string, unknown>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), component: "session-worker", ...event });
  console.log(line);
  const path = process.env.NETPLUS_WORKER_LOG_FILE;
  if (path) {
    try {
      appendFileSync(path, `${line}
`, "utf8");
    } catch {
      /* diagnostics must not kill the worker */
    }
  }
}

function fail(code: number, event: string, detail?: string): never {
  log({ event, ...(detail ? { error: detail } : {}) });
  process.exit(code);
}

async function main(): Promise<void> {
  if (process.platform !== "win32") fail(EXIT_INVALID_CONTEXT, "worker_unsupported_platform");

  const raw = process.env.NETPLUS_WORKER_CONTEXT;
  const context = decodeWorkerContext(raw);
  delete process.env.NETPLUS_WORKER_CONTEXT;
  if (!context) fail(EXIT_INVALID_CONTEXT, "worker_invalid_context");

  let ownSid: string;
  let windowsSessionId: number;
  try {
    ownSid = currentUserSid() ?? "";
    windowsSessionId = currentWindowsSessionId();
  } catch (error) {
    fail(EXIT_INVALID_CONTEXT, "worker_identity_unavailable", (error as Error).message);
  }
  if (windowsSessionId <= 0) fail(EXIT_INVALID_CONTEXT, "worker_refused_session_zero");
  const endpointSession = /netplus-worker-(\d+)-/i.exec(context.pipeName)?.[1];
  if (!endpointSession || Number(endpointSession) !== windowsSessionId) {
    fail(EXIT_INVALID_CONTEXT, "worker_pipe_session_mismatch");
  }
  if (!ownSid || ownSid.toUpperCase() !== context.userSid.toUpperCase()) {
    fail(EXIT_INVALID_CONTEXT, "worker_sid_mismatch");
  }

  const guardPath = join(dirname(process.argv[1] ?? process.execPath), "native", "NetPlusPipeGuard.exe");
  if (!existsSync(guardPath)) fail(67, "worker_pipe_guard_missing", guardPath);
  const internalName = `\\\\.\\pipe\\netplus-internal-${windowsSessionId}-${randomBytes(8).toString("hex")}`;
  let guard: ChildProcess | null = null;
  let stopping = false;
  const aclReport = join(dirname(process.argv[1] ?? process.execPath), "native", `worker-${process.pid}.acl.txt`);
  const pending = new Set<Socket>();
  let active: Socket | null = null;
  let heartbeat: NodeJS.Timeout | null = null;
  let statusTimer: NodeJS.Timeout | null = null;
  let statusBusy = false;
  let seq = 0;
  let sendKey: Buffer | null = null;
  let recvKey: Buffer | null = null;
  let outSeq = 0;
  let inState: SecureParseState = { lastSeq: 0 };
  const inFlight = new Map<string, { cancelled: boolean; timer: NodeJS.Timeout }>();
  const cancelledIds = new Set<string>();
  let rateWindowAt = Date.now();
  let rateCount = 0;

  const send = (message: unknown): void => {
    if (!active || active.destroyed) return;
    if (sendKey) {
      outSeq += 1;
      active.write(sealWorkerMessageV3(sendKey, outSeq, message, "w2s"));
      return;
    }
    active.write(encodeWorkerFrame(message));
  };

  const stopTimers = (): void => {
    if (heartbeat) clearInterval(heartbeat);
    if (statusTimer) clearInterval(statusTimer);
    heartbeat = null;
    statusTimer = null;
  };

  const stopWorker = (code: number): void => {
    stopping = true;
    stopTimers();
    for (const timer of inFlight.values()) clearTimeout(timer.timer);
    inFlight.clear();
    for (const socket of pending) socket.destroy();
    pending.clear();
    try {
      active?.destroy();
    } catch {
      /* best effort */
    }
    active = null;
    void closeWorkerCapture().catch(() => undefined);
    try {
      server.close();
    } catch {
      /* best effort */
    }
    try {
      guard?.kill();
    } catch {
      /* best effort */
    }
    try {
      rmSync(aclReport, { force: true });
    } catch {
      /* best effort */
    }
    setTimeout(() => process.exit(code), 20).unref();
  };

  const sendStatus = async (includeCapture: boolean): Promise<void> => {
    if (!active || active.destroyed || statusBusy) return;
    statusBusy = true;
    try {
      const status = await collectWorkerStatus({ includeCapture });
      send({ type: "status", ...status });
    } catch {
      /* status is best-effort; heartbeat remains authoritative */
    } finally {
      statusBusy = false;
    }
  };

  const sendResponse = (id: string, ok: boolean, resultOrCode: unknown, extra?: Record<string, unknown>): void => {
    try {
      send(
        ok
          ? { type: "response", id, ok: true, result: resultOrCode }
          : { type: "response", id, ok: false, error: { code: String(resultOrCode) }, ...extra },
      );
    } catch {
      try {
        send({ type: "response", id, ok: false, error: { code: "response_unavailable" } });
      } catch {
        /* active socket gone */
      }
    }
  };

  const handleRequest = (message: Record<string, unknown>): void => {
    const id = String(message.id ?? "");
    if (!UUID.test(id)) return;
    if (inFlight.has(id)) {
      sendResponse(id, false, "duplicate_id");
      return;
    }
    // Bound the request rate even for the authenticated supervisor; a buggy or
    // compromised client must not spin the worker.
    const now = Date.now();
    if (now - rateWindowAt > 1_000) {
      rateWindowAt = now;
      rateCount = 0;
    }
    rateCount += 1;
    if (rateCount > REQUESTS_PER_SECOND) {
      sendResponse(id, false, "rate_limited");
      return;
    }
    if (cancelledIds.delete(id)) {
      sendResponse(id, false, "cancelled");
      return;
    }
    const op = String(message.op ?? "");
    if (!ALLOWED_OPS.has(op)) {
      // No service/privileged operation exists on this channel by design.
      sendResponse(id, false, "forbidden_op");
      return;
    }
    if ((op === "frame" || op === "capture" || op === "security.probe") && context.capabilities?.capture !== true) {
      sendResponse(id, false, "capability_denied");
      return;
    }
    if ((op === "input" || op === "window") && context.capabilities?.input !== true) {
      sendResponse(id, false, "capability_denied");
      return;
    }
    const args = message.args && typeof message.args === "object" ? (message.args as Record<string, unknown>) : {};
    const state = {
      cancelled: false,
      timer: setTimeout(() => {
        state.cancelled = true;
        sendResponse(id, false, "timeout");
        inFlight.delete(id);
      }, REQUEST_TIMEOUT_MS),
    };
    state.timer.unref();
    inFlight.set(id, state);
    void (async () => {
      try {
        let result: unknown;
        if (op === "identity") {
          result = collectWorkerIdentity();
        } else if (op === "windows") {
          const limit = Math.max(1, Math.min(64, Number(args.limit) || 64));
          result = enumerateDesktopWindows(limit);
        } else if (op === "status") {
          // The capture probe reads the real desktop; it is part of the same
          // capability as frames even though it returns metadata only.
          result = await collectWorkerStatus({
            includeCapture: args.includeCapture === true && context.capabilities?.capture === true,
          });
        } else if (op === "frame") {
          result = await captureWorkerFrame(Number(args.scale) || 0.25, Number(args.quality) || 50);
        } else if (op === "input") {
          result = executeInput(args);
        } else if (op === "window") {
          result = executeWindow(args);
        } else if (op === "security.probe") {
          // Read-only acceptance probe: booleans/counts/error codes only.
          result = collectSecuritySnapshot(Number(args.targetPid) || undefined);
        } else {
          result = await captureProbe();
        }
        if (state.cancelled) return;
        sendResponse(id, true, result);
      } catch (error) {
        if (!state.cancelled) {
          const code = error instanceof WorkerInputError ? error.code : "internal_error";
          sendResponse(id, false, code);
        }
      } finally {
        clearTimeout(state.timer);
        inFlight.delete(id);
      }
    })();
  };

  const handleCancel = (message: Record<string, unknown>): void => {
    const id = String(message.id ?? "");
    if (!UUID.test(id)) return;
    const state = inFlight.get(id);
    if (state) {
      state.cancelled = true;
      clearTimeout(state.timer);
    } else if (cancelledIds.size < 100) {
      cancelledIds.add(id);
    }
    send({ type: "cancel-ack", id });
  };

  const authenticate = (message: Record<string, unknown>): boolean => {
    const pid = Number(message.pid);
    const claimedSession = Number(message.windowsSessionId);
    const claimedRemote = String(message.sessionId ?? "");
    const claimedSid = String(message.userSid ?? "");
    const challenge = String(message.challenge ?? "");
    const nonce = String(message.nonce ?? "");
    const proof = String(message.proof ?? "");
    return Boolean(
      Number(message.ipcVersion) === IPC_PROTOCOL_VERSION_V3 &&
        message.role === "supervisor" &&
        NONCE.test(nonce) &&
        Number.isInteger(pid) &&
        pid > 0 &&
        claimedSession === windowsSessionId &&
        claimedRemote === context.sessionId &&
        claimedSid.toUpperCase() === context.userSid.toUpperCase() &&
        challenge === context.challenge &&
        verifyWorkerHandshake(
          supervisorHelloProofV3({
            secretHex: context.workerSecret,
            challengeHex: context.challenge,
            nonceHex: nonce,
            pid,
            windowsSessionId,
            sessionId: context.sessionId,
            userSid: context.userSid,
          }),
          proof,
        ),
    );
  };

  const server: Server = createServer((socket) => {
    if (active) {
      socket.destroy();
      return;
    }
    if (pending.size >= 8) {
      const oldest = pending.values().next().value as Socket | undefined;
      oldest?.destroy();
    }
    pending.add(socket);
    const timer = setTimeout(() => {
      if (socket !== active) socket.destroy();
    }, AUTH_DEADLINE_MS);
    timer.unref();
    let buffer: Buffer = Buffer.alloc(0);
    let authenticated = false;

    const closePending = (): void => {
      clearTimeout(timer);
      pending.delete(socket);
    };

    const handlePlain = (rawMessage: unknown): void => {
      const message = rawMessage && typeof rawMessage === "object" ? (rawMessage as Record<string, unknown>) : null;
      if (!message || typeof message.type !== "string") {
        socket.destroy();
        return;
      }
      if (authenticated) return;
      if (message.type !== "hello") {
        socket.destroy();
        return;
      }
      if (!authenticate(message)) {
        log({ event: "worker_auth_failed", windowsSessionId, pid: process.pid });
        try {
          socket.write(encodeWorkerFrame({ type: "error", code: "auth_failed" }));
        } catch {
          /* best effort */
        }
        socket.destroy();
        return;
      }
      authenticated = true;
      closePending();
      active = socket;
      for (const other of pending) {
        if (other !== socket) other.destroy();
      }
      pending.clear();

      const supervisorNonce = String(message.nonce).toLowerCase();
      const workerNonce = generateConnectionNonce();
      const ownProof = workerHandshakeProofV3({
        secretHex: context.workerSecret,
        challengeHex: context.challenge,
        role: "worker",
        peerRole: "supervisor",
        pid: process.pid,
        windowsSessionId,
        sessionId: context.sessionId,
        userSid: context.userSid,
        supervisorNonceHex: supervisorNonce,
        workerNonceHex: workerNonce,
      });
      // hello-ok is the last plain frame; all subsequent messages are secure.
      socket.write(
        encodeWorkerFrame({
          type: "hello-ok",
          ipcVersion: IPC_PROTOCOL_VERSION_V3,
          pid: process.pid,
          windowsSessionId,
          sessionId: context.sessionId,
          userSid: context.userSid,
          nonce: workerNonce,
          proof: ownProof,
          heartbeatIntervalMs: 2_000,
        }),
      );
      const keys = deriveDirectionalKeys(
        context.workerSecret,
        context.challenge,
        supervisorNonce,
        workerNonce,
      );
      sendKey = keys.w2s;
      recvKey = keys.s2w;
      outSeq = 0;
      inState = { lastSeq: 0 };
      log({ event: "worker_authenticated", windowsSessionId, pid: process.pid });
      const interval = Number(message.heartbeatIntervalMs) >= 500 ? Number(message.heartbeatIntervalMs) : 2_000;
      heartbeat = setInterval(() => {
        if (!active || active.destroyed) return;
        try {
          send({
            type: "heartbeat",
            seq: ++seq,
            ts: Date.now(),
            pid: process.pid,
            windowsSessionId,
            sessionId: context.sessionId,
            userSid: context.userSid,
          });
        } catch {
          /* close handler exits */
        }
      }, interval);
      heartbeat.unref();
      void sendStatus(context.capabilities?.capture === true);
      statusTimer = setInterval(() => void sendStatus(false), STATUS_INTERVAL_MS);
      statusTimer.unref();
    };

    const handleSecure = (rawMessage: unknown): void => {
      const message = rawMessage && typeof rawMessage === "object" ? (rawMessage as Record<string, unknown>) : null;
      if (!message || typeof message.type !== "string") return;
      if (message.type === "shutdown") {
        log({ event: "worker_shutdown", windowsSessionId, pid: process.pid, reason: String(message.reason ?? "") });
        try {
          send({ type: "shutdown-ack", reason: String(message.reason ?? "") });
        } catch {
          /* best effort */
        }
        stopWorker(0);
        return;
      }
      if (message.type === "request") {
        handleRequest(message);
        return;
      }
      if (message.type === "cancel") {
        handleCancel(message);
      }
    };

    const drain = (): void => {
      try {
        while (buffer.length > 0) {
          const before = buffer.length;
          if (recvKey) {
            const { messages, rest } = openWorkerMessagesV3(recvKey, inState, buffer, "s2w");
            buffer = rest;
            for (const message of messages) handleSecure(message);
          } else {
            const decoded = decodeWorkerFrame(buffer);
            if (!decoded) break;
            buffer = decoded.rest;
            handlePlain(decoded.message);
          }
          if (buffer.length === before) break;
        }
      } catch {
        // Malformed/MAC-failing/oversized frames close only this connection.
        socket.destroy();
      }
    };

    socket.on("data", (chunk: Buffer) => {
      if (buffer.length + chunk.length > 4 * 1024 * 1024) {
        socket.destroy();
        return;
      }
      buffer = Buffer.concat([buffer, chunk]);
      drain();
    });
    socket.on("error", () => {
      closePending();
      if (socket === active) {
        active = null;
        stopTimers();
        stopWorker(0);
      }
    });
    socket.on("close", () => {
      closePending();
      if (socket === active) {
        active = null;
        stopTimers();
        stopWorker(0);
      }
    });
  });

  server.on("error", (error) => {
    log({ event: "worker_pipe_failed", windowsSessionId, pid: process.pid, error: error.message });
    process.exit(EXIT_PIPE_FAILED);
  });

  server.listen(internalName, () => {
    // The public pipe is created by the native guard with an explicit ACL:
    // SYSTEM + the session user, no Everyone/Anonymous. The guard proxies to
    // this private internal pipe. Node cannot set a named-pipe DACL itself.
    guard = spawn(
      guardPath,
      [
        "--public", context.pipeName,
        "--internal", internalName,
        "--sid", context.userSid,
        "--parent", String(process.pid),
        "--acl-report", aclReport,
      ],
      { windowsHide: true, stdio: "ignore", detached: false },
    );
    guard.on("error", (error) => fail(67, "worker_pipe_guard_failed", error.message));
    guard.on("exit", (code) => {
      // Before authentication the public channel is gone; exit so the
      // supervisor can retry cleanly. After auth the socket close drives exit.
      if (!active && !stopping) fail(67, "worker_pipe_guard_exited", String(code ?? "unknown"));
    });
    log({ event: "worker_listening", windowsSessionId, pid: process.pid });
  });

  process.on("SIGTERM", () => {
    log({ event: "worker_signal", windowsSessionId, pid: process.pid, signal: "SIGTERM" });
    process.exit(0);
  });
  process.on("SIGINT", () => {
    log({ event: "worker_signal", windowsSessionId, pid: process.pid, signal: "SIGINT" });
    process.exit(0);
  });
}

main().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      component: "session-worker",
      event: "worker_fatal",
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
});
