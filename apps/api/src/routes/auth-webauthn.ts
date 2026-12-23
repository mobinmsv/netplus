import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import { assertCsrf, clientIp, requireAuth, requireRecentAuth, userAgent } from "../auth/context.js";
import { randomToken, sha256Hex } from "../lib/crypto.js";
import { notFound, parseBody } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { revokeAllUserSessions } from "../auth/service.js";
import { DEVICE_COOKIE, DEVICE_COOKIE_PATH, revokeAllTrustedDevices } from "../auth/trusted-devices.js";
import { closeSessionSocketsForUser } from "../ws/session-sockets.js";
import {
  createAuthenticationOptions,
  createRegistrationOptions,
  listCredentials,
  removeCredential,
  verifyAuthentication,
  verifyRegistration,
} from "../auth/webauthn.js";
import { setSessionCookies } from "./auth.js";

const BINDING_COOKIE = "np_wa_binding";
const BINDING_PATH = "/api/v1/auth/webauthn";
const BINDING_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const registrationCredentialSchema = z
  .object({
    id: z.string().min(1).max(2048),
    rawId: z.string().min(1).max(2048),
    type: z.literal("public-key"),
    response: z
      .object({
        clientDataJSON: z.string().min(1).max(16_384),
        attestationObject: z.string().min(1).max(131_072),
        transports: z.array(z.string().max(32)).max(10).optional(),
      })
      .passthrough(),
    clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
    authenticatorAttachment: z.string().max(32).optional(),
  })
  .passthrough();

const authenticationCredentialSchema = z
  .object({
    id: z.string().min(1).max(2048),
    rawId: z.string().min(1).max(2048),
    type: z.literal("public-key"),
    response: z
      .object({
        clientDataJSON: z.string().min(1).max(16_384),
        authenticatorData: z.string().min(1).max(65_536),
        signature: z.string().min(1).max(65_536),
        userHandle: z.string().max(2048).nullish(),
      })
      .passthrough(),
    clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
    authenticatorAttachment: z.string().max(32).optional(),
  })
  .passthrough();

const RegisterVerifySchema = z
  .object({
    challengeId: z.string().uuid(),
    label: z.string().trim().max(60).optional(),
    credential: registrationCredentialSchema,
  })
  .strict();

const LoginOptionsSchema = z
  .object({
    identifier: z.string().trim().min(1).max(254).optional(),
  })
  .strict();

const LoginVerifySchema = z
  .object({
    challengeId: z.string().uuid(),
    credential: authenticationCredentialSchema,
  })
  .strict();

const CredentialParamsSchema = z.object({ id: z.string().uuid() });

/**
 * Ceremonies are bound to the browser that started them with a random,
 * HttpOnly, short-lived cookie. Its SHA-256 is stored next to the challenge.
 * If the cookie is missing on verification, a fresh binding is issued but its
 * hash cannot match the stored one, so a copied challenge never completes.
 */
function challengeBinding(req: FastifyRequest, reply: FastifyReply, config: RuntimeConfig): string {
  const existing = req.cookies[BINDING_COOKIE];
  if (typeof existing === "string" && BINDING_TOKEN.test(existing)) return sha256Hex(existing);
  const token = randomToken(32);
  reply.setCookie(BINDING_COOKIE, token, {
    path: BINDING_PATH,
    httpOnly: true,
    sameSite: "lax",
    secure: config.secureCookies,
    maxAge: Math.ceil(config.webauthnChallengeTtlMs / 1000) + 60,
  });
  return sha256Hex(token);
}

function clearChallengeBinding(reply: FastifyReply): void {
  reply.clearCookie(BINDING_COOKIE, { path: BINDING_PATH });
}

