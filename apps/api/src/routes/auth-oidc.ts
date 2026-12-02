import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import { assertCsrf, clientIp, requireAuth, requirePermission, userAgent } from "../auth/context.js";
import {
  OIDC_BINDING_COOKIE,
  OIDC_SETTINGS_KEY,
  OidcService,
  effectiveOidcSettings,
  listLinkedIdentities,
  unlinkIdentity,
} from "../auth/oidc.js";
import { setSessionCookies } from "./auth.js";
import { ApiError, badRequest, notFound, parseBody, serviceUnavailable } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";

const OidcSettingsUpdateSchema = z
  .object({
    autoProvision: z.boolean().optional(),
    autoLinkByEmail: z.boolean().optional(),
  })
  .strict();

function portalUrl(config: RuntimeConfig, path: string): string {
  return new URL(path, config.PUBLIC_ORIGIN).toString();
}

function loginErrorUrl(config: RuntimeConfig, code: string): string {
  return portalUrl(config, `/login?oidc_error=${encodeURIComponent(code)}`);
}

/**
 * Generic OIDC SSO routes. Public endpoints fail closed when OIDC is not
 * configured; the callback always redirects to the portal and never returns
 * provider tokens or error bodies to the browser.
 */
export async function registerOidcRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig },
): Promise<void> {
  const { db, config } = deps;
  const service = config.oidc ? new OidcService(db, config, config.oidc) : null;
  const rateLimit = { max: config.LOGIN_RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" } as const;

  app.get("/api/v1/auth/oidc/status", async (_req, reply) => {
    return reply.send({
      configured: Boolean(config.oidc),
      providerName: config.oidc?.providerName ?? null,
      startUrl: config.oidc ? "/api/v1/auth/oidc/start" : null,
    });
  });

  app.get("/api/v1/auth/oidc/start", { config: { rateLimit } }, async (req, reply) => {
    if (!service || !config.oidc) {
      throw serviceUnavailable("ورود یکپارچه پیکربندی نشده است", "OIDC_NOT_CONFIGURED");
    }
    const query = req.query as { returnTo?: unknown };
    const returnTo = typeof query.returnTo === "string" ? query.returnTo : undefined;
    let started: Awaited<ReturnType<OidcService["begin"]>>;
    try {
      started = await service.begin({ returnTo });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "OIDC_UNAVAILABLE";
      return reply.redirect(loginErrorUrl(config, code), 302);
    }
    reply.setCookie(OIDC_BINDING_COOKIE, started.bindingToken, {
      path: "/api/v1/auth/oidc",
      httpOnly: true,
      sameSite: "lax",
      secure: config.secureCookies,
      expires: started.expiresAt,
    });
    return reply.redirect(started.url, 302);
  });

  app.get("/api/v1/auth/oidc/callback", { config: { rateLimit } }, async (req, reply) => {
    reply.clearCookie(OIDC_BINDING_COOKIE, { path: "/api/v1/auth/oidc" });
    if (!service || !config.oidc) {
      return reply.redirect(loginErrorUrl(config, "OIDC_NOT_CONFIGURED"), 302);
    }
    try {
      const completed = await service.complete({
        query: req.query as Record<string, unknown>,
        bindingToken: req.cookies[OIDC_BINDING_COOKIE],
        meta: { ip: clientIp(req), userAgent: userAgent(req) },
      });
      setSessionCookies(
        reply,
        config,
        completed.result.sessionToken,
        completed.result.csrfToken,
        completed.result.expiresAt,
      );
      return reply.redirect(portalUrl(config, completed.returnTo), 302);
    } catch (error) {
      // Do not include error.message/details: provider errors can carry codes,
      // tokens or response bodies. Only a stable application code is exposed.
      const code = error instanceof ApiError ? error.code : "OIDC_EXCHANGE_FAILED";
      return reply.redirect(loginErrorUrl(config, code), 302);
    }
  });

  app.get("/api/v1/auth/oidc/identities", async (req, reply) => {
    const auth = requireAuth(req);
    return reply.send(await listLinkedIdentities(db, config, auth.user.id));
  });

  app.delete("/api/v1/auth/oidc/identities/:id", async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    const removed = await unlinkIdentity(db, config, auth.user.id, params.id);
    if (!removed) throw notFound("هویت خارجی متصل‌شده یافت نشد");
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "auth.oidc_identity_unlinked",
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { provider: removed.providerName },
    });
    return reply.send({ ok: true });
  });

  // ---------------- Admin configuration / visibility ----------------

  app.get("/api/v1/admin/identity/oidc", async (req, reply) => {
    const auth = requirePermission(req, "settings.read");
    const effective = await effectiveOidcSettings(db, config, auth.user.orgId);
    const count = (
      await db.query<{ count: string }>("SELECT count(*)::text AS count FROM external_identities WHERE org_id=$1", [
        auth.user.orgId,
      ])
    ).rows[0];
    return reply.send({
      oidc: {
        configured: Boolean(config.oidc),
        providerName: config.oidc?.providerName ?? null,
        // Public client metadata only. The client secret is never returned.
        issuer: config.oidc?.issuer ?? null,
        clientId: config.oidc?.clientId ?? null,
        redirectUri: config.oidc?.redirectUri ?? null,
        scopes: config.oidc?.scopes ?? [],
        defaultRole: config.oidc?.defaultRole ?? null,
        autoProvision: effective.autoProvision,
        autoProvisionDefault: config.oidc?.autoProvision ?? false,
        autoLinkByEmail: effective.autoLinkByEmail,
        autoLinkByEmailDefault: config.oidc?.autoLinkByEmail ?? false,
        linkedIdentities: Number(count?.count ?? 0),
      },
    });
  });

  app.patch("/api/v1/admin/identity/oidc", async (req, reply) => {
    const auth = requirePermission(req, "settings.write");
    assertCsrf(req);
    if (!config.oidc) throw badRequest("ورود یکپارچه پیکربندی نشده است");
    const body = parseBody(OidcSettingsUpdateSchema, req.body);
    if (body.autoProvision === undefined && body.autoLinkByEmail === undefined) {
      throw badRequest("حداقل یک تنظیم باید تغییر کند");
    }
    const patch: Record<string, boolean> = {};
    if (body.autoProvision !== undefined) patch.autoProvision = body.autoProvision;
    if (body.autoLinkByEmail !== undefined) patch.autoLinkByEmail = body.autoLinkByEmail;
    await db.query(
      `INSERT INTO settings (org_id, key, value) VALUES ($1,$2,$3::jsonb)
       ON CONFLICT (org_id, key) DO UPDATE SET value = settings.value || EXCLUDED.value, updated_at = now()`,
      [auth.user.orgId, OIDC_SETTINGS_KEY, JSON.stringify(patch)],
    );
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "settings.oidc_updated",
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { ...patch },
    });
    const effective = await effectiveOidcSettings(db, config, auth.user.orgId);
    return reply.send({ ok: true, oidc: effective });
  });
}
