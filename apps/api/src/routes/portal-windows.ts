import type { FastifyInstance } from "fastify";
import { BrokerSessionCreateSchema } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requireAuth, userAgent } from "../auth/context.js";
import { badRequest, notFound, parseBody } from "../lib/errors.js";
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
      userLabel: auth.user.email,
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
      userLabel: auth.user.email,
      sessionId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.send({ ok: true });
  });
}
