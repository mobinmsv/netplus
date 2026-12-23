import { createPublicKey, verify, type JsonWebKey, type KeyObject } from "node:crypto";
import type { RuntimeConfig } from "../config.js";
import { withTransaction, type Db, type Queryable } from "../db/index.js";
import { randomToken, sha256Hex } from "../lib/crypto.js";
import { ApiError, conflict, forbidden, unauthorized } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { issueSessionForUser, type LoginResult } from "./service.js";
import { closeSessionSocketsForAuthSession } from "../ws/session-sockets.js";

/**
 * SEC-005 trusted browser devices.
 *
 * The browser keeps a non-extractable WebCrypto ECDSA P-256 private key in
 * IndexedDB and an HttpOnly `np_device` cookie whose SHA-256 is stored in
 * `trusted_devices.cookie_hash`. The cookie only identifies the row; every
 * assertion also verifies a P1363 signature over a 60-second single-use
 * challenge with the domain separator `netplus-device-v1\n`. Trust never
 * replaces the password and is only offered after a multi-factor session.
 */

export const DEVICE_COOKIE = "np_device";
export const DEVICE_COOKIE_PATH = "/api/v1/auth";
export const DEVICE_COOKIE_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;
export const DEVICE_CHALLENGE_TTL_MS = 60_000;
export const MAX_TRUSTED_DEVICES_PER_USER = 10;
export const DEVICE_COOKIE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const DEVICE_SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const DEVICE_MESSAGE_PREFIX = "netplus-device-v1\n";
const DEVICE_JWK_MEMBERS = new Set(["kty", "crv", "x", "y"]);
const BASE64URL_32 = /^[A-Za-z0-9_-]{43}$/;

export type TrustedDeviceMode = "off" | "optional";

export interface TrustedDevicePolicy {
  mode: TrustedDeviceMode;
  trustDays: number;
}

export interface TrustedDeviceMeta {
  ip: string;
  userAgent: string;
}

export interface TrustedDevicePublicKeyJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}

export interface DeviceSummary {
  id: string;
  label: string;
  status: "active" | "revoked";
  createdAt: Date;
  lastUsedAt: Date | null;
}

export interface DeviceChallenge {
  challengeId: string;
  challenge: string;
  expiresAt: Date;
}

export interface DeviceStepUpChallenge extends DeviceChallenge {
  stepUp: "device";
  userId: string;
}

export type DeviceTrustReason =
  | "trusted"
  | "policy_off"
  | "unknown"
  | "revoked"
  | "expired"
  | "user_agent_changed"
  | "totp_disabled";

export interface DeviceTrustEvaluation {
  trusted: boolean;
  reason: DeviceTrustReason;
  ipChanged: boolean;
  expiresAt: Date | null;
}

export interface RevocationActor {
  id: string;
  label: string;
}

interface DeviceRow {
  id: string;
  org_id: string;
  user_id: string;
  label: string;
  public_key_jwk: unknown;
  cookie_hash: string;
  status: string;
  created_at: Date;
  last_used_at: Date | null;
  last_ip: string;
  last_user_agent: string;
}

interface ChallengeRow {
  id: string;
  org_id: string;
  user_id: string;
  device_id: string | null;
  purpose: "registration" | "assertion";
  challenge: string;
  expires_at: Date;
  consumed_at: Date | null;
}

const DEFAULT_TRUST_DAYS = 30;

function deviceBadRequest(code: string, message: string): ApiError {
  return new ApiError(400, code, message);
}

export function readDeviceCookieToken(value: unknown): string | null {
  return typeof value === "string" && DEVICE_COOKIE_TOKEN.test(value) ? value : null;
}

export function deviceCookieOptions(secure: boolean) {
  return {
    path: DEVICE_COOKIE_PATH,
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    maxAge: DEVICE_COOKIE_MAX_AGE_SECONDS,
  };
}

export function deviceCookieHash(token: string): string {
  return sha256Hex(token);
}

