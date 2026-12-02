import type { FastifyRequest } from "fastify";
import type { Db } from "../db/index.js";
import type { AppConfig } from "../config.js";
import { sha256Hex, constantTimeStringEqual } from "../lib/crypto.js";
import { ApiError, forbidden } from "../lib/errors.js";

export interface AuthUser {
  id: string;
  orgId: string;
  email: string;
  username: string;
  displayName: string;
  status: string;
  mustChangePassword: boolean;
  totpEnabled: boolean;
  roleKeys: string[];
  permissions: string[];
}

export interface AuthContext {
  user: AuthUser;
  sessionId: string;
  method: "cookie" | "bearer";
  csrfHash: string;
}

export const SESSION_COOKIE = "np_session";
export const CSRF_COOKIE = "np_csrf";

interface SessionRow {
  session_id: string;
  csrf_hash: string;
  expires_at: Date;
  revoked_at: Date | null;
  last_seen_at: Date;
  user_id: string;
  org_id: string;
  email: string;
  username: string;
  display_name: string;
  status: string;
  must_change_password: boolean;
  totp_enabled: boolean;
}

export async function loadPermissions(db: Db, userId: string): Promise<{ roleKeys: string[]; permissions: string[] }> {
  const result = await db.query<{ key: string; permissions: string[] }>(
    `SELECT r.key, r.permissions
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = $1`,
    [userId],
  );
  const roleKeys = result.rows.map((r) => r.key);
  const permissions = [...new Set(result.rows.flatMap((r) => r.permissions ?? []))];
  return { roleKeys, permissions };
}

export async function getAuthContext(req: FastifyRequest, db: Db, config: AppConfig): Promise<AuthContext | null> {
  let rawToken: string | undefined;
  let method: "cookie" | "bearer" = "cookie";
  const authorization = req.headers.authorization;
  if (authorization?.startsWith("Bearer ")) {
    rawToken = authorization.slice(7).trim();
    method = "bearer";
  } else {
    rawToken = req.cookies[SESSION_COOKIE];
  }
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken);
  const row = (
    await db.query<SessionRow>(
      `SELECT s.id AS session_id, s.csrf_hash, s.expires_at, s.revoked_at, s.last_seen_at,
              u.id AS user_id, u.org_id, u.email, u.username, u.display_name, u.status,
              u.must_change_password, u.totp_enabled
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1
        LIMIT 1`,
      [tokenHash],
    )
  ).rows[0];
  if (!row) return null;
  if (row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) return null;
  if (row.status !== "active") return null;
  // Throttle last-seen writes to one per minute per session.
  if (Date.now() - new Date(row.last_seen_at).getTime() > 60_000) {
    void db.query("UPDATE auth_sessions SET last_seen_at = now() WHERE id = $1", [row.session_id]).catch(() => undefined);
  }
  const { roleKeys, permissions } = await loadPermissions(db, row.user_id);
  return {
    sessionId: row.session_id,
    method,
    csrfHash: row.csrf_hash,
    user: {
      id: row.user_id,
      orgId: row.org_id,
      email: row.email,
      username: row.username,
      displayName: row.display_name,
      status: row.status,
      mustChangePassword: row.must_change_password,
      totpEnabled: row.totp_enabled,
      roleKeys,
      permissions,
    },
  };
}

export function requireAuth(req: FastifyRequest): AuthContext {
  if (!req.auth) throw new ApiError(401, "UNAUTHORIZED", "احراز هویت لازم است");
  return req.auth;
}

export function requirePasswordCurrent(req: FastifyRequest): AuthContext {
  const auth = requireAuth(req);
  if (auth.user.mustChangePassword) {
    throw new ApiError(403, "PASSWORD_CHANGE_REQUIRED", "پیش از ادامه باید رمز عبور خود را تغییر دهید");
  }
  return auth;
}

export function requirePermission(req: FastifyRequest, permission: string): AuthContext {
  const auth = requirePasswordCurrent(req);
  if (!auth.user.permissions.includes(permission)) {
    throw forbidden(`مجوز ${permission} لازم است`, "PERMISSION_DENIED");
  }
  return auth;
}

/** CSRF protection for cookie-authenticated state changes.
 *  Bearer clients are not vulnerable to browser CSRF and are exempt. */
export function assertCsrf(req: FastifyRequest): void {
  const auth = req.auth;
  if (!auth || auth.method === "bearer") return;
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return;
  const header = req.headers["x-csrf-token"];
  const cookie = req.cookies[CSRF_COOKIE];
  const token = Array.isArray(header) ? header[0] : header;
  if (!token || !cookie || token !== cookie) throw forbidden("نشانه‌ی CSRF معتبر نیست", "CSRF_INVALID");
  if (!constantTimeStringEqual(sha256Hex(token), auth.csrfHash)) throw forbidden("نشانه‌ی CSRF معتبر نیست", "CSRF_INVALID");
}

export function clientIp(req: FastifyRequest): string {
  return req.ip || req.socket.remoteAddress || "";
}

export function userAgent(req: FastifyRequest): string {
  return String(req.headers["user-agent"] ?? "").slice(0, 500);
}
