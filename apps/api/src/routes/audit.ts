import type { FastifyInstance } from "fastify";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { requirePermission } from "../auth/context.js";
import { badRequest } from "../lib/errors.js";

interface AuditQuery {
  page?: string;
  pageSize?: string;
  category?: string;
  severity?: string;
  q?: string;
  from?: string;
  to?: string;
}

export async function registerAuditRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db } = deps;

  app.get("/api/v1/admin/audit", async (req, reply) => {
    const auth = requirePermission(req, "audit.read");
    const query = req.query as AuditQuery;
    const page = Math.max(1, Number(query.page ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(query.pageSize ?? 25)));
    const category = query.category && ["audit", "security", "session", "admin", "file", "print"].includes(query.category) ? query.category : null;
    const severity = query.severity && ["info", "warning", "critical"].includes(query.severity) ? query.severity : null;
    const search = query.q ? `%${query.q}%` : null;
    const from = query.from ? new Date(query.from) : null;
    const to = query.to ? new Date(query.to) : null;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) throw badRequest("بازه‌ی زمانی معتبر نیست");
    const params: unknown[] = [auth.user.orgId, category, severity, search, from, to];
    const where = `org_id=$1 AND ($2::text IS NULL OR category=$2) AND ($3::text IS NULL OR severity=$3)
      AND ($4::text IS NULL OR action ILIKE $4 OR actor_label ILIKE $4 OR object_type ILIKE $4)
      AND ($5::timestamptz IS NULL OR created_at >= $5) AND ($6::timestamptz IS NULL OR created_at <= $6)`;
    const rows = await db.query(
      `SELECT id, category, severity, actor_type, actor_id, actor_label, action, object_type, object_id, ip, detail, created_at
         FROM audit_events WHERE ${where} ORDER BY created_at DESC LIMIT $7 OFFSET $8`,
      [...params, pageSize, (page - 1) * pageSize],
    );
    const total = await db.query<{ count: string }>(`SELECT count(*)::text AS count FROM audit_events WHERE ${where}`, params);
    return reply.send({ events: rows.rows, meta: { page, pageSize, total: Number(total.rows[0]?.count ?? 0) } });
  });

  app.get("/api/v1/admin/security/events", async (req, reply) => {
    const auth = requirePermission(req, "security.read");
    const query = req.query as AuditQuery;
    const page = Math.max(1, Number(query.page ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(query.pageSize ?? 25)));
    const rows = await db.query(
      `SELECT id, category, severity, actor_type, actor_id, actor_label, action, object_type, object_id, ip, detail, created_at
         FROM audit_events WHERE org_id=$1 AND category='security' ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [auth.user.orgId, pageSize, (page - 1) * pageSize],
    );
    const total = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_events WHERE org_id=$1 AND category='security'",
      [auth.user.orgId],
    );
    return reply.send({ events: rows.rows, meta: { page, pageSize, total: Number(total.rows[0]?.count ?? 0) } });
  });

  app.get("/api/v1/admin/security/summary", async (req, reply) => {
    const auth = requirePermission(req, "security.read");
    const [failed, locked, critical, recent] = await Promise.all([
      db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM audit_events WHERE org_id=$1 AND action='auth.login_failed' AND created_at > now() - interval '24 hours'",
        [auth.user.orgId],
      ),
      db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM users WHERE org_id=$1 AND locked_until > now()",
        [auth.user.orgId],
      ),
      db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM audit_events WHERE org_id=$1 AND severity='critical' AND created_at > now() - interval '7 days'",
        [auth.user.orgId],
      ),
      db.query(
        "SELECT action, count(*)::int AS count FROM audit_events WHERE org_id=$1 AND category='security' AND created_at > now() - interval '7 days' GROUP BY action ORDER BY count DESC LIMIT 10",
        [auth.user.orgId],
      ),
    ]);
    return reply.send({
      failedLogins24h: Number(failed.rows[0]?.count ?? 0),
      lockedAccounts: Number(locked.rows[0]?.count ?? 0),
      criticalEvents7d: Number(critical.rows[0]?.count ?? 0),
      topSecurityActions: recent.rows,
    });
  });
}
