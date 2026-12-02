import type { WebSocket } from "ws";

interface SessionSocket {
  authSessionId: string;
  userId: string;
  socket: WebSocket;
}

const sockets = new Set<SessionSocket>();

/**
 * Session WebSockets are long-lived, while the HTTP auth session can be
 * revoked at any time. Keep a small registry so logout, password change and
 * administrative suspension close already-open streams instead of leaving a
 * revoked browser receiving frames until it reconnects.
 */
export function registerSessionSocket(authSessionId: string, userId: string, socket: WebSocket): void {
  const entry: SessionSocket = { authSessionId, userId, socket };
  sockets.add(entry);
  socket.once("close", () => sockets.delete(entry));
}

export function closeSessionSocketsForAuthSession(authSessionId: string): void {
  for (const entry of sockets) {
    if (entry.authSessionId !== authSessionId) continue;
    try {
      entry.socket.close(4003, "auth_session_revoked");
    } catch {
      /* already closing */
    }
  }
}

export function closeSessionSocketsForUser(userId: string, exceptAuthSessionId?: string): void {
  for (const entry of sockets) {
    if (entry.userId !== userId) continue;
    if (exceptAuthSessionId && entry.authSessionId === exceptAuthSessionId) continue;
    try {
      entry.socket.close(4003, "auth_session_revoked");
    } catch {
      /* already closing */
    }
  }
}