export function deviceChallengeMessage(challenge: string): Buffer {
  return Buffer.from(`${DEVICE_MESSAGE_PREFIX}${challenge}`, "utf8");
}

function canonicalCoordinate(value: unknown): string {
  if (typeof value !== "string" || !BASE64URL_32.test(value)) {
    throw deviceBadRequest("DEVICE_KEY_INVALID", "کلید عمومی دستگاه معتبر نیست");
  }
  const bytes = Buffer.from(value, "base64url");
  // Re-encoding must round-trip exactly: rejects non-canonical/padded input.
  if (bytes.length !== 32 || bytes.toString("base64url") !== value) {
    throw deviceBadRequest("DEVICE_KEY_INVALID", "کلید عمومی دستگاه معتبر نیست");
  }
  return value;
}

/**
 * Strict public JWK validation. Allowed members are exactly kty/crv/x/y; a
 * private `d`, `key_ops`, `ext`, `alg` or any extra member is rejected. The
 * point is also constructed so an off-curve coordinate cannot be stored.
 */
export function validateDevicePublicKeyJwk(value: unknown): TrustedDevicePublicKeyJwk {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw deviceBadRequest("DEVICE_KEY_INVALID", "کلید عمومی دستگاه معتبر نیست");
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== DEVICE_JWK_MEMBERS.size || keys.some((key) => !DEVICE_JWK_MEMBERS.has(key))) {
    throw deviceBadRequest("DEVICE_KEY_INVALID", "کلید عمومی دستگاه معتبر نیست");
  }
  if (record.kty !== "EC" || record.crv !== "P-256") {
    throw deviceBadRequest("DEVICE_KEY_INVALID", "کلید عمومی دستگاه معتبر نیست");
  }
  const jwk: TrustedDevicePublicKeyJwk = {
    kty: "EC",
    crv: "P-256",
    x: canonicalCoordinate(record.x),
    y: canonicalCoordinate(record.y),
  };
  try {
    createPublicKey({ key: jwk as JsonWebKey, format: "jwk" });
  } catch {
    throw deviceBadRequest("DEVICE_KEY_INVALID", "کلید عمومی دستگاه معتبر نیست");
  }
  return jwk;
}

function signatureBytes(signature: string): Buffer | null {
  if (!DEVICE_SIGNATURE.test(signature)) return null;
  const bytes = Buffer.from(signature, "base64url");
  if (bytes.length !== 64 || bytes.toString("base64url") !== signature) return null;
  return bytes;
}

/**
 * Verifies a raw P1363 r||s ECDSA signature over `netplus-device-v1\n<challenge>`.
 * DER signatures decode to a different length and are rejected before verify.
 */
export function verifyDeviceProof(publicKeyJwk: unknown, challenge: string, signature: string): boolean {
  const bytes = signatureBytes(signature);
  if (!bytes) return false;
  let key: KeyObject;
  try {
    key = createPublicKey({
      key: validateDevicePublicKeyJwk(publicKeyJwk) as JsonWebKey,
      format: "jwk",
    });
  } catch {
    return false;
  }
  try {
    return verify("sha256", deviceChallengeMessage(challenge), { key, dsaEncoding: "ieee-p1363" }, bytes);
  } catch {
    return false;
  }
}

export async function loadTrustedDevicePolicy(db: Queryable, orgId: string): Promise<TrustedDevicePolicy> {
  const row = (
    await db.query<{ mode: string; trust_days: number }>(
      "SELECT mode, trust_days FROM trusted_device_settings WHERE org_id=$1",
      [orgId],
    )
  ).rows[0];
  if (!row) return { mode: "off", trustDays: DEFAULT_TRUST_DAYS };
  return { mode: row.mode === "optional" ? "optional" : "off", trustDays: row.trust_days };
}

