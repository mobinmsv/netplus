import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import { ApiError } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { issueSessionForUser, type LoginResult } from "./service.js";

export type ChallengePurpose = "registration" | "authentication";

export interface WebAuthnCredentialSummary {
  id: string;
  label: string;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

interface CredentialRow {
  id: string;
  org_id: string;
  user_id: string;
  credential_id: string;
  public_key: Buffer;
  counter: string;
  transports: string[];
  aaguid: string;
  device_type: string;
  backed_up: boolean;
  label: string;
  created_at: Date;
  last_used_at: Date | null;
}

interface AuthenticationUserRow {
  id: string;
  org_id: string;
  username: string;
  status: string;
  locked_until: Date | null;
  failed_login_count: number;
}

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const DEFAULT_LABEL = "پاسکی";

function summarize(row: CredentialRow): WebAuthnCredentialSummary {
  return {
    id: row.id,
    label: row.label || DEFAULT_LABEL,
    transports: row.transports ?? [],
    deviceType: row.device_type,
    backedUp: row.backed_up,
    createdAt: new Date(row.created_at).toISOString(),
    lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
  };
}

export function normalizeCredentialLabel(value: string | undefined): string {
  const label = (value ?? "").trim().slice(0, 60);
  return label || DEFAULT_LABEL;
}

export async function listCredentials(db: Db, userId: string): Promise<WebAuthnCredentialSummary[]> {
  const result = await db.query<CredentialRow>(
    `SELECT id, org_id, user_id, credential_id, public_key, counter::text, transports, aaguid,
            device_type, backed_up, label, created_at, last_used_at
       FROM webauthn_credentials
      WHERE user_id = $1
      ORDER BY created_at DESC`,
    [userId],
  );
  return result.rows.map(summarize);
}

export async function removeCredential(db: Db, userId: string, id: string): Promise<boolean> {
  const result = await db.query("DELETE FROM webauthn_credentials WHERE id = $1 AND user_id = $2", [id, userId]);
  return (result.rowCount ?? 0) === 1;
}

/** Removes stale ceremony rows; called opportunistically before issuing a new challenge. */
async function pruneChallenges(db: Db): Promise<void> {
  await db.query("DELETE FROM webauthn_challenges WHERE expires_at < now() - interval '1 day'").catch(() => undefined);
}

async function storeChallenge(
  db: Db,
  config: RuntimeConfig,
  input: { userId: string | null; purpose: ChallengePurpose; challenge: string; bindingHash: string },
): Promise<string> {
  const id = (
    await db.query<{ id: string }>(
      `INSERT INTO webauthn_challenges (user_id, purpose, challenge, binding_hash, expires_at)
       VALUES ($1,$2,$3,$4, now() + ($5::text || ' milliseconds')::interval)
       RETURNING id`,
      [input.userId, input.purpose, input.challenge, input.bindingHash, config.webauthnChallengeTtlMs],
    )
  ).rows[0]!.id;
  return id;
}

/**
 * Single-use challenge consumption. The conditional UPDATE makes replay and
 * concurrent double-submit fail closed: exactly one caller can claim a row.
 */
async function consumeChallenge(
  db: Db,
  input: { id: string; purpose: ChallengePurpose; bindingHash: string; userId?: string },
): Promise<{ challenge: string; userId: string | null } | null> {
  const result = await db.query<{ challenge: string; user_id: string | null }>(
    `UPDATE webauthn_challenges
        SET consumed_at = now()
      WHERE id = $1 AND purpose = $2 AND binding_hash = $3
        AND consumed_at IS NULL AND expires_at > now()
        ${input.userId ? "AND user_id = $4" : ""}
      RETURNING challenge, user_id`,
    input.userId
      ? [input.id, input.purpose, input.bindingHash, input.userId]
      : [input.id, input.purpose, input.bindingHash],
  );
  const row = result.rows[0];
  return row ? { challenge: row.challenge, userId: row.user_id } : null;
}

function challengeInvalid(message = "درخواست پاسکی منقضی شده یا قبلاً استفاده شده است"): ApiError {
  return new ApiError(400, "WEBAUTHN_CHALLENGE_INVALID", message);
}

function verificationFailed(message = "تأیید پاسکی ناموفق بود"): ApiError {
  return new ApiError(401, "WEBAUTHN_VERIFICATION_FAILED", message);
}

function registrationVerificationFailed(message = "ثبت پاسکی تأیید نشد"): ApiError {
  // Registration runs inside an authenticated session; a 400 here must not
  // trigger the portal's global "401 => sign out" handling.
  return new ApiError(400, "WEBAUTHN_VERIFICATION_FAILED", message);
}

export interface RegistrationOptionsResult {
  challengeId: string;
  options: Awaited<ReturnType<typeof generateRegistrationOptions>>;
}

export async function createRegistrationOptions(
  db: Db,
  config: RuntimeConfig,
  user: { id: string; username: string; displayName: string },
  bindingHash: string,
): Promise<RegistrationOptionsResult> {
  const existing = await db.query<{ credential_id: string; transports: string[] }>(
    "SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = $1",
    [user.id],
  );
  const options = await generateRegistrationOptions({
    rpID: config.webauthnRpId,
    rpName: config.webauthnRpName,
    userName: user.username,
    userDisplayName: user.displayName,
    userID: new TextEncoder().encode(user.id),
    timeout: 60_000,
    attestationType: "none",
    excludeCredentials: existing.rows.map((row) => ({ id: row.credential_id, transports: row.transports ?? [] })),
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });
  await pruneChallenges(db);
  const challengeId = await storeChallenge(db, config, {
    userId: user.id,
    purpose: "registration",
    challenge: options.challenge,
    bindingHash,
  });
  return { challengeId, options };
}

export async function verifyRegistration(
  db: Db,
  config: RuntimeConfig,
  input: {
    userId: string;
    orgId: string;
    username: string;
    challengeId: string;
    bindingHash: string;
    response: RegistrationResponseJSON;
    label?: string;
    ip: string;
    userAgent: string;
  },
): Promise<WebAuthnCredentialSummary> {
  const challenge = await consumeChallenge(db, {
    id: input.challengeId,
    purpose: "registration",
    bindingHash: input.bindingHash,
    userId: input.userId,
  });
  if (!challenge) throw challengeInvalid("درخواست ثبت پاسکی منقضی شده یا قبلاً استفاده شده است");

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: input.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: config.webauthnOrigins,
      expectedRPID: config.webauthnRpId,
      requireUserVerification: true,
    });
  } catch {
    await recordAudit(db, {
      orgId: input.orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: input.userId,
      actorLabel: input.username,
      action: "auth.passkey_registration_failed",
      ip: input.ip,
      userAgent: input.userAgent,
    });
    // Never echo library details: they can contain authenticator data.
    throw registrationVerificationFailed("ثبت پاسکی تأیید نشد");
  }
  if (!verification.verified) throw registrationVerificationFailed("ثبت پاسکی تأیید نشد");
  const { credential, credentialDeviceType, credentialBackedUp, aaguid } = verification.registrationInfo;

  const inserted = await db.query<CredentialRow>(
    `INSERT INTO webauthn_credentials
       (org_id, user_id, credential_id, public_key, counter, transports, aaguid, device_type, backed_up, label)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (credential_id) DO NOTHING
     RETURNING id, org_id, user_id, credential_id, public_key, counter::text, transports, aaguid,
               device_type, backed_up, label, created_at, last_used_at`,
    [
      input.orgId,
      input.userId,
      credential.id,
      Buffer.from(credential.publicKey),
      credential.counter,
      credential.transports ?? [],
      aaguid,
      credentialDeviceType,
      credentialBackedUp,
      normalizeCredentialLabel(input.label),
    ],
  );
  const row = inserted.rows[0];
  if (!row) throw new ApiError(409, "WEBAUTHN_CREDENTIAL_EXISTS", "این پاسکی از قبل ثبت شده است");

  await recordAudit(db, {
    orgId: input.orgId,
    category: "security",
    actorType: "user",
    actorId: input.userId,
    actorLabel: input.username,
    action: "auth.passkey_registered",
    objectType: "webauthn_credential",
    objectId: row.id,
    ip: input.ip,
    userAgent: input.userAgent,
    detail: { deviceType: credentialDeviceType, backedUp: credentialBackedUp, transports: credential.transports ?? [] },
  });
  return summarize(row);
}

