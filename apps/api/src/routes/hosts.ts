import { createPublicKey, createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  HostCapabilitySchema,
  HostDiscoveryReportSchema,
  HostEnrollSchema,
  HostUpdateSchema,
  PaginationSchema,
  WindowsAccountCreateInputSchema,
  WindowsAccountSidSchema,
  WindowsAccountsDataSchema,
  type HostResourceInfo,
  type WindowsAccountActionPayload,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requirePermission, requireRecentAuth, userAgent } from "../auth/context.js";
import { ApiError, badRequest, conflict, notFound, parseBody } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { randomToken, sha256Hex } from "../lib/crypto.js";
import { hostIsolationSummary, type HostCapabilities } from "../services/isolation.js";
import {
  evaluateHostReadiness,
  getHostRdpReadiness,
  reconcileHostOnConnect,
  syncRemoteAppsForHost,
  type HostRdpStateRow,
} from "../services/host-rdp.js";
import { reconcileWindowsAccountsForHost } from "../services/windows-provisioning.js";
import { scanHostInventory } from "../services/host-inventory.js";

const TokenCreateSchema = z.object({ expiresMinutes: z.number().int().min(5).max(1440).default(15) }).strict();

/** PATCH accepts exactly one of enabled/rdp; unknown fields are rejected. */
const WindowsAccountPatchSchema = z.union([
  z.strictObject({ enabled: z.boolean() }),
  z.strictObject({ rdp: z.boolean() }),
]);

const WINDOWS_ACCOUNT_ERROR_MESSAGES: Record<string, string> = {
  BLOCKED_PRIVILEGE:
    "عامل میزبان با دسترسی Administrator اجرا نشده است؛ مدیریت حساب‌ها بدون توکن Administrator ممکن نیست.",
  ACCOUNT_EXISTS: "حسابی با این نام از قبل روی میزبان وجود دارد.",
  ACCOUNT_NOT_FOUND: "حساب ویندوزی با این SID روی میزبان یافت نشد.",
  ACCOUNT_HAS_SESSION: "این حساب نشست ویندوز فعال یا قطع‌شده دارد و حذف آن مجاز نیست.",
  PROTECTED_ACCOUNT: "این حساب محافظت‌شده است و تغییر یا حذف آن مجاز نیست.",
  INVALID_USERNAME: "نام کاربری برای حساب محلی ویندوز معتبر نیست.",
  INVALID_PASSWORD: "رمز عبور باید بین ۸ تا ۲۵۶ نویسه باشد.",
  INVALID_DESCRIPTION: "توضیح حساب نباید بیش از ۲۵۶ نویسه باشد.",
  VALIDATION_FAILED: "داده‌های حساب معتبر نیست.",
  PASSWORD_REJECTED: "رمز عبور توسط سیاست رمز عبور ویندوز رد شد.",
  RDP_GROUP_FAILED: "افزودن به گروه Remote Desktop Users ناموفق بود.",
  UNSUPPORTED_PLATFORM: "مدیریت حساب ویندوز فقط روی میزبان ویندوزی پشتیبانی می‌شود.",
};

