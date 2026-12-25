import { createHash, createPublicKey, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HostEnrollSchema } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AuthContext } from "../auth/context.js";
import {
  assertCsrf,
  clientIp,
  requireAuth,
  requirePermission,
  requireRecentAuth,
  userAgent,
} from "../auth/context.js";
import { badRequest, conflict, forbidden, notFound, parseBody } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { constantTimeStringEqual, randomToken, sha256Hex } from "../lib/crypto.js";

/**
 * One-click host pairing.
 *
 * The agent generates an Ed25519 key, starts a short-lived pairing request and
 * opens `/pair/<id>` in the operator's browser. Any authenticated portal user
 * can approve the request as their own personal computer; an administrator
 * with `hosts.enroll` can instead (or additionally) approve it as an
 * organization host. Approval always requires fresh step-up, is CSRF-protected
 * and audited. No enrollment token is typed.
 *
 * The pairing secret is held only by the agent and stored as a SHA-256 hash.
 */
const PairStartSchema = HostEnrollSchema.omit({ token: true });
const PairStatusSchema = z
  .object({ id: z.string().uuid(), secret: z.string().min(20).max(200) })
  .strict();
const PairApproveSchema = z
  .object({ scope: z.enum(["personal", "organization"]).default("personal") })
  .strict();

type PairingScope = z.infer<typeof PairApproveSchema>["scope"];

interface PairingRow {
  id: string;
  secret_hash: string;
  public_key_pem: string;
  hostname: string;
  name: string;
  os: string;
  version: string;
  capabilities: Record<string, unknown>;
  status: string;
  org_id: string | null;
  host_id: string | null;
  created_at: Date;
  expires_at: Date;
  approved_by: string | null;
  approved_at: Date | null;
}

function fingerprint(publicKeyPem: string): string {
  return createHash("sha256").update(publicKeyPem).digest("hex").match(/.{2}/g)?.slice(0, 16).join(":") ?? "";
}

function summary(row: PairingRow) {
  return {
    id: row.id,
    name: row.name,
    hostname: row.hostname,
    os: row.os,
    version: row.version,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
    expiresAt: new Date(row.expires_at).toISOString(),
    approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : null,
    hostId: row.host_id,
  };
}

function isPending(row: PairingRow): boolean {
  return row.status === "pending" && new Date(row.expires_at).getTime() > Date.now();
}