export interface AuthenticationOptionsResult {
  challengeId: string;
  options: Awaited<ReturnType<typeof generateAuthenticationOptions>>;
}

export async function createAuthenticationOptions(
  db: Db,
  config: RuntimeConfig,
  identifier: string | undefined,
  bindingHash: string,
): Promise<AuthenticationOptionsResult> {
  let user: { id: string; org_id: string } | undefined;
  let allowCredentials: { id: string; transports: string[] }[] = [];
  if (identifier) {
    user = (
      await db.query<{ id: string; org_id: string }>(
        "SELECT id, org_id FROM users WHERE lower(username) = lower($1) ORDER BY created_at ASC LIMIT 1",
        [identifier],
      )
    ).rows[0];
    if (user) {
      allowCredentials = (
        await db.query<{ credential_id: string; transports: string[] }>(
          "SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = $1",
          [user.id],
        )
      ).rows.map((row) => ({ id: row.credential_id, transports: row.transports ?? [] }));
    }
  }
  const options = await generateAuthenticationOptions({
    rpID: config.webauthnRpId,
    timeout: 60_000,
    userVerification: "required",
    // An empty list enables discoverable-credential ("usernameless") sign-in.
    allowCredentials,
  });
  await pruneChallenges(db);
  const challengeId = await storeChallenge(db, config, {
    userId: user?.id ?? null,
    purpose: "authentication",
    challenge: options.challenge,
    bindingHash,
  });
  return { challengeId, options };
}

