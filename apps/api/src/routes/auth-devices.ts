import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { TrustedDeviceAssertSchema, TrustedDeviceRegisterSchema } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import {
  assertCsrf,
  clientIp,
  requireAuth,
  requireMultiFactor,
  requireRecentAuth,
  userAgent,
} from "../auth/context.js";
import {
  DEVICE_COOKIE,
  DEVICE_COOKIE_PATH,
  assertTrustedDevice,
  createRegistrationChallenge,
  deviceCookieOptions,
  listUserDevices,
  loadTrustedDevicePolicy,
  readDeviceCookieToken,
  registerTrustedDevice,
  revokeTrustedDevice,
} from "../auth/trusted-devices.js";
import { ApiError, forbidden, notFound, parseBody, unauthorized } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { closeSessionSocketsForAuthSession } from "../ws/session-sockets.js";
import { clearSessionCookies, setSessionCookies } from "./auth.js";

const DeviceParamsSchema = z.object({ deviceId: z.string().uuid() }).strict();

function assertSecureCookies(config: RuntimeConfig): void {
  // On a plain-HTTP LAN install the bearer cookie is not Secure and can be
  // sniffed. Trusted browsers are refused instead of silently weakening them.
  if (!config.secureCookies) {
    throw forbidden(
      "دستگاه مورد اعتماد فقط روی HTTPS با کوکی امن فعال می‌شود",
      "SECURE_COOKIE_REQUIRED",
    );
  }
}

function assertPolicyEnabled(policy: { mode: string }): void {
  if (policy.mode !== "optional") {
    throw forbidden("دستگاه مورد اعتماد برای این سازمان فعال نیست", "TRUSTED_DEVICES_DISABLED");
  }
}

function assertTotpEnabled(totpEnabled: boolean): void {
  if (!totpEnabled) {
    throw forbidden("برای دستگاه مورد اعتماد ورود دومرحله‌ای لازم است", "TOTP_REQUIRED");
  }
}

export async function registerAuthDeviceRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig },
): Promise<void> {
  const { db, config } = deps;
  const loginRateLimit = {
    config: { rateLimit: { max: config.LOGIN_RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" } },
  };
  const registrationRateLimit = {
    config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
  };

  app.post("/api/v1/auth/devices/register/options", registrationRateLimit, async (req, reply) => {
    const auth = requireMultiFactor(req);
    assertCsrf(req);
    requireRecentAuth(req);
    assertSecureCookies(config);
    assertTotpEnabled(auth.user.totpEnabled);
    assertPolicyEnabled(await loadTrustedDevicePolicy(db, auth.user.orgId));
    return reply.send(await createRegistrationChallenge(db, auth.user.orgId, auth.user.id));
  });

  app.post("/api/v1/auth/devices/register/verify", registrationRateLimit, async (req, reply) => {
    const auth = requireMultiFactor(req);
    assertCsrf(req);
    requireRecentAuth(req);
    assertSecureCookies(config);
    assertTotpEnabled(auth.user.totpEnabled);
    assertPolicyEnabled(await loadTrustedDevicePolicy(db, auth.user.orgId));
    const body = parseBody(TrustedDeviceRegisterSchema, req.body);
    let registered;
    try {
      registered = await registerTrustedDevice(db, {
        orgId: auth.user.orgId,
        userId: auth.user.id,
        challengeId: body.challengeId,
        label: body.label,
        publicKeyJwk: body.publicKeyJwk,
        signature: body.signature,
        meta: { ip: clientIp(req), userAgent: userAgent(req) },
      });
    } catch (error) {
      if (error instanceof ApiError) {
        await recordAudit(db, {
          orgId: auth.user.orgId,
          category: "security",
          severity: "warning",
          actorType: "user",
          actorId: auth.user.id,
          actorLabel: auth.user.username,
          action: "security.trusted_device_registration_failed",
          ip: clientIp(req),
          userAgent: userAgent(req),
          detail: { code: error.code },
        });
      }
      throw error;
    }
    reply.setCookie(DEVICE_COOKIE, registered.token, deviceCookieOptions(config.secureCookies));
    return reply.code(201).send({ device: registered.device });
  });

  app.post("/api/v1/auth/devices/assert", loginRateLimit, async (req, reply) => {
    assertSecureCookies(config);
    const body = parseBody(TrustedDeviceAssertSchema, req.body);
    const token = readDeviceCookieToken(req.cookies[DEVICE_COOKIE]);
    if (!token) throw unauthorized("دستگاه مورد اعتماد شناسایی نشد", "MFA_REQUIRED");
    const asserted = await assertTrustedDevice(db, config, {
      challengeId: body.challengeId,
      signature: body.signature,
      deviceCookie: token,
      meta: { ip: clientIp(req), userAgent: userAgent(req) },
    });
    if (!asserted) throw unauthorized("دستگاه مورد اعتماد شناسایی نشد", "MFA_REQUIRED");
    setSessionCookies(
      reply,
      config,
      asserted.result.sessionToken,
      asserted.result.csrfToken,
      asserted.result.expiresAt,
    );
    reply.setCookie(DEVICE_COOKIE, asserted.token, deviceCookieOptions(config.secureCookies));
    return reply.send({
      user: asserted.result.user,
      csrfToken: asserted.result.csrfToken,
      expiresAt: asserted.result.expiresAt.toISOString(),
      method: "trusted_device",
    });
  });

  app.get("/api/v1/auth/devices", async (req, reply) => {
    const auth = requireAuth(req);
    return reply.send({ devices: await listUserDevices(db, auth.user.id) });
  });

  app.delete("/api/v1/auth/devices/:deviceId", async (req, reply) => {
    const auth = requireAuth(req);
    assertCsrf(req);
    const { deviceId } = parseBody(DeviceParamsSchema, req.params);
    const currentToken = readDeviceCookieToken(req.cookies[DEVICE_COOKIE]);
    const revoked = await revokeTrustedDevice(db, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      deviceId,
      actor: { id: auth.user.id, label: auth.user.username },
      reason: "self_removed",
      currentDeviceToken: currentToken,
    });
    if (!revoked.found) throw notFound("دستگاه یافت نشد");
    const signOut = revoked.wasCurrent || auth.deviceId === deviceId;
    if (signOut) {
      await db.query("UPDATE auth_sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL", [
        auth.sessionId,
      ]);
      closeSessionSocketsForAuthSession(auth.sessionId);
      clearSessionCookies(reply);
    }
    if (revoked.wasCurrent) reply.clearCookie(DEVICE_COOKIE, { path: DEVICE_COOKIE_PATH });
    return reply.send({ ok: true, signedOut: signOut });
  });
}
