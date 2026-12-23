import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  ChangePasswordSchema,
  DEFAULT_FOOTER_TEXT,
  DEFAULT_FOOTER_URL,
  LoginSchema,
  MfaEnableSchema,
  WindowsLogonSchema,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requireAuth, requireRecentAuth, userAgent, SESSION_COOKIE, CSRF_COOKIE } from "../auth/context.js";
import {
  incrementWindowsPasswordVersion,
  syncWindowsAccountsOnLogin,
  syncWindowsPasswordAfterChange,
} from "../services/windows-provisioning.js";
import { login, revokeAllUserSessions, verifyUserPassword, setUserPassword, enrollRecoveryCodes, ensureStrongPassword, issueSessionForUser } from "../auth/service.js";
import { decryptSecret, encryptSecret } from "../lib/crypto.js";
import { badRequest, notFound, parseBody, unauthorized } from "../lib/errors.js";
import { verifyTotp, generateTotpSecret, otpauthUri } from "../lib/totp.js";
import { validateWindowsLogon } from "../auth/windows-logon.js";
import { recordAudit } from "../lib/audit.js";
import { closeSessionSocketsForAuthSession, closeSessionSocketsForUser } from "../ws/session-sockets.js";
import {
  DEVICE_COOKIE,
  DEVICE_COOKIE_PATH,
  readDeviceCookieToken,
  revokeAllTrustedDevices,
} from "../auth/trusted-devices.js";

type LoginInput = z.infer<typeof LoginSchema>;

const ReauthSchema = z
  .object({
    password: z.string().min(1).max(500),
    totp: z.string().trim().regex(/^[0-9]{6}$/).optional(),
  })
  .strict();

export function setSessionCookies(reply: FastifyReply, config: RuntimeConfig, token: string, csrf: string, expiresAt: Date): void {
  const maxAge = Math.max(1, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: config.secureCookies,
    maxAge,
  });
  reply.setCookie(CSRF_COOKIE, csrf, {
    path: "/",
    httpOnly: false,
    sameSite: "lax",
    secure: config.secureCookies,
    maxAge,
  });
}

