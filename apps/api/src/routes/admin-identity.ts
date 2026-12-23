import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  GroupCreateSchema,
  PaginationSchema,
  PERMISSIONS,
  RoleCreateSchema,
  UserCreateSchema,
  UserUpdateSchema,
  WindowsAccountLinkInputSchema,
  WindowsIdentityLinkSchema,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requireAuth, requirePermission, userAgent } from "../auth/context.js";
import { hashPassword, generateTemporaryPassword } from "../lib/crypto.js";
import { badRequest, conflict, forbidden, notFound, parseBody } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { revokeAllUserSessions } from "../auth/service.js";
import { revokeAllTrustedDevices } from "../auth/trusted-devices.js";
import { revokeUserSecurityCredentials } from "../auth/security-credentials.js";
import { terminateSessionsForUser } from "../services/sessions.js";
import { closeSessionSocketsForUser } from "../ws/session-sockets.js";
import {
  applyWindowsAccountDisabledState,
  linkExistingWindowsAccount,
  provisionNewPortalUser,
  syncWindowsPasswordAfterChange,
  unlinkUserWindowsAccount,
  type WindowsSyncSummary,
} from "../services/windows-provisioning.js";

interface UserListRow {
  id: string;
  username: string;
  display_name: string;
  status: string;
  must_change_password: boolean;
  totp_enabled: boolean;
  created_at: Date;
  last_login_at: Date | null;
  role_ids: string[];
  role_keys: string[];
  group_ids: string[];
  group_names: string[];
  active_sessions: number;
  windows_sid: string | null;
  windows_password_version: number;
  windows_accounts: unknown;
}

const GroupMembersSchema = z.object({ userIds: z.array(z.string().uuid()).max(1000) }).strict();
const RoleUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).optional(),
    permissions: z.array(z.string()).max(100).optional(),
  })
  .strict();
const UnlockSchema = z.object({}).strict();

function isSuperAdmin(auth: { user: { roleKeys: string[] } }): boolean {
  return auth.user.roleKeys.includes("super_admin");
}

function isPermissionSubset(granted: readonly string[], actor: readonly string[]): boolean {
  return granted.every((permission) => actor.includes(permission));
}

async function loadRole(db: Db, orgId: string, roleId: string): Promise<{ key: string; permissions: string[] } | null> {
  const row = await db.query<{ key: string; permissions: string[] }>(
    "SELECT key, permissions FROM roles WHERE id=$1 AND org_id=$2",
    [roleId, orgId],
  );
  return row.rows[0] ?? null;
}

async function loadUserPrivileges(db: Db, orgId: string, userId: string): Promise<{ roleKeys: string[]; permissions: string[] } | null> {
  const row = await db.query<{ role_keys: string[]; permissions: string[] }>(
    `SELECT coalesce(array_agg(r.key ORDER BY r.key), '{}') AS role_keys,
            coalesce(array_agg(DISTINCT p.permission) FILTER (WHERE p.permission IS NOT NULL), '{}') AS permissions
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id=u.id
       LEFT JOIN roles r ON r.id=ur.role_id
       LEFT JOIN LATERAL unnest(r.permissions) AS p(permission) ON true
      WHERE u.id=$1 AND u.org_id=$2
      GROUP BY u.id`,
    [userId, orgId],
  );
  const value = row.rows[0];
  return value ? { roleKeys: value.role_keys, permissions: value.permissions } : null;
}

/**
 * A delegated administrator must never be able to grant a role or manage a
 * principal with permissions they do not hold themselves. Otherwise
 * `users.write` is equivalent to `security.write` via role self-assignment or
 * resetting a super_admin password. super_admin remains the explicit break-glass
 * role and may manage everyone.
 */
async function assertCanGrantRole(db: Db, auth: { user: { roleKeys: string[]; permissions: string[] } }, orgId: string, roleId: string): Promise<{ key: string; permissions: string[] }> {
  const role = await loadRole(db, orgId, roleId);
  if (!role) throw badRequest("نقش انتخاب‌شده معتبر نیست");
  if (!isSuperAdmin(auth) && !isPermissionSubset(role.permissions, auth.user.permissions)) {
    throw forbidden("نمی‌توانید نقشی با مجوزهای بیشتر از خودتان اختصاص دهید", "ROLE_ESCALATION_DENIED");
  }
  return role;
}

