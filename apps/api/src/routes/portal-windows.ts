import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { BrokerSessionCreateSchema } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requireAuth, userAgent } from "../auth/context.js";
import { badRequest, forbidden, notFound, parseBody } from "../lib/errors.js";
import { getSessionForUser } from "../services/sessions.js";
import {
  attachBrokerSession,
  createBrokerSession,
  detachBrokerSession,
  disconnectBrokerSession,
  getHostCapacity,
  listBrokerSessions,
  logoffBrokerSession,
  requireLinkedWindowsIdentity,
} from "../services/multi-user-broker.js";

/**
 * Multi-user session broker API.
 *
 * Every route is the authenticated owner's own data. Session ownership is
 * enforced by user_id AND the linked Windows SID; a session is never handed to
 * another NetPlus user. Allocation is capability-gated by the broker service.
 */
export async function registerPortalWindowsRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, config, hub } = deps;

  app.get("/api/v1/portal/windows/identity", async (req, reply) => {
    const auth = requireAuth(req);
    const identity = await requireLinkedWindowsIdentity(db, auth.user.orgId, auth.user.id).catch(() => null);
    if (!identity) throw notFound("هویت ویندوزی متصل نشده است");
    return reply.send({
      identity: {
        sid: identity.sid,
        username: identity.username,
        domain: identity.domain,
        provider: identity.provider,
        disabled: identity.disabled,
      },
    });
  });

  app.get("/api/v1/portal/windows/sessions", async (req, reply) => {
    const auth = requireAuth(req);
    const sessions = await listBrokerSessions(db, auth.user.orgId, auth.user.id);
    return reply.send({
      sessions: sessions.map((session) => ({
        id: session.id,
        status: session.status,
        applicationId: session.application_id,
        applicationName: session.application_name,
        applicationKind: session.application_kind,
        hostId: session.host_id,
        hostName: session.host_name,
        windowsSid: session.windows_sid,
        createdAt: session.created_at,
        connectedAt: session.connected_at,
        endedAt: session.ended_at,
        endReason: session.end_reason,
      })),
    });
  });

  app.get("/api/v1/portal/windows/capacity", async (req, reply) => {
    const auth = requireAuth(req);
    const query = req.query as { hostId?: string };
    if (!query.hostId || !/^[0-9a-f-]{36}$/i.test(query.hostId)) {
      throw badRequest("شناسه‌ی میزبان معتبر نیست");
    }
    const capacity = await getHostCapacity(db, auth.user.orgId, auth.user.id, query.hostId);
    return reply.send(capacity);
  });

  app.post("/api/v1/portal/windows/sessions", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const body = parseBody(BrokerSessionCreateSchema, req.body ?? {});
    const result = await createBrokerSession(db, config, hub, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      userLabel: auth.user.username,
      authSessionId: auth.sessionId,
      applicationId: body.applicationId,
      ip: clientIp(req),
      userAgent: userAgent(req),
      ...(body.monitorId !== undefined ? { monitorId: body.monitorId } : {}),
    });
    return reply.code(201).send({
      sessionId: result.session.id,
      status: result.session.status,
      wsToken: result.token,
      wsTokenExpiresAt: result.expiresAt.toISOString(),
      reused: result.reused,
      windowsSid: result.session.windows_sid,
      application: {
        id: result.application.id,
        name: result.application.name,
        kind: result.application.kind,
      },
    });
  });


  app.get("/api/v1/portal/windows/applications", async (req, reply) => {
    const auth = requireAuth(req);
    const identity = await requireLinkedWindowsIdentity(db, auth.user.orgId, auth.user.id);
    const rows = await db.query<{
      id: string;
      application_id: string;
      user_id: string;
      windows_sid: string | null;
      host_id: string;
      pid: number | null;
      status: string;
      lifecycle_state: string | null;
      created_at: Date;
      connected_at: Date | null;
      last_heartbeat_at: Date | null;
      metadata: Record<string, unknown>;
      name: string;
      kind: string;
      executable_path: string;
      inventory: { apps?: { executablePath?: string; publisher?: string }[] } | null;
      worker_state: string | null;
      worker_heartbeat: Date | null;
    }>(
      `SELECT s.id, s.application_id, s.user_id, s.windows_sid, s.host_id, s.pid, s.status,
              s.lifecycle_state, s.created_at, s.connected_at, s.last_heartbeat_at, s.metadata,
              a.name, a.kind, a.executable_path, h.inventory,
              w.state AS worker_state, w.heartbeat_at AS worker_heartbeat
         FROM sessions s
         JOIN applications a ON a.id=s.application_id
         JOIN hosts h ON h.id=s.host_id
         LEFT JOIN session_workers w ON w.session_id=s.id
        WHERE s.org_id=$1 AND s.user_id=$2 AND s.windows_sid=$3
          AND s.status IN ('requested','launching','running','disconnected')
        ORDER BY s.created_at DESC`,
      [auth.user.orgId, auth.user.id, identity.sid],
    );
    const canSeePath = auth.user.permissions.includes("applications.read");
    return reply.send({
      applications: rows.rows.map((row) => {
        const publisher =
          row.inventory?.apps?.find((app) => app.executablePath === row.executable_path)?.publisher ?? null;
        return {
          applicationId: row.application_id,
          applicationName: row.name,
          applicationKind: row.kind,
          ...(canSeePath ? { executablePath: row.executable_path } : {}),
          publisher,
          userId: row.user_id,
          windowsSid: row.windows_sid,
          sessionId: row.id,
          processId: row.pid,
          launchState: row.status,
          lifecycleState: row.lifecycle_state,
          windowState: typeof row.metadata?.windowState === "string" ? row.metadata.windowState : null,
          startedAt: row.connected_at ?? row.created_at,
          lastActivity: row.last_heartbeat_at,
          workerHealth: row.worker_state,
          workerHeartbeat: row.worker_heartbeat,
          /** Opaque reference; the raw HWND is never exposed. */
          windowRef: `w_${row.id}`,
        };
      }),
    });
  });

  app.post("/api/v1/portal/windows/sessions/:id/window", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    const body = z.object({ action: z.enum(["minimize", "maximize", "restore", "focus"]) }).strict().parse(req.body ?? {});
    const identity = await requireLinkedWindowsIdentity(db, auth.user.orgId, auth.user.id);
    const session = await getSessionForUser(db, auth.user.id, params.id);
    if (!session || session.org_id !== auth.user.orgId) throw notFound("نشست یافت نشد");
    if (session.windows_sid && session.windows_sid.toUpperCase() !== identity.sid.toUpperCase()) {
      throw forbidden("این نشست به هویت ویندوزی دیگری تعلق دارد", "SESSION_OWNERSHIP_MISMATCH");
    }
    const application = (
      await db.query<{ kind: string }>("SELECT kind FROM applications WHERE id=$1 AND org_id=$2", [
        session.application_id,
        auth.user.orgId,
      ])
    ).rows[0];
    if (application?.kind !== "application") {
      throw badRequest("عملیات پنجره فقط برای نشست یک برنامه‌ی منتشرشده مجاز است", "WINDOW_NOT_APPLICATION");
    }
    const sent = hub.sendToAgent(session.host_id, {
      type: "session.window",
      sessionId: session.id,
      action: body.action,
    });
    if (!sent) throw badRequest("میزبان در دسترس نیست", "HOST_OFFLINE");
    return reply.send({ ok: true, action: body.action });
  });

  app.post("/api/v1/portal/windows/sessions/:id/attach", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    const result = await attachBrokerSession(db, config, hub, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      sessionId: params.id,
      authSessionId: auth.sessionId,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.send({
      sessionId: result.session.id,
      status: result.session.status,
      wsToken: result.token,
      wsTokenExpiresAt: result.expiresAt.toISOString(),
    });
  });

  app.post("/api/v1/portal/windows/sessions/:id/detach", async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    await detachBrokerSession(db, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      sessionId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.send({ ok: true });
  });

  app.post("/api/v1/portal/windows/sessions/:id/disconnect", async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    const result = await disconnectBrokerSession(db, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      sessionId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.send({ ok: true, status: result.session.status });
  });

  app.post("/api/v1/portal/windows/sessions/:id/reconnect", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    const result = await attachBrokerSession(db, config, hub, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      sessionId: params.id,
      authSessionId: auth.sessionId,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.send({
      sessionId: result.session.id,
      status: result.session.status,
      wsToken: result.token,
      wsTokenExpiresAt: result.expiresAt.toISOString(),
    });
  });

  app.post("/api/v1/portal/windows/sessions/:id/logoff", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    await logoffBrokerSession(db, hub, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      userLabel: auth.user.username,
      sessionId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.send({ ok: true });
  });
}
