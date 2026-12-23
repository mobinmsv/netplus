import type { Db, Queryable } from "../db/index.js";
import type { AppConfig } from "../config.js";
import { randomToken, sha256Hex, verifyPassword, hashPassword, passwordHashNeedsRehash } from "../lib/crypto.js";
import { generateRecoveryCodes, normalizeRecoveryCode, verifyTotp } from "../lib/totp.js";
import { unauthorized, forbidden, badRequest } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import type { AuthUser, SessionAssurance } from "./context.js";
import { loadPermissions } from "./context.js";
import {
  createLoginDeviceStepUp,
  type DeviceStepUpChallenge,
} from "./trusted-devices.js";

export interface LoginInput {
  identifier: string;
  password: string;
  totp?: string;
  recoveryCode?: string;
  skipDevice?: boolean;
}

export interface LoginResult {
  user: AuthUser;
  sessionToken: string;
  csrfToken: string;
  expiresAt: Date;
}

/** A password login that must be completed with a trusted-device assertion. */
export type LoginOutcome = LoginResult | DeviceStepUpChallenge;

export interface LoginOptions {
  /** Raw HttpOnly `np_device` cookie value, if the browser sent one. */
  deviceCookie?: string | null;
}

interface UserRow {
  id: string;
  org_id: string;
  username: string;
  display_name: string;
  password_hash: string;
  status: string;
  must_change_password: boolean;
  totp_secret: string | null;
  totp_enabled: boolean;
  totp_last_step: string | null;
  failed_login_count: number;
  locked_until: Date | null;
  session_epoch: number;
}

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export async function login(
  db: Db,
  config: AppConfig,
  input: LoginInput,
  meta: { ip: string; userAgent: string },
  decrypt: (value: string) => string,
  options: LoginOptions = {},
): Promise<LoginOutcome> {
  const user = (
    await db.query<UserRow>(
      `SELECT id, org_id, username, display_name, password_hash, status, must_change_password,
              totp_secret, totp_enabled, totp_last_step::text, failed_login_count, locked_until, session_epoch
         FROM users
        WHERE lower(username) = lower($1)
        ORDER BY created_at ASC
        LIMIT 1`,
      [input.identifier],
    )
  ).rows[0];

  if (!user) {
    // Equalize the dominant cost with a dummy verification so account
    // enumeration by timing is not practical.
    await hashPassword("netplus-dummy-password");
    throw unauthorized("نام کاربری یا رمز عبور نادرست است", "INVALID_CREDENTIALS");
  }
  if (user.status !== "active") throw unauthorized("این حساب غیرفعال است", "ACCOUNT_DISABLED");
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    await recordAudit(db, {
      orgId: user.org_id,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: user.id,
      actorLabel: user.username,
      action: "auth.login_locked",
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    throw unauthorized("حساب موقتاً قفل شده است. بعداً دوباره تلاش کنید", "ACCOUNT_LOCKED");
  }

  const passwordOk = await verifyPassword(input.password, user.password_hash);
  if (!passwordOk) {
    const failed = user.failed_login_count + 1;
    const lock = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null;
    await db.query("UPDATE users SET failed_login_count = $2, locked_until = $3 WHERE id = $1", [user.id, failed, lock]);
    await recordAudit(db, {
      orgId: user.org_id,
      category: "security",
      severity: failed >= MAX_FAILED ? "critical" : "warning",
      actorType: "anonymous",
      actorId: user.id,
      actorLabel: user.username,
      action: "auth.login_failed",
      ip: meta.ip,
      userAgent: meta.userAgent,
      detail: { failedCount: failed, locked: Boolean(lock) },
    });
    throw unauthorized("نام کاربری یا رمز عبور نادرست است", "INVALID_CREDENTIALS");
  }

  if (passwordHashNeedsRehash(user.password_hash)) {
    // Opportunistically upgrade legacy N=16384 hashes on a successful login.
    // A failure here must not block a valid login; the old hash still verifies.
    await db
      .query("UPDATE users SET password_hash = $2 WHERE id = $1", [user.id, await hashPassword(input.password)])
      .catch(() => undefined);
  }

  if (user.totp_enabled) {
    const secondFactorProvided = Boolean(input.totp || input.recoveryCode);
    // Trusted-device shortcut: the password already verified, TOTP is enabled,
    // and the browser presented a live device cookie. Possession alone cannot
    // finish login; the caller still has to sign the returned challenge.
    // The np_device cookie is HttpOnly/SameSite but not Secure on a plain-HTTP
    // LAN install, where an on-path attacker could replay it. Refuse the whole
    // shortcut unless cookies are actually secure.
    if (!secondFactorProvided && !input.skipDevice && options.deviceCookie && config.secureCookies) {
      const stepUp = await createLoginDeviceStepUp(db, {
        orgId: user.org_id,
        userId: user.id,
        deviceCookie: options.deviceCookie,
        userAgent: meta.userAgent,
        ip: meta.ip,
        totpEnabled: user.totp_enabled,
      });
      if (stepUp) return { stepUp: "device", ...stepUp, userId: user.id };
    }
    let ok = false;
    let usedRecovery = false;
    if (input.totp && user.totp_secret) {
      const secret = decrypt(user.totp_secret);
      const result = verifyTotp(secret, input.totp, user.totp_last_step ? Number(user.totp_last_step) : null);
      if (result.valid && result.step) {
        // Conditional update closes the concurrent replay window: two requests
        // with the same valid step can both verify against the pre-read value,
        // but only one can advance totp_last_step.
        const advanced = await db.query(
          "UPDATE users SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)",
          [user.id, result.step],
        );
        ok = advanced.rowCount === 1;
      }
    } else if (input.recoveryCode) {
      const normalized = normalizeRecoveryCode(input.recoveryCode);
      const hash = sha256Hex(normalized);
      // Consume atomically so two concurrent requests cannot both use one code.
      const code = (
        await db.query<{ id: string }>(
          `UPDATE mfa_recovery_codes SET used_at = now()
            WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
            RETURNING id`,
          [user.id, hash],
        )
      ).rows[0];
      if (code) {
        ok = true;
        usedRecovery = true;
      }
    }
    if (!ok) {
      if (!secondFactorProvided) {
        // Password accepted; the normal first step still needs a second factor.
        // This is not a failed attempt, so do not count it toward lockout.
        throw unauthorized("کد دومرحله‌ای معتبر نیست", "MFA_REQUIRED");
      }
      // A valid password with a wrong second factor must count toward lockout,
      // otherwise MFA codes can be brute-forced without any account penalty.
      const failed = user.failed_login_count + 1;
      const lock = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null;
      await db.query("UPDATE users SET failed_login_count = $2, locked_until = $3 WHERE id = $1", [user.id, failed, lock]);
      await recordAudit(db, {
        orgId: user.org_id,
        category: "security",
        severity: failed >= MAX_FAILED ? "critical" : "warning",
        actorType: "user",
        actorId: user.id,
        actorLabel: user.username,
        action: "auth.mfa_failed",
        ip: meta.ip,
        userAgent: meta.userAgent,
        detail: { failedCount: failed, locked: Boolean(lock), method: input.totp ? "totp" : "recovery" },
      });
      throw unauthorized("کد دومرحله‌ای معتبر نیست", "MFA_REQUIRED");
    }
    if (usedRecovery) {
      await recordAudit(db, {
        orgId: user.org_id,
        category: "security",
        severity: "warning",
        actorType: "user",
        actorId: user.id,
        actorLabel: user.username,
        action: "auth.recovery_code_used",
        ip: meta.ip,
      });
    }
  }

  await db.query(
    "UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now() WHERE id = $1",
    [user.id],
  );
  return issueSessionForUser(db, config, user.id, meta, "password", {
    assurance: user.totp_enabled ? "multi_factor" : "single_factor",
  });
}

/**
 * Creates the browser session and returns the same shape for every successful
 * first-factor flow (password + TOTP/recovery, or WebAuthn). Keeping one path
 * prevents a passkey login from silently skipping session/CSRF/audit rules.
 */
export async function issueSessionForUser(
  db: Queryable,
  config: AppConfig,
  userId: string,
  meta: { ip: string; userAgent: string },
  method: "password" | "passkey" | "oidc" | "directory" | "trusted_device" | "windows",
  options: { assurance?: SessionAssurance; deviceId?: string | null } = {},
): Promise<LoginResult> {
  const user = (
    await db.query<UserRow>(
      `SELECT id, org_id, username, display_name, password_hash, status, must_change_password,
              totp_secret, totp_enabled, totp_last_step::text, failed_login_count, locked_until, session_epoch
         FROM users
        WHERE id = $1`,
      [userId],
    )
  ).rows[0];
  if (!user || user.status !== "active") throw unauthorized("این حساب غیرفعال است", "ACCOUNT_DISABLED");
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    throw unauthorized("حساب موقتاً قفل شده است. بعداً دوباره تلاش کنید", "ACCOUNT_LOCKED");
  }

  const sessionToken = randomToken(32);
  const csrfToken = randomToken(32);
  const expiresAt = new Date(Date.now() + config.sessionTtlMs);
  // Passkey and trusted-device assertions are inherently multi-factor; OIDC
  // and directory logins cannot prove a second local factor, so they are
  // single_factor and can never enroll or manage trusted devices.
  const assurance: SessionAssurance =
    options.assurance ??
    (method === "passkey" || method === "trusted_device" ? "multi_factor" : "single_factor");
  if (method === "trusted_device" && (assurance !== "multi_factor" || !options.deviceId)) {
    throw new Error("trusted_device sessions require multi_factor assurance and a device binding");
  }
  // A login is not a step-up: every session starts with no recent-auth proof.
  // Sensitive credential changes require an explicit /auth/reauth with a fresh
  // local factor, even when this login itself used a password or passkey.
  const reauthAt = null;
  await db.query(
    `INSERT INTO auth_sessions (user_id, token_hash, csrf_hash, ip, user_agent, expires_at, assurance, device_id, reauth_at, session_epoch)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      user.id,
      sha256Hex(sessionToken),
      sha256Hex(csrfToken),
      meta.ip,
      meta.userAgent,
      expiresAt,
      assurance,
      options.deviceId ?? null,
      reauthAt,
      user.session_epoch,
    ],
  );
  const { roleKeys, permissions } = await loadPermissions(db, user.id);
  await recordAudit(db, {
    orgId: user.org_id,
    category: "security",
    actorType: "user",
    actorId: user.id,
    actorLabel: user.username,
    action: "auth.login_success",
    ip: meta.ip,
    userAgent: meta.userAgent,
    detail: { method },
  });
  return {
    sessionToken,
    csrfToken,
    expiresAt,
    user: {
      id: user.id,
      orgId: user.org_id,
      username: user.username,
      displayName: user.display_name,
      status: user.status,
      mustChangePassword: user.must_change_password,
      totpEnabled: user.totp_enabled,
      roleKeys,
      permissions,
    },
  };
}

export async function revokeAllUserSessions(db: Db, userId: string, exceptSessionId?: string): Promise<number> {
  const result = await db.query(
    `UPDATE auth_sessions SET revoked_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL ${exceptSessionId ? "AND id <> $2" : ""}`,
    exceptSessionId ? [userId, exceptSessionId] : [userId],
  );
  return result.rowCount ?? 0;
}

export async function verifyUserPassword(db: Db, userId: string, password: string): Promise<boolean> {
  const row = (await db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [userId])).rows[0];
  if (!row) return false;
  return verifyPassword(password, row.password_hash);
}

export async function setUserPassword(db: Db, userId: string, password: string, mustChange: boolean): Promise<void> {
  const hash = await hashPassword(password);
  await db.query("UPDATE users SET password_hash = $2, must_change_password = $3, updated_at = now() WHERE id = $1", [
    userId,
    hash,
    mustChange,
  ]);
}

export async function enrollRecoveryCodes(db: Db, userId: string): Promise<string[]> {
  const codes = generateRecoveryCodes(10);
  await db.query("DELETE FROM mfa_recovery_codes WHERE user_id = $1", [userId]);
  for (const code of codes) {
    await db.query("INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES ($1,$2)", [
      userId,
      sha256Hex(normalizeRecoveryCode(code)),
    ]);
  }
  return codes;
}

export function ensureStrongPassword(password: string): void {
  if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    throw badRequest("رمز عبور باید حداقل ۱۲ نویسه و شامل حروف بزرگ، کوچک و رقم باشد");
  }
}

export function ensureNotCurrentPassword(password: string, current: string): void {
  if (password === current) throw badRequest("رمز عبور جدید نباید با رمز فعلی یکسان باشد");
}

export function authorizationDenied(message: string): never {
  throw forbidden(message, "FORBIDDEN");
}