async function passwordAttemptFailed(db: Db, user: AuthenticationUserRow, reason: string, meta: { ip: string; userAgent: string }): Promise<void> {
  // Atomic increment: concurrent failed assertions cannot undercount the
  // lockout threshold. PostgreSQL evaluates both SET expressions against the
  // pre-update row, so both use failed_login_count + 1.
  const updated = await db.query<{ failed_login_count: number; locked_until: Date | null }>(
    `UPDATE users
        SET failed_login_count = failed_login_count + 1,
            locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN $3 ELSE locked_until END
      WHERE id = $1
      RETURNING failed_login_count, locked_until`,
    [user.id, MAX_FAILED, new Date(Date.now() + LOCK_MINUTES * 60_000)],
  );
  const row = updated.rows[0];
  const failed = row?.failed_login_count ?? user.failed_login_count + 1;
  const locked = Boolean(row?.locked_until);
  await recordAudit(db, {
    orgId: user.org_id,
    category: "security",
    severity: failed >= MAX_FAILED ? "critical" : "warning",
    actorType: "user",
    actorId: user.id,
    actorLabel: user.username,
    action: "auth.passkey_login_failed",
    ip: meta.ip,
    userAgent: meta.userAgent,
    detail: { failedCount: failed, locked, reason },
  });
}

export async function verifyAuthentication(
  db: Db,
  config: RuntimeConfig,
  input: {
    challengeId: string;
    bindingHash: string;
    response: AuthenticationResponseJSON;
    ip: string;
    userAgent: string;
  },
): Promise<LoginResult> {
  const meta = { ip: input.ip, userAgent: input.userAgent };
  const challenge = await consumeChallenge(db, {
    id: input.challengeId,
    purpose: "authentication",
    bindingHash: input.bindingHash,
  });
  if (!challenge) throw challengeInvalid();

  const credential = (
    await db.query<CredentialRow>(
      `SELECT id, org_id, user_id, credential_id, public_key, counter::text, transports, aaguid,
              device_type, backed_up, label, created_at, last_used_at
         FROM webauthn_credentials
        WHERE credential_id = $1`,
      [input.response.id],
    )
  ).rows[0];
  if (!credential) throw verificationFailed("پاسکی شناسایی نشد");

  // When options were requested for a specific identifier, the asserted
  // credential must belong to that same account.
  if (challenge.userId && challenge.userId !== credential.user_id) {
    throw verificationFailed("پاسکی با این حساب هم‌خوانی ندارد");
  }

  const user = (
    await db.query<AuthenticationUserRow>(
      "SELECT id, org_id, username, status, locked_until, failed_login_count FROM users WHERE id = $1",
      [credential.user_id],
    )
  ).rows[0];
  if (!user) throw verificationFailed("پاسکی شناسایی نشد");
  if (user.status !== "active") throw new ApiError(401, "ACCOUNT_DISABLED", "این حساب غیرفعال است");
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    throw new ApiError(401, "ACCOUNT_LOCKED", "حساب موقتاً قفل شده است. بعداً دوباره تلاش کنید");
  }

  const storedCounter = Number(credential.counter);
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: input.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: config.webauthnOrigins,
      expectedRPID: config.webauthnRpId,
      requireUserVerification: true,
      credential: {
        id: credential.credential_id,
        publicKey: new Uint8Array(credential.public_key),
        counter: storedCounter,
        transports: credential.transports ?? [],
      },
    });
  } catch {
    // Covers forged signatures, wrong origin/RP, failed user verification and a
    // signature counter that regressed or repeated (cloned credential).
    await passwordAttemptFailed(db, user, "verification_failed", meta);
    throw verificationFailed();
  }
  if (!verification.verified) {
    await passwordAttemptFailed(db, user, "verification_failed", meta);
    throw verificationFailed();
  }

  // Compare-and-set: two concurrent assertions that both read the same counter
  // cannot both advance it. A used/regressed counter is rejected here even if a
  // future library version stops enforcing it internally.
  const updated = await db.query(
    `UPDATE webauthn_credentials
        SET counter = $2, last_used_at = now(), device_type = $3, backed_up = $4
      WHERE id = $1 AND counter = $5`,
    [
      credential.id,
      verification.authenticationInfo.newCounter,
      verification.authenticationInfo.credentialDeviceType,
      verification.authenticationInfo.credentialBackedUp,
      storedCounter,
    ],
  );
  if ((updated.rowCount ?? 0) !== 1) {
    await passwordAttemptFailed(db, user, "counter_conflict", meta);
    throw new ApiError(401, "WEBAUTHN_COUNTER_REJECTED", "شمارنده‌ی پاسکی معتبر نیست؛ پاسکی ممکن است کپی شده باشد");
  }

  await recordAudit(db, {
    orgId: user.org_id,
    category: "security",
    actorType: "user",
    actorId: user.id,
    actorLabel: user.username,
    action: "auth.passkey_login",
    objectType: "webauthn_credential",
    objectId: credential.id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    detail: {
      deviceType: verification.authenticationInfo.credentialDeviceType,
      backedUp: verification.authenticationInfo.credentialBackedUp,
    },
  });

  // Reuses the same session/CSRF/audit path as password login.
  return issueSessionForUser(db, config, user.id, meta, "passkey");
}