export function clearSessionCookies(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
  reply.clearCookie(CSRF_COOKIE, { path: "/" });
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, config, hub } = deps;

  app.get("/api/v1/public/branding", async (_req, reply) => {
    const org = (
      await db.query<{
        name: string;
        logo_url: string;
        primary_color: string;
        theme: string;
        default_locale: string;
        announcement: string;
        maintenance_mode: boolean;
        footer_text: string;
        footer_url: string;
        footer_logo_url: string;
        login_title: string;
        login_subtitle: string;
        boot_title: string;
        boot_subtitle: string;
        copyright_text: string;
      }>(
        `SELECT name, logo_url, primary_color, theme, default_locale, announcement, maintenance_mode,
                footer_text, footer_url, footer_logo_url, login_title, login_subtitle, boot_title, boot_subtitle, copyright_text
           FROM organizations ORDER BY created_at LIMIT 1`,
      )
    ).rows[0];
    return reply.send({
      branding: {
        organizationName: org?.name ?? "NetPlus",
        logoUrl: org?.logo_url ?? "",
        primaryColor: org?.primary_color ?? "#7fb9ff",
        theme: org?.theme ?? "lapis",
        defaultLocale: org?.default_locale ?? "fa",
        announcement: org?.announcement ?? "",
        maintenanceMode: org?.maintenance_mode ?? false,
        footerText: org?.footer_text ?? DEFAULT_FOOTER_TEXT,
        footerUrl: org?.footer_url ?? DEFAULT_FOOTER_URL,
        footerLogoUrl: org?.footer_logo_url ?? "",
        loginTitle: org?.login_title ?? "",
        loginSubtitle: org?.login_subtitle ?? "",
        bootTitle: org?.boot_title ?? "",
        bootSubtitle: org?.boot_subtitle ?? "",
        copyrightText: org?.copyright_text ?? "© NetPlus",
      },
    });
  });

  app.post("/api/v1/auth/login", {
    config: { rateLimit: { max: config.LOGIN_RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const input = parseBody(LoginSchema, req.body) as LoginInput;
    const result = await login(
      db,
      config,
      input,
      { ip: clientIp(req), userAgent: userAgent(req) },
      (value) => decryptSecret(value, config.SESSION_SECRET),
      { deviceCookie: readDeviceCookieToken(req.cookies[DEVICE_COOKIE]) },
    );
    if ("stepUp" in result) {
      // The password was verified; reconcile Windows accounts now (best effort)
      // because the follow-up device challenge carries no password.
      await syncWindowsAccountsOnLogin(db, hub, { userId: result.userId, password: input.password }).catch(
        () => undefined,
      );
      return reply.send({
        stepUp: "device",
        challengeId: result.challengeId,
        challenge: result.challenge,
        expiresAt: result.expiresAt.toISOString(),
        userId: result.userId,
      });
    }
    setSessionCookies(reply, config, result.sessionToken, result.csrfToken, result.expiresAt);
    const windowsSync = await syncWindowsAccountsOnLogin(db, hub, {
      userId: result.user.id,
      password: input.password,
    }).catch(() => null);
    return reply.send({
      user: result.user,
      csrfToken: result.csrfToken,
      expiresAt: result.expiresAt.toISOString(),
      ...(windowsSync ? { windowsSync } : {}),
    });
  });

  app.post("/api/v1/auth/windows", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    if (!config.windowsAuthEnabled) {
      // Do not advertise the endpoint when the operator has not enabled it.
      throw notFound("موردی یافت نشد");
    }
    const input = parseBody(WindowsLogonSchema, req.body);
    const result = validateWindowsLogon(input);
    if (!result.ok || !result.sid) {
      // No org is known before the SID is established; do not write an
      // org-less audit row. Log a bounded reason without the password.
      console.warn(`[auth] windows logon rejected (${result.error ?? "INVALID_CREDENTIALS"})`);
      throw unauthorized("ورود ویندوز ناموفق بود", "WINDOWS_LOGIN_FAILED");
    }
    const identities = await db.query<{
      id: string;
      user_id: string;
      disabled: boolean;
      status: string;
      totp_enabled: boolean;
    }>(
      `SELECT wi.id, wi.user_id, wi.disabled, u.status, u.totp_enabled
         FROM windows_identities wi
         JOIN users u ON u.id = wi.user_id
        WHERE wi.sid = $1`,
      [result.sid],
    );
    if (identities.rows.length !== 1) {
      console.warn("[auth] windows identity is not linked to exactly one NetPlus user");
      throw unauthorized("ورود ویندوز ناموفق بود", "WINDOWS_LOGIN_FAILED");
    }
    const identity = identities.rows[0]!;
    if (identity.disabled || identity.status !== "active") {
      throw unauthorized("این حساب غیرفعال است", "ACCOUNT_DISABLED");
    }
    if (identity.totp_enabled) {
      // The Windows credential is one factor; a TOTP user must complete the
      // normal password + TOTP login path. Never issue a session that bypasses
      // the configured second factor.
      throw unauthorized("برای این حساب ورود دومرحله‌ای لازم است", "MFA_REQUIRED");
    }
    const issued = await issueSessionForUser(
      db,
      config,
      identity.user_id,
      { ip: clientIp(req), userAgent: userAgent(req) },
      "windows",
      { assurance: "single_factor" },
    );
    await db.query("UPDATE windows_identities SET last_seen_at = now() WHERE id = $1", [identity.id]);
    await recordAudit(db, {
      orgId: issued.user.orgId,
      category: "security",
      actorType: "user",
      actorId: issued.user.id,
      actorLabel: issued.user.username,
      action: "auth.windows_login",
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { sid: result.sid, provider: "logonuser", method: "windows" },
    });
    setSessionCookies(reply, config, issued.sessionToken, issued.csrfToken, issued.expiresAt);
    return reply.send({
      user: issued.user,
      csrfToken: issued.csrfToken,
      expiresAt: issued.expiresAt.toISOString(),
    });
  });

  app.post("/api/v1/auth/logout", async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    await db.query("UPDATE auth_sessions SET revoked_at=now() WHERE id=$1", [auth.sessionId]);
    closeSessionSocketsForAuthSession(auth.sessionId);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "security",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "auth.logout",
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    clearSessionCookies(reply);
    return reply.send({ ok: true });
  });

  app.get("/api/v1/auth/me", async (req, reply) => {
    const auth = requireAuth(req);
    return reply.send({
      user: auth.user,
      csrfToken: req.cookies[CSRF_COOKIE] ?? "",
    });
  });

  app.post(
    "/api/v1/auth/reauth",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const auth = requireAuth(req);
      assertCsrf(req);
      const body = parseBody(ReauthSchema, req.body);
      if (!(await verifyUserPassword(db, auth.user.id, body.password))) {
        await recordAudit(db, {
          orgId: auth.user.orgId,
          category: "security",
          severity: "warning",
          actorType: "user",
          actorId: auth.user.id,
          actorLabel: auth.user.username,
          action: "auth.reauth_failed",
          ip: clientIp(req),
          userAgent: userAgent(req),
        });
        throw unauthorized("رمز عبور یا کد دومرحله‌ای نادرست است", "INVALID_CREDENTIALS");
      }
      if (auth.user.totpEnabled) {
        const row = (
          await db.query<{ totp_secret: string | null; totp_last_step: string | null }>(
            "SELECT totp_secret, totp_last_step FROM users WHERE id=$1",
            [auth.user.id],
          )
        ).rows[0];
        if (!row?.totp_secret || !body.totp) {
          throw unauthorized("کد دومرحله‌ای الزامی است", "MFA_REQUIRED");
        }
        const result = verifyTotp(
          decryptSecret(row.totp_secret, config.SESSION_SECRET),
          body.totp,
          row.totp_last_step ? Number(row.totp_last_step) : null,
        );
        if (!result.valid || !result.step) {
          throw unauthorized("رمز عبور یا کد دومرحله‌ای نادرست است", "INVALID_CREDENTIALS");
        }
        const advanced = await db.query(
          "UPDATE users SET totp_last_step=$2 WHERE id=$1 AND (totp_last_step IS NULL OR totp_last_step < $2)",
          [auth.user.id, result.step],
        );
        if (advanced.rowCount !== 1) {
          throw unauthorized("رمز عبور یا کد دومرحله‌ای نادرست است", "INVALID_CREDENTIALS");
        }
      }
      await db.query("UPDATE auth_sessions SET reauth_at=now() WHERE id=$1 AND revoked_at IS NULL", [auth.sessionId]);
      // Best effort: a fresh password proof is the only moment the control
      // plane can provision a Windows account on a newly approved personal
      // host without ever storing the password. Only the caller's own personal
      // hosts are reconciled here; the full sign-in sync still covers all
      // eligible hosts (organization + owned).
      await syncWindowsAccountsOnLogin(db, hub, { userId: auth.user.id, password: body.password }, { personalOnly: true }).catch(
        () => undefined,
      );
      await recordAudit(db, {
        orgId: auth.user.orgId,
        category: "security",
        actorType: "user",
        actorId: auth.user.id,
        actorLabel: auth.user.username,
        action: "auth.reauthenticated",
        ip: clientIp(req),
        userAgent: userAgent(req),
      });
      return reply.send({ ok: true, reauthAt: new Date().toISOString() });
    },
  );

  app.post("/api/v1/auth/change-password", async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const body = parseBody(ChangePasswordSchema, req.body);
    if (!(await verifyUserPassword(db, auth.user.id, body.currentPassword))) {
      throw unauthorized("رمز عبور فعلی نادرست است", "INVALID_CURRENT_PASSWORD");
    }
    ensureStrongPassword(body.newPassword);
    if (body.newPassword === body.currentPassword) throw badRequest("رمز عبور جدید نباید با رمز فعلی یکسان باشد");
    await setUserPassword(db, auth.user.id, body.newPassword, false);
    const windowsPasswordVersion = await incrementWindowsPasswordVersion(db, auth.user.id);
    const revoked = await revokeAllUserSessions(db, auth.user.id, auth.sessionId);
    closeSessionSocketsForUser(auth.user.id, auth.sessionId);
    // A password change invalidates every trusted browser: trust was granted
    // to the old credential, not to the new one.
    const devices = await revokeAllTrustedDevices(db, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      actor: { id: auth.user.id, label: auth.user.username },
      reason: "password_changed",
      exceptSessionId: auth.sessionId,
    });
    reply.clearCookie(DEVICE_COOKIE, { path: DEVICE_COOKIE_PATH });
    const windowsSync = await syncWindowsPasswordAfterChange(db, hub, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      password: body.newPassword,
      passwordVersion: windowsPasswordVersion,
    });
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "security",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "auth.password_changed",
      ip: clientIp(req),
      detail: {
        otherSessionsRevoked: revoked,
        trustedDevicesRevoked: devices.devices,
        windowsAccountsSynced: windowsSync.synced,
        windowsAccountsFailed: windowsSync.failed.length,
      },
    });
    return reply.send({ ok: true, otherSessionsRevoked: revoked, windowsSync });
  });

  app.get("/api/v1/auth/mfa/status", async (req, reply) => {
    const auth = requireAuth(req);
    const remaining = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM mfa_recovery_codes WHERE user_id=$1 AND used_at IS NULL",
      [auth.user.id],
    );
    return reply.send({ enabled: auth.user.totpEnabled, recoveryCodesRemaining: Number(remaining.rows[0]?.count ?? 0) });
  });

  app.post("/api/v1/auth/mfa/setup", async (req, reply) => {
    const auth = requireRecentAuth(req);
    assertCsrf(req);
    if (auth.user.totpEnabled) throw badRequest("ورود دومرحله‌ای از قبل فعال است");
    const secret = generateTotpSecret();
    await db.query("UPDATE users SET totp_secret=$2, totp_enabled=false, totp_last_step=NULL WHERE id=$1", [
      auth.user.id,
      encryptSecret(secret, config.SESSION_SECRET),
    ]);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "security",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "auth.mfa_setup_started",
      ip: clientIp(req),
    });
    return reply.send({ secret, otpauthUri: otpauthUri(secret, auth.user.username) });
  });

  app.post("/api/v1/auth/mfa/enable", async (req, reply) => {
    const auth = requireRecentAuth(req);
    assertCsrf(req);
    const body = parseBody(MfaEnableSchema, req.body);
    const row = (await db.query<{ totp_secret: string | null }>("SELECT totp_secret FROM users WHERE id=$1", [auth.user.id])).rows[0];
    if (!row?.totp_secret) throw badRequest("ابتدا مرحله‌ی راه‌اندازی را انجام دهید");
    const secret = decryptSecret(row.totp_secret, config.SESSION_SECRET);
    const result = verifyTotp(secret, body.code, null);
    if (!result.valid || !result.step) throw badRequest("کد ۶ رقمی معتبر نیست");
    const recoveryCodes = await enrollRecoveryCodes(db, auth.user.id);
    await db.query("UPDATE users SET totp_enabled=true, totp_last_step=$2 WHERE id=$1", [auth.user.id, result.step]);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "security",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "auth.mfa_enabled",
      ip: clientIp(req),
    });
    return reply.send({ ok: true, recoveryCodes });
  });

  app.post(
    "/api/v1/auth/mfa/disable",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
    const auth = requireRecentAuth(req);
    assertCsrf(req);
    const body = parseBody(MfaEnableSchema, req.body);
    const row = (
      await db.query<{ totp_secret: string | null; totp_last_step: string | null }>(
        "SELECT totp_secret, totp_last_step::text FROM users WHERE id=$1",
        [auth.user.id],
      )
    ).rows[0];
    if (!row?.totp_secret) throw badRequest("ورود دومرحله‌ای فعال نیست");
    const result = verifyTotp(decryptSecret(row.totp_secret, config.SESSION_SECRET), body.code, row.totp_last_step ? Number(row.totp_last_step) : null);
    if (!result.valid) throw badRequest("کد ۶ رقمی معتبر نیست");
    await db.query("UPDATE users SET totp_enabled=false, totp_secret=NULL, totp_last_step=NULL WHERE id=$1", [auth.user.id]);
    await db.query("DELETE FROM mfa_recovery_codes WHERE user_id=$1", [auth.user.id]);
    const devices = await revokeAllTrustedDevices(db, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      actor: { id: auth.user.id, label: auth.user.username },
      reason: "mfa_disabled",
      exceptSessionId: auth.sessionId,
    });
    const otherSessions = await revokeAllUserSessions(db, auth.user.id, auth.sessionId);
    closeSessionSocketsForUser(auth.user.id, auth.sessionId);
    reply.clearCookie(DEVICE_COOKIE, { path: DEVICE_COOKIE_PATH });
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "auth.mfa_disabled",
      ip: clientIp(req),
      detail: { trustedDevicesRevoked: devices.devices, otherSessionsRevoked: otherSessions },
    });
    return reply.send({ ok: true });
    },
  );

  app.post("/api/v1/auth/mfa/recovery-codes", async (req, reply) => {
    const auth = requireRecentAuth(req);
    assertCsrf(req);
    if (!auth.user.totpEnabled) throw badRequest("ابتدا ورود دومرحله‌ای را فعال کنید");
    const codes = await enrollRecoveryCodes(db, auth.user.id);
    // Recovery codes are a second credential; rotating them invalidates other
    // sessions and every trusted browser.
    const revoked = await revokeAllUserSessions(db, auth.user.id, auth.sessionId);
    closeSessionSocketsForUser(auth.user.id, auth.sessionId);
    const devices = await revokeAllTrustedDevices(db, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      actor: { id: auth.user.id, label: auth.user.username },
      reason: "recovery_codes_regenerated",
      exceptSessionId: auth.sessionId,
    });
    reply.clearCookie(DEVICE_COOKIE, { path: DEVICE_COOKIE_PATH });
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "auth.recovery_codes_regenerated",
      ip: clientIp(req),
      detail: { otherSessionsRevoked: revoked, trustedDevicesRevoked: devices.devices },
    });
    return reply.send({ recoveryCodes: codes });
  });
}
