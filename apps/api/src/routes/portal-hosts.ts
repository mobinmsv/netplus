/**
 * Personal host management for the signed-in portal user.
 *
 * Every query is scoped to `owner_user_id = auth.user.id` within the caller's
 * organization. Personal hosts are never visible to or launchable by other
 * portal users; administrators use the admin host routes for operations.
 */
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requireAuth, userAgent } from "../auth/context.js";
import { conflict, notFound } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { scanHostInventory } from "../services/host-inventory.js";
import { evaluateHostReadiness, loadHostRdpState } from "../services/host-rdp.js";

interface OwnedHostRow {
  id: string;
  name: string;
  hostname: string;
  os: string;
  version: string;
  maintenance: boolean;
  last_seen_at: Date | null;
  connected_at: Date | null;
  created_at: Date;
  inventory: unknown;
  active_sessions: number;
  windows_account_ready: boolean;
}

const OWNED_HOST_SELECT = `
  SELECT h.id, h.name, h.hostname, h.os, h.version, h.maintenance, h.last_seen_at, h.connected_at, h.created_at, h.inventory,
         (SELECT count(*)::int FROM sessions s
           WHERE s.host_id=h.id AND s.status IN ('requested','launching','running','disconnected')) AS active_sessions,
         EXISTS(
           SELECT 1 FROM user_windows_accounts a JOIN users u ON u.id=a.user_id
            WHERE a.user_id=$2 AND a.host_id=h.id AND a.disabled_desired=false
              AND a.synced_password_version = u.windows_password_version
         ) AS windows_account_ready
    FROM hosts h
   WHERE h.org_id=$1 AND h.owner_user_id=$2`;

function inventoryOf(value: unknown): { apps: unknown[]; scannedAt: string } | null {
  if (!value || typeof value !== "object") return null;
  const record = value as { apps?: unknown; scannedAt?: unknown };
  if (!Array.isArray(record.apps) || typeof record.scannedAt !== "string") return null;
  return { apps: record.apps, scannedAt: record.scannedAt };
}

async function ownedComputer(db: Db, hub: AgentHub, hostId: string, orgId: string, userId: string) {
  const row = (
    await db.query<OwnedHostRow>(`${OWNED_HOST_SELECT} AND h.id=$3 LIMIT 1`, [orgId, userId, hostId])
  ).rows[0];
  if (!row) throw notFound("رایانه یافت نشد");
  const online = hub.isOnline(row.id);
  const state = await loadHostRdpState(db, row.id);
  const inventory = inventoryOf(row.inventory);
  return {
    id: row.id,
    name: row.name,
    hostname: row.hostname,
    os: row.os,
    version: row.version,
    online,
    maintenance: row.maintenance,
    connectedAt: row.connected_at ? new Date(row.connected_at).toISOString() : null,
    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    inventoryCount: inventory?.apps.length ?? 0,
    inventoryScannedAt: inventory?.scannedAt ?? null,
    windowsAccountReady: Boolean(row.windows_account_ready),
    activeSessions: Number(row.active_sessions ?? 0),
    rdpReadiness: state ? evaluateHostReadiness(state, online) : null,
  };
}

export async function registerPortalHostRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, hub } = deps;

  app.get("/api/v1/portal/computers", async (req, reply) => {
    const auth = requireAuth(req);
    const rows = await db.query<OwnedHostRow>(
      `${OWNED_HOST_SELECT} ORDER BY h.name LIMIT 50`,
      [auth.user.orgId, auth.user.id],
    );
    const computers = [];
    for (const row of rows.rows) {
      const online = hub.isOnline(row.id);
      const state = await loadHostRdpState(db, row.id);
      const inventory = inventoryOf(row.inventory);
      computers.push({
        id: row.id,
        name: row.name,
        hostname: row.hostname,
        os: row.os,
        version: row.version,
        online,
        maintenance: row.maintenance,
        connectedAt: row.connected_at ? new Date(row.connected_at).toISOString() : null,
        lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
        createdAt: new Date(row.created_at).toISOString(),
        inventoryCount: inventory?.apps.length ?? 0,
        inventoryScannedAt: inventory?.scannedAt ?? null,
        windowsAccountReady: Boolean(row.windows_account_ready),
        activeSessions: Number(row.active_sessions ?? 0),
        rdpReadiness: state ? evaluateHostReadiness(state, online) : null,
      });
    }
    return reply.send({ computers });
  });

  app.get("/api/v1/portal/computers/:id", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string };
    if (!/^[0-9a-f-]{36}$/i.test(params.id)) throw notFound("رایانه یافت نشد");
    const computer = await ownedComputer(db, hub, params.id, auth.user.orgId, auth.user.id);
    const row = (
      await db.query<{ inventory: unknown }>(
        "SELECT inventory FROM hosts WHERE id=$1 AND org_id=$2 AND owner_user_id=$3",
        [params.id, auth.user.orgId, auth.user.id],
      )
    ).rows[0];
    return reply.send({ computer, inventory: inventoryOf(row?.inventory) });
  });

  app.post("/api/v1/portal/computers/:id/inventory/refresh", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    if (!/^[0-9a-f-]{36}$/i.test(params.id)) throw notFound("رایانه یافت نشد");
    const owned = await db.query(
      "SELECT 1 FROM hosts WHERE id=$1 AND org_id=$2 AND owner_user_id=$3",
      [params.id, auth.user.orgId, auth.user.id],
    );
    if (!owned.rows[0]) throw notFound("رایانه یافت نشد");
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

  app.delete("/api/v1/portal/computers/:id", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const params = req.params as { id: string };
    if (!/^[0-9a-f-]{36}$/i.test(params.id)) throw notFound("رایانه یافت نشد");
    const host = (
      await db.query<{ id: string; name: string }>(
        "SELECT id, name FROM hosts WHERE id=$1 AND org_id=$2 AND owner_user_id=$3",
        [params.id, auth.user.orgId, auth.user.id],
      )
    ).rows[0];
    if (!host) throw notFound("رایانه یافت نشد");
    const active = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM sessions WHERE host_id=$1 AND status IN ('requested','launching','running','disconnected')",
      [params.id],
    );
    if (Number(active.rows[0]?.count ?? 0) > 0) {
      throw conflict("این رایانه نشست فعال دارد؛ ابتدا نشست‌ها را پایان دهید.", "HOST_HAS_SESSIONS");
    }
    await db.query("DELETE FROM hosts WHERE id=$1 AND org_id=$2 AND owner_user_id=$3", [
      params.id,
      auth.user.orgId,
      auth.user.id,
    ]);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "host.self_removed",
      objectType: "host",
      objectId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { name: host.name },
    });
    return reply.send({ ok: true });
  });
}
