import { createPublicKey, createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HostCapabilitySchema, HostDiscoveryReportSchema, HostEnrollSchema, HostUpdateSchema, PaginationSchema, type HostResourceInfo } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requirePermission, requireRecentAuth, userAgent } from "../auth/context.js";
import { badRequest, conflict, notFound, parseBody } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { randomToken, sha256Hex } from "../lib/crypto.js";
import { hostIsolationSummary, type HostCapabilities } from "../services/isolation.js";

const TokenCreateSchema = z.object({ expiresMinutes: z.number().int().min(5).max(1440).default(15) }).strict();

export async function registerHostRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, config, hub } = deps;

  /** Persists only the capability summary (never the account list). */
  const storeHostCapability = async (
    hostId: string,
    orgId: string,
    capability: unknown,
    resources?: HostResourceInfo | null,
  ): Promise<void> => {
    const row = await db.query<{ capabilities: unknown }>(
      "SELECT capabilities FROM hosts WHERE id=$1 AND org_id=$2",
      [hostId, orgId],
    );
    if (!row.rows[0]) return;
    const current = (row.rows[0].capabilities ?? {}) as Record<string, unknown>;
    await db.query("UPDATE hosts SET capabilities=$2 WHERE id=$1", [
      hostId,
      JSON.stringify({
        ...current,
        hostCapability: capability,
        ...(resources
          ? { hostResources: resources, hostResourcesAt: resources.collectedAt }
          : {}),
      }),
    ]);
  };

  app.post("/api/v1/hosts/enroll", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const body = parseBody(HostEnrollSchema, req.body);
    const tokenHash = sha256Hex(body.token);
    const token = (
      await db.query<{ id: string; org_id: string; expires_at: Date; used_at: Date | null }>(
        "SELECT id, org_id, expires_at, used_at FROM host_enrollment_tokens WHERE token_hash=$1",
        [tokenHash],
      )
    ).rows[0];
    if (!token || token.used_at || new Date(token.expires_at).getTime() <= Date.now()) {
      throw badRequest("نشانه‌ی ثبت میزبان معتبر یا منقضی نشده نیست", "INVALID_ENROLLMENT_TOKEN");
    }
    try {
      createPublicKey(body.publicKeyPem);
    } catch {
      throw badRequest("کلید عمومی میزبان معتبر نیست", "INVALID_HOST_KEY");
    }
    const client = await db.connect();
    let hostId: string;
    try {
      await client.query("BEGIN");
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO hosts (org_id, name, hostname, os, version, status, public_key_pem, capabilities)
         VALUES ($1,$2,$3,$4,$5,'offline',$6,$7) RETURNING id`,
        [token.org_id, body.name, body.hostname, body.os, body.version, body.publicKeyPem, JSON.stringify(body.capabilities)],
      );
      hostId = inserted.rows[0]!.id;
      const used = await client.query(
        "UPDATE host_enrollment_tokens SET used_at=now(), used_by_host=$2 WHERE id=$1 AND used_at IS NULL",
        [token.id, hostId],
      );
      if (!used.rowCount) throw conflict("نشانه‌ی ثبت قبلاً استفاده شده است", "TOKEN_USED");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      if ((error as { code?: string }).code === "23505") throw conflict("میزبانی با این نام میزبان از قبل ثبت شده است", "HOSTNAME_EXISTS");
      throw error;
    } finally {
      client.release();
    }
    const fingerprint = createHash("sha256").update(body.publicKeyPem).digest("hex").match(/.{2}/g)?.slice(0, 16).join(":") ?? "";
    await recordAudit(db, {
      orgId: token.org_id,
      category: "audit",
      actorType: "agent",
      actorId: hostId,
      actorLabel: body.hostname,
      action: "host.enrolled",
      objectType: "host",
      objectId: hostId,
      ip: clientIp(req),
      detail: { name: body.name, os: body.os, version: body.version, fingerprint },
    });
    return reply.code(201).send({
      hostId,
      controlPublicKey: config.controlKeys.publicKeyPem,
      apiVersion: "v1",
      fingerprint,
    });
  });

  app.post("/api/v1/admin/hosts/enrollment-tokens", async (req, reply) => {
    const auth = requirePermission(req, "hosts.enroll");
    assertCsrf(req);
    requireRecentAuth(req);
    const body = parseBody(TokenCreateSchema, req.body ?? {});
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + body.expiresMinutes * 60_000);
    await db.query("INSERT INTO host_enrollment_tokens (org_id, token_hash, created_by, expires_at) VALUES ($1,$2,$3,$4)", [
      auth.user.orgId,
      sha256Hex(token),
      auth.user.id,
      expiresAt,
    ]);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "audit",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "host.enrollment_token_created",
      ip: clientIp(req),
      detail: { expiresAt: expiresAt.toISOString() },
    });
    return reply.code(201).send({ token, expiresAt: expiresAt.toISOString() });
  });

  app.get("/api/v1/admin/hosts", async (req, reply) => {
    const auth = requirePermission(req, "hosts.read");
    const query = PaginationSchema.parse(req.query ?? {});
    const rows = await db.query(
      `SELECT h.id, h.name, h.hostname, h.os, h.version, h.status, h.maintenance, h.weight, h.last_seen_at, h.connected_at, h.created_at,
              h.capabilities, h.inventory,
              (SELECT count(*)::int FROM sessions s WHERE s.host_id=h.id AND s.status IN ('requested','launching','running','disconnected')) AS active_sessions
         FROM hosts h WHERE h.org_id=$1 ORDER BY h.name LIMIT $2 OFFSET $3`,
      [auth.user.orgId, query.pageSize, (query.page - 1) * query.pageSize],
    );
    const total = await db.query<{ count: string }>("SELECT count(*)::text AS count FROM hosts WHERE org_id=$1", [auth.user.orgId]);
    return reply.send({
      hosts: rows.rows.map((h) => ({
        ...h,
        online: hub.isOnline(String(h.id)),
        inventoryCount: Array.isArray((h.inventory as { apps?: unknown[] })?.apps) ? (h.inventory as { apps: unknown[] }).apps.length : 0,
        isolation: hostIsolationSummary(h.capabilities as HostCapabilities | null),
        capabilities: undefined,
        inventory: undefined,
      })),
      meta: { page: query.page, pageSize: query.pageSize, total: Number(total.rows[0]?.count ?? 0) },
    });
  });

  app.get("/api/v1/admin/hosts/:id", async (req, reply) => {
    const auth = requirePermission(req, "hosts.read");
    const params = req.params as { id: string };
    const row = await db.query("SELECT * FROM hosts WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    const host = row.rows[0];
    if (!host) throw notFound("میزبان یافت نشد");
    return reply.send({ host: { ...host, online: hub.isOnline(params.id), public_key_pem: undefined } });
  });

  app.patch("/api/v1/admin/hosts/:id", async (req, reply) => {
    const auth = requirePermission(req, "hosts.enroll");
    assertCsrf(req);
    const params = req.params as { id: string };
    const body = parseBody(HostUpdateSchema, req.body);
    const existing = await db.query<{ maintenance: boolean }>("SELECT maintenance FROM hosts WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!existing.rows[0]) throw notFound("میزبان یافت نشد");
    const maintenance = body.maintenance ?? existing.rows[0].maintenance;
    await db.query(
      `UPDATE hosts SET name=coalesce($3,name), maintenance=$4, weight=coalesce($5,weight),
        status=CASE WHEN $4 THEN 'maintenance' WHEN $6 THEN 'online' ELSE 'offline' END WHERE id=$1 AND org_id=$2`,
      [params.id, auth.user.orgId, body.name ?? null, maintenance, body.weight ?? null, hub.isOnline(params.id)],
    );
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "host.updated",
      objectType: "host",
      objectId: params.id,
      ip: clientIp(req),
      detail: { fields: Object.keys(body) },
    });
    return reply.send({ ok: true });
  });

  app.delete("/api/v1/admin/hosts/:id", async (req, reply) => {
    const auth = requirePermission(req, "hosts.enroll");
    assertCsrf(req);
    const params = req.params as { id: string };
    const active = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM sessions WHERE host_id=$1 AND status IN ('requested','launching','running','disconnected')",
      [params.id],
    );
    if (Number(active.rows[0]?.count ?? 0) > 0) throw conflict("این میزبان نشست فعال دارد", "HOST_HAS_SESSIONS");
    const result = await db.query("DELETE FROM hosts WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!result.rowCount) throw notFound("میزبان یافت نشد");
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "host.deleted",
      objectType: "host",
      objectId: params.id,
      ip: clientIp(req),
    });
    return reply.send({ ok: true });
  });

  app.get("/api/v1/admin/hosts/:id/inventory", async (req, reply) => {
    const auth = requirePermission(req, "hosts.read");
    const params = req.params as { id: string };
    const row = await db.query<{ inventory: unknown }>("SELECT inventory FROM hosts WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!row.rows[0]) throw notFound("میزبان یافت نشد");
    return reply.send({ inventory: row.rows[0].inventory });
  });

  app.post("/api/v1/admin/hosts/:id/inventory/scan", {
    config: { rateLimit: { max: 6, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePermission(req, "hosts.read");
    assertCsrf(req);
    const params = req.params as { id: string };
    const host = await db.query("SELECT 1 FROM hosts WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!host.rows[0]) throw notFound("میزبان یافت نشد");
    if (!hub.isOnline(params.id)) throw conflict("میزبان آفلاین است", "HOST_OFFLINE");
    let result;
    try {
      result = await hub.requestInventory(params.id, 20_000);
    } catch (error) {
      throw conflict((error as Error).message, "SCAN_FAILED");
    }
    await db.query("UPDATE hosts SET inventory=$2 WHERE id=$1", [params.id, JSON.stringify({ apps: result.apps, scannedAt: result.scannedAt })]);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "host.inventory_scanned",
      objectType: "host",
      objectId: params.id,
      ip: clientIp(req),
      detail: { appCount: result.apps.length },
    });
    return reply.send({ apps: result.apps, scannedAt: result.scannedAt });
  });

  app.get("/api/v1/admin/hosts/:id/capability", async (req, reply) => {
    const auth = requirePermission(req, "hosts.read");
    const params = req.params as { id: string };
    const row = await db.query<{ capabilities: { hostCapability?: unknown } | null }>(
      "SELECT capabilities FROM hosts WHERE id=$1 AND org_id=$2",
      [params.id, auth.user.orgId],
    );
    if (!row.rows[0]) throw notFound("میزبان یافت نشد");
    const capability = row.rows[0].capabilities?.hostCapability ?? null;
    if (!capability) throw conflict("قابلیت میزبان هنوز گزارش نشده است", "HOST_CAPABILITY_NOT_REPORTED");
    return reply.send({ capability });
  });

  app.post("/api/v1/admin/hosts/:id/capability/refresh", {
    config: { rateLimit: { max: 6, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePermission(req, "hosts.discover");
    assertCsrf(req);
    const params = req.params as { id: string };
    const host = await db.query("SELECT 1 FROM hosts WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!host.rows[0]) throw notFound("میزبان یافت نشد");
    if (!hub.isOnline(params.id)) throw conflict("میزبان آفلاین است", "HOST_OFFLINE");
    let message;
    try {
      message = await hub.requestDiscovery(params.id, { includeUsers: false }, 25_000);
    } catch (error) {
      throw conflict((error as Error).message, "DISCOVERY_FAILED");
    }
    if (!message.ok) throw conflict(message.error, "DISCOVERY_FAILED");
    let report;
    try {
      report = HostDiscoveryReportSchema.parse(message.report);
    } catch {
      throw conflict("گزارش کشف میزبان نامعتبر است", "DISCOVERY_INVALID");
    }
    await storeHostCapability(params.id, auth.user.orgId, report.capability, report.resources ?? null);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "host.capability_refreshed",
      objectType: "host",
      objectId: params.id,
      ip: clientIp(req),
      detail: {
        productType: report.capability.os.productType,
        independentSessionSupport: report.capability.independentSessionSupport,
        concurrentSessionCapacity: report.capability.concurrentSessionCapacity,
        warningCount: report.capability.warnings.length,
      },
    });
    return reply.send({ capability: report.capability });
  });

  app.post("/api/v1/admin/hosts/:id/users/discover", {
    config: { rateLimit: { max: 6, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePermission(req, "hosts.discover");
    assertCsrf(req);
    const params = req.params as { id: string };
    const host = await db.query("SELECT 1 FROM hosts WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!host.rows[0]) throw notFound("میزبان یافت نشد");
    if (!hub.isOnline(params.id)) throw conflict("میزبان آفلاین است", "HOST_OFFLINE");
    let message;
    try {
      message = await hub.requestDiscovery(params.id, { includeUsers: true }, 30_000);
    } catch (error) {
      throw conflict((error as Error).message, "DISCOVERY_FAILED");
    }
    if (!message.ok) throw conflict(message.error, "DISCOVERY_FAILED");
    let report;
    try {
      report = HostDiscoveryReportSchema.parse(message.report);
    } catch {
      throw conflict("گزارش کشف میزبان نامعتبر است", "DISCOVERY_INVALID");
    }
    await storeHostCapability(params.id, auth.user.orgId, report.capability, report.resources ?? null);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "host.users_discovered",
      objectType: "host",
      objectId: params.id,
      ip: clientIp(req),
      // Counts/flags only; the account list is not an audit payload.
      detail: {
        userCount: report.users.length,
        sessionCount: report.sessions.length,
        localUsers: report.capability.localUsers,
        domainUsers: report.capability.domainUsers,
        accountDiscovery: report.capability.accountDiscovery,
        usersTruncated: report.usersTruncated,
        sessionsTruncated: report.sessionsTruncated,
      },
    });
    return reply.send({
      capability: report.capability,
      users: report.users,
      sessions: report.sessions,
      usersTruncated: report.usersTruncated,
      sessionsTruncated: report.sessionsTruncated,
    });
  });

  app.post("/api/v1/admin/hosts/:id/ping", async (req, reply) => {
    const auth = requirePermission(req, "hosts.read");
    assertCsrf(req);
    const params = req.params as { id: string };
    const host = await db.query("SELECT 1 FROM hosts WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!host.rows[0]) throw notFound("میزبان یافت نشد");
    const online = hub.isOnline(params.id);
    return reply.send({ online, lastCheckedAt: new Date().toISOString() });
  });

  // Enrollment tokens are intentionally not listable after creation: only the
  // hash is stored and the plaintext is shown once.
}