const loginRateLimit = (config: RuntimeConfig) => ({
  config: { rateLimit: { max: config.LOGIN_RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" } },
});

export async function registerWebAuthnRoutes(app: FastifyInstance, deps: { db: Db; config: RuntimeConfig }): Promise<void> {
  const { db, config } = deps;

  app.get("/api/v1/auth/webauthn/credentials", async (req, reply) => {
    const auth = requireAuth(req);
    return reply.send({ credentials: await listCredentials(db, auth.user.id) });
  });

  app.post("/api/v1/auth/webauthn/register/options", async (req, reply) => {
    const auth = requireRecentAuth(req);
    assertCsrf(req);
    const bindingHash = challengeBinding(req, reply, config);
    const result = await createRegistrationOptions(db, config, auth.user, bindingHash);
    return reply.send(result);
  });

  app.post("/api/v1/auth/webauthn/register/verify", async (req, reply) => {
    const auth = requireRecentAuth(req);
    assertCsrf(req);
    const body = parseBody(RegisterVerifySchema, req.body);
    const credential = await verifyRegistration(db, config, {
      userId: auth.user.id,
      orgId: auth.user.orgId,
      username: auth.user.username,
      challengeId: body.challengeId,
      bindingHash: challengeBinding(req, reply, config),
      response: body.credential as unknown as RegistrationResponseJSON,
      label: body.label,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    // Adding an authentication credential invalidates the previous trust set.
    const revoked = await revokeAllUserSessions(db, auth.user.id, auth.sessionId);
    closeSessionSocketsForUser(auth.user.id, auth.sessionId);
    const devices = await revokeAllTrustedDevices(db, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      actor: { id: auth.user.id, label: auth.user.username },
      reason: "passkey_added",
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
      action: "auth.passkey_registered",
      objectType: "webauthn_credential",
      objectId: credential.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { otherSessionsRevoked: revoked, trustedDevicesRevoked: devices.devices },
    });
    clearChallengeBinding(reply);
    return reply.code(201).send({ credential });
  });

  app.delete("/api/v1/auth/webauthn/credentials/:id", async (req, reply) => {
    const auth = requireRecentAuth(req);
    assertCsrf(req);
    const { id } = parseBody(CredentialParamsSchema, req.params);
    if (!(await removeCredential(db, auth.user.id, id))) throw notFound("پاسکی یافت نشد");
    // Removing an authentication credential invalidates the previous trust set.
    const revoked = await revokeAllUserSessions(db, auth.user.id, auth.sessionId);
    closeSessionSocketsForUser(auth.user.id, auth.sessionId);
    const devices = await revokeAllTrustedDevices(db, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      actor: { id: auth.user.id, label: auth.user.username },
      reason: "passkey_removed",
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
      action: "auth.passkey_removed",
      objectType: "webauthn_credential",
      objectId: id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { otherSessionsRevoked: revoked, trustedDevicesRevoked: devices.devices },
    });
    return reply.send({ ok: true });
  });

  app.post("/api/v1/auth/webauthn/login/options", loginRateLimit(config), async (req, reply) => {
    const body = parseBody(LoginOptionsSchema, req.body ?? {});
    const bindingHash = challengeBinding(req, reply, config);
    return reply.send(await createAuthenticationOptions(db, config, body.identifier, bindingHash));
  });

  app.post("/api/v1/auth/webauthn/login/verify", loginRateLimit(config), async (req, reply) => {
    const body = parseBody(LoginVerifySchema, req.body);
    const result = await verifyAuthentication(db, config, {
      challengeId: body.challengeId,
      bindingHash: challengeBinding(req, reply, config),
      response: body.credential as unknown as AuthenticationResponseJSON,
      ip: clientIp(req),
      userAgent: userAgent(req),
    });
    clearChallengeBinding(reply);
    setSessionCookies(reply, config, result.sessionToken, result.csrfToken, result.expiresAt);
    return reply.send({
      user: result.user,
      csrfToken: result.csrfToken,
      expiresAt: result.expiresAt.toISOString(),
      method: "passkey",
    });
  });
}