export async function saveTrustedDevicePolicy(
  db: Db,
  orgId: string,
  policy: TrustedDevicePolicy,
  actorId: string,
): Promise<void> {
  await db.query(
    `INSERT INTO trusted_device_settings (org_id, mode, trust_days, updated_by)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (org_id) DO UPDATE
       SET mode=EXCLUDED.mode, trust_days=EXCLUDED.trust_days,
           updated_by=EXCLUDED.updated_by, updated_at=now()`,
    [orgId, policy.mode, policy.trustDays, actorId],
  );
}

/**
 * Pure trust matrix. A changed user agent forces a step-up; a changed IP is
 * only a signal (logged, still trusted). Trust expiry is derived from
 * `created_at + trustDays`, so lowering the policy applies immediately.
 */
export function evaluateDeviceTrust(input: {
  policy: TrustedDevicePolicy;
  device: { status: string; createdAt: Date | string; lastUserAgent: string; lastIp: string } | null;
  userAgent: string;
  ip: string;
  totpEnabled: boolean;
  now?: Date;
}): DeviceTrustEvaluation {
  const now = input.now ?? new Date();
  const device = input.device;
  const expiresAt = device
    ? new Date(new Date(device.createdAt).getTime() + input.policy.trustDays * 86_400_000)
    : null;
  const ipChanged = Boolean(device && device.lastIp !== input.ip);

  if (input.policy.mode !== "optional") {
    return { trusted: false, reason: "policy_off", ipChanged, expiresAt };
  }
  if (!device) return { trusted: false, reason: "unknown", ipChanged: false, expiresAt };
  if (!input.totpEnabled) return { trusted: false, reason: "totp_disabled", ipChanged, expiresAt };
  if (device.status !== "active") return { trusted: false, reason: "revoked", ipChanged, expiresAt };
  if (!expiresAt || now.getTime() >= expiresAt.getTime()) {
    return { trusted: false, reason: "expired", ipChanged, expiresAt };
  }
  if (device.lastUserAgent !== input.userAgent) {
    return { trusted: false, reason: "user_agent_changed", ipChanged, expiresAt };
  }
  return { trusted: true, reason: "trusted", ipChanged, expiresAt };
}

async function activeDeviceCount(db: Queryable, userId: string): Promise<number> {
  const row = (
    await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM trusted_devices WHERE user_id=$1 AND status='active'",
      [userId],
    )
  ).rows[0];
  return Number(row?.count ?? 0);
}

function conflictDeviceLimit(): never {
  throw conflict("حداکثر دستگاه‌های مورد اعتماد ثبت شده است", "DEVICE_LIMIT_REACHED");
}

async function insertChallenge(
  db: Queryable,
  input: { orgId: string; userId: string; deviceId: string | null; purpose: "registration" | "assertion" },
): Promise<DeviceChallenge> {
  const challenge = randomToken(32);
  const expiresAt = new Date(Date.now() + DEVICE_CHALLENGE_TTL_MS);
  const row = (
    await db.query<{ id: string }>(
      `INSERT INTO trusted_device_challenges (org_id, user_id, device_id, purpose, challenge, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id`,
      [input.orgId, input.userId, input.deviceId, input.purpose, challenge, expiresAt],
    )
  ).rows[0];
  if (!row) throw new Error("trusted device challenge insert returned no row");
  return { challengeId: row.id, challenge, expiresAt };
}

function toSummary(row: DeviceRow): DeviceSummary {
  return {
    id: row.id,
    label: row.label,
    status: row.status === "revoked" ? "revoked" : "active",
    createdAt: new Date(row.created_at),
    lastUsedAt: row.last_used_at ? new Date(row.last_used_at) : null,
  };
}

async function auditAssertFailure(
  db: Queryable,
  input: { orgId: string; userId: string; reason: string; meta: TrustedDeviceMeta },
): Promise<void> {
  await recordAudit(db, {
    orgId: input.orgId,
    category: "security",
    severity: "warning",
    actorType: "user",
    actorId: input.userId,
    action: "auth.device_assert_failed",
    ip: input.meta.ip,
    userAgent: input.meta.userAgent,
    detail: { reason: input.reason },
  });
}

