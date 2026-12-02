import * as oidc from "openid-client";
import type { PoolClient } from "pg";
import type { OidcClientConfig, RuntimeConfig } from "../config.js";
import type { Db } from "../db/index.js";
import { withTransaction } from "../db/index.js";
import { recordAudit } from "../lib/audit.js";
import { decryptSecret, encryptSecret, randomToken, sha256Hex } from "../lib/crypto.js";
import { ApiError } from "../lib/errors.js";
import { issueSessionForUser, type LoginResult } from "./service.js";

/**
 * Generic OpenID Connect Authorization Code + PKCE.
 *
 * Security properties enforced here:
 *  - discovery + JWKS + issuer/audience/expiry/signature validation are done by
 *    `openid-client`, not by hand-rolled JWT parsing;
 *  - state, nonce and the PKCE verifier belong to one single-use server-side
 *    transaction bound to an HttpOnly browser cookie;
 *  - the redirect URI is the exact configured value, never request-provided;
 *  - no access, refresh or ID token is persisted or logged;
 *  - verified email is the only automatic account-mapping key, and only when
 *    auto-provisioning or explicit email linking is enabled.
 */

export const OIDC_BINDING_COOKIE = "np_oidc_binding";
/** Sentinel for accounts created through SSO: password login is impossible until an admin sets one. */
export const OIDC_NO_PASSWORD_HASH = "!oidc-password-not-set";
export const OIDC_SETTINGS_KEY = "oidc.settings";

export interface OidcSettings {
  autoProvision: boolean;
  autoLinkByEmail: boolean;
}

export interface OidcIdentityRow {
  id: string;
  issuer: string;
  subject: string;
  email: string;
  email_verified: boolean;
  linked_at: Date;
  last_login_at: Date | null;
}

export interface LinkedIdentitySummary {
  id: string;
  providerName: string;
  issuer: string;
  email: string;
  linkedAt: string;
  lastLoginAt: string | null;
}

interface TransactionRow {
  id: string;
  org_id: string;
  nonce: string;
  code_verifier_encrypted: string;
  redirect_uri: string;
  return_to: string;
}

interface MappingResult {
  userId: string;
  provisioned: boolean;
  linked: boolean;
  email: string;
}

interface UserByEmailRow {
  id: string;
  status: string;
}

function internalError(code: string, message: string, statusCode = 400): ApiError {
  return new ApiError(statusCode, code, message);
}

export function isEmailClaim(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 320 &&
    !/\s/.test(value) &&
    value.includes("@")
  );
}

function normalizeEmail(value: unknown): string {
  if (!isEmailClaim(value)) return "";
  return value.trim().toLowerCase();
}

function isEmailVerifiedClaim(value: unknown): boolean {
  // Some providers serialize the boolean as a string. Only exact truthy
  // encodings count; absent or ambiguous values stay unverified.
  return value === true || value === "true";
}

function safeReturnTo(value: string | undefined, publicOrigin: string): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.length > 500) return "/";
  if (/[\u0000-\u001f\u007f]/.test(value)) return "/";
  // Resolve against the portal origin and require the result to stay there.
  // This rejects protocol-relative, backslash-normalized and absolute targets
  // before the value is stored or used in a Location header.
  try {
    const base = new URL(publicOrigin);
    const candidate = new URL(value, base);
    if (candidate.origin !== base.origin) return "/";
    return `${candidate.pathname}${candidate.search}${candidate.hash}`;
  } catch {
    return "/";
  }
}

function usernameBase(email: string): string {
  const local = (email.split("@")[0] ?? "sso")
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 32);
  return local || "sso";
}

function displayNameFromClaims(claims: Record<string, unknown>, email: string): string {
  for (const candidate of [claims.name, claims.preferred_username]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim().slice(0, 120);
  }
  const local = email.split("@")[0];
  return (local || "کاربر SSO").slice(0, 120);
}

function stringArray(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return [];
}

function hostOf(issuer: string): string {
  try {
    return new URL(issuer).host;
  } catch {
    return issuer;
  }
}

