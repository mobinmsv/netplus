import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requireAuth, requirePasswordCurrent, userAgent } from "../auth/context.js";
import { listEffectiveApplications } from "../services/authorization.js";
import { launchApplication, reconnectSession, terminateSession, getSessionForUser, chooseHostForApplication } from "../services/sessions.js";
import { badRequest, notFound, parseBody, forbidden, serviceUnavailable } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { defaultMonitor, monitorsFromCapabilities } from "../services/display.js";
import { resolveApplicationIcon } from "../services/app-icon.js";
import { mintSessionHandoff, redeemSessionHandoff } from "../services/session-handoff.js";

const PreferencesSchema = z
  .object({
    locale: z.enum(["fa", "en"]).optional(),
    theme: z.enum(["lapis", "light"]).optional(),
    favorites: z.array(z.string().uuid()).max(100).optional(),
  })
  .strict();

const LaunchSchema = z
  .object({
    /** Desktop sessions only; validated against the selected host's hello. */
    monitorId: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  })
  .strict();

const HandoffRedeemSchema = z
  .object({
    token: z.string().trim().min(1).max(200),
  })
  .strict();

export async function registerPortalRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, config, hub } = deps;

  app.get("/api/v1/portal/applications", async (req, reply) => {
    const auth = requireAuth(req);
    const effective = await listEffectiveApplications(db, auth.user.orgId, auth.user.id);
    const org = (await db.query<{ maintenance_mode: boolean }>("SELECT maintenance_mode FROM organizations WHERE id=$1", [auth.user.orgId])).rows[0];
    const prefs = (await db.query<{ favorites: string[]; locale: string; theme: string }>(
      "SELECT favorites, locale, theme FROM user_preferences WHERE user_id=$1",
      [auth.user.id],
    )).rows[0];
    const favorites = new Set(prefs?.favorites ?? []);
    const allowed = effective.filter((e) => e.decision.allowed);
    return reply.send({
      applications: allowed.map(({ application, decision }) => ({
        id: application.id,
        name: application.name,
        description: application.description,
        category: application.category,
        kind: application.kind,
        icon: application.icon || `/api/v1/portal/applications/${application.id}/icon`,
        hostId: application.host_id,
        policy: decision.policy,
        favorite: favorites.has(application.id),
      })),
      categories: [...new Set(allowed.map((e) => e.application.category))].sort(),
      preferences: { locale: prefs?.locale ?? "fa", theme: prefs?.theme ?? "lapis" },
      maintenanceMode: org?.maintenance_mode ?? false,
    });
  });

  app.get("/api/v1/portal/applications/:id", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string };
    const effective = await listEffectiveApplications(db, auth.user.orgId, auth.user.id);
    const found = effective.find((e) => e.application.id === params.id);
    if (!found) throw notFound("برنامه یافت نشد");
    if (!found.decision.allowed) throw forbidden("دسترسی به این برنامه مجاز نیست", "APPLICATION_ACCESS_DENIED");
    return reply.send({
      application: {
        id: found.application.id,
        name: found.application.name,
        description: found.application.description,
        category: found.application.category,
        kind: found.application.kind,
        icon: found.application.icon || `/api/v1/portal/applications/${found.application.id}/icon`,
        policy: found.decision.policy,
      },
    });
  });

  // Original executable icon for the portal/desktop. Local best-effort; the
  // browser falls back to a letter tile when the executable is on a remote
  // host or has no extractable icon.
  app.get("/api/v1/portal/applications/:id/icon", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string };
    const effective = await listEffectiveApplications(db, auth.user.orgId, auth.user.id);
    const found = effective.find((entry) => entry.application.id === params.id);
    if (!found) throw notFound("برنامه یافت نشد");
    if (!found.decision.allowed) throw forbidden("دسترسی به این برنامه مجاز نیست", "APPLICATION_ACCESS_DENIED");
    if (found.application.icon) {
      // A configured icon is authoritative; do not bypass it with a local path.
      throw notFound("آیکون اختصاصی است");
    }
    const png = await resolveApplicationIcon(found.application.executable_path);
    if (!png) throw notFound("آیکون در دسترس نیست");
    return reply.header("cache-control", "private, max-age=86400").type("image/png").send(png);
  });

  app.get("/api/v1/portal/applications/:id/displays", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string };
    const effective = await listEffectiveApplications(db, auth.user.orgId, auth.user.id);
    const found = effective.find((entry) => entry.application.id === params.id);
    if (!found) throw notFound("برنامه یافت نشد");
    if (!found.decision.allowed) throw forbidden("دسترسی به این برنامه مجاز نیست", "APPLICATION_ACCESS_DENIED");
    if (found.application.kind !== "desktop") {
      return reply.send({ monitors: [], defaultMonitorId: null, canSelect: false });
    }
    const host = await chooseHostForApplication(db, auth.user.orgId, found.application, hub);
    if (!host) return reply.send({ monitors: [], defaultMonitorId: null, canSelect: false });
    const hostRow = (await db.query<{ capabilities: unknown }>("SELECT capabilities FROM hosts WHERE id=$1", [host.id])).rows[0];
    const monitors = monitorsFromCapabilities(hostRow?.capabilities);
    return reply.send({
      monitors,
      defaultMonitorId: defaultMonitor(monitors)?.id ?? null,
      canSelect: monitors.length > 1,
    });
  });

  app.post("/api/v1/portal/applications/:id/launch", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePasswordCurrent(req);
    assertCsrf(req);
    const org = (await db.query<{ maintenance_mode: boolean }>("SELECT maintenance_mode FROM organizations WHERE id=$1", [auth.user.orgId])).rows[0];
    if (org?.maintenance_mode && !auth.user.roleKeys.includes("super_admin")) {
      throw serviceUnavailable("سامانه در حال تعمیرات است؛ اجرای برنامه موقتاً غیرفعال است", "MAINTENANCE_MODE");
    }
    const params = req.params as { id: string };
    const body = req.body === undefined || req.body === null ? {} : parseBody(LaunchSchema, req.body);
    const result = await launchApplication(db, config, hub, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      userLabel: auth.user.email,
      applicationId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      authSessionId: auth.sessionId,
      ...(body.monitorId !== undefined ? { monitorId: body.monitorId } : {}),
    });
    return reply.code(201).send({
      sessionId: result.session.id,
      status: "launching",
      wsToken: result.sessionToken,
      wsTokenExpiresAt: result.sessionTokenExpiresAt.toISOString(),
      application: {
        id: result.application.id,
        name: result.application.name,
        kind: result.application.kind,
      },
    });
  });

  app.get("/api/v1/portal/sessions/:id/display", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string };
    const session = await getSessionForUser(db, auth.user.id, params.id);
    if (!session) throw notFound("نشست یافت نشد");
    const application = (
      await db.query<{ kind: "application" | "desktop" }>("SELECT kind FROM applications WHERE id=$1 AND org_id=$2", [
        session.application_id,
        session.org_id,
      ])
    ).rows[0];
    const hostRow = (await db.query<{ capabilities: unknown }>("SELECT capabilities FROM hosts WHERE id=$1", [session.host_id])).rows[0];
    const monitors = monitorsFromCapabilities(hostRow?.capabilities);
    const metadata = session.metadata as { monitorId?: unknown };
    const stored = typeof metadata.monitorId === "number" && Number.isInteger(metadata.monitorId) ? metadata.monitorId : null;
    const current = monitors.find((monitor) => monitor.id === stored)?.id ?? defaultMonitor(monitors)?.id ?? null;
    return reply.send({
      monitors,
      monitorId: current,
      applicationKind: application?.kind ?? "application",
      canSwitch:
        application?.kind === "desktop" &&
        monitors.length > 1 &&
        session.status === "running" &&
        hub.isOnline(session.host_id),
    });
  });

  app.get("/api/v1/portal/sessions", async (req, reply) => {
    const auth = requireAuth(req);
    const rows = await db.query(
      `SELECT s.id, s.status, s.created_at, s.connected_at, s.ended_at, s.end_reason, s.metadata,
              a.id AS application_id, a.name AS application_name, a.kind AS application_kind,
              a.icon AS application_icon, a.category AS application_category, h.name AS host_name
         FROM sessions s
         JOIN applications a ON a.id=s.application_id
         JOIN hosts h ON h.id=s.host_id
        WHERE s.user_id=$1 AND s.status IN ('requested','launching','running','disconnected')
        ORDER BY s.created_at DESC`,
      [auth.user.id],
    );
    return reply.send({ sessions: rows.rows });
  });

  app.post("/api/v1/portal/sessions/:id/reconnect", async (req, reply) => {
    const auth = requirePasswordCurrent(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    const result = await reconnectSession(db, config, hub, auth.user.id, params.id, auth.sessionId);
    return reply.send({
      sessionId: result.session.id,
      wsToken: result.token,
      expiresAt: result.expiresAt.toISOString(),
      status: result.session.status,
    });
  });

  // REF-013: hand a running session to the user's phone. The token is not a
  // credential; the phone signs in normally and only then redeems it.
  app.post("/api/v1/portal/sessions/:id/handoff", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePasswordCurrent(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    const result = await mintSessionHandoff(db, config, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      userLabel: auth.user.email,
      sessionId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.header("cache-control", "no-store").send({ url: result.url, expiresAt: result.expiresAt.toISOString() });
  });

  app.post("/api/v1/portal/handoffs/redeem", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePasswordCurrent(req);
    assertCsrf(req);
    const body = parseBody(HandoffRedeemSchema, req.body ?? {});
    const result = await redeemSessionHandoff(db, config, hub, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      userLabel: auth.user.email,
      token: body.token,
      authSessionId: auth.sessionId,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.header("cache-control", "no-store").send({
      sessionId: result.sessionId,
      wsToken: result.wsToken,
      expiresAt: result.expiresAt.toISOString(),
    });
  });

  app.delete("/api/v1/portal/sessions/:id", async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    const session = await getSessionForUser(db, auth.user.id, params.id);
    if (!session) throw notFound("نشست یافت نشد");
    const result = await terminateSession(db, hub, session.id, "user_requested", {
      type: "user",
      id: auth.user.id,
      label: auth.user.email,
    });
    return reply.send({ ok: true, ended: !result.alreadyEnded });
  });

  app.get("/api/v1/portal/preferences", async (req, reply) => {
    const auth = requireAuth(req);
    const prefs = (await db.query("SELECT locale, theme, favorites FROM user_preferences WHERE user_id=$1", [auth.user.id])).rows[0];
    return reply.send(prefs ?? { locale: "fa", theme: "lapis", favorites: [] });
  });

  app.put("/api/v1/portal/preferences", async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const body = parseBody(PreferencesSchema, req.body);
    let favorites = body.favorites;
    if (favorites) {
      const allowed = await listEffectiveApplications(db, auth.user.orgId, auth.user.id);
      const allowedIds = new Set(allowed.filter((e) => e.decision.allowed).map((e) => e.application.id));
      if (favorites.some((id) => !allowedIds.has(id))) throw badRequest("برنامه‌ی موردعلاقه معتبر نیست");
    }
    await db.query(
      `INSERT INTO user_preferences (user_id, locale, theme, favorites)
       VALUES ($1, coalesce($2,'fa'), coalesce($3,'lapis'), coalesce($4,'{}'::uuid[]))
       ON CONFLICT (user_id) DO UPDATE SET
         locale = coalesce($2, user_preferences.locale),
         theme = coalesce($3, user_preferences.theme),
         favorites = coalesce($4, user_preferences.favorites),
         updated_at = now()`,
      [auth.user.id, body.locale ?? null, body.theme ?? null, favorites ?? null],
    );
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "audit",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "portal.preferences_updated",
      ip: clientIp(req),
    });
    return reply.send({ ok: true });
  });
}
