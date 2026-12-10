import { createServer, type Server, type Socket } from "node:net";
import { decodeWorkerContext, decodeWorkerFrames, encodeWorkerFrame, verifyWorkerHandshake, workerHandshakeProof } from "./worker-protocol.js";
import type { WorkerContext } from "./worker-protocol.js";
import { collectWorkerStatus } from "./worker-diagnostics.js";
import { currentUserSid, currentWindowsSessionId } from "./wts-session.js";

/**
 * Session worker bootstrap.
 *
 * Runs inside the user's real Windows session with that user's token.
 * Responsibilities in this cycle: identity/desktop discovery, window and
 * process observation, a bounded capture probe, clipboard availability and the
 * authenticated supervisor pipe. Input injection is not wired yet; the
 * diagnostics prove the worker is on the session's input desktop without
 * sending synthetic input.
 *
 * Unauthenticated connections are bounded by a short deadline and can never
 * occupy the single authenticated slot; a failed handshake does not kill the
 * worker, so a local process cannot deny the supervisor by squatting the pipe.
 */

const EXIT_INVALID_CONTEXT = 64;
const EXIT_AUTH_FAILED = 65;
const EXIT_PIPE_FAILED = 66;
const AUTH_DEADLINE_MS = 8_000;
const STATUS_INTERVAL_MS = 30_000;

function log(event: Record<string, unknown>): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), component: "session-worker", ...event }));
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
  const pipeSession = /netplus-worker-(\d+)-/i.exec(context.pipeName)?.[1];
  if (!pipeSession || Number(pipeSession) !== windowsSessionId) {
    fail(EXIT_INVALID_CONTEXT, "worker_pipe_session_mismatch");
  }
  if (!ownSid || ownSid.toUpperCase() !== context.userSid.toUpperCase()) {
    fail(EXIT_INVALID_CONTEXT, "worker_sid_mismatch");
  }

  const pending = new Set<Socket>();
  let active: Socket | null = null;
  let heartbeat: NodeJS.Timeout | null = null;
  let statusTimer: NodeJS.Timeout | null = null;
  let statusBusy = false;
  let seq = 0;

  const stopTimers = (): void => {
    if (heartbeat) clearInterval(heartbeat);
    if (statusTimer) clearInterval(statusTimer);
    heartbeat = null;
    statusTimer = null;
  };

  const stopWorker = (code: number): void => {
    stopTimers();
    for (const socket of pending) {
      try {
        socket.destroy();
      } catch {
        /* best effort */
      }
    }
    pending.clear();
    try {
      active?.destroy();
    } catch {
      /* best effort */
    }
    active = null;
    try {
      server.close();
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
      if (!active || active.destroyed) return;
      active.write(encodeWorkerFrame({ type: "status", ...status }));
    } catch (error) {
      log({ event: "worker_status_failed", windowsSessionId, pid: process.pid, error: (error as Error).message });
    } finally {
      statusBusy = false;
    }
  };

  const authenticate = (socket: Socket, message: Record<string, unknown>): boolean => {
    const pid = Number(message.pid);
    const claimedSession = Number(message.windowsSessionId);
    const claimedRemote = String(message.sessionId ?? "");
    const claimedSid = String(message.userSid ?? "");
    const challenge = String(message.challenge ?? "");
    const proof = String(message.proof ?? "");
    return Boolean(
      message.role === "supervisor" &&
        Number.isInteger(pid) &&
        pid > 0 &&
        claimedSession === windowsSessionId &&
        claimedRemote === context.sessionId &&
        claimedSid.toUpperCase() === context.userSid.toUpperCase() &&
        challenge === context.challenge &&
        verifyWorkerHandshake(
          workerHandshakeProof({
            secretHex: context.workerSecret,
            challengeHex: context.challenge,
            role: "supervisor",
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

    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      let messages: unknown[];
      try {
        const decoded = decodeWorkerFrames(buffer);
        messages = decoded.messages;
        buffer = decoded.rest;
      } catch (error) {
        log({ event: "worker_frame_invalid", windowsSessionId, error: (error as Error).message });
        socket.destroy();
        return;
      }
      for (const rawMessage of messages) {
        const message = rawMessage && typeof rawMessage === "object" ? (rawMessage as Record<string, unknown>) : null;
        if (!message || typeof message.type !== "string") continue;

        if (!authenticated) {
          if (message.type !== "hello") {
            socket.destroy();
            return;
          }
          if (!authenticate(socket, message)) {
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
          // Any other unauthenticated connection is irrelevant once the
          // supervisor has proven possession of the per-spawn secret.
          for (const other of pending) {
            if (other !== socket) other.destroy();
          }
          pending.clear();

          const ownProof = workerHandshakeProof({
            secretHex: context.workerSecret,
            challengeHex: context.challenge,
            role: "worker",
            pid: process.pid,
            windowsSessionId,
            sessionId: context.sessionId,
            userSid: context.userSid,
          });
          socket.write(
            encodeWorkerFrame({
              type: "hello-ok",
              pid: process.pid,
              windowsSessionId,
              sessionId: context.sessionId,
              userSid: context.userSid,
              proof: ownProof,
              heartbeatIntervalMs: 2_000,
            }),
          );
          log({ event: "worker_authenticated", windowsSessionId, pid: process.pid });
          const interval = Number(message.heartbeatIntervalMs) >= 500 ? Number(message.heartbeatIntervalMs) : 2_000;
          heartbeat = setInterval(() => {
            if (!active || active.destroyed) return;
            try {
              active.write(
                encodeWorkerFrame({
                  type: "heartbeat",
                  seq: ++seq,
                  ts: Date.now(),
                  pid: process.pid,
                  windowsSessionId,
                  sessionId: context.sessionId,
                  userSid: context.userSid,
                }),
              );
            } catch {
              /* close handler exits */
            }
          }, interval);
          heartbeat.unref();
          void sendStatus(true);
          statusTimer = setInterval(() => void sendStatus(false), STATUS_INTERVAL_MS);
          statusTimer.unref();
          continue;
        }

        if (message.type === "shutdown") {
          log({ event: "worker_shutdown", windowsSessionId, pid: process.pid, reason: String(message.reason ?? "") });
          try {
            socket.write(encodeWorkerFrame({ type: "shutdown-ack", reason: String(message.reason ?? "") }));
          } catch {
            /* best effort */
          }
          stopWorker(0);
          return;
        }
        if (message.type === "status-request") {
          void sendStatus(message.includeCapture === true);
          continue;
        }
      }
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

  server.listen(context.pipeName, () => {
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