async function loadStoredSettings(db: Db, orgId: string): Promise<Partial<OidcSettings>> {
  const row = (await db.query<{ value: unknown }>("SELECT value FROM settings WHERE org_id=$1 AND key=$2", [
    orgId,
    OIDC_SETTINGS_KEY,
  ])).rows[0];
  if (!row || typeof row.value !== "object" || row.value === null) return {};
  const value = row.value as Record<string, unknown>;
  const result: Partial<OidcSettings> = {};
  if (typeof value.autoProvision === "boolean") result.autoProvision = value.autoProvision;
  if (typeof value.autoLinkByEmail === "boolean") result.autoLinkByEmail = value.autoLinkByEmail;
  return result;
}

export async function effectiveOidcSettings(db: Db, config: RuntimeConfig, orgId: string): Promise<OidcSettings> {
  if (!config.oidc) return { autoProvision: false, autoLinkByEmail: false };
  const stored = await loadStoredSettings(db, orgId);
  return {
    autoProvision: stored.autoProvision ?? config.oidc.autoProvision,
    autoLinkByEmail: stored.autoLinkByEmail ?? config.oidc.autoLinkByEmail,
  };
}

export async function resolveOidcOrgId(db: Db): Promise<string | null> {
  const row = (await db.query<{ id: string }>("SELECT id FROM organizations ORDER BY created_at LIMIT 1")).rows[0];
  return row?.id ?? null;
}

export class OidcService {
  private configuration: oidc.Configuration | null = null;
  private pending: Promise<oidc.Configuration> | null = null;

  constructor(
    private readonly db: Db,
    private readonly config: RuntimeConfig,
    private readonly cfg: OidcClientConfig,
  ) {}

  get providerName(): string {
    return this.cfg.providerName;
  }

  get issuer(): string {
    return this.cfg.issuer;
  }

  private async discover(): Promise<oidc.Configuration> {
    const issuerUrl = new URL(this.cfg.issuer);
    // openid-client rejects plain HTTP by default. Permit it only for a
    // loopback issuer (local development/test IdP); config validation already
    // rejects non-loopback HTTP.
    const options = issuerUrl.protocol === "http:" ? { execute: [oidc.allowInsecureRequests] } : undefined;
    const clientAuth = this.cfg.clientSecret ? oidc.ClientSecretPost(this.cfg.clientSecret) : oidc.None();
    const metadata = this.cfg.clientSecret
      ? { client_secret: this.cfg.clientSecret, token_endpoint_auth_method: "client_secret_post" as const }
      : undefined;
    const configuration = await oidc.discovery(issuerUrl, this.cfg.clientId, metadata, clientAuth, options);
    // oauth2/openid-client treats TLS as sufficient for a direct token-endpoint
    // response and skips JWS verification by default. This deployment is
    // explicitly required to verify the ID-token signature against JWKS, so
    // enable non-repudiation checks. A bad/rotated key now fails the exchange.
    oidc.enableNonRepudiationChecks(configuration);
    return configuration;
  }

  async getConfiguration(): Promise<oidc.Configuration> {
    if (this.configuration) return this.configuration;
    if (!this.pending) {
      this.pending = this.discover()
        .then((configuration) => {
          this.configuration = configuration;
          return configuration;
        })
        .finally(() => {
          this.pending = null;
        });
    }
    return this.pending;
  }

  private async auditFailure(orgId: string, reason: string): Promise<void> {
    await recordAudit(this.db, {
      orgId,
      category: "security",
      severity: "warning",
      actorType: "anonymous",
      action: "auth.oidc_login_failed",
      detail: { reason },
    }).catch(() => undefined);
  }