export async function createRegistrationChallenge(
  db: Db,
  orgId: string,
  userId: string,
): Promise<DeviceChallenge> {
  if ((await activeDeviceCount(db, userId)) >= MAX_TRUSTED_DEVICES_PER_USER) conflictDeviceLimit();
  return insertChallenge(db, { orgId, userId, deviceId: null, purpose: "registration" });
}

export async function registerTrustedDevice(
  db: Db,
  input: {
    orgId: string;
    userId: string;
    challengeId: string;
    label?: string;
    publicKeyJwk: unknown;
    signature: string;
    meta: TrustedDeviceMeta;
  },
): Promise<{ device: DeviceSummary; token: string }> {
  const publicKeyJwk = validateDevicePublicKeyJwk(input.publicKeyJwk);
  if (!signatureBytes(input.signature)) {
    throw deviceBadRequest("DEVICE_SIGNATURE_INVALID", "امضای دستگاه معتبر نیست");
  }
  const label = (input.label ?? "").trim();

  return withTransaction(db, async (client) => {
    // Lock the user row so two concurrent registrations cannot both pass the
    // cap check or enroll after TOTP was disabled.
    const user = (
      await client.query<{ status: string; totp_enabled: boolean }>(
        "SELECT status, totp_enabled FROM users WHERE id=$1 AND org_id=$2 FOR UPDATE",
        [input.userId, input.orgId],
      )
    ).rows[0];
    if (!user || user.status !== "active") throw unauthorized("این حساب غیرفعال است", "ACCOUNT_DISABLED");
    if (!user.totp_enabled) {
      throw forbidden("برای ثبت دستگاه مورد اعتماد ورود دومرحله‌ای لازم است", "TOTP_REQUIRED");
    }

    const challenge = (
      await client.query<ChallengeRow>(
        `SELECT id, org_id, user_id, device_id, purpose, challenge, expires_at, consumed_at
           FROM trusted_device_challenges
          WHERE id=$1 AND org_id=$2 AND user_id=$3 AND purpose='registration'
          FOR UPDATE`,
        [input.challengeId, input.orgId, input.userId],
      )
    ).rows[0];
    if (
      !challenge ||
      challenge.consumed_at ||
      new Date(challenge.expires_at).getTime() <= Date.now()
    ) {
      throw deviceBadRequest("DEVICE_CHALLENGE_INVALID", "درخواست ثبت دستگاه منقضی شده است");
    }
    if ((await activeDeviceCount(client, input.userId)) >= MAX_TRUSTED_DEVICES_PER_USER) conflictDeviceLimit();
    if (!verifyDeviceProof(publicKeyJwk, challenge.challenge, input.signature)) {
      throw deviceBadRequest("DEVICE_SIGNATURE_INVALID", "امضای دستگاه معتبر نیست");
    }
    // The same active public key must not back two device rows: revoking one
    // would otherwise leave a silent clone. Re-enrollment after revocation is
    // allowed because the old row is no longer active.
    const duplicateKey = await client.query(
      `SELECT 1 FROM trusted_devices
        WHERE user_id=$1 AND status='active'
          AND public_key_jwk->>'x'=$2 AND public_key_jwk->>'y'=$3
        LIMIT 1`,
      [input.userId, publicKeyJwk.x, publicKeyJwk.y],
    );
    if (duplicateKey.rowCount) {
      throw conflict("این کلید قبلاً برای یک مرورگر فعال ثبت شده است", "DEVICE_KEY_ALREADY_REGISTERED");
    }

    const token = randomToken(32);
    const device = (
      await client.query<DeviceRow>(
        `INSERT INTO trusted_devices
           (org_id, user_id, label, public_key_jwk, cookie_hash, last_ip, last_user_agent)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING id, org_id, user_id, label, public_key_jwk, cookie_hash, status,
                   created_at, last_used_at, last_ip, last_user_agent`,
        [
          input.orgId,
          input.userId,
          label,
          JSON.stringify(publicKeyJwk),
          deviceCookieHash(token),
          input.meta.ip,
          input.meta.userAgent,
        ],
      )
    ).rows[0];
    if (!device) throw new Error("trusted device insert returned no row");
    await client.query("UPDATE trusted_device_challenges SET consumed_at=now() WHERE id=$1", [challenge.id]);
    await recordAudit(client, {
      orgId: input.orgId,
      category: "security",
      actorType: "user",
      actorId: input.userId,
      action: "security.trusted_device_registered",
      objectType: "trusted_device",
      objectId: device.id,
      ip: input.meta.ip,
      userAgent: input.meta.userAgent,
      detail: { label },
    });
    return { device: toSummary(device), token };
  });
}