function windowsAccountFailure(error: { code: string; message: string }): never {
  const message = WINDOWS_ACCOUNT_ERROR_MESSAGES[error.code] ?? error.message;
  if (error.code === "ACCOUNT_NOT_FOUND") throw new ApiError(404, "NOT_FOUND", message);
  if (
    error.code === "INVALID_USERNAME" ||
    error.code === "INVALID_PASSWORD" ||
    error.code === "INVALID_DESCRIPTION" ||
    error.code === "VALIDATION_FAILED" ||
    error.code === "PASSWORD_REJECTED"
  ) {
    throw new ApiError(400, error.code, message);
  }
  throw new ApiError(409, error.code, message);
}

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

  /**
   * Sends one account request to the online agent and parses its result. The
   * create payload contains a password in memory only; nothing is stored or
   * logged here.
   */
  const requestWindowsAccounts = async (
    hostId: string,
    orgId: string,
    request: WindowsAccountActionPayload,
  ) => {
    const host = await db.query("SELECT 1 FROM hosts WHERE id=$1 AND org_id=$2", [hostId, orgId]);
    if (!host.rows[0]) throw notFound("میزبان یافت نشد");
    if (!hub.isOnline(hostId)) throw conflict("میزبان آفلاین است", "HOST_OFFLINE");
    let result;
    try {
      result = await hub.requestWindowsAccounts(hostId, request, 30_000);
    } catch (error) {
      throw conflict((error as Error).message, "WINDOWS_ACCOUNTS_UNAVAILABLE");
    }
    if (!result.ok) windowsAccountFailure(result.error);
    const parsed = WindowsAccountsDataSchema.safeParse(result.data);
    if (!parsed.success) throw conflict("پاسخ عامل میزبان برای حساب‌های ویندوز نامعتبر است", "WINDOWS_ACCOUNTS_INVALID");
    return parsed.data;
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
      actorLabel: auth.user.username,
      action: "host.enrollment_token_created",
      ip: clientIp(req),
      detail: { expiresAt: expiresAt.toISOString() },
    });
    return reply.code(201).send({ token, expiresAt: expiresAt.toISOString() });
  });

  app.get("/api/v1/admin/hosts", async (req, reply) => {
    const auth = requirePermission(req, "hosts.read");
    const query = PaginationSchema.parse(req.query ?? {});
    const search = query.q ? `%${query.q}%` : null;
    const rows = await db.query(
      `SELECT h.id, h.name, h.hostname, h.os, h.version, h.status, h.maintenance, h.weight, h.last_seen_at, h.connected_at, h.created_at,
              h.capabilities, h.inventory, h.owner_user_id, u.display_name AS owner_name, u.username AS owner_username,
              (SELECT count(*)::int FROM sessions s WHERE s.host_id=h.id AND s.status IN ('requested','launching','running','disconnected')) AS active_sessions
         FROM hosts h LEFT JOIN users u ON u.id=h.owner_user_id
        WHERE h.org_id=$1
          AND ($4::text IS NULL OR h.name ILIKE $4 OR h.hostname ILIKE $4 OR h.os ILIKE $4 OR u.display_name ILIKE $4 OR u.username ILIKE $4)
        ORDER BY h.name LIMIT $2 OFFSET $3`,
      [auth.user.orgId, query.pageSize, (query.page - 1) * query.pageSize, search],
    );
    const total = await db.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM hosts h LEFT JOIN users u ON u.id=h.owner_user_id
        WHERE h.org_id=$1
          AND ($2::text IS NULL OR h.name ILIKE $2 OR h.hostname ILIKE $2 OR h.os ILIKE $2 OR u.display_name ILIKE $2 OR u.username ILIKE $2)`,
      [auth.user.orgId, search],
    );
    const rdpStates = await db.query<HostRdpStateRow>(
      `SELECT host_id, org_id, address, rdp_port, certificate_sha256, management_elevated,
              remoteapp_sync_ok, remoteapp_synced_paths, remoteapp_sync_error, rdp_error,
              reported_at, updated_at
         FROM host_rdp_state WHERE org_id=$1`,
      [auth.user.orgId],
    );
    const rdpStateByHost = new Map(rdpStates.rows.map((state) => [state.host_id, state]));
    return reply.send({
      hosts: rows.rows.map((h) => {
        const online = hub.isOnline(String(h.id));
        const rdpState = rdpStateByHost.get(String(h.id));
        const inventory = h.inventory as { scannedAt?: unknown } | null;
        return {
          ...h,
          online,
          inventoryCount: Array.isArray((h.inventory as { apps?: unknown[] })?.apps) ? (h.inventory as { apps: unknown[] }).apps.length : 0,
          inventoryScannedAt: typeof inventory?.scannedAt === "string" ? inventory.scannedAt : null,
          isolation: hostIsolationSummary(h.capabilities as HostCapabilities | null),
          rdpReadiness: rdpState ? evaluateHostReadiness(rdpState, online) : null,
          capabilities: undefined,
          inventory: undefined,
        };
      }),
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
      actorLabel: auth.user.username,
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
      actorLabel: auth.user.username,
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
    const result = await scanHostInventory(db, hub, {
      hostId: params.id,
      orgId: auth.user.orgId,
      trigger: "manual_refresh",
      actor: { type: "user", id: auth.user.id, label: auth.user.username },
      ip: clientIp(req),
      userAgent: userAgent(req),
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
      actorLabel: auth.user.username,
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
      actorLabel: auth.user.username,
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

  app.get("/api/v1/admin/hosts/:id/rdp-readiness", async (req, reply) => {
    const auth = requirePermission(req, "hosts.read");
    const params = req.params as { id: string };
    const host = await db.query("SELECT id, org_id FROM hosts WHERE id=$1 AND org_id=$2", [
      params.id,
      auth.user.orgId,
    ]);
    if (!host.rows[0]) throw notFound("میزبان یافت نشد");
    const query = z.object({ applicationPath: z.string().max(1024).optional() }).parse(req.query ?? {});
    const readiness = await getHostRdpReadiness(db, hub, params.id, query.applicationPath);
    return reply.send({
      readiness: readiness ?? {
        hostId: params.id,
        online: hub.isOnline(params.id),
        address: "",
        port: 3389,
        certificateSha256: "",
        managementElevated: false,
        remoteAppSyncOk: false,
        remoteAppSyncedPaths: [],
        remoteAppSyncError: null,
        rdpError: "NOT_REPORTED",
        reportedAt: null,
        rdpReady: false,
        remoteAppReady: false,
      },
    });
  });

  app.post("/api/v1/admin/hosts/:id/rdp-readiness/refresh", {
    config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePermission(req, "hosts.discover");
    assertCsrf(req);
    const params = req.params as { id: string };
    const host = await db.query("SELECT id, org_id FROM hosts WHERE id=$1 AND org_id=$2", [
      params.id,
      auth.user.orgId,
    ]);
    if (!host.rows[0]) throw notFound("میزبان یافت نشد");
    if (!hub.isOnline(params.id)) throw conflict("میزبان آفلاین است", "HOST_OFFLINE");
    await reconcileHostOnConnect(db, hub, params.id, auth.user.orgId);
    await reconcileWindowsAccountsForHost(db, hub, params.id, auth.user.orgId).catch(() => undefined);
    await syncRemoteAppsForHost(db, hub, params.id, auth.user.orgId).catch(() => undefined);
    const readiness = await getHostRdpReadiness(db, hub, params.id);
    return reply.send({ readiness });
  });

  app.get("/api/v1/admin/hosts/:id/folders", {
    config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePermission(req, "files.manage");
    const params = req.params as { id: string };
    const host = await db.query("SELECT id, name FROM hosts WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!host.rows[0]) throw notFound("میزبان یافت نشد");
    if (!hub.isOnline(params.id)) throw conflict("میزبان آفلاین است", "HOST_OFFLINE");
    const rawPath = (req.query as { path?: unknown } | null)?.path;
    if (rawPath !== undefined && (typeof rawPath !== "string" || rawPath.length > 4096)) {
      throw badRequest("مسیر پوشه معتبر نیست");
    }
    let result;
    try {
      result = await hub.requestHostFolders(
        params.id,
        typeof rawPath === "string" && rawPath.trim() ? rawPath : undefined,
        12_000,
      );
    } catch (error) {
      throw conflict((error as Error).message || "ارتباط با عامل میزبان برقرار نشد", "HOST_FOLDERS_UNAVAILABLE");
    }
    if (!result.ok) {
      throw new ApiError(
        400,
        result.error,
        result.error === "HOST_FOLDER_MISSING"
          ? "پوشه روی میزبان وجود ندارد"
          : result.error === "HOST_FOLDER_NOT_DIRECTORY"
            ? "مسیر انتخاب‌شده پوشه نیست"
            : "مسیر پوشه معتبر نیست",
      );
    }
    return reply.send({ listing: result.listing });
  });

  app.get("/api/v1/admin/hosts/:id/windows-accounts", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    // Reading the local inventory is hosts.read; every mutation below needs
    // users.write. The UI hides controls without users.write.
    const auth = requirePermission(req, "hosts.read");
    const params = req.params as { id: string };
    const data = await requestWindowsAccounts(params.id, auth.user.orgId, { action: "list", payload: {} });
    const links = await db.query<{ sid: string; user_id: string; username: string; display_name: string }>(
      `SELECT a.sid, a.user_id, u.username, u.display_name
         FROM user_windows_accounts a JOIN users u ON u.id=a.user_id
        WHERE a.org_id=$1 AND a.host_id=$2`,
      [auth.user.orgId, params.id],
    );
    const bySid = new Map(links.rows.map((row) => [row.sid.toUpperCase(), row]));
    return reply.send({
      elevated: data.elevated,
      accounts: (data.accounts ?? []).map((account) => {
        const linked = account.sid ? bySid.get(account.sid.toUpperCase()) : undefined;
        return {
          ...account,
          linkedUser: linked
            ? { id: linked.user_id, username: linked.username, displayName: linked.display_name }
            : null,
        };
      }),
    });
  });

  app.post("/api/v1/admin/hosts/:id/windows-accounts", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const body = parseBody(WindowsAccountCreateInputSchema, req.body);
    const data = await requestWindowsAccounts(params.id, auth.user.orgId, { action: "create", payload: body });
    const account = data.account;
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "host.windows_account_created",
      objectType: "host",
      objectId: params.id,
      ip: clientIp(req),
      // Never the password, never the description.
      detail: { username: account?.username ?? body.username, sid: account?.sid ?? null, rdp: body.rdp },
    });
    return reply.code(201).send({ elevated: data.elevated, account });
  });

  app.delete("/api/v1/admin/hosts/:id/windows-accounts/:sid", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    const params = req.params as { id: string; sid: string };
    const sid = WindowsAccountSidSchema.safeParse(params.sid);
    if (!sid.success) throw badRequest("SID معتبر نیست", "INVALID_SID");
    const data = await requestWindowsAccounts(params.id, auth.user.orgId, { action: "delete", payload: { sid: sid.data } });
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "host.windows_account_deleted",
      objectType: "host",
      objectId: params.id,
      ip: clientIp(req),
      detail: { username: data.account?.username ?? null, sid: sid.data },
    });
    return reply.send({ elevated: data.elevated, account: data.account });
  });

  app.patch("/api/v1/admin/hosts/:id/windows-accounts/:sid", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    const params = req.params as { id: string; sid: string };
    const sid = WindowsAccountSidSchema.safeParse(params.sid);
    if (!sid.success) throw badRequest("SID معتبر نیست", "INVALID_SID");
    const body = parseBody(WindowsAccountPatchSchema, req.body);
    const enabledChange = "enabled" in body;
    const data = await requestWindowsAccounts(
      params.id,
      auth.user.orgId,
      enabledChange
        ? { action: "set-enabled", payload: { sid: sid.data, enabled: body.enabled } }
        : { action: "set-rdp", payload: { sid: sid.data, rdp: (body as { rdp: boolean }).rdp } },
    );
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: enabledChange ? "host.windows_account_enabled" : "host.windows_account_rdp_changed",
      objectType: "host",
      objectId: params.id,
      ip: clientIp(req),
      detail: {
        username: data.account?.username ?? null,
        sid: sid.data,
        ...(enabledChange ? { enabled: body.enabled } : { rdp: (body as { rdp: boolean }).rdp }),
      },
    });
    return reply.send({ elevated: data.elevated, account: data.account });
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
