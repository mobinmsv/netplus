import type { FastifyInstance } from "fastify";
import {
  ApplicationCreateSchema,
  ApplicationUpdateSchema,
  AssignmentCreateSchema,
  PaginationSchema,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requirePermission, userAgent } from "../auth/context.js";
import { badRequest, notFound, parseBody } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { evaluateAccessForUser, getApplication } from "../services/authorization.js";
import { revokeFromAssignmentChange, terminateSession, terminateSessionsForUser } from "../services/sessions.js";
import { syncRemoteAppsForOrg } from "../services/host-rdp.js";

function safeIcon(value: string): string {
  if (!value) return "";
  if (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value)) return value;
  if (/^https:\/\/[^\s"'<>]+$/i.test(value)) return value;
  return "";
}

async function assertDesktopUser(db: Db, orgId: string, userId: string): Promise<void> {
  const user = await db.query("SELECT 1 FROM users WHERE id=$1 AND org_id=$2 AND status='active'", [userId, orgId]);
  if (!user.rows[0]) throw badRequest("کاربر تخصیص‌یافته برای دسکتاپ ویندوزی معتبر یا فعال نیست");
}

async function terminateAppSessions(db: Db, hub: AgentHub, appId: string, reason: string): Promise<void> {
  const rows = await db.query<{ id: string }>(
    "SELECT id FROM sessions WHERE application_id=$1 AND status IN ('requested','launching','running','disconnected')",
    [appId],
  );
  for (const row of rows.rows) {
    await terminateSession(db, hub, row.id, reason, { type: "system" });
  }
}

export async function registerApplicationRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, hub } = deps;

  app.get("/api/v1/admin/applications", async (req, reply) => {
    const auth = requirePermission(req, "applications.read");
    const query = PaginationSchema.parse(req.query ?? {});
    const categoryParam = (req.query as { category?: unknown }).category;
    const category = typeof categoryParam === "string" && categoryParam.trim() ? categoryParam.trim().slice(0, 120) : null;
    const search = query.q ? `%${query.q}%` : null;
    const rows = await db.query(
      `SELECT a.*, h.name AS host_name,
              (SELECT count(*)::int FROM application_assignments aa WHERE aa.application_id=a.id) AS assignment_count,
              (SELECT count(*)::int FROM sessions s WHERE s.application_id=a.id AND s.status IN ('requested','launching','running','disconnected')) AS active_sessions
         FROM applications a LEFT JOIN hosts h ON h.id=a.host_id
        WHERE a.org_id=$1 AND a.deleted_at IS NULL
          AND ($2::text IS NULL OR a.name ILIKE $2 OR a.category ILIKE $2 OR a.description ILIKE $2 OR a.executable_path ILIKE $2)
          AND ($5::text IS NULL OR a.category=$5)
        ORDER BY a.name LIMIT $3 OFFSET $4`,
      [auth.user.orgId, search, query.pageSize, (query.page - 1) * query.pageSize, category],
    );
    const total = await db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM applications a
        WHERE a.org_id=$1 AND a.deleted_at IS NULL
          AND ($2::text IS NULL OR a.name ILIKE $2 OR a.category ILIKE $2 OR a.description ILIKE $2 OR a.executable_path ILIKE $2)
          AND ($3::text IS NULL OR a.category=$3)`,
      [auth.user.orgId, search, category],
    );
    const categoryRows = await db.query<{ category: string }>(
      "SELECT DISTINCT category FROM applications WHERE org_id=$1 AND deleted_at IS NULL ORDER BY category",
      [auth.user.orgId],
    );
    return reply.send({
      applications: rows.rows,
      categories: categoryRows.rows.map((row) => row.category),
      meta: { page: query.page, pageSize: query.pageSize, total: Number(total.rows[0]?.count ?? 0) },
    });
  });

  app.get("/api/v1/admin/applications/:id", async (req, reply) => {
    const auth = requirePermission(req, "applications.read");
    const params = req.params as { id: string };
    const row = await db.query("SELECT a.*, h.name AS host_name FROM applications a LEFT JOIN hosts h ON h.id=a.host_id WHERE a.id=$1 AND a.org_id=$2 AND a.deleted_at IS NULL", [params.id, auth.user.orgId]);
    if (!row.rows[0]) throw notFound("برنامه یافت نشد");
    return reply.send({ application: row.rows[0] });
  });

  app.post("/api/v1/admin/applications", async (req, reply) => {
    const auth = requirePermission(req, "applications.write");
    assertCsrf(req);
    const body = parseBody(ApplicationCreateSchema, req.body);
    if (body.hostId) {
      const host = await db.query("SELECT 1 FROM hosts WHERE id=$1 AND org_id=$2", [body.hostId, auth.user.orgId]);
      if (!host.rows[0]) throw badRequest("میزبان انتخاب‌شده معتبر نیست");
    }
    if (body.kind !== "desktop" && body.desktopUserId) {
      throw badRequest("تخصیص حساب ویندوزی فقط برای دسکتاپ ویندوزی مجاز است");
    }
    if (body.desktopUserId) await assertDesktopUser(db, auth.user.orgId, body.desktopUserId);
    const row = await db.query<{ id: string }>(
      `INSERT INTO applications
        (org_id, name, description, kind, executable_path, arguments, working_directory, environment, icon, category,
         host_id, enabled, instance_limit, session_timeout_seconds, idle_timeout_seconds, reuse_sessions, policy, schedule, created_by,
         desktop_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING id`,
      [
        auth.user.orgId,
        body.name,
        body.description,
        body.kind,
        body.executablePath,
        body.arguments,
        body.workingDirectory,
        JSON.stringify(body.environment),
        safeIcon(body.icon),
        body.category,
        body.hostId ?? null,
        body.enabled,
        body.instanceLimit,
        body.sessionTimeoutSeconds,
        body.idleTimeoutSeconds,
        body.reuseSessions,
        JSON.stringify(body.policy),
        body.schedule ? JSON.stringify(body.schedule) : null,
        auth.user.id,
        body.desktopUserId ?? null,
      ],
    );
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "application.created",
      objectType: "application",
      objectId: row.rows[0]!.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { name: body.name, kind: body.kind, hostId: body.hostId ?? null, desktopUserId: body.desktopUserId ?? null },
    });
    void syncRemoteAppsForOrg(db, hub, auth.user.orgId).catch(() => undefined);
    return reply.code(201).send({ id: row.rows[0]!.id });
  });

  app.patch("/api/v1/admin/applications/:id", async (req, reply) => {
    const auth = requirePermission(req, "applications.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const existing = await getApplication(db, auth.user.orgId, params.id);
    if (!existing) throw notFound("برنامه یافت نشد");
    const body = parseBody(ApplicationUpdateSchema, req.body);
    if (body.hostId) {
      const host = await db.query("SELECT 1 FROM hosts WHERE id=$1 AND org_id=$2", [body.hostId, auth.user.orgId]);
      if (!host.rows[0]) throw badRequest("میزبان انتخاب‌شده معتبر نیست");
    }
    const nextKind = body.kind ?? existing.kind;
    const nextExecutablePath = body.executablePath ?? existing.executable_path;
    if (nextKind === "application" && !/^[a-zA-Z]:[\\/]|^\\\\/.test(nextExecutablePath)) {
      throw badRequest("مسیر اجرایی باید یک مسیر مطلق ویندوز باشد");
    }
    if (nextKind !== "desktop" && body.desktopUserId) {
      throw badRequest("تخصیص حساب ویندوزی فقط برای دسکتاپ ویندوزی مجاز است");
    }
    if (body.desktopUserId) await assertDesktopUser(db, auth.user.orgId, body.desktopUserId);
    const sets: string[] = [];
    const values: unknown[] = [params.id, auth.user.orgId];
    const push = (column: string, value: unknown) => {
      values.push(value);
      sets.push(`${column}=$${values.length}`);
    };
    if (body.name !== undefined) push("name", body.name);
    if (body.description !== undefined) push("description", body.description);
    if (body.kind !== undefined) push("kind", body.kind);
    if (body.executablePath !== undefined) push("executable_path", body.executablePath);
    if (body.arguments !== undefined) push("arguments", body.arguments);
    if (body.workingDirectory !== undefined) push("working_directory", body.workingDirectory);
    if (body.environment !== undefined) push("environment", JSON.stringify(body.environment));
    if (body.icon !== undefined) push("icon", safeIcon(body.icon));
    if (body.category !== undefined) push("category", body.category);
    if (body.hostId !== undefined) push("host_id", body.hostId);
    if (body.desktopUserId !== undefined) push("desktop_user_id", body.desktopUserId);
    else if (nextKind === "application" && existing.desktop_user_id !== null) push("desktop_user_id", null);
    if (body.enabled !== undefined) push("enabled", body.enabled);
    if (body.instanceLimit !== undefined) push("instance_limit", body.instanceLimit);
    if (body.sessionTimeoutSeconds !== undefined) push("session_timeout_seconds", body.sessionTimeoutSeconds);
    if (body.idleTimeoutSeconds !== undefined) push("idle_timeout_seconds", body.idleTimeoutSeconds);
    if (body.reuseSessions !== undefined) push("reuse_sessions", body.reuseSessions);
    if (body.policy !== undefined) push("policy", JSON.stringify(body.policy));
    if (body.schedule !== undefined) push("schedule", body.schedule ? JSON.stringify(body.schedule) : null);
    if (sets.length === 0) return reply.send({ ok: true });
    sets.push("updated_at=now()");
    await db.query(`UPDATE applications SET ${sets.join(", ")} WHERE id=$1 AND org_id=$2`, values);
    const securityRelevant = body.enabled === false || body.policy !== undefined || body.instanceLimit !== undefined || body.hostId !== undefined || body.kind !== undefined;
    if (body.enabled === false) await terminateAppSessions(db, hub, params.id, "application_disabled");
    else if (securityRelevant) await terminateAppSessions(db, hub, params.id, "policy_changed");
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "application.updated",
      objectType: "application",
      objectId: params.id,
      ip: clientIp(req),
      detail: { fields: Object.keys(body) },
    });
    void syncRemoteAppsForOrg(db, hub, auth.user.orgId).catch(() => undefined);
    return reply.send({ ok: true });
  });

  app.delete("/api/v1/admin/applications/:id", async (req, reply) => {
    const auth = requirePermission(req, "applications.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const existing = await getApplication(db, auth.user.orgId, params.id);
    if (!existing) throw notFound("برنامه یافت نشد");
    await db.query("UPDATE applications SET deleted_at=now(), enabled=false WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    await terminateAppSessions(db, hub, params.id, "application_deleted");
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "application.deleted",
      objectType: "application",
      objectId: params.id,
      ip: clientIp(req),
    });
    void syncRemoteAppsForOrg(db, hub, auth.user.orgId).catch(() => undefined);
    return reply.send({ ok: true });
  });

  app.get("/api/v1/admin/applications/:id/assignments", async (req, reply) => {
    const auth = requirePermission(req, "assignments.read");
    const params = req.params as { id: string };
    const appRow = await getApplication(db, auth.user.orgId, params.id);
    if (!appRow) throw notFound("برنامه یافت نشد");
    const rows = await db.query(
      `SELECT aa.id, aa.application_id, aa.principal_type, aa.principal_id, aa.effect, aa.policy_overrides, aa.enabled, aa.created_at,
              CASE WHEN aa.principal_type='user'
                   THEN (SELECT u.display_name FROM users u WHERE u.id=aa.principal_id)
                   ELSE (SELECT g.name FROM groups g WHERE g.id=aa.principal_id) END AS principal_name,
              CASE WHEN aa.principal_type='user'
                   THEN (SELECT u.username FROM users u WHERE u.id=aa.principal_id)
                   ELSE NULL END AS principal_username
         FROM application_assignments aa
        WHERE aa.application_id=$1 AND aa.org_id=$2
        ORDER BY aa.principal_type, principal_name`,
      [params.id, auth.user.orgId],
    );
    return reply.send({ assignments: rows.rows });
  });

  app.post("/api/v1/admin/applications/:id/assignments", async (req, reply) => {
    const auth = requirePermission(req, "assignments.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const appRow = await getApplication(db, auth.user.orgId, params.id);
    if (!appRow) throw notFound("برنامه یافت نشد");
    const body = parseBody(AssignmentCreateSchema, { ...(req.body as object), applicationId: params.id });
    if (body.principalType === "user") {
      const user = await db.query("SELECT 1 FROM users WHERE id=$1 AND org_id=$2", [body.principalId, auth.user.orgId]);
      if (!user.rows[0]) throw badRequest("کاربر انتخاب‌شده معتبر نیست");
    } else {
      const group = await db.query("SELECT 1 FROM groups WHERE id=$1 AND org_id=$2", [body.principalId, auth.user.orgId]);
      if (!group.rows[0]) throw badRequest("گروه انتخاب‌شده معتبر نیست");
    }
    const row = await db.query<{ id: string }>(
      `INSERT INTO application_assignments (org_id, application_id, principal_type, principal_id, effect, policy_overrides, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (application_id, principal_type, principal_id)
       DO UPDATE SET effect=excluded.effect, policy_overrides=excluded.policy_overrides, enabled=true
       RETURNING id`,
      [auth.user.orgId, params.id, body.principalType, body.principalId, body.effect, JSON.stringify(body.policyOverrides), auth.user.id],
    );
    await revokeFromAssignmentChange(db, hub, auth.user.orgId, params.id, body.principalType, body.principalId);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "assignment.upserted",
      objectType: "application",
      objectId: params.id,
      ip: clientIp(req),
      detail: { principalType: body.principalType, principalId: body.principalId, effect: body.effect },
    });
    return reply.code(201).send({ id: row.rows[0]!.id });
  });

  app.delete("/api/v1/admin/applications/:id/assignments/:assignmentId", async (req, reply) => {
    const auth = requirePermission(req, "assignments.write");
    assertCsrf(req);
    const params = req.params as { id: string; assignmentId: string };
    const assignment = await db.query<{ principal_type: "user" | "group"; principal_id: string }>(
      "SELECT principal_type, principal_id FROM application_assignments WHERE id=$1 AND application_id=$2 AND org_id=$3",
      [params.assignmentId, params.id, auth.user.orgId],
    );
    const row = assignment.rows[0];
    if (!row) throw notFound("تخصیص یافت نشد");
    await db.query("DELETE FROM application_assignments WHERE id=$1", [params.assignmentId]);
    await revokeFromAssignmentChange(db, hub, auth.user.orgId, params.id, row.principal_type, row.principal_id);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "assignment.deleted",
      objectType: "application",
      objectId: params.id,
      ip: clientIp(req),
      detail: { assignmentId: params.assignmentId, principalType: row.principal_type, principalId: row.principal_id },
    });
    return reply.send({ ok: true });
  });

  app.get("/api/v1/admin/applications/:id/effective", async (req, reply) => {
    const auth = requirePermission(req, "assignments.read");
    const params = req.params as { id: string };
    const query = req.query as { userId?: string };
    if (!query.userId) throw badRequest("userId لازم است");
    const user = await db.query("SELECT 1 FROM users WHERE id=$1 AND org_id=$2", [query.userId, auth.user.orgId]);
    if (!user.rows[0]) throw notFound("کاربر یافت نشد");
    const result = await evaluateAccessForUser(db, auth.user.orgId, query.userId, params.id);
    return reply.send({
      allowed: result.decision.allowed,
      reason: result.decision.reason,
      policy: result.decision.policy,
      allowedBy: result.decision.allowedBy,
      deniedBy: result.decision.deniedBy,
      application: { id: result.application.id, name: result.application.name, kind: result.application.kind },
    });
  });

  app.get("/api/v1/admin/users/:id/effective-applications", async (req, reply) => {
    const auth = requirePermission(req, "assignments.read");
    const params = req.params as { id: string };
    const user = await db.query("SELECT 1 FROM users WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!user.rows[0]) throw notFound("کاربر یافت نشد");
    const rows = await db.query<{ id: string; name: string; kind: string }>("SELECT id, name, kind FROM applications WHERE org_id=$1 AND deleted_at IS NULL", [auth.user.orgId]);
    const results = [];
    for (const row of rows.rows) {
      const decision = await evaluateAccessForUser(db, auth.user.orgId, params.id, row.id);
      results.push({
        applicationId: row.id,
        name: row.name,
        kind: row.kind,
        allowed: decision.decision.allowed,
        reason: decision.decision.reason,
        policy: decision.decision.policy,
      });
    }
    return reply.send({ applications: results });
  });

  // Admin-triggered mass revocation for an application.
  app.post("/api/v1/admin/applications/:id/revoke-sessions", async (req, reply) => {
    const auth = requirePermission(req, "sessions.manage");
    assertCsrf(req);
    const params = req.params as { id: string };
    const appRow = await getApplication(db, auth.user.orgId, params.id);
    if (!appRow) throw notFound("برنامه یافت نشد");
    await terminateAppSessions(db, hub, params.id, "admin_revoked");
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "session",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "application.sessions_revoked",
      objectType: "application",
      objectId: params.id,
      ip: clientIp(req),
    });
    return reply.send({ ok: true });
  });
}