/**
 * Called from password login after the password verified and TOTP is enabled.
 * Returns a challenge only when the presented cookie maps to a live, in-policy,
 * unexpired device with a matching user agent. Unknown/revoked/expired/UA-
 * changed devices return null and login falls back to the normal MFA path.
 */
export async function createLoginDeviceStepUp(
  db: Db,
  input: {
    orgId: string;
    userId: string;
    deviceCookie: string;
    userAgent: string;
    ip: string;
    totpEnabled: boolean;
  },
): Promise<DeviceChallenge | null> {
  if (!DEVICE_COOKIE_TOKEN.test(input.deviceCookie)) return null;
  const policy = await loadTrustedDevicePolicy(db, input.orgId);
  if (policy.mode !== "optional") return null;
  const device = (
    await db.query<DeviceRow>(
      `SELECT id, org_id, user_id, label, public_key_jwk, cookie_hash, status,
              created_at, last_used_at, last_ip, last_user_agent
         FROM trusted_devices
        WHERE cookie_hash=$1 AND user_id=$2 AND org_id=$3`,
      [deviceCookieHash(input.deviceCookie), input.userId, input.orgId],
    )
  ).rows[0];
  const evaluation = evaluateDeviceTrust({
    policy,
    device: device
      ? {
          status: device.status,
          createdAt: device.created_at,
          lastUserAgent: device.last_user_agent,
          lastIp: device.last_ip,
        }
      : null,
    userAgent: input.userAgent,
    ip: input.ip,
    totpEnabled: input.totpEnabled,
  });
  if (!evaluation.trusted || !device) {
    if (device && evaluation.reason !== "unknown") {
      await recordAudit(db, {
        orgId: input.orgId,
        category: "security",
        severity: "warning",
        actorType: "user",
        actorId: input.userId,
        action: "auth.device_trust_rejected",
        ip: input.ip,
        userAgent: input.userAgent,
        detail: { reason: evaluation.reason },
      });
    }
    return null;
  }
  const challenge = await insertChallenge(db, {
    orgId: input.orgId,
    userId: input.userId,
    deviceId: device.id,
    purpose: "assertion",
  });
  await recordAudit(db, {
    orgId: input.orgId,
    category: "security",
    actorType: "user",
    actorId: input.userId,
    action: "auth.device_step_up",
    objectType: "trusted_device",
    objectId: device.id,
    ip: input.ip,
    userAgent: input.userAgent,
    detail: { ipChanged: evaluation.ipChanged },
  });
  return challenge;
}

/**
 * Completes a device step-up. The challenge is consumed on every attempt, so a
 * stolen challenge cannot be brute-forced. The device row is locked FOR UPDATE
 * so a concurrent revocation either wins before the check or revokes the new
 * session after this transaction commits.
 */
export interface DeviceAssertionResult {
  result: LoginResult;
  /** Rotated np_device token; the caller must set it as the new cookie. */
  token: string;
}

