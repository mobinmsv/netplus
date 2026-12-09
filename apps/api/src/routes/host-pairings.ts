import { createHash, createPublicKey, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HostEnrollSchema } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import {
  assertCsrf,
  clientIp,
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
 * opens `/admin/host-pairings/<id>` in the operator's browser. An authenticated
 * operator with `hosts.enroll` approves it; the agent polls with its one-time
 * secret and receives the host identity. No enrollment token is typed.
 *
 * The secret never grants admin authority and is stored only as a SHA-256 hash.
 */
const PairStartSchema = HostEnrollSchema.omit({ token: true });
const PairStatusSchema = z
  .object({ id: z.string().uuid(), secret: z.string().min(20).max(200) })
  .strict();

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

export async function registerHostPairingRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig },
): Promise<void> {
  const { db, config } = deps;
  const publicOrigin = config.PUBLIC_ORIGIN.replace(/\/+$/, "");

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
        approveUrl: `${publicOrigin}/admin/host-pairings/${id}`,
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
        await db.query<PairingRow>(
          "SELECT * FROM host_pairings WHERE id=$1 LIMIT 1",
          [query.id],
        )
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
        controlPublicKey: config.controlKeys.publicKeyPem,
        apiVersion: "v1",
        fingerprint: fingerprint(row.public_key_pem),
      });
    },
  );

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
    const row = (
      await db.query<PairingRow>(
        "SELECT * FROM host_pairings WHERE id=$1 LIMIT 1",
        [params.id],
      )
    ).rows[0];
    if (!row) throw notFound("درخواست جفت‌سازی یافت نشد");
    return reply.send({
      pairing: summary(row),
      canApprove: row.status === "pending" && new Date(row.expires_at).getTime() > Date.now(),
    });
  });

  app.post("/api/v1/admin/host-pairings/:id/approve", async (req, reply) => {
    const auth = requirePermission(req, "hosts.enroll");
    assertCsrf(req);
    requireRecentAuth(req);
    const params = req.params as { id: string };
    const client = await db.connect();
    let hostId: string;
    try {
      await client.query("BEGIN");
      const row = (
        await client.query<PairingRow>(
          "SELECT * FROM host_pairings WHERE id=$1 FOR UPDATE",
          [params.id],
        )
      ).rows[0];
      if (!row) throw notFound("درخواست جفت‌سازی یافت نشد");
      if (row.status !== "pending") throw conflict("این درخواست دیگر قابل تأیید نیست", "PAIRING_NOT_PENDING");
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        await client.query("UPDATE host_pairings SET status='expired' WHERE id=$1", [row.id]);
        await client.query("COMMIT");
        throw badRequest("درخواست جفت‌سازی منقضی شده است", "PAIRING_EXPIRED");
      }
      // Re-pairing an existing machine replaces its host record instead of
      // failing on UNIQUE(org_id, hostname). The host ID stays stable so
      // assignments survive; the old public key stops working immediately.
      const existing = await client.query<{ id: string }>(
        "SELECT id FROM hosts WHERE org_id=$1 AND hostname=$2 FOR UPDATE",
        [auth.user.orgId, row.hostname],
      );
      if (existing.rows[0]) {
        hostId = existing.rows[0].id;
        await client.query(
          `UPDATE hosts
              SET name=$3, os=$4, version=$5, public_key_pem=$6, capabilities=$7,
                  status='offline', connected_at=NULL
            WHERE id=$1 AND org_id=$2`,
          [
            hostId,
            auth.user.orgId,
            row.name,
            row.os,
            row.version,
            row.public_key_pem,
            JSON.stringify(row.capabilities ?? {}),
          ],
        );
      } else {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO hosts (org_id, name, hostname, os, version, status, public_key_pem, capabilities)
           VALUES ($1,$2,$3,$4,$5,'offline',$6,$7) RETURNING id`,
          [
            auth.user.orgId,
            row.name,
            row.hostname,
            row.os,
            row.version,
            row.public_key_pem,
            JSON.stringify(row.capabilities ?? {}),
          ],
        );
        hostId = inserted.rows[0]!.id;
      }
      await client.query(
        `UPDATE host_pairings
            SET status='approved', org_id=$2, host_id=$3, approved_by=$4, approved_at=now()
          WHERE id=$1`,
        [row.id, auth.user.orgId, hostId, auth.user.id],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      if ((error as { code?: string }).code === "23505") {
        throw conflict("میزبانی با این نام میزبان از قبل ثبت شده است", "HOSTNAME_EXISTS");
      }
      throw error;
    } finally {
      client.release();
    }
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "audit",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "host.pairing_approved",
      objectType: "host",
      objectId: hostId,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { pairingId: params.id },
    });
    return reply.code(201).send({ ok: true, hostId });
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
      actorLabel: auth.user.email,
      action: "host.pairing_denied",
      objectType: "host_pairing",
      objectId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.send({ ok: true });
  });
}
