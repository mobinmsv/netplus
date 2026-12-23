import type { FastifyInstance } from "fastify";
import { PaginationSchema } from "@netplus/shared";
import type { SessionShadowTicket } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requirePermission, userAgent } from "../auth/context.js";
import { conflict, notFound, parseBody } from "../lib/errors.js";
import { recordAudit, recordSessionEvent } from "../lib/audit.js";
import { getSession, terminateSession } from "../services/sessions.js";
import { listRecordingVideo, listRecordings, openRecordingFrame, openRecordingVideo } from "../services/recording.js";
import { createObserverSession, endObserversForAdmin } from "../services/session-observer.js";
import { z } from "zod";

const TerminateSchema = z.object({ reason: z.string().trim().min(1).max(200).default("admin_requested") }).strict();
const MessageSchema = z.object({ text: z.string().trim().min(1).max(2000) }).strict();

export async function registerAdminSessionRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, hub, config } = deps;

  app.get("/api/v1/admin/sessions", async (req, reply) => {
    const auth = requirePermission(req, "sessions.read");
    const query = PaginationSchema.parse(req.query ?? {});
    const status = (req.query as { status?: string }).status;
    const allowedStatuses = ["requested", "launching", "running", "disconnected", "ended", "failed"];
    if (status && !allowedStatuses.includes(status)) {
      return reply.send({ sessions: [], meta: { page: 1, pageSize: query.pageSize, total: 0 } });
    }
    const search = query.q ? `%${query.q}%` : null;
    const rows = await db.query(
      `SELECT s.id, s.status, s.transport, s.created_at, s.connected_at, s.ended_at, s.last_heartbeat_at, s.end_reason, s.pid,
              s.client_ip, s.metadata,
              u.display_name AS user_name, u.username AS user_username,
              a.name AS application_name, a.kind AS application_kind,
              a.icon AS application_icon, a.category AS application_category,
              h.name AS host_name
         FROM sessions s
         JOIN users u ON u.id=s.user_id
         JOIN applications a ON a.id=s.application_id
         JOIN hosts h ON h.id=s.host_id
        WHERE s.org_id=$1
          AND ($2::text IS NULL OR s.status=$2)
          AND ($3::text IS NULL OR u.display_name ILIKE $3 OR u.username ILIKE $3 OR a.name ILIKE $3 OR h.name ILIKE $3)
        ORDER BY s.created_at DESC LIMIT $4 OFFSET $5`,
      [auth.user.orgId, status ?? null, search, query.pageSize, (query.page - 1) * query.pageSize],
    );
    const total = await db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM sessions s JOIN users u ON u.id=s.user_id JOIN applications a ON a.id=s.application_id JOIN hosts h ON h.id=s.host_id
        WHERE s.org_id=$1 AND ($2::text IS NULL OR s.status=$2)
          AND ($3::text IS NULL OR u.display_name ILIKE $3 OR u.username ILIKE $3 OR a.name ILIKE $3 OR h.name ILIKE $3)`,
      [auth.user.orgId, status ?? null, search],
    );
    return reply.send({ sessions: rows.rows, meta: { page: query.page, pageSize: query.pageSize, total: Number(total.rows[0]?.count ?? 0) } });
  });

  app.get("/api/v1/admin/sessions/:id", async (req, reply) => {
    const auth = requirePermission(req, "sessions.read");
    const params = req.params as { id: string };
    const row = await db.query(
      `SELECT s.*, u.display_name AS user_name, u.username AS user_username, a.name AS application_name, h.name AS host_name
         FROM sessions s JOIN users u ON u.id=s.user_id JOIN applications a ON a.id=s.application_id JOIN hosts h ON h.id=s.host_id
        WHERE s.id=$1 AND s.org_id=$2`,
      [params.id, auth.user.orgId],
    );
    if (!row.rows[0]) throw notFound("نشست یافت نشد");
    return reply.send({ session: row.rows[0] });
  });

  app.get("/api/v1/admin/sessions/:id/events", async (req, reply) => {
    const auth = requirePermission(req, "sessions.read");
    const params = req.params as { id: string };
    const session = await getSession(db, params.id);
    if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
    const events = await db.query("SELECT id, type, detail, created_at FROM session_events WHERE session_id=$1 ORDER BY created_at ASC", [params.id]);
    return reply.send({ events: events.rows });
  });

  app.get("/api/v1/admin/sessions/:id/transfers", async (req, reply) => {
    const auth = requirePermission(req, "sessions.read");
    const params = req.params as { id: string };
    const session = await getSession(db, params.id);
    if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
    // Admin view is metadata-only: no remote path, hash, or agent token.
    const rows = await db.query<{
      id: string;
      direction: "upload" | "download";
      filename: string;
      size_bytes: string | number;
      status: string;
      error: string | null;
      created_at: Date;
      completed_at: Date | null;
    }>(
      `SELECT id, direction, filename, size_bytes, status, error, created_at, completed_at
         FROM file_transfers
        WHERE session_id=$1 AND org_id=$2
        ORDER BY created_at DESC
        LIMIT 100`,
      [params.id, auth.user.orgId],
    );
    return reply.send({
      transfers: rows.rows.map((row) => ({
        id: row.id,
        direction: row.direction,
        filename: row.filename,
        sizeBytes: Number(row.size_bytes),
        status: row.status,
        error: row.error,
        createdAt: row.created_at,
        completedAt: row.completed_at,
      })),
    });
  });

  app.post("/api/v1/admin/sessions/:id/terminate", async (req, reply) => {
    const auth = requirePermission(req, "sessions.manage");
    assertCsrf(req);
    const body = parseBody(TerminateSchema, req.body ?? {});
    const params = req.params as { id: string };
    const session = await getSession(db, params.id);
    if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
    const result = await terminateSession(db, hub, params.id, body.reason, {
      type: "admin",
      id: auth.user.id,
      label: auth.user.username,
    });
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "session",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "session.admin_terminated",
      objectType: "session",
      objectId: params.id,
      ip: clientIp(req),
      detail: { reason: body.reason },
    });
    return reply.send({ ok: true, alreadyEnded: result.alreadyEnded });
  });

  app.post("/api/v1/admin/sessions/:id/message", async (req, reply) => {
    const auth = requirePermission(req, "sessions.manage");
    assertCsrf(req);
    const body = parseBody(MessageSchema, req.body);
    const params = req.params as { id: string };
    const session = await getSession(db, params.id);
    if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
    hub.sendToSessionClients(params.id, { type: "notice", message: body.text });
    await recordSessionEvent(db, params.id, "message", { text: body.text, actor: auth.user.username });
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "session",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "session.message_sent",
      objectType: "session",
      objectId: params.id,
      ip: clientIp(req),
    });
    return reply.send({ ok: true, deliveredTo: hub.sessionClientCount(params.id) });
  });

  app.post("/api/v1/admin/sessions/:id/shadow", async (req, reply) => {
    // Read permission gates discovery; createObserverSession enforces the
    // stronger interactive permission (sessions.manage / sessions.shadow).
    const auth = requirePermission(req, "sessions.read");
    assertCsrf(req);
    const params = req.params as { id: string };
    const session = await getSession(db, params.id);
    if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
    // An observer may not outlive the owner: require a live owner socket now.
    if (hub.ownerClientCount(params.id) === 0) {
      throw conflict("کاربر نشست در این لحظه متصل نیست؛ مشاهده ممکن نیست", "OWNER_NOT_CONNECTED");
    }
    const created = await createObserverSession(db, config, {
      session,
      observer: {
        id: auth.user.id,
        orgId: auth.user.orgId,
        username: auth.user.username,
        displayName: auth.user.displayName,
      },
      permissions: auth.user.permissions,
      authSessionId: auth.sessionId,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.code(201).send({
      observerId: created.observer.id,
      sessionId: created.observer.session_id,
      mode: "read-only",
      ticket: created.ticket,
      observeUrl: `/admin/sessions/${created.observer.session_id}/observe`,
      observeUntil: created.observer.expires_at.toISOString(),
      ticketExpiresAt: created.ticketExpiresAt.toISOString(),
    } satisfies SessionShadowTicket);
  });

  app.delete("/api/v1/admin/sessions/:id/shadow", async (req, reply) => {
    const auth = requirePermission(req, "sessions.read");
    assertCsrf(req);
    const params = req.params as { id: string };
    const session = await getSession(db, params.id);
    if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
    const ended = await endObserversForAdmin(db, params.id, auth.user.id, "admin_ended", {
      type: "user",
      id: auth.user.id,
      label: auth.user.username,
    });
    return reply.send({ ok: true, ended });
  });

  app.get("/api/v1/admin/sessions/:id/recordings", async (req, reply) => {
    const auth = requirePermission(req, "sessions.read");
    const params = req.params as { id: string };
    const session = await getSession(db, params.id);
    if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
    const frames = await listRecordings(config, params.id);
    const video = await listRecordingVideo(config, params.id);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "security",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "session.recording_viewed",
      objectType: "session",
      objectId: params.id,
      ip: clientIp(req),
      detail: { frames: frames.length, videoChunks: video?.chunks ?? 0 },
    });
    return reply.send({ frames, video });
  });

  app.get("/api/v1/admin/sessions/:id/recording.webm", async (req, reply) => {
    const auth = requirePermission(req, "sessions.read");
    const params = req.params as { id: string };
    const session = await getSession(db, params.id);
    if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
    const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : undefined;
    const result = await openRecordingVideo(config, params.id, rangeHeader);
    if (result === "invalid-range") {
      return reply.code(416).send();
    }
    if (!result) throw notFound("ضبط ویدئویی یافت نشد");
    reply.header("content-type", result.contentType);
    reply.header("accept-ranges", "bytes");
    reply.header("cache-control", "private, max-age=60");
    reply.header("content-length", String(result.end - result.start + 1));
    if (result.partial) reply.code(206).header("content-range", `bytes ${result.start}-${result.end}/${result.total}`);
    return reply.send(result.stream);
  });

  app.get("/api/v1/admin/sessions/:id/recordings/:seq", async (req, reply) => {
    const auth = requirePermission(req, "sessions.read");
    const params = req.params as { id: string; seq: string };
    const session = await getSession(db, params.id);
    if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
    const seq = Number(params.seq);
    if (!Number.isInteger(seq) || seq < 0) throw notFound("فریم یافت نشد");
    const frame = await openRecordingFrame(config, params.id, seq);
    if (!frame) throw notFound("فریم یافت نشد");
    reply.header("cache-control", "private, max-age=60");
    return reply.type(frame.contentType).send(frame.stream);
  });
}
