import { createServer, type Server, type Socket } from "node:net";
import {
  decodeWorkerContext,
  decodeWorkerFrames,
  encodeWorkerFrame,
  verifyWorkerHandshake,
  workerHandshakeProof,
  type WorkerContext,
} from "./worker-protocol.js";
import { currentUserSid, currentWindowsSessionId } from "./wts-session.js";

/**
 * Session worker bootstrap.
 *
 * Runs inside the user's real Windows session with that user's token. It only
 * handles supervisor authentication, heartbeat and shutdown in this cycle; the
 * capture/input engine is attached behind the same authenticated pipe in a
 * later cycle. It refuses Session 0, a mismatched SID or a pipe/session
 * mismatch, and it never logs the per-spawn secret.
 */

const EXIT_INVALID_CONTEXT = 64;
const EXIT_AUTH_FAILED = 65;
const EXIT_PIPE_FAILED = 66;

function log(event: Record<string, unknown>): void {
  // stdout is a hidden console created by CREATE_NO_WINDOW; the structured
  // message that matters is sent over the authenticated pipe.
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
  // Remove the secret before any child/logger can inherit it.
  delete process.env.NETPLUS_WORKER_CONTEXT;
  if (!context) fail(EXIT_INVALID_CONTEXT, "worker_invalid_context");

  let ownSid: string;
  try {
    ownSid = currentUserSid() ?? "";
  } catch (error) {
    fail(EXIT_INVALID_CONTEXT, "worker_sid_unavailable", (error as Error).message);
  }
  let windowsSessionId: number;
  try {
    windowsSessionId = currentWindowsSessionId();
  } catch (error) {
    fail(EXIT_INVALID_CONTEXT, "worker_session_unavailable", (error as Error).message);
  }

  if (windowsSessionId <= 0) fail(EXIT_INVALID_CONTEXT, "worker_refused_session_zero");
  const pipeSession = /netplus-worker-(\d+)-/i.exec(context.pipeName)?.[1];
  if (!pipeSession || Number(pipeSession) !== windowsSessionId) {
    fail(EXIT_INVALID_CONTEXT, "worker_pipe_session_mismatch");
  }
  if (ownSid.toUpperCase() !== context.userSid.toUpperCase()) {
    fail(EXIT_INVALID_CONTEXT, "worker_sid_mismatch");
  }

  let client: Socket | null = null;
  let heartbeat: NodeJS.Timeout | null = null;
  let seq = 0;
  let authenticated = false;

  const server: Server = createServer((socket) => {
    if (client) {
      socket.destroy();
      return;
    }
    client = socket;
    let buffer: Buffer = Buffer.alloc(0);

    const shutdown = (code: number): void => {
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
      try {
        socket.destroy();
      } catch {
        /* best effort */
      }
      try {
        server.close();
      } catch {
        /* best effort */
      }
      setTimeout(() => process.exit(code), 20).unref();
    };

    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      let messages: unknown[];
      try {
        const decoded = decodeWorkerFrames(buffer);
        messages = decoded.messages;
        buffer = decoded.rest;
      } catch (error) {
        fail(EXIT_AUTH_FAILED, "worker_frame_invalid", (error as Error).message);
        return;
      }
      for (const rawMessage of messages) {
        const message = rawMessage && typeof rawMessage === "object" ? (rawMessage as Record<string, unknown>) : null;
        if (!message || typeof message.type !== "string") continue;

        if (!authenticated) {
          if (message.type !== "hello") {
            fail(EXIT_AUTH_FAILED, "worker_expected_hello");
            return;
          }
          const pid = Number(message.pid);
          const claimedSession = Number(message.windowsSessionId);
          const claimedRemote = String(message.sessionId ?? "");
          const claimedSid = String(message.userSid ?? "");
          const challenge = String(message.challenge ?? "");
          const proof = String(message.proof ?? "");
          const valid =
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
            );
          if (!valid) {
            log({ event: "worker_auth_failed", windowsSessionId, pid: process.pid });
            try {
              socket.write(encodeWorkerFrame({ type: "error", code: "auth_failed" }));
            } catch {
              /* best effort */
            }
            shutdown(EXIT_AUTH_FAILED);
            return;
          }
          authenticated = true;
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
          socket.write(encodeWorkerFrame({ type: "log", event: "worker_authenticated", level: "info" }));
          const interval = Number(message.heartbeatIntervalMs) >= 500 ? Number(message.heartbeatIntervalMs) : 2_000;
          heartbeat = setInterval(() => {
            if (!client || client.destroyed) return;
            try {
              client.write(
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
              /* the close handler exits */
            }
          }, interval);
          heartbeat.unref();
          continue;
        }

        if (message.type === "shutdown") {
          log({ event: "worker_shutdown", windowsSessionId, pid: process.pid, reason: String(message.reason ?? "") });
          try {
            socket.write(encodeWorkerFrame({ type: "shutdown-ack", reason: String(message.reason ?? "") }));
          } catch {
            /* best effort */
          }
          shutdown(0);
          return;
        }
        if (message.type === "error") {
          log({ event: "worker_supervisor_error", windowsSessionId, code: String(message.code ?? "") });
          shutdown(EXIT_AUTH_FAILED);
          return;
        }
      }
    });

    socket.on("error", () => shutdown(0));
    socket.on("close", () => shutdown(0));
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
