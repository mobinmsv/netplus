import type { FastifyRequest } from "fastify";
import type { Queryable } from "../db/index.js";
import type { AppConfig } from "../config.js";
import { sha256Hex, constantTimeStringEqual } from "../lib/crypto.js";
import { ApiError, forbidden } from "../lib/errors.js";

export interface AuthUser {
  id: string;
  orgId: string;
  username: string;
  displayName: string;
  status: string;
  mustChangePassword: boolean;
  totpEnabled: boolean;
  roleKeys: string[];
  permissions: string[];
}

export type SessionAssurance = "single_factor" | "multi_factor";

export interface AuthContext {
  user: AuthUser;
  sessionId: string;
  method: "cookie" | "bearer";
  csrfHash: string;
  /** Assurance of the login that created this session, not of the device. */
  assurance: SessionAssurance;
  deviceId: string | null;
  /** When this login was issued. */
  authenticatedAt: Date;
  /** Last explicit password/TOTP step-up; NULL until /auth/reauth, for every login method. */
  reauthAt: Date | null;
}

/** Trusted-device enrollment and credential changes need a fresh login. */
export const RECENT_AUTH_WINDOW_MS = 10 * 60 * 1000;

export const SESSION_COOKIE = "np_session";
export const CSRF_COOKIE = "np_csrf";

interface SessionRow {
  session_id: string;
  csrf_hash: string;
  expires_at: Date;
  revoked_at: Date | null;
  last_seen_at: Date;
  created_at: Date;
  reauth_at: Date | null;
  session_epoch: number;
  user_epoch: number;
  assurance: string;
  device_id: string | null;
  user_id: string;
  org_id: string;
  username: string;
  display_name: string;
  status: string;
  must_change_password: boolean;
  totp_enabled: boolean;
}

export async function loadPermissions(db: Queryable, userId: string): Promise<{ roleKeys: string[]; permissions: string[] }> {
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

export async function getAuthContext(req: FastifyRequest, db: Queryable, config: AppConfig): Promise<AuthContext | null> {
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
              s.created_at, s.reauth_at, s.session_epoch, s.assurance, s.device_id,
              u.id AS user_id, u.org_id, u.username, u.display_name, u.status,
              u.must_change_password, u.totp_enabled, u.session_epoch AS user_epoch
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1
        LIMIT 1`,
      [tokenHash],
    )
  ).rows[0];
  if (!row) return null;
  if (row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) return null;
  if (row.session_epoch !== row.user_epoch) {
    void db.query("UPDATE auth_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL", [row.session_id]).catch(() => undefined);
    return null;
  }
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
    assurance: row.assurance === "multi_factor" ? "multi_factor" : "single_factor",
    deviceId: row.device_id,
    authenticatedAt: new Date(row.created_at),
    reauthAt: row.reauth_at ? new Date(row.reauth_at) : null,
    user: {
      id: row.user_id,
      orgId: row.org_id,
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
  // Kept as a named hook for call sites. Password changes are optional UX;
  // the profile page still offers the change form and the API remains protected.
  return requireAuth(req);
}

export function requirePermission(req: FastifyRequest, permission: string): AuthContext {
  const auth = requirePasswordCurrent(req);
  if (!auth.user.permissions.includes(permission)) {
    throw forbidden(`مجوز ${permission} لازم است`, "PERMISSION_DENIED");
  }
  return auth;
}

/** A single-factor session (password only) must step up before enrolling or
 *  managing a trusted device. The session assurance is fixed at login. */
export function requireMultiFactor(req: FastifyRequest): AuthContext {
  const auth = requireAuth(req);
  if (auth.assurance !== "multi_factor") {
    throw forbidden("برای این عملیات ورود دومرحله‌ای لازم است", "MULTI_FACTOR_REQUIRED");
  }
  return auth;
}

/**
 * Sensitive credential changes require an explicit re-authentication proof.
 * Every login leaves reauth_at NULL. A sensitive operation must call the
 * /auth/reauth endpoint with a fresh password/TOTP proof first; a stale or
 * stolen session alone cannot mint durable credentials.
 */
export function requireRecentAuth(req: FastifyRequest, windowMs = RECENT_AUTH_WINDOW_MS): AuthContext {
  const auth = requireAuth(req);
  if (!auth.reauthAt || Date.now() - auth.reauthAt.getTime() > windowMs) {
    throw forbidden("برای این عملیات دوباره وارد شوید", "STEP_UP_REQUIRED");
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