export async function assertTrustedDevice(
  db: Db,
  config: RuntimeConfig,
  input: {
    challengeId: string;
    signature: string;
    deviceCookie: string;
    meta: TrustedDeviceMeta;
  },
): Promise<DeviceAssertionResult | null> {
  if (!DEVICE_COOKIE_TOKEN.test(input.deviceCookie) || !signatureBytes(input.signature)) return null;
  const cookieHash = deviceCookieHash(input.deviceCookie);

  return withTransaction(db, async (client) => {
    const challenge = (
      await client.query<ChallengeRow>(
        `SELECT id, org_id, user_id, device_id, purpose, challenge, expires_at, consumed_at
           FROM trusted_device_challenges
          WHERE id=$1
          FOR UPDATE`,
        [input.challengeId],
      )
    ).rows[0];
    if (!challenge) return null;
    if (
      challenge.purpose !== "assertion" ||
      challenge.consumed_at ||
      new Date(challenge.expires_at).getTime() <= Date.now()
    ) {
      return null;
    }
    // Burn immediately, even if the signature below is wrong.
    await client.query("UPDATE trusted_device_challenges SET consumed_at=now() WHERE id=$1", [challenge.id]);

    const device = (
      await client.query<DeviceRow & { user_status: string; totp_enabled: boolean }>(
        `SELECT d.id, d.org_id, d.user_id, d.label, d.public_key_jwk, d.cookie_hash, d.status,
                d.created_at, d.last_used_at, d.last_ip, d.last_user_agent,
                u.status AS user_status, u.totp_enabled
           FROM trusted_devices d
           JOIN users u ON u.id=d.user_id
          WHERE d.cookie_hash=$1 AND d.org_id=$2 AND d.user_id=$3
          FOR UPDATE OF d`,
        [cookieHash, challenge.org_id, challenge.user_id],
      )
    ).rows[0];
    if (!device) {
      await auditAssertFailure(client, {
        orgId: challenge.org_id,
        userId: challenge.user_id,
        reason: "unknown_device",
        meta: input.meta,
      });
      return null;
    }
    if (challenge.device_id && challenge.device_id !== device.id) {
      await auditAssertFailure(client, {
        orgId: challenge.org_id,
        userId: challenge.user_id,
        reason: "device_mismatch",
        meta: input.meta,
      });
      return null;
    }

    const policy = await loadTrustedDevicePolicy(client, challenge.org_id);
    const evaluation = evaluateDeviceTrust({
      policy,
      device: {
        status: device.status,
        createdAt: device.created_at,
        lastUserAgent: device.last_user_agent,
        lastIp: device.last_ip,
      },
      userAgent: input.meta.userAgent,
      ip: input.meta.ip,
      totpEnabled: device.totp_enabled,
    });
    if (!evaluation.trusted) {
      await auditAssertFailure(client, {
        orgId: challenge.org_id,
        userId: challenge.user_id,
        reason: evaluation.reason,
        meta: input.meta,
      });
      return null;
    }
    if (device.user_status !== "active") {
      await auditAssertFailure(client, {
        orgId: challenge.org_id,
        userId: challenge.user_id,
        reason: "account_disabled",
        meta: input.meta,
      });
      return null;
    }
    if (!verifyDeviceProof(device.public_key_jwk, challenge.challenge, input.signature)) {
      await auditAssertFailure(client, {
        orgId: challenge.org_id,
        userId: challenge.user_id,
        reason: "bad_signature",
        meta: input.meta,
      });
      return null;
    }

    // Rotate the bearer identifier on every successful assertion so a copied
    // cookie value cannot be replayed against a fresh challenge. The private
    // key still lives only in the browser.
    const newToken = randomToken(32);
    await client.query(
      `UPDATE trusted_devices
          SET last_used_at=now(), last_ip=$2, last_user_agent=$3, cookie_hash=$4
        WHERE id=$1`,
      [device.id, input.meta.ip, input.meta.userAgent, deviceCookieHash(newToken)],
    );
    if (evaluation.ipChanged) {
      await recordAudit(client, {
        orgId: challenge.org_id,
        category: "security",
        severity: "info",
        actorType: "user",
        actorId: challenge.user_id,
        action: "auth.device_ip_changed",
        objectType: "trusted_device",
        objectId: device.id,
        ip: input.meta.ip,
        userAgent: input.meta.userAgent,
        detail: { previousIp: device.last_ip },
      });
    }
    const result = await issueSessionForUser(client, config, challenge.user_id, input.meta, "trusted_device", {
      assurance: "multi_factor",
      deviceId: device.id,
    });
    return { result, token: newToken };
  });
}

