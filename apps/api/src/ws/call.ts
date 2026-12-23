import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { getSession } from "../services/sessions.js";
import { registerSessionSocket } from "./session-sockets.js";

interface CallPeer {
  role: "user" | "admin";
  userId: string;
  sessionId: string;
  socket: WebSocket;
}

interface CallRoom {
  user?: CallPeer;
  admin?: CallPeer;
}

const MAX_MESSAGE_BYTES = 64 * 1024;

function close(socket: WebSocket, code: number, reason: string): void {
  try {
    socket.close(code, reason.slice(0, 120));
  } catch {
    /* already closing */
  }
}

function send(socket: WebSocket, message: unknown): void {
  if (socket.readyState !== socket.OPEN) return;
  try {
    socket.send(JSON.stringify(message));
  } catch {
    /* closing */
  }
}

/**
 * WebRTC support-call signaling for a single session. The portal owner and an
 * administrator (sessions.manage) join the same room; SDP/ICE payloads are
 * relayed verbatim and never stored. Media flows peer-to-peer (LAN/host
 * candidates; TURN/WAN is not configured by this route).
 */
export function registerCallWebSocket(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): void {
  const rooms = new Map<string, CallRoom>();

  app.get("/ws/call", { websocket: true }, (socket, req) => {
    socket.on("error", () => undefined);
    void (async () => {
      const auth = req.auth;
      if (!auth || auth.method !== "cookie") {
        close(socket, 4003, "cookie_session_required");
        return;
      }
      const sessionId = (req.query as { session?: unknown } | undefined)?.session;
      if (typeof sessionId !== "string" || !/^[0-9a-f-]{36}$/i.test(sessionId)) {
        close(socket, 4003, "missing_session");
        return;
      }
      const session = await getSession(deps.db, sessionId);
      if (!session || session.org_id !== auth.user.orgId) {
        close(socket, 4004, "session_not_found");
        return;
      }
      const isOwner = session.user_id === auth.user.id;
      const isAdmin = !isOwner && auth.user.permissions.includes("sessions.manage");
      if (!isOwner && !isAdmin) {
        close(socket, 4003, "forbidden");
        return;
      }
      const role: CallPeer["role"] = isOwner ? "user" : "admin";
      const peer: CallPeer = { role, userId: auth.user.id, sessionId, socket };
      const room = rooms.get(sessionId) ?? {};
      const other = role === "user" ? room.admin : room.user;
      const previous = role === "user" ? room.user : room.admin;
      if (previous && previous.socket !== socket) {
        close(previous.socket, 4009, "replaced_by_new_call_socket");
      }
      if (role === "user") room.user = peer;
      else room.admin = peer;
      rooms.set(sessionId, room);
      registerSessionSocket(auth.sessionId, auth.user.id, socket);

      if (role === "admin" && !room.user) {
        deps.hub.sendToSessionClients(sessionId, {
          type: "notice",
          message: "مدیر درخواست تماس تصویری داده است؛ برای پیوستن، «تماس تصویری» را بزنید.",
        });
      }
      send(socket, { type: "call.joined", role, peer: Boolean(other) });
      if (other) send(other.socket, { type: "call.peer", joined: true });

      let budget = 0;
      let budgetStart = Date.now();
      const authTimer = setInterval(() => {
        void deps.db
          .query("SELECT 1 FROM auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at > now()", [
            auth.sessionId,
            auth.user.id,
          ])
          .then((result) => {
            if (!result.rows[0]) close(socket, 4003, "auth_session_revoked");
          })
          .catch(() => undefined);
      }, 15_000);
      authTimer.unref();

      socket.on("message", (data: Buffer | string, isBinary: boolean) => {
        if (isBinary) return;
        const raw = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
        if (raw.length > MAX_MESSAGE_BYTES) {
          close(socket, 1009, "call_signal_too_large");
          return;
        }
        const now = Date.now();
        if (now - budgetStart > 60_000) {
          budget = 0;
          budgetStart = now;
        }
        if (++budget > 300) {
          close(socket, 1008, "call_signal_rate_limited");
          return;
        }
        let message: { type?: unknown; signal?: unknown };
        try {
          message = JSON.parse(raw) as { type?: unknown; signal?: unknown };
        } catch {
          return;
        }
        if (message.type === "call.leave") {
          close(socket, 1000, "left");
          return;
        }
        if (message.type !== "call.signal") return;
        const currentRoom = rooms.get(sessionId);
        const target = role === "user" ? currentRoom?.admin : currentRoom?.user;
        if (!target || target.socket.readyState !== target.socket.OPEN) return;
        send(target.socket, { type: "call.signal", signal: message.signal });
      });

      socket.on("close", () => {
        clearInterval(authTimer);
        const currentRoom = rooms.get(sessionId);
        if (!currentRoom) return;
        const current = role === "user" ? currentRoom.user : currentRoom.admin;
        if (current?.socket === socket) {
          if (role === "user") delete currentRoom.user;
          else delete currentRoom.admin;
        }
        const remaining = role === "user" ? currentRoom.admin : currentRoom.user;
        if (remaining) send(remaining.socket, { type: "call.peer", joined: false });
        if (!currentRoom.user && !currentRoom.admin) rooms.delete(sessionId);
      });
    })().catch(() => {
      close(socket, 1011, "call_signaling_error");
    });
  });
}