export async function registerHostPairingRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig },
): Promise<void> {
  const { db, config } = deps;
  const publicOrigin = config.PUBLIC_ORIGIN.replace(/\/+$/, "");

  /** Loads a pairing row, marking a stale pending request as expired. */
  const loadPairing = async (id: string): Promise<PairingRow | null> => {
    const row = (
      await db.query<PairingRow>("SELECT * FROM host_pairings WHERE id=$1 LIMIT 1", [id])
    ).rows[0];
    if (!row) return null;
    if (row.status === "pending" && new Date(row.expires_at).getTime() <= Date.now()) {
      await db.query("UPDATE host_pairings SET status='expired' WHERE id=$1 AND status='pending'", [id]);
      return { ...row, status: "expired" };
    }
    return row;
  };

  /**
   * Approves a pending pairing inside one transaction.
   *
   * Ownership rules:
   * - organization scope creates/updates an organization host (owner NULL);
   *   an existing personal host is never converted or hijacked;
   * - personal scope creates/updates a host owned by the approver; an existing
   *   organization host or another user's host is rejected.
   */
  const approvePairing = async (
    auth: AuthContext,
    pairingId: string,
    scope: PairingScope,
  ): Promise<{ hostId: string; hostName: string; ownerUserId: string | null }> => {
    const client = await db.connect();
    let hostId: string;
    let hostName: string;
    let ownerUserId: string | null;
    try {
      await client.query("BEGIN");
      const row = (
        await client.query<PairingRow>("SELECT * FROM host_pairings WHERE id=$1 FOR UPDATE", [pairingId])
      ).rows[0];
      if (!row) throw notFound("درخواست جفت‌سازی یافت نشد");
      if (row.status !== "pending") throw conflict("این درخواست دیگر قابل تأیید نیست", "PAIRING_NOT_PENDING");
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        await client.query("UPDATE host_pairings SET status='expired' WHERE id=$1", [row.id]);
        await client.query("COMMIT");
        throw badRequest("درخواست جفت‌سازی منقضی شده است", "PAIRING_EXPIRED");
      }
      const existing = (
        await client.query<{ id: string; owner_user_id: string | null }>(
          "SELECT id, owner_user_id FROM hosts WHERE org_id=$1 AND hostname=$2 FOR UPDATE",
          [auth.user.orgId, row.hostname],
        )
      ).rows[0];
      ownerUserId = scope === "organization" ? null : auth.user.id;
      if (existing) {
        if (scope === "organization" && existing.owner_user_id && existing.owner_user_id !== auth.user.id) {
          throw conflict(
            "این رایانه به یک حساب کاربری تعلق دارد و به‌صورت میزبان سازمانی جایگزین نمی‌شود.",
            "HOST_OWNED_BY_USER",
          );
        }
        if (scope === "personal" && existing.owner_user_id === null) {
          throw conflict(
            "این نام میزبان قبلاً به‌صورت میزبان سازمانی ثبت شده است؛ آن را از صفحه‌ی افزودن میزبان با گزینه‌ی سازمانی تأیید کنید.",
            "HOSTNAME_EXISTS_ORG_HOST",
          );
        }
        if (scope === "personal" && existing.owner_user_id !== auth.user.id) {
          throw conflict("این رایانه متعلق به حساب کاربری دیگری است.", "HOST_OWNED_BY_OTHER_USER");
        }
        hostId = existing.id;
        await client.query(
          `UPDATE hosts
              SET name=$3, os=$4, version=$5, public_key_pem=$6, capabilities=$7,
                  owner_user_id=$8, status='offline', connected_at=NULL
            WHERE id=$1 AND org_id=$2`,
          [
            hostId,
            auth.user.orgId,
            row.name,
            row.os,
            row.version,
            row.public_key_pem,
            JSON.stringify(row.capabilities ?? {}),
            ownerUserId,
          ],
        );
      } else {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO hosts (org_id, name, hostname, os, version, status, public_key_pem, capabilities, owner_user_id)
           VALUES ($1,$2,$3,$4,$5,'offline',$6,$7,$8) RETURNING id`,
          [
            auth.user.orgId,
            row.name,
            row.hostname,
            row.os,
            row.version,
            row.public_key_pem,
            JSON.stringify(row.capabilities ?? {}),
            ownerUserId,
          ],
        );
        hostId = inserted.rows[0]!.id;
      }
      hostName = row.name;
      await client.query(
        `UPDATE host_pairings
            SET status='approved', org_id=$2, host_id=$3, approved_by=$4, approved_at=now()
          WHERE id=$1`,
        [row.id, auth.user.orgId, hostId, auth.user.id],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      if ((error as { code?: string }).code === "23505") {
        throw conflict("میزبانی با این نام میزبان از قبل ثبت شده است", "HOSTNAME_EXISTS");
      }
      throw error;
    } finally {
      client.release();
    }
    return { hostId, hostName, ownerUserId };
  };

  app.post(
    "/api/v1/hosts/pair/start",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const body = parseBody(PairStartSchema, req.body);
      try {
        createPublicKey(body.publicKeyPem);
      } catch {
        throw badRequest("کلید عمومی میزبان معتبر نیست", "INVALID_HOST_KEY");
      }
      const id = randomUUID();
      const secret = randomToken(32);
      const expiresAt = new Date(Date.now() + 10 * 60_000);
      await db.query(
        `INSERT INTO host_pairings
           (id, secret_hash, public_key_pem, hostname, name, os, version, capabilities, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          id,
          sha256Hex(secret),
          body.publicKeyPem,
          body.hostname,
          body.name,
          body.os,
          body.version,
          JSON.stringify(body.capabilities),
          expiresAt,
        ],
      );
      return reply.code(201).send({
        pairingId: id,
        secret,
        approveUrl: `${publicOrigin}/pair/${id}`,
        expiresAt: expiresAt.toISOString(),
      });
    },
  );

  app.get(
    "/api/v1/hosts/pair/status",
    { config: { rateLimit: { max: 240, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const query = parseBody(PairStatusSchema, req.query ?? {});
      const row = (
        await db.query<PairingRow>("SELECT * FROM host_pairings WHERE id=$1 LIMIT 1", [query.id])
      ).rows[0];
      if (!row || !constantTimeStringEqual(sha256Hex(query.secret), row.secret_hash ?? "")) {
        throw notFound("درخواست جفت‌سازی یافت نشد");
      }
      if (row.status === "pending" && new Date(row.expires_at).getTime() <= Date.now()) {
        await db.query("UPDATE host_pairings SET status='expired' WHERE id=$1 AND status='pending'", [row.id]);
        return reply.code(410).send({ status: "expired" });
      }
      if (row.status === "denied") return reply.code(403).send({ status: "denied" });
      if (row.status === "expired") return reply.code(410).send({ status: "expired" });
      if (row.status !== "approved" || !row.host_id) return reply.send({ status: row.status });
      return reply.send({
        status: "approved",
        hostId: row.host_id,
        name: row.name,
        controlPublicKey: config.controlKeys.publicKeyPem,
        apiVersion: "v1",
        fingerprint: fingerprint(row.public_key_pem),
      });
    },
  );

  // ---- Portal-facing approval (any active user) -----------------------------

  app.get("/api/v1/host-pairings/:id", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string };
    if (!/^[0-9a-f-]{36}$/i.test(params.id)) throw notFound("درخواست جفت‌سازی یافت نشد");
    const row = await loadPairing(params.id);
    if (!row) throw notFound("درخواست جفت‌سازی یافت نشد");
    return reply.send({
      pairing: summary(row),
      pending: isPending(row),
      canApprove: isPending(row),
      canEnrollOrganization: auth.user.permissions.includes("hosts.enroll"),
    });
  });

  app.post(
    "/api/v1/host-pairings/:id/approve",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const auth = requireAuth(req);
      assertCsrf(req);
      requireRecentAuth(req);
      const params = req.params as { id: string };
      if (!/^[0-9a-f-]{36}$/i.test(params.id)) throw notFound("درخواست جفت‌سازی یافت نشد");
      const body = parseBody(PairApproveSchema, req.body ?? {});
      const canEnrollOrganization = auth.user.permissions.includes("hosts.enroll");
      if (body.scope === "organization" && !canEnrollOrganization) {
        throw forbidden("برای افزودن میزبان سازمانی مجوز hosts.enroll لازم است", "PERMISSION_DENIED");
      }
      // The host agent installed alongside NetPlus Manager is always an
      // organization host when approved by an administrator, even if a client
      // still submits the legacy default/personal scope.
      const effectiveScope: PairingScope = canEnrollOrganization ? "organization" : body.scope;
      const result = await approvePairing(auth, params.id, effectiveScope);
      await recordAudit(db, {
        orgId: auth.user.orgId,
        category: "audit",
        actorType: "user",
        actorId: auth.user.id,
        actorLabel: auth.user.username,
        action: "host.pairing_approved",
        objectType: "host",
        objectId: result.hostId,
        ip: clientIp(req),
        userAgent: userAgent(req),
        detail: { pairingId: params.id, scope: effectiveScope, ownerUserId: result.ownerUserId, approvalRoute: "portal" },
      });
      return reply.code(201).send({
        ok: true,
        hostId: result.hostId,
        hostName: result.hostName,
        scope: effectiveScope,
        ownerUserId: result.ownerUserId,
      });
    },
  );

  app.post(
    "/api/v1/host-pairings/:id/deny",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const auth = requireAuth(req);
      assertCsrf(req);
      const params = req.params as { id: string };
      if (!/^[0-9a-f-]{36}$/i.test(params.id)) throw notFound("درخواست جفت‌سازی یافت نشد");
      const result = await db.query(
        "UPDATE host_pairings SET status='denied', approved_by=$2, approved_at=now() WHERE id=$1 AND status='pending'",
        [params.id, auth.user.id],
      );
      if (!result.rowCount) {
        const exists = await db.query("SELECT 1 FROM host_pairings WHERE id=$1", [params.id]);
        if (!exists.rows[0]) throw notFound("درخواست جفت‌سازی یافت نشد");
        throw conflict("این درخواست دیگر قابل رد کردن نیست", "PAIRING_NOT_PENDING");
      }
      await recordAudit(db, {
        orgId: auth.user.orgId,
        category: "audit",
        severity: "warning",
        actorType: "user",
        actorId: auth.user.id,
        actorLabel: auth.user.username,
        action: "host.pairing_denied",
        objectType: "host_pairing",
        objectId: params.id,
        ip: clientIp(req),
        userAgent: userAgent(req),
        detail: { approvalRoute: "portal" },
      });
      return reply.send({ ok: true });
    },
  );

  // ---- Admin list + admin approval (organization hosts) --------------------

  app.get("/api/v1/admin/host-pairings", async (req, reply) => {
    requirePermission(req, "hosts.enroll");
    // Abandoned agents leave rows pending forever; expire them on read so the
    // admin list only shows requests that can still be approved.
    await db.query("UPDATE host_pairings SET status='expired' WHERE status='pending' AND expires_at <= now()");
    const rows = (
      await db.query<PairingRow>(
        `SELECT * FROM host_pairings
          WHERE status IN ('pending','approved')
          ORDER BY created_at DESC LIMIT 100`,
      )
    ).rows;
    return reply.send({ pairings: rows.map(summary) });
  });

  app.get("/api/v1/admin/host-pairings/:id", async (req, reply) => {
    requirePermission(req, "hosts.enroll");
    const params = req.params as { id: string };
    const row = await loadPairing(params.id);
    if (!row) throw notFound("درخواست جفت‌سازی یافت نشد");
    return reply.send({
      pairing: summary(row),
      canApprove: isPending(row),
    });
  });

  app.post("/api/v1/admin/host-pairings/:id/approve", async (req, reply) => {
    const auth = requirePermission(req, "hosts.enroll");
    assertCsrf(req);
    requireRecentAuth(req);
    const params = req.params as { id: string };
    const result = await approvePairing(auth, params.id, "organization");
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "audit",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "host.pairing_approved",
      objectType: "host",
      objectId: result.hostId,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { pairingId: params.id, scope: "organization", ownerUserId: null, approvalRoute: "admin" },
    });
    return reply.code(201).send({ ok: true, hostId: result.hostId });
  });

  app.post("/api/v1/admin/host-pairings/:id/deny", async (req, reply) => {
    const auth = requirePermission(req, "hosts.enroll");
    assertCsrf(req);
    const params = req.params as { id: string };
    const result = await db.query(
      "UPDATE host_pairings SET status='denied', approved_by=$2, approved_at=now() WHERE id=$1 AND status='pending'",
      [params.id, auth.user.id],
    );
    if (!result.rowCount) throw conflict("این درخواست دیگر قابل رد کردن نیست", "PAIRING_NOT_PENDING");
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "audit",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "host.pairing_denied",
      objectType: "host_pairing",
      objectId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.send({ ok: true });
  });
}
