import type { Db } from "../db/index.js";
import { badRequest, notFound } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { parseIp } from "../lib/ip.js";

export interface IpDenialRow {
  id: string;
  ip: string;
  reason: string;
  expiresAt: Date;
  createdAt: Date;
  active: boolean;
}

export interface IpDenialInput {
  ip: string;
  reason: string;
  expiresInMinutes: number;
}

const MAX_MINUTES = 60 * 24 * 30; // 30 days
const MIN_MINUTES = 1;
const MAX_REASON = 200;

/** Normalize and validate before anything is stored. An invalid address must
 *  never become a rule that silently matches nothing. */
export function normalizeDenialIp(value: string): string {
  const parsed = parseIp(value.trim());
  if (!parsed) throw badRequest("نشانی IP معتبر نیست");
  return parsed.normalized;
}

export async function createIpDenial(
  db: Db,
  orgId: string,
  input: IpDenialInput,
  actor: { id: string; label: string },
): Promise<IpDenialRow> {
  const ip = normalizeDenialIp(input.ip);
  const minutes = Math.trunc(input.expiresInMinutes);
  if (!Number.isFinite(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) {
    throw badRequest("مدت مسدودسازی باید بین ۱ دقیقه و ۳۰ روز باشد");
  }
  const reason = input.reason.trim().slice(0, MAX_REASON);
  const expiresAt = new Date(Date.now() + minutes * 60_000);
  const inserted = await db.query<{ id: string; ip: string; reason: string; expires_at: Date; created_at: Date }>(
    `INSERT INTO security_ip_denials (org_id, ip, reason, expires_at, created_by)
     VALUES ($1, $2::inet, $3, $4, $5)
     RETURNING id, host(ip) AS ip, reason, expires_at, created_at`,
    [orgId, ip, reason, expiresAt, actor.id],
  );
  const row = inserted.rows[0]!;
  await recordAudit(db, {
    orgId,
    category: "security",
    severity: "warning",
    actorType: "user",
    actorId: actor.id,
    actorLabel: actor.label,
    action: "security.ip_denial_created",
    objectType: "ip_denial",
    objectId: row.id,
    detail: { ip, reason, expiresAt: row.expires_at.toISOString() },
  });
  return { id: row.id, ip: row.ip, reason: row.reason, expiresAt: row.expires_at, createdAt: row.created_at, active: true };
}

export async function listIpDenials(db: Db, orgId: string): Promise<IpDenialRow[]> {
  const rows = await db.query<{ id: string; ip: string; reason: string; expires_at: Date; created_at: Date; active: boolean }>(
    `SELECT id, host(ip) AS ip, reason, expires_at, created_at, expires_at > now() AS active
       FROM security_ip_denials
      WHERE org_id=$1
      ORDER BY created_at DESC
      LIMIT 200`,
    [orgId],
  );
  return rows.rows.map((row) => ({
    id: row.id,
    ip: row.ip,
    reason: row.reason,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    active: row.active,
  }));
}

export async function deleteIpDenial(
  db: Db,
  orgId: string,
  denialId: string,
  actor: { id: string; label: string },
): Promise<void> {
  const deleted = await db.query<{ id: string }>(
    "DELETE FROM security_ip_denials WHERE id=$1 AND org_id=$2 RETURNING id",
    [denialId, orgId],
  );
  if (!deleted.rows[0]) throw notFound("مسدودسازی یافت نشد");
  await recordAudit(db, {
    orgId,
    category: "security",
    severity: "info",
    actorType: "user",
    actorId: actor.id,
    actorLabel: actor.label,
    action: "security.ip_denial_deleted",
    objectType: "ip_denial",
    objectId: denialId,
    detail: {},
  });
}

export interface ActiveDenial {
  id: string;
  reason: string;
  expiresAt: Date;
}

/** Returns the active denial for this address, if any. Expired rows are never
 *  returned, so lifting a block is automatic. */
export async function findActiveDenial(db: Db, orgId: string, ip: string, now = new Date()): Promise<ActiveDenial | null> {
  const parsed = parseIp(ip);
  if (!parsed) return null;
  const row = await db.query<{ id: string; reason: string; expires_at: Date }>(
    `SELECT id, reason, expires_at
       FROM security_ip_denials
      WHERE org_id=$1 AND ip=$2::inet AND expires_at > $3
      ORDER BY expires_at DESC
      LIMIT 1`,
    [orgId, parsed.normalized, now],
  );
  const found = row.rows[0];
  return found ? { id: found.id, reason: found.reason, expiresAt: found.expires_at } : null;
}