async function assertCanManageTarget(db: Db, auth: { user: { id: string; roleKeys: string[]; permissions: string[] } }, orgId: string, targetId: string): Promise<void> {
  if (isSuperAdmin(auth)) return;
  const target = await loadUserPrivileges(db, orgId, targetId);
  if (!target) throw notFound("کاربر یافت نشد");
  if (!isPermissionSubset(target.permissions, auth.user.permissions)) {
    throw forbidden("این کاربر مجوزهای بیشتر از شما دارد", "PRIVILEGE_ESCALATION_DENIED");
  }
}

export async function registerAdminIdentityRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, hub } = deps;

  // ---------------- Users ----------------
  app.get("/api/v1/admin/users", async (req, reply) => {
    const auth = requirePermission(req, "users.read");
    const query = PaginationSchema.parse(req.query ?? {});
    const search = query.q ? `%${query.q}%` : null;
    const offset = (query.page - 1) * query.pageSize;
    const rows = await db.query<UserListRow>(
      `SELECT u.id, u.username, u.display_name, u.status, u.must_change_password, u.totp_enabled,
              u.created_at, u.last_login_at,
              coalesce((SELECT array_agg(r.id::text) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id), '{}') AS role_ids,
              coalesce((SELECT array_agg(r.key ORDER BY r.key) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id), '{}') AS role_keys,
              coalesce((SELECT array_agg(g.id::text) FROM group_members gm JOIN groups g ON g.id=gm.group_id WHERE gm.user_id=u.id), '{}') AS group_ids,
              coalesce((SELECT array_agg(g.name ORDER BY g.name) FROM group_members gm JOIN groups g ON g.id=gm.group_id WHERE gm.user_id=u.id), '{}') AS group_names,
              (SELECT count(*)::int FROM sessions s WHERE s.user_id=u.id AND s.status IN ('requested','launching','running','disconnected')) AS active_sessions,
              u.windows_password_version,
              (SELECT wi.sid FROM windows_identities wi WHERE wi.user_id=u.id LIMIT 1) AS windows_sid,
              coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                  'hostId', a.host_id,
                  'hostName', h.name,
                  'username', a.windows_username,
                  'sid', a.sid,
                  'domain', a.domain,
                  'disabledDesired', a.disabled_desired,
                  'syncedPasswordVersion', a.synced_password_version,
                  'synced', a.synced_password_version = u.windows_password_version,
                  'lastSyncedAt', a.last_synced_at,
                  'lastError', a.last_error
                ) ORDER BY h.name)
                  FROM user_windows_accounts a JOIN hosts h ON h.id=a.host_id
                 WHERE a.user_id=u.id
              ), '[]'::jsonb) AS windows_accounts
         FROM users u
        WHERE u.org_id=$1 AND ($2::text IS NULL OR u.username ILIKE $2 OR u.display_name ILIKE $2)
        ORDER BY u.created_at DESC
        LIMIT $3 OFFSET $4`,
      [auth.user.orgId, search, query.pageSize, offset],
    );
    const total = await db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM users u WHERE u.org_id=$1 AND ($2::text IS NULL OR u.username ILIKE $2 OR u.display_name ILIKE $2)`,
      [auth.user.orgId, search],
    );
    return reply.send({
      users: rows.rows.map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        status: r.status,
        mustChangePassword: r.must_change_password,
        totpEnabled: r.totp_enabled,
        createdAt: r.created_at,
        lastLoginAt: r.last_login_at,
        roleIds: r.role_ids,
        roleKeys: r.role_keys,
        groupIds: r.group_ids,
        groupNames: r.group_names,
        activeSessions: r.active_sessions,
        windowsSid: r.windows_sid,
        windowsPasswordVersion: r.windows_password_version,
        windowsAccounts: r.windows_accounts ?? [],
      })),
      meta: { page: query.page, pageSize: query.pageSize, total: Number(total.rows[0]?.count ?? 0) },
    });
  });

  app.get("/api/v1/admin/users/:id", async (req, reply) => {
    const auth = requirePermission(req, "users.read");
    const params = req.params as { id: string };
    const row = await db.query<UserListRow>(
      `SELECT u.id, u.username, u.display_name, u.status, u.must_change_password, u.totp_enabled,
              u.created_at, u.last_login_at,
              coalesce((SELECT array_agg(r.id::text) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id), '{}') AS role_ids,
              coalesce((SELECT array_agg(r.key ORDER BY r.key) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id), '{}') AS role_keys,
              coalesce((SELECT array_agg(g.id::text) FROM group_members gm JOIN groups g ON g.id=gm.group_id WHERE gm.user_id=u.id), '{}') AS group_ids,
              coalesce((SELECT array_agg(g.name ORDER BY g.name) FROM group_members gm JOIN groups g ON g.id=gm.group_id WHERE gm.user_id=u.id), '{}') AS group_names,
              u.windows_password_version,
              (SELECT ci.sid FROM windows_identities ci WHERE ci.user_id=u.id LIMIT 1) AS windows_sid,
              coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                  'hostId', a.host_id,
                  'hostName', h.name,
                  'username', a.windows_username,
                  'sid', a.sid,
                  'domain', a.domain,
                  'disabledDesired', a.disabled_desired,
                  'syncedPasswordVersion', a.synced_password_version,
                  'synced', a.synced_password_version = u.windows_password_version,
                  'lastSyncedAt', a.last_synced_at,
                  'lastError', a.last_error
                ) ORDER BY h.name)
                  FROM user_windows_accounts a JOIN hosts h ON h.id=a.host_id
                 WHERE a.user_id=u.id
              ), '[]'::jsonb) AS windows_accounts
         FROM users u WHERE u.id=$1 AND u.org_id=$2`,
      [params.id, auth.user.orgId],
    );
    const u = row.rows[0];
    if (!u) throw notFound("کاربر یافت نشد");
    return reply.send({
      user: {
        ...u,
        windowsPasswordVersion: u.windows_password_version,
        windowsAccounts: u.windows_accounts ?? [],
      },
    });
  });

  app.post("/api/v1/admin/users", async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    const body = parseBody(UserCreateSchema, req.body);
    await assertCanGrantRole(db, auth, auth.user.orgId, body.roleId);
    for (const groupId of body.groupIds) {
      const exists = await db.query("SELECT 1 FROM groups WHERE id=$1 AND org_id=$2", [groupId, auth.user.orgId]);
      if (!exists.rows[0]) throw badRequest("گروه انتخاب‌شده معتبر نیست");
    }
    const generated = !body.password;
    const password = body.password ?? generateTemporaryPassword();
    const passwordHash = await hashPassword(password);
    const client = await db.connect();
    let userId: string;
    try {
      await client.query("BEGIN");
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO users (org_id, username, display_name, password_hash, status, must_change_password)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [auth.user.orgId, body.username, body.displayName, passwordHash, body.status, false],
      );
      userId = inserted.rows[0]!.id;
      await client.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)", [userId, body.roleId]);
      for (const groupId of body.groupIds) {
        await client.query("INSERT INTO group_members (group_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [groupId, userId]);
      }
      await client.query("INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [userId]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    let windowsAccounts: Awaited<ReturnType<typeof provisionNewPortalUser>> = [];
    try {
      windowsAccounts = await provisionNewPortalUser(db, hub, {
        orgId: auth.user.orgId,
        userId,
        username: body.username,
        displayName: body.displayName,
        password,
        passwordVersion: 1,
        status: body.status,
        linkExistingWindowsAccount: body.linkExistingWindowsAccount,
      });
    } catch (error) {
      // Compensating rollback: never leave a portal user whose Windows account
      // creation failed (accounts already created on hosts are removed by the service).
      await db.query("DELETE FROM users WHERE id=$1", [userId]).catch(() => undefined);
      throw error;
    }
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "user.created",
      objectType: "user",
      objectId: userId,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: {
        username: body.username,
        roleId: body.roleId,
        generatedPassword: generated,
        windowsAccountsProvisioned: windowsAccounts.length,
        windowsHostIds: windowsAccounts.map((account) => account.hostId),
        linkExistingWindowsAccount: body.linkExistingWindowsAccount,
      },
    });
    return reply.code(201).send({ id: userId, temporaryPassword: generated ? password : undefined, windowsAccounts });
  });

  app.get("/api/v1/admin/users/:id/windows-identity", async (req, reply) => {
    const auth = requirePermission(req, "users.read");
    const params = req.params as { id: string };
    const user = await db.query("SELECT 1 FROM users WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!user.rows[0]) throw notFound("کاربر یافت نشد");
    const row = await db.query(
      "SELECT sid, username, domain, provider, source, disabled, created_at, last_seen_at FROM windows_identities WHERE org_id=$1 AND user_id=$2",
      [auth.user.orgId, params.id],
    );
    return reply.send({ identity: row.rows[0] ?? null });
  });

  app.post("/api/v1/admin/users/:id/windows-identity", async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const body = parseBody(WindowsIdentityLinkSchema, req.body);
    const user = await db.query("SELECT 1 FROM users WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!user.rows[0]) throw notFound("کاربر یافت نشد");
    try {
      await db.query(
        `INSERT INTO windows_identities (org_id, user_id, sid, username, domain, provider, source, disabled)
         VALUES ($1,$2,$3,$4,$5,'windows-logon','manual',$6)
         ON CONFLICT (user_id) DO UPDATE SET sid=excluded.sid, username=excluded.username,
           domain=excluded.domain, disabled=excluded.disabled, provider='windows-logon'`,
        [auth.user.orgId, params.id, body.sid, body.username, body.domain ?? null, body.disabled ?? false],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw conflict("این SID ویندوزی قبلاً به کاربر دیگری متصل شده است", "WINDOWS_SID_ALREADY_LINKED");
      }
      throw error;
    }
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "user.windows_identity_linked",
      objectType: "user",
      objectId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { sid: body.sid, username: body.username, domain: body.domain ?? null, disabled: body.disabled ?? false },
    });
    return reply.send({ ok: true });
  });

  app.delete("/api/v1/admin/users/:id/windows-identity", async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const removed = await db.query("DELETE FROM windows_identities WHERE org_id=$1 AND user_id=$2", [
      auth.user.orgId,
      params.id,
    ]);
    if (!removed.rowCount) throw notFound("هویت ویندوزی متصل نشده است");
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "user.windows_identity_unlinked",
      objectType: "user",
      objectId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    return reply.send({ ok: true });
  });

  app.post("/api/v1/admin/users/:id/windows-accounts", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const body = parseBody(WindowsAccountLinkInputSchema, req.body);
    const target = await db.query("SELECT 1 FROM users WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!target.rows[0]) throw notFound("کاربر یافت نشد");
    await assertCanManageTarget(db, auth, auth.user.orgId, params.id);
    const account = await linkExistingWindowsAccount(db, hub, {
      orgId: auth.user.orgId,
      userId: params.id,
      hostId: body.hostId,
      sid: body.sid,
    });
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "user.windows_account_linked",
      objectType: "user",
      objectId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: {
        hostId: account.hostId,
        hostName: account.hostName,
        windowsUsername: account.username,
        sid: account.sid,
        passwordSyncPending: !account.synced,
      },
    });
    return reply.send({
      ok: true,
      account: {
        hostId: account.hostId,
        hostName: account.hostName,
        username: account.username,
        sid: account.sid,
        domain: account.domain,
        disabledDesired: account.disabledDesired,
        syncedPasswordVersion: account.syncedPasswordVersion,
        synced: account.synced,
        lastSyncedAt: account.lastSyncedAt,
        lastError: null,
      },
    });
  });

  app.delete("/api/v1/admin/users/:id/windows-accounts/:hostId", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    const params = req.params as { id: string; hostId: string };
    if (!z.string().uuid().safeParse(params.hostId).success) throw badRequest("شناسه میزبان معتبر نیست");
    const target = await db.query("SELECT 1 FROM users WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!target.rows[0]) throw notFound("کاربر یافت نشد");
    await assertCanManageTarget(db, auth, auth.user.orgId, params.id);
    const removed = await unlinkUserWindowsAccount(db, {
      orgId: auth.user.orgId,
      userId: params.id,
      hostId: params.hostId,
    });
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "user.windows_account_unlinked",
      objectType: "user",
      objectId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: {
        hostId: removed.hostId,
        hostName: removed.hostName,
        windowsUsername: removed.username,
        sid: removed.sid,
      },
    });
    return reply.send({ ok: true, removed });
  });

  app.patch("/api/v1/admin/users/:id", async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const body = parseBody(UserUpdateSchema, req.body);
    const target = await db.query<{ status: string; org_id: string }>("SELECT status, org_id FROM users WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!target.rows[0]) throw notFound("کاربر یافت نشد");
    if (params.id !== auth.user.id) await assertCanManageTarget(db, auth, auth.user.orgId, params.id);
    if (params.id === auth.user.id && body.status && body.status !== "active") {
      throw badRequest("نمی‌توانید وضعیت حساب خودتان را تغییر دهید");
    }
    let assignedRoleKey: string | undefined;
    if (body.roleId) {
      if (params.id === auth.user.id) {
        throw forbidden("تغییر نقش حساب خودتان مجاز نیست", "SELF_ROLE_CHANGE_DENIED");
      }
      assignedRoleKey = (await assertCanGrantRole(db, auth, auth.user.orgId, body.roleId)).key;
    }
    const previousPrivileges = await loadUserPrivileges(db, auth.user.orgId, params.id);
    if (body.groupIds) {
      if (params.id === auth.user.id) {
        throw forbidden("تغییر گروه‌های حساب خودتان مجاز نیست", "SELF_GROUP_CHANGE_DENIED");
      }
      for (const groupId of body.groupIds) {
        const exists = await db.query("SELECT 1 FROM groups WHERE id=$1 AND org_id=$2", [groupId, auth.user.orgId]);
        if (!exists.rows[0]) throw badRequest("گروه انتخاب‌شده معتبر نیست");
      }
    }
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      if (body.displayName !== undefined) await client.query("UPDATE users SET display_name=$2, updated_at=now() WHERE id=$1", [params.id, body.displayName]);
      if (body.status !== undefined) {
        await client.query(
          `UPDATE users SET status=$2, updated_at=now()${body.status === "suspended" ? ", session_epoch = session_epoch + 1" : ""} WHERE id=$1`,
          [params.id, body.status],
        );
      }
      if (body.roleId) {
        await client.query("DELETE FROM user_roles WHERE user_id=$1", [params.id]);
        await client.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)", [params.id, body.roleId]);
      }
      if (body.groupIds) {
        await client.query("DELETE FROM group_members WHERE user_id=$1", [params.id]);
        for (const groupId of body.groupIds) {
          await client.query("INSERT INTO group_members (group_id, user_id) VALUES ($1,$2)", [groupId, params.id]);
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (body.status === "suspended") {
      await revokeAllTrustedDevices(db, {
        orgId: auth.user.orgId,
        userId: params.id,
        actor: { id: auth.user.id, label: auth.user.username },
        reason: "user_suspended",
      });
      await revokeAllUserSessions(db, params.id);
      await revokeUserSecurityCredentials(db, params.id);
      closeSessionSocketsForUser(params.id);
      await terminateSessionsForUser(db, hub, auth.user.orgId, params.id, null, "user_suspended");
    }
    let windowsSync: WindowsSyncSummary | null = null;
    if (body.status !== undefined && body.status !== target.rows[0].status) {
      windowsSync = await applyWindowsAccountDisabledState(db, hub, params.id, body.status !== "active");
    }
    if (body.groupIds || body.roleId) {
      await terminateSessionsForUser(db, hub, auth.user.orgId, params.id, null, "membership_changed");
    }
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "user.updated",
      objectType: "user",
      objectId: params.id,
      ip: clientIp(req),
      detail: {
        fields: Object.keys(body),
        previousRoleKeys: previousPrivileges?.roleKeys ?? [],
        assignedRoleKey: assignedRoleKey ?? null,
        windowsAccountsSynced: windowsSync?.synced ?? null,
        windowsAccountsFailed: windowsSync?.failed.length ?? null,
      },
    });
    return reply.send({ ok: true, windowsSync: windowsSync ?? undefined });
  });

  app.post("/api/v1/admin/users/:id/reset-password", async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const target = await db.query("SELECT 1 FROM users WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!target.rows[0]) throw notFound("کاربر یافت نشد");
    if (params.id === auth.user.id) throw badRequest("برای تغییر رمز خودتان از صفحه‌ی پروفایل استفاده کنید");
    await assertCanManageTarget(db, auth, auth.user.orgId, params.id);
    const temporaryPassword = generateTemporaryPassword();
    const updated = await db.query<{ windows_password_version: number }>(
      `UPDATE users
          SET password_hash=$2, must_change_password=false, failed_login_count=0, locked_until=NULL,
              totp_enabled=false, totp_secret=NULL, totp_last_step=NULL, updated_at=now(),
              session_epoch = session_epoch + 1, windows_password_version = windows_password_version + 1
        WHERE id=$1
        RETURNING windows_password_version`,
      [params.id, await hashPassword(temporaryPassword)],
    );
    const windowsPasswordVersion = Number(updated.rows[0]?.windows_password_version ?? 1);
    const devices = await revokeAllTrustedDevices(db, {
      orgId: auth.user.orgId,
      userId: params.id,
      actor: { id: auth.user.id, label: auth.user.username },
      reason: "password_reset",
    });
    const revoked = await revokeAllUserSessions(db, params.id);
    await revokeUserSecurityCredentials(db, params.id);
    closeSessionSocketsForUser(params.id);
    await terminateSessionsForUser(db, hub, auth.user.orgId, params.id, null, "password_reset");
    const windowsSync = await syncWindowsPasswordAfterChange(db, hub, {
      orgId: auth.user.orgId,
      userId: params.id,
      password: temporaryPassword,
      passwordVersion: windowsPasswordVersion,
    });
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "user.password_reset",
      objectType: "user",
      objectId: params.id,
      ip: clientIp(req),
      detail: {
        sessionsRevoked: revoked,
        trustedDevicesRevoked: devices.devices,
        windowsAccountsSynced: windowsSync.synced,
        windowsAccountsFailed: windowsSync.failed.length,
      },
    });
    return reply.send({ temporaryPassword, windowsSync });
  });

  app.post("/api/v1/admin/users/:id/unlock", async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    parseBody(UnlockSchema, req.body ?? {});
    const params = req.params as { id: string };
    await assertCanManageTarget(db, auth, auth.user.orgId, params.id);
    const result = await db.query("UPDATE users SET failed_login_count=0, locked_until=NULL WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!result.rowCount) throw notFound("کاربر یافت نشد");
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "security",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "user.unlocked",
      objectType: "user",
      objectId: params.id,
      ip: clientIp(req),
    });
    return reply.send({ ok: true });
  });

  app.delete("/api/v1/admin/users/:id", async (req, reply) => {
    const auth = requirePermission(req, "users.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    if (params.id === auth.user.id) throw badRequest("نمی‌توانید حساب خودتان را غیرفعال کنید");
    await assertCanManageTarget(db, auth, auth.user.orgId, params.id);
    const result = await db.query("UPDATE users SET status='suspended', session_epoch = session_epoch + 1, updated_at=now() WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!result.rowCount) throw notFound("کاربر یافت نشد");
    const devices = await revokeAllTrustedDevices(db, {
      orgId: auth.user.orgId,
      userId: params.id,
      actor: { id: auth.user.id, label: auth.user.username },
      reason: "user_disabled",
    });
    await revokeAllUserSessions(db, params.id);
    await revokeUserSecurityCredentials(db, params.id);
    closeSessionSocketsForUser(params.id);
    await terminateSessionsForUser(db, hub, auth.user.orgId, params.id, null, "user_suspended");
    const windowsSync = await applyWindowsAccountDisabledState(db, hub, params.id, true);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "user.suspended",
      objectType: "user",
      objectId: params.id,
      ip: clientIp(req),
      detail: {
        trustedDevicesRevoked: devices.devices,
        windowsAccountsSynced: windowsSync.synced,
        windowsAccountsFailed: windowsSync.failed.length,
      },
    });
    return reply.send({ ok: true, windowsSync });
  });

  // ---------------- Groups ----------------
  app.get("/api/v1/admin/groups", async (req, reply) => {
    const auth = requirePermission(req, "users.read");
    const rows = await db.query(
      `SELECT g.id, g.name, g.description, g.created_at,
              (SELECT count(*)::int FROM group_members gm WHERE gm.group_id=g.id) AS member_count,
              (SELECT count(*)::int FROM application_assignments aa WHERE aa.principal_type='group' AND aa.principal_id=g.id) AS application_count
         FROM groups g WHERE g.org_id=$1 ORDER BY g.name`,
      [auth.user.orgId],
    );
    return reply.send({ groups: rows.rows });
  });

  app.get("/api/v1/admin/groups/:id", async (req, reply) => {
    const auth = requirePermission(req, "users.read");
    const params = req.params as { id: string };
    const group = await db.query("SELECT id, name, description, created_at FROM groups WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!group.rows[0]) throw notFound("گروه یافت نشد");
    const members = await db.query(
      `SELECT u.id, u.username, u.display_name FROM group_members gm JOIN users u ON u.id=gm.user_id WHERE gm.group_id=$1 ORDER BY u.display_name`,
      [params.id],
    );
    return reply.send({ group: group.rows[0], members: members.rows });
  });

  app.post("/api/v1/admin/groups", async (req, reply) => {
    const auth = requirePermission(req, "groups.write");
    assertCsrf(req);
    const body = parseBody(GroupCreateSchema, req.body);
    const group = await db.query<{ id: string }>(
      "INSERT INTO groups (org_id, name, description) VALUES ($1,$2,$3) RETURNING id",
      [auth.user.orgId, body.name, body.description],
    );
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "group.created",
      objectType: "group",
      objectId: group.rows[0]!.id,
      ip: clientIp(req),
      detail: { name: body.name },
    });
    return reply.code(201).send({ id: group.rows[0]!.id });
  });

  app.patch("/api/v1/admin/groups/:id", async (req, reply) => {
    const auth = requirePermission(req, "groups.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const body = parseBody(GroupCreateSchema.partial(), req.body);
    const result = await db.query(
      "UPDATE groups SET name=coalesce($3,name), description=coalesce($4,description) WHERE id=$1 AND org_id=$2",
      [params.id, auth.user.orgId, body.name ?? null, body.description ?? null],
    );
    if (!result.rowCount) throw notFound("گروه یافت نشد");
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "group.updated",
      objectType: "group",
      objectId: params.id,
      ip: clientIp(req),
    });
    return reply.send({ ok: true });
  });

  app.put("/api/v1/admin/groups/:id/members", async (req, reply) => {
    const auth = requirePermission(req, "groups.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const body = parseBody(GroupMembersSchema, req.body);
    const group = await db.query("SELECT 1 FROM groups WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!group.rows[0]) throw notFound("گروه یافت نشد");
    const current = await db.query<{ user_id: string }>("SELECT user_id FROM group_members WHERE group_id=$1", [params.id]);
    const currentSet = new Set(current.rows.map((r) => r.user_id));
    const nextSet = new Set(body.userIds);
    for (const userId of nextSet) {
      const user = await db.query("SELECT 1 FROM users WHERE id=$1 AND org_id=$2", [userId, auth.user.orgId]);
      if (!user.rows[0]) throw badRequest("یکی از کاربران انتخاب‌شده معتبر نیست");
    }
    const removed = [...currentSet].filter((id) => !nextSet.has(id));
    await db.query("DELETE FROM group_members WHERE group_id=$1", [params.id]);
    for (const userId of nextSet) {
      await db.query("INSERT INTO group_members (group_id, user_id) VALUES ($1,$2)", [params.id, userId]);
    }
    // Removed members may have lost access through this group. Terminating
    // their sessions is the safe default; the assignment replacement would
    // otherwise leave an already-running app accessible.
    for (const userId of removed) {
      await terminateSessionsForUser(db, hub, auth.user.orgId, userId, null, "membership_changed");
    }
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "group.members_updated",
      objectType: "group",
      objectId: params.id,
      ip: clientIp(req),
      detail: { added: body.userIds.filter((id) => !currentSet.has(id)), removed },
    });
    return reply.send({ ok: true });
  });

  app.delete("/api/v1/admin/groups/:id", async (req, reply) => {
    const auth = requirePermission(req, "groups.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const members = await db.query<{ user_id: string }>("SELECT user_id FROM group_members WHERE group_id=$1", [params.id]);
    const result = await db.query("DELETE FROM groups WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!result.rowCount) throw notFound("گروه یافت نشد");
    await db.query("DELETE FROM application_assignments WHERE principal_type='group' AND principal_id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    for (const member of members.rows) {
      await terminateSessionsForUser(db, hub, auth.user.orgId, member.user_id, null, "group_deleted");
    }
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "group.deleted",
      objectType: "group",
      objectId: params.id,
      ip: clientIp(req),
    });
    return reply.send({ ok: true });
  });

  // ---------------- Roles ----------------
  app.get("/api/v1/admin/permissions", async (req, reply) => {
    requirePermission(req, "roles.write");
    return reply.send({ permissions: PERMISSIONS });
  });

  app.get("/api/v1/admin/roles", async (req, reply) => {
    const auth = requirePermission(req, "users.read");
    const rows = await db.query(
      `SELECT r.id, r.key, r.name, r.description, r.permissions, r.is_system,
              (SELECT count(*)::int FROM user_roles ur WHERE ur.role_id=r.id) AS user_count
         FROM roles r WHERE r.org_id=$1 ORDER BY r.is_system DESC, r.name`,
      [auth.user.orgId],
    );
    return reply.send({ roles: rows.rows });
  });

  app.post("/api/v1/admin/roles", async (req, reply) => {
    const auth = requirePermission(req, "roles.write");
    assertCsrf(req);
    const body = parseBody(RoleCreateSchema, req.body);
    const invalid = body.permissions.filter((p) => !(PERMISSIONS as readonly string[]).includes(p));
    if (invalid.length) throw badRequest("مجوز ناشناخته", invalid);
    if (!isSuperAdmin(auth) && !isPermissionSubset(body.permissions, auth.user.permissions)) {
      throw forbidden("نمی‌توانید نقشی با مجوزهای بیشتر از خودتان بسازید", "ROLE_ESCALATION_DENIED");
    }
    const role = await db.query<{ id: string }>(
      "INSERT INTO roles (org_id, key, name, description, permissions, is_system) VALUES ($1,$2,$3,$4,$5,false) RETURNING id",
      [auth.user.orgId, body.key, body.name, body.description, body.permissions],
    );
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "role.created",
      objectType: "role",
      objectId: role.rows[0]!.id,
      ip: clientIp(req),
      detail: { key: body.key, permissions: body.permissions },
    });
    return reply.code(201).send({ id: role.rows[0]!.id });
  });

  app.patch("/api/v1/admin/roles/:id", async (req, reply) => {
    const auth = requirePermission(req, "roles.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const body = parseBody(RoleUpdateSchema, req.body);
    if (body.permissions) {
      const invalid = body.permissions.filter((p) => !(PERMISSIONS as readonly string[]).includes(p));
      if (invalid.length) throw badRequest("مجوز ناشناخته", invalid);
      if (!isSuperAdmin(auth) && !isPermissionSubset(body.permissions, auth.user.permissions)) {
        throw forbidden("نمی‌توانید مجوزهای بیشتر از خودتان به نقش بدهید", "ROLE_ESCALATION_DENIED");
      }
    }
    const existing = await db.query<{ is_system: boolean }>("SELECT is_system FROM roles WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!existing.rows[0]) throw notFound("نقش یافت نشد");
    if (existing.rows[0].is_system) throw conflict("نقش‌های سیستمی قابل ویرایش نیستند", "SYSTEM_ROLE");
    const selfAssigned = await db.query("SELECT 1 FROM user_roles WHERE user_id=$1 AND role_id=$2", [auth.user.id, params.id]);
    if (selfAssigned.rows[0]) throw forbidden("ویرایش نقشی که به خودتان اختصاص دارد مجاز نیست", "SELF_ROLE_EDIT_DENIED");
    await db.query(
      "UPDATE roles SET name=coalesce($3,name), description=coalesce($4,description), permissions=coalesce($5,permissions) WHERE id=$1 AND org_id=$2",
      [params.id, auth.user.orgId, body.name ?? null, body.description ?? null, body.permissions ?? null],
    );
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "role.updated",
      objectType: "role",
      objectId: params.id,
      ip: clientIp(req),
    });
    return reply.send({ ok: true });
  });

  app.delete("/api/v1/admin/roles/:id", async (req, reply) => {
    const auth = requirePermission(req, "roles.write");
    assertCsrf(req);
    const params = req.params as { id: string };
    const existing = await db.query<{ is_system: boolean }>("SELECT is_system FROM roles WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    if (!existing.rows[0]) throw notFound("نقش یافت نشد");
    if (existing.rows[0].is_system) throw conflict("نقش‌های سیستمی قابل حذف نیستند", "SYSTEM_ROLE");
    const assigned = await db.query<{ count: string }>("SELECT count(*)::text AS count FROM user_roles WHERE role_id=$1", [params.id]);
    if (Number(assigned.rows[0]?.count ?? 0) > 0) throw conflict("این نقش به کاربرانی اختصاص دارد", "ROLE_IN_USE");
    await db.query("DELETE FROM roles WHERE id=$1 AND org_id=$2", [params.id, auth.user.orgId]);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "role.deleted",
      objectType: "role",
      objectId: params.id,
      ip: clientIp(req),
    });
    return reply.send({ ok: true });
  });
}