  /**
   * Creates a single-use transaction and returns the IdP authorization URL.
   * The raw state/nonce/verifier never enter the database unhashed or
   * unencrypted (state is hashed, verifier is AES-GCM encrypted).
   */
  async begin(input: { returnTo?: string }): Promise<{ url: string; bindingToken: string; expiresAt: Date }> {
    const orgId = await resolveOidcOrgId(this.db);
    if (!orgId) throw internalError("OIDC_NOT_CONFIGURED", "سازمانی برای ورود یکپارچه پیکربندی نشده است", 503);
    let configuration: oidc.Configuration;
    try {
      configuration = await this.getConfiguration();
    } catch {
      await this.auditFailure(orgId, "discovery_failed");
      throw internalError("OIDC_UNAVAILABLE", "سرویس هویت خارجی در دسترس نیست", 503);
    }

    await this.db
      .query("DELETE FROM oidc_transactions WHERE expires_at < now() - interval '1 day'")
      .catch(() => undefined);

    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const codeVerifier = oidc.randomPKCECodeVerifier();
    const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
    const bindingToken = randomToken(32);
    const expiresAt = new Date(Date.now() + this.cfg.transactionTtlMs);
    const returnTo = safeReturnTo(input.returnTo, this.config.PUBLIC_ORIGIN);

    await this.db.query(
      `INSERT INTO oidc_transactions
         (org_id, state_hash, nonce, code_verifier_encrypted, binding_hash, redirect_uri, return_to, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        orgId,
        sha256Hex(state),
        nonce,
        encryptSecret(codeVerifier, this.config.SESSION_SECRET),
        sha256Hex(bindingToken),
        this.cfg.redirectUri,
        returnTo,
        expiresAt,
      ],
    );

    const url = oidc.buildAuthorizationUrl(configuration, {
      redirect_uri: this.cfg.redirectUri,
      response_type: "code",
      scope: this.cfg.scopes.join(" "),
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    });
    return { url: url.toString(), bindingToken, expiresAt };
  }

  /**
   * Consumes the transaction and completes the code exchange. Throws ApiError
   * with a stable code; the route turns it into a portal redirect. Provider
   * error bodies, codes and tokens are never included in errors or audit.
   */
  async complete(input: {
    query: Record<string, unknown>;
    bindingToken: string | undefined;
    meta: { ip: string; userAgent: string };
  }): Promise<{ result: LoginResult; returnTo: string }> {
    const state = typeof input.query.state === "string" ? input.query.state : "";
    const code = typeof input.query.code === "string" ? input.query.code : "";
    const providerError = typeof input.query.error === "string" ? input.query.error : "";

    if (providerError) {
      // We cannot safely find an org without state; do not echo the provider's
      // error/error_description into the portal or audit detail.
      if (state) {
        const known = (
          await this.db.query<{ org_id: string }>("SELECT org_id FROM oidc_transactions WHERE state_hash=$1", [sha256Hex(state)])
        ).rows[0];
        if (known) await this.auditFailure(known.org_id, "provider_error");
      }
      throw internalError("OIDC_CALLBACK_INVALID", "ورود با ارائه‌دهنده‌ی هویت لغو یا رد شد", 401);
    }
    if (!state || !code || state.length > 512 || code.length > 4096) {
      throw internalError("OIDC_CALLBACK_INVALID", "پاسخ ارائه‌دهنده‌ی هویت کامل یا معتبر نیست", 401);
    }
    if (!input.bindingToken) {
      throw internalError("OIDC_TRANSACTION_INVALID", "نشست ورود یکپارچه معتبر نیست؛ دوباره تلاش کنید", 401);
    }

    const bindingHash = sha256Hex(input.bindingToken);
    let transaction: TransactionRow;
    try {
      const consumed = await this.db.query<TransactionRow>(
        `UPDATE oidc_transactions
            SET consumed_at = now()
          WHERE state_hash = $1
            AND binding_hash = $2
            AND consumed_at IS NULL
            AND expires_at > now()
          RETURNING id, org_id, nonce, code_verifier_encrypted, redirect_uri, return_to`,
        [sha256Hex(state), bindingHash],
      );
      const row = consumed.rows[0];
      if (!row) throw new Error("not-consumed");
      transaction = row;
    } catch {
      const known = (
        await this.db.query<{ org_id: string }>("SELECT org_id FROM oidc_transactions WHERE state_hash=$1", [sha256Hex(state)])
      ).rows[0];
      // Unknown/tampered state has no transaction row; in this single-org
      // deployment still record the failure against the organization so a
      // silent rejection is never invisible to security review.
      const auditOrg = known?.org_id ?? (await resolveOidcOrgId(this.db));
      if (auditOrg) await this.auditFailure(auditOrg, "transaction_invalid");
      throw internalError("OIDC_TRANSACTION_INVALID", "این ورود منقضی شده یا قبلاً استفاده شده است؛ دوباره تلاش کنید", 401);
    }

    let configuration: oidc.Configuration;
    try {
      configuration = await this.getConfiguration();
    } catch {
      await this.auditFailure(transaction.org_id, "discovery_failed");
      throw internalError("OIDC_UNAVAILABLE", "سرویس هویت خارجی در دسترس نیست", 503);
    }

    // Rebuild the callback URL from the configured redirect URI, never from the
    // Host header, so the token request carries exactly the registered value.
    // Only protocol parameters are copied; arbitrary query data is ignored.
    const currentUrl = new URL(transaction.redirect_uri);
    for (const key of ["code", "state", "iss"] as const) {
      const value = input.query[key];
      if (typeof value === "string") currentUrl.searchParams.set(key, value);
    }

    let claims: Record<string, unknown>;
    try {
      const tokens = await oidc.authorizationCodeGrant(
        configuration,
        currentUrl,
        {
          expectedState: state,
          expectedNonce: transaction.nonce,
          pkceCodeVerifier: decryptSecret(transaction.code_verifier_encrypted, this.config.SESSION_SECRET),
          idTokenExpected: true,
        },
      );
      const verified = tokens.claims() as unknown as Record<string, unknown> | undefined;
      if (!verified) throw new Error("missing id token claims");
      claims = verified;
    } catch {
      await this.auditFailure(transaction.org_id, "token_validation_failed");
      throw internalError("OIDC_EXCHANGE_FAILED", "اعتبارسنجی پاسخ ارائه‌دهنده‌ی هویت ناموفق بود", 401);
    }

    // Defense in depth: openid-client already verifies these. Comparing the
    // issuer to discovered metadata (not the configured string) avoids false
    // negatives when the provider's canonical issuer has a trailing slash.
    const canonicalIssuer = configuration.serverMetadata().issuer;
    const subject = typeof claims.sub === "string" ? claims.sub : "";
    const audience = stringArray(claims.aud);
    if (!subject || subject.length > 255 || claims.iss !== canonicalIssuer || !audience.includes(this.cfg.clientId)) {
      await this.auditFailure(transaction.org_id, "claim_validation_failed");
      throw internalError("OIDC_EXCHANGE_FAILED", "اعتبارسنجی پاسخ ارائه‌دهنده‌ی هویت ناموفق بود", 401);
    }

    const email = normalizeEmail(claims.email);
    const emailVerified = isEmailVerifiedClaim(claims.email_verified);

    let mapping: MappingResult;
    try {
      mapping = await this.mapIdentity({
        orgId: transaction.org_id,
        issuer: canonicalIssuer,
        subject,
        email,
        emailVerified,
        claims,
      });
    } catch (error) {
      if (error instanceof ApiError) {
        await this.auditFailure(transaction.org_id, error.code);
        throw error;
      }
      await this.auditFailure(transaction.org_id, "identity_mapping_failed");
      throw internalError("OIDC_EXCHANGE_FAILED", "نگاشت هویت خارجی به حساب محلی ناموفق بود", 401);
    }

    // Mapping has already rejected non-active accounts. issueSessionForUser
    // repeats the disabled/locked checks as the common session choke point.
    let result: LoginResult;
    try {
      result = await issueSessionForUser(this.db, this.config, mapping.userId, input.meta, "oidc");
    } catch (error) {
      if (error instanceof ApiError) {
        await this.auditFailure(transaction.org_id, error.code);
        throw error;
      }
      throw error;
    }

    await recordAudit(this.db, {
      orgId: transaction.org_id,
      category: "security",
      severity: "info",
      actorType: "user",
      actorId: mapping.userId,
      actorLabel: mapping.email,
      action: "auth.oidc_login",
      ip: input.meta.ip,
      userAgent: input.meta.userAgent,
      detail: {
        provider: this.cfg.providerName,
        provisioned: mapping.provisioned,
        linked: mapping.linked,
        // Deliberately no subject, code, state, nonce or token values.
      },
    });

    return { result, returnTo: safeReturnTo(transaction.return_to, this.config.PUBLIC_ORIGIN) };
  }

  private async mapIdentity(input: {
    orgId: string;
    issuer: string;
    subject: string;
    email: string;
    emailVerified: boolean;
    claims: Record<string, unknown>;
  }): Promise<MappingResult> {
    const settings = await effectiveOidcSettings(this.db, this.config, input.orgId);

    const existing = (
      await this.db.query<{ user_id: string; status: string }>(
        `SELECT e.user_id, u.status
           FROM external_identities e
           JOIN users u ON u.id = e.user_id
          WHERE e.issuer=$1 AND e.subject=$2 AND e.org_id=$3`,
        [input.issuer, input.subject, input.orgId],
      )
    ).rows[0];
    if (existing) {
      if (existing.status !== "active") throw internalError("ACCOUNT_DISABLED", "این حساب غیرفعال است", 401);
      await this.db.query(
        "UPDATE external_identities SET last_login_at=now(), email=$3, email_verified=$4 WHERE issuer=$1 AND subject=$2",
        [input.issuer, input.subject, input.email, input.emailVerified],
      );
      return { userId: existing.user_id, provisioned: false, linked: false, email: input.email };
    }

    const byEmail = input.email
      ? (
          await this.db.query<UserByEmailRow>(
            "SELECT id, status FROM users WHERE org_id=$1 AND lower(email)=lower($2) LIMIT 1",
            [input.orgId, input.email],
          )
        ).rows[0]
      : undefined;

    if (byEmail) {
      if (byEmail.status !== "active") throw internalError("ACCOUNT_DISABLED", "این حساب غیرفعال است", 401);
      if (!input.emailVerified) {
        throw internalError("OIDC_EMAIL_UNVERIFIED", "ایمیل تأییدشده از ارائه‌دهنده‌ی هویت دریافت نشد", 403);
      }
      if (!settings.autoLinkByEmail) {
        throw internalError(
          "OIDC_ACCOUNT_NOT_LINKED",
          "حساب محلی با این ایمیل وجود دارد اما اتصال خودکار غیرفعال است؛ با مدیر سامانه تماس بگیرید",
          403,
        );
      }
      await this.linkExisting(input.orgId, byEmail.id, input.issuer, input.subject, input.email, input.emailVerified);
      return { userId: byEmail.id, provisioned: false, linked: true, email: input.email };
    }

    if (!settings.autoProvision) {
      throw internalError(
        "OIDC_PROVISIONING_DISABLED",
        "حساب محلی برای این هویت وجود ندارد و ایجاد خودکار حساب غیرفعال است",
        403,
      );
    }
    if (!input.email || !input.emailVerified) {
      throw internalError("OIDC_EMAIL_UNVERIFIED", "برای ایجاد حساب، ایمیل تأییدشده لازم است", 403);
    }

    return withTransaction(this.db, async (client) => {
      // Serialize two callbacks for the same identity/email. Different
      // identities claiming one email must not create duplicate accounts.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `oidc:${input.orgId}:${input.issuer}:${input.subject}`,
      ]);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `oidc-email:${input.orgId}:${input.email}`,
      ]);

      // Re-check after acquiring the locks.
      const raced = (
        await client.query<{ user_id: string; status: string }>(
          `SELECT e.user_id, u.status
             FROM external_identities e JOIN users u ON u.id=e.user_id
            WHERE e.issuer=$1 AND e.subject=$2`,
          [input.issuer, input.subject],
        )
      ).rows[0];
      if (raced) {
        if (raced.status !== "active") throw internalError("ACCOUNT_DISABLED", "این حساب غیرفعال است", 401);
        return { userId: raced.user_id, provisioned: false, linked: false, email: input.email };
      }
      const racedEmail = (
        await client.query<UserByEmailRow>(
          "SELECT id, status FROM users WHERE org_id=$1 AND lower(email)=lower($2) LIMIT 1",
          [input.orgId, input.email],
        )
      ).rows[0];
      if (racedEmail) {
        if (racedEmail.status !== "active") throw internalError("ACCOUNT_DISABLED", "این حساب غیرفعال است", 401);
        if (!settings.autoLinkByEmail) {
          throw internalError(
            "OIDC_ACCOUNT_NOT_LINKED",
            "حساب محلی با این ایمیل وجود دارد اما اتصال خودکار غیرفعال است",
            403,
          );
        }
        await this.linkUserLocked(client, input.orgId, racedEmail.id, input.issuer, input.subject, input.email, input.emailVerified);
        return { userId: racedEmail.id, provisioned: false, linked: true, email: input.email };
      }

      const role = (
        await client.query<{ id: string }>("SELECT id FROM roles WHERE org_id=$1 AND key=$2", [
          input.orgId,
          this.cfg.defaultRole,
        ])
      ).rows[0];
      if (!role) {
        throw internalError("OIDC_DEFAULT_ROLE_INVALID", "نقش پیش‌فرض ورود یکپارچه در سازمان وجود ندارد", 503);
      }

      const base = usernameBase(input.email);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `oidc-username:${input.orgId}:${base}`,
      ]);
      const username = await this.chooseUsername(client, input.orgId, base);
      const displayName = displayNameFromClaims(input.claims, input.email);
      const user = (
        await client.query<{ id: string }>(
          `INSERT INTO users (org_id, email, username, display_name, password_hash, status, must_change_password)
           VALUES ($1,$2,$3,$4,$5,'active',false)
           RETURNING id`,
          [input.orgId, input.email, username, displayName, OIDC_NO_PASSWORD_HASH],
        )
      ).rows[0]!;
      await client.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)", [user.id, role.id]);
      await client.query("INSERT INTO user_preferences (user_id, locale) VALUES ($1,'fa') ON CONFLICT DO NOTHING", [user.id]);
      await client.query(
        `INSERT INTO external_identities (org_id, user_id, issuer, subject, email, email_verified)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [input.orgId, user.id, input.issuer, input.subject, input.email, input.emailVerified],
      );
      await recordAudit(client as unknown as Db, {
        orgId: input.orgId,
        category: "security",
        actorType: "system",
        actorId: user.id,
        actorLabel: input.email,
        action: "auth.oidc_account_provisioned",
        detail: { provider: this.cfg.providerName, role: this.cfg.defaultRole },
      });
      return { userId: user.id, provisioned: true, linked: false, email: input.email };
    });
  }

  private async chooseUsername(client: PoolClient, orgId: string, base: string): Promise<string> {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
      const exists = await client.query("SELECT 1 FROM users WHERE org_id=$1 AND lower(username)=lower($2)", [
        orgId,
        candidate,
      ]);
      if (!exists.rows[0]) return candidate;
    }
    return `${base}-${randomToken(4).toLowerCase()}`;
  }

  private async linkUserLocked(
    client: PoolClient,
    orgId: string,
    userId: string,
    issuer: string,
    subject: string,
    email: string,
    emailVerified: boolean,
  ): Promise<void> {
    const already = (
      await client.query<{ user_id: string }>("SELECT user_id FROM external_identities WHERE issuer=$1 AND subject=$2", [
        issuer,
        subject,
      ])
    ).rows[0];
    if (already) {
      if (already.user_id !== userId) {
        throw internalError("OIDC_ACCOUNT_NOT_LINKED", "این هویت قبلاً به حساب دیگری متصل شده است", 403);
      }
      await client.query(
        "UPDATE external_identities SET last_login_at=now(), email=$3, email_verified=$4 WHERE issuer=$1 AND subject=$2",
        [issuer, subject, email, emailVerified],
      );
      return;
    }
    await client.query(
      `INSERT INTO external_identities (org_id, user_id, issuer, subject, email, email_verified)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [orgId, userId, issuer, subject, email, emailVerified],
    );
    await recordAudit(client as unknown as Db, {
      orgId,
      category: "security",
      severity: "warning",
      actorType: "system",
      actorId: userId,
      actorLabel: email,
      action: "auth.oidc_identity_linked",
      detail: { provider: this.cfg.providerName, rule: "verified_email" },
    });
  }

  private async linkExisting(
    orgId: string,
    userId: string,
    issuer: string,
    subject: string,
    email: string,
    emailVerified: boolean,
  ): Promise<void> {
    await withTransaction(this.db, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `oidc:${orgId}:${issuer}:${subject}`,
      ]);
      await this.linkUserLocked(client, orgId, userId, issuer, subject, email, emailVerified);
    });
  }
}

export async function listLinkedIdentities(
  db: Db,
  config: RuntimeConfig,
  userId: string,
): Promise<{ identities: LinkedIdentitySummary[]; canUnlink: boolean }> {
  const rows = (
    await db.query<OidcIdentityRow>(
      `SELECT id, issuer, subject, email, email_verified, linked_at, last_login_at
         FROM external_identities WHERE user_id=$1 ORDER BY linked_at DESC`,
      [userId],
    )
  ).rows;
  const user = (
    await db.query<{ password_hash: string }>(
      "SELECT password_hash FROM users WHERE id=$1",
      [userId],
    )
  ).rows[0];
  const passkeys = (
    await db.query<{ count: string }>("SELECT count(*)::text AS count FROM webauthn_credentials WHERE user_id=$1", [userId])
  ).rows[0];
  const hasPassword = Boolean(user && user.password_hash.startsWith("scrypt$"));
  // TOTP is a second factor, not a primary sign-in method: a sentinel-only
  // account with TOTP and no passkey/password would be locked out by unlinking.
  const hasOtherMethod = hasPassword || Number(passkeys?.count ?? 0) > 0;
  return {
    identities: rows.map((row) => ({
      id: row.id,
      providerName:
        config.oidc &&
        (config.oidc.issuer === row.issuer ||
          config.oidc.issuer.replace(/\/$/, "") === row.issuer.replace(/\/$/, ""))
          ? config.oidc.providerName
          : hostOf(row.issuer),
      issuer: row.issuer,
      email: row.email,
      linkedAt: new Date(row.linked_at).toISOString(),
      lastLoginAt: row.last_login_at ? new Date(row.last_login_at).toISOString() : null,
    })),
    // Unlinking is unsafe only when it would leave no way back in.
    canUnlink: hasOtherMethod || rows.length > 1,
  };
}

export async function unlinkIdentity(
  db: Db,
  config: RuntimeConfig,
  userId: string,
  identityId: string,
): Promise<{ issuer: string; providerName: string } | null> {
  const identity = (
    await db.query<{ id: string; issuer: string }>("SELECT id, issuer FROM external_identities WHERE id=$1 AND user_id=$2", [
      identityId,
      userId,
    ])
  ).rows[0];
  if (!identity) return null;

  const { identities, canUnlink } = await listLinkedIdentities(db, config, userId);
  // canUnlink is account-wide; recompute for this specific identity so that
  // removing one of several links stays possible.
  if (identities.length <= 1 && !canUnlink) {
    throw new ApiError(409, "OIDC_LAST_AUTH_METHOD", "این تنها روش ورود حساب است؛ ابتدا رمز عبور یا پاسکی تنظیم کنید");
  }

  const deleted = await db.query("DELETE FROM external_identities WHERE id=$1 AND user_id=$2", [identityId, userId]);
  if ((deleted.rowCount ?? 0) !== 1) return null;
  return { issuer: identity.issuer, providerName: config.oidc?.providerName ?? hostOf(identity.issuer) };
}
