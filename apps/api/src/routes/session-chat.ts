import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, requireAuth, requirePermission } from "../auth/context.js";
import { conflict, notFound, parseBody } from "../lib/errors.js";
import { recordSessionEvent } from "../lib/audit.js";
import { getSession, getSessionForUser } from "../services/sessions.js";

const ChatSendSchema = z.object({ text: z.string().trim().min(1).max(2000) }).strict();

interface ChatRow {
  id: string | number;
  detail: { from?: unknown; text?: unknown; actorLabel?: unknown } | null;
  created_at: Date;
}

interface ChatMessage {
  id: string;
  from: "user" | "admin";
  text: string;
  actorLabel: string | null;
  createdAt: Date;
}

function toMessage(row: ChatRow): ChatMessage {
  const from = row.detail?.from === "admin" ? "admin" : "user";
  return {
    id: String(row.id),
    from,
    text: typeof row.detail?.text === "string" ? row.detail.text : "",
    actorLabel: typeof row.detail?.actorLabel === "string" ? row.detail.actorLabel : null,
    createdAt: row.created_at,
  };
}

async function listChat(db: Db, sessionId: string): Promise<ChatMessage[]> {
  const rows = await db.query<ChatRow>(
    `SELECT id, detail, created_at
       FROM session_events
      WHERE session_id=$1 AND type='chat.message'
      ORDER BY created_at ASC, id ASC
      LIMIT 300`,
    [sessionId],
  );
  return rows.rows.map(toMessage);
}

export async function registerSessionChatRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, hub } = deps;

  app.get("/api/v1/portal/sessions/:id/chat", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string };
    const session = await getSessionForUser(db, auth.user.id, params.id);
    if (!session) throw notFound("نشست یافت نشد");
    return reply.send({ messages: await listChat(db, session.id) });
  });

  app.post(
    "/api/v1/portal/sessions/:id/chat",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } }, bodyLimit: 16 * 1024 },
    async (req, reply) => {
      const auth = requireAuth(req);
      assertCsrf(req);
      const params = req.params as { id: string };
      const session = await getSessionForUser(db, auth.user.id, params.id);
      if (!session) throw notFound("نشست یافت نشد");
      if (!["launching", "running", "disconnected"].includes(session.status)) {
        throw conflict("این نشست دیگر فعال نیست و پیام جدید نمی‌پذیرد", "SESSION_NOT_ACTIVE");
      }
      const body = parseBody(ChatSendSchema, req.body ?? {});
      await recordSessionEvent(db, session.id, "chat.message", {
        from: "user",
        text: body.text,
        actorId: auth.user.id,
        actorLabel: auth.user.displayName || auth.user.username,
      });
      const messages = await listChat(db, session.id);
      const message = messages.at(-1);
      if (!message) throw conflict("ثبت پیام ناموفق بود", "CHAT_SEND_FAILED");
      return reply.code(201).send({ message });
    },
  );

  app.get("/api/v1/admin/sessions/:id/chat", async (req, reply) => {
    const auth = requirePermission(req, "sessions.read");
    const params = req.params as { id: string };
    const session = await getSession(db, params.id);
    if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
    return reply.send({ messages: await listChat(db, session.id) });
  });

  app.post(
    "/api/v1/admin/sessions/:id/chat",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } }, bodyLimit: 16 * 1024 },
    async (req, reply) => {
      const auth = requirePermission(req, "sessions.manage");
      assertCsrf(req);
      const params = req.params as { id: string };
      const session = await getSession(db, params.id);
      if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
      const body = parseBody(ChatSendSchema, req.body ?? {});
      await recordSessionEvent(db, session.id, "chat.message", {
        from: "admin",
        text: body.text,
        actorId: auth.user.id,
        actorLabel: auth.user.displayName || auth.user.username,
      });
      const messages = await listChat(db, session.id);
      const message = messages.at(-1);
      if (!message) throw conflict("ثبت پیام ناموفق بود", "CHAT_SEND_FAILED");
      hub.sendToSessionClients(session.id, { type: "chat.message", message });
      return reply.code(201).send({ message });
    },
  );
}