export async function listUserDevices(db: Queryable, userId: string): Promise<DeviceSummary[]> {
  const rows = await db.query<DeviceRow>(
    `SELECT id, org_id, user_id, label, public_key_jwk, cookie_hash, status,
            created_at, last_used_at, last_ip, last_user_agent
       FROM trusted_devices
      WHERE user_id=$1
      ORDER BY created_at DESC`,
    [userId],
  );
  return rows.rows.map(toSummary);
}

export interface AdminDeviceSummary extends DeviceSummary {
  userId: string;
  userUsername: string;
  userName: string;
  revokedAt: Date | null;
  revokedReason: string;
}

export async function listOrgDevices(
  db: Queryable,
  orgId: string,
  page: { page: number; pageSize: number; q?: string },
): Promise<{ devices: AdminDeviceSummary[]; total: number }> {
  const search = page.q ? `%${page.q}%` : null;
  const rows = await db.query<{
    id: string;
    user_id: string;
    label: string;
    status: string;
    created_at: Date;
    last_used_at: Date | null;
    revoked_at: Date | null;
    revoked_reason: string;
    user_username: string;
    user_name: string;
  }>(
    `SELECT d.id, d.user_id, d.label, d.status, d.created_at, d.last_used_at,
            d.revoked_at, d.revoked_reason, u.username AS user_username, u.display_name AS user_name
       FROM trusted_devices d
       JOIN users u ON u.id=d.user_id
      WHERE d.org_id=$1
        AND ($2::text IS NULL OR u.username ILIKE $2 OR u.display_name ILIKE $2 OR d.label ILIKE $2)
      ORDER BY d.created_at DESC
      LIMIT $3 OFFSET $4`,
    [orgId, search, page.pageSize, (page.page - 1) * page.pageSize],
  );
  const total = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM trusted_devices d
       JOIN users u ON u.id=d.user_id
      WHERE d.org_id=$1
        AND ($2::text IS NULL OR u.username ILIKE $2 OR u.display_name ILIKE $2 OR d.label ILIKE $2)`,
    [orgId, search],
  );
  return {
    devices: rows.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      userUsername: row.user_username,
      userName: row.user_name,
      label: row.label,
      status: row.status === "revoked" ? "revoked" : "active",
      createdAt: new Date(row.created_at),
      lastUsedAt: row.last_used_at ? new Date(row.last_used_at) : null,
      revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
      revokedReason: row.revoked_reason,
    })),
    total: Number(total.rows[0]?.count ?? 0),
  };
}

function closeSockets(ids: string[]): void {
  for (const id of ids) closeSessionSocketsForAuthSession(id);
}

export async function revokeTrustedDevice(
  db: Db,
  input: {
    orgId: string;
    deviceId: string;
    /** When set, only a device owned by this user can be revoked (self-service). */
    userId?: string;
    actor: RevocationActor;
    reason: string;
    currentDeviceToken?: string | null;
    exceptSessionId?: string;
  },
): Promise<{ found: boolean; wasCurrent: boolean; revokedSessions: number }> {
  const currentHash =
    input.currentDeviceToken && DEVICE_COOKIE_TOKEN.test(input.currentDeviceToken)
      ? deviceCookieHash(input.currentDeviceToken)
      : null;

  const result = await withTransaction(db, async (client) => {
    const device = (
      await client.query<DeviceRow>(
        `SELECT id, org_id, user_id, label, public_key_jwk, cookie_hash, status,
                created_at, last_used_at, last_ip, last_user_agent
           FROM trusted_devices
          WHERE id=$1 AND org_id=$2 AND ($3::uuid IS NULL OR user_id=$3)
          FOR UPDATE`,
        [input.deviceId, input.orgId, input.userId ?? null],
      )
    ).rows[0];
    if (!device) return { found: false, wasCurrent: false, sessions: [] as string[] };

    const wasCurrent = Boolean(currentHash && currentHash === device.cookie_hash);
    await client.query(
      `UPDATE trusted_devices
          SET status='revoked', revoked_at=now(), revoked_by=$2, revoked_reason=$3
        WHERE id=$1 AND status='active'`,
      [device.id, input.actor.id, input.reason.slice(0, 120)],
    );
    const sessions = await client.query<{ id: string }>(
      `UPDATE auth_sessions SET revoked_at=now()
        WHERE device_id=$1 AND revoked_at IS NULL
          ${input.exceptSessionId ? "AND id <> $2" : ""}
        RETURNING id`,
      input.exceptSessionId ? [device.id, input.exceptSessionId] : [device.id],
    );
    await recordAudit(client, {
      orgId: input.orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: input.actor.id,
      actorLabel: input.actor.label,
      action: "security.trusted_device_revoked",
      objectType: "trusted_device",
      objectId: device.id,
      detail: {
        reason: input.reason.slice(0, 120),
        self: input.actor.id === device.user_id,
        revokedSessions: sessions.rowCount ?? 0,
      },
    });
    return { found: true, wasCurrent, sessions: sessions.rows.map((row) => row.id) };
  });

  closeSockets(result.sessions);
  return { found: result.found, wasCurrent: result.wasCurrent, revokedSessions: result.sessions.length };
}

export async function revokeAllTrustedDevices(
  db: Db,
  input: {
    orgId: string;
    userId: string;
    actor: RevocationActor;
    reason: string;
    exceptSessionId?: string;
  },
): Promise<{ found: boolean; devices: number; revokedSessions: number }> {
  const result = await withTransaction(db, async (client) => {
    const user = (
      await client.query<{ id: string }>(
        "SELECT id FROM users WHERE id=$1 AND org_id=$2 FOR UPDATE",
        [input.userId, input.orgId],
      )
    ).rows[0];
    if (!user) return { found: false, devices: 0, sessions: [] as string[] };

    const active = await client.query<{ id: string }>(
      `SELECT id FROM trusted_devices
        WHERE org_id=$1 AND user_id=$2 AND status='active'
        FOR UPDATE`,
      [input.orgId, input.userId],
    );
    const deviceIds = active.rows.map((row) => row.id);
    if (deviceIds.length > 0) {
      await client.query(
        `UPDATE trusted_devices
            SET status='revoked', revoked_at=now(), revoked_by=$2, revoked_reason=$3
          WHERE id = ANY($1::uuid[]) AND status='active'`,
        [deviceIds, input.actor.id, input.reason.slice(0, 120)],
      );
    }
    // Revoke every device-bound session for this user, including sessions whose
    // device row was already revoked by an earlier credential change.
    const sessions = await client.query<{ id: string }>(
      `UPDATE auth_sessions SET revoked_at=now()
        WHERE user_id=$1 AND device_id IS NOT NULL AND revoked_at IS NULL
          ${input.exceptSessionId ? "AND id <> $2" : ""}
        RETURNING id`,
      input.exceptSessionId ? [input.userId, input.exceptSessionId] : [input.userId],
    );
    await recordAudit(client, {
      orgId: input.orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: input.actor.id,
      actorLabel: input.actor.label,
      action: "security.trusted_devices_revoked_all",
      objectType: "user",
      objectId: input.userId,
      detail: {
        reason: input.reason.slice(0, 120),
        devices: deviceIds.length,
        revokedSessions: sessions.rowCount ?? 0,
      },
    });
    return { found: true, devices: deviceIds.length, sessions: sessions.rows.map((row) => row.id) };
  });

  closeSockets(result.sessions);
  return { found: result.found, devices: result.devices, revokedSessions: result.sessions.length };
}

