import { Client, InvalidCredentialsError } from "ldapts";
import type { PoolClient } from "pg";
import {
  buildLdapUserFilter,
  isEmailLike,
  LDAP_DEFAULT_DISPLAY_NAME_ATTRIBUTE,
  LDAP_DEFAULT_EMAIL_ATTRIBUTE,
  LDAP_DEFAULT_GROUP_ATTRIBUTE,
  LDAP_DEFAULT_UNIQUE_ID_ATTRIBUTE,
  LDAP_DEFAULT_USER_FILTER,
  LdapGroupRoleMapSchema,
  mappedRoleKeysForGroups,
  validateLdapSecurityPolicy,
  type AdminLdapSettings,
  type DirectoryLoginInput,
  type LdapGroupRoleMapping,
  type LdapSettingsInput,
  type LdapTestResult,
} from "@netplus/shared";
import type { RuntimeConfig } from "../../config.js";
import type { Db } from "../../db/index.js";
import { withTransaction } from "../../db/index.js";
import { recordAudit } from "../../lib/audit.js";
import { decryptSecret, encryptSecret, randomToken } from "../../lib/crypto.js";
import { ApiError, badRequest, forbidden, serviceUnavailable, unauthorized } from "../../lib/errors.js";
import { issueSessionForUser, type LoginResult } from "../service.js";
import {
  DirectoryAuthError,
  type DirectoryAdapter,
  type DirectoryAdapterFactory,
  type DirectoryUser,
  type LdapClientFactory,
  type LdapClientLike,
  type LdapEntryLike,
  type LdapProviderRow,
  type LdapRuntimeSettings,
  type LdapTlsOptions,
} from "./types.js";

export const LDAP_PROVIDER_TYPE = "ldap";
/**
 * Password login is impossible for a JIT-provisioned directory account until
 * an administrator deliberately sets a local password.
 */
export const DIRECTORY_NO_PASSWORD_HASH = "!directory-password-not-set";

const TRANSPORT_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "CERT_HAS_EXPIRED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

function transportErrorCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && TRANSPORT_ERROR_CODES.has(code) ? code : null;
}

function isInvalidCredentials(error: unknown): boolean {
  return error instanceof InvalidCredentialsError || (error as { code?: unknown } | null)?.code === 49;
}

function bindError(error: unknown, code: "DIRECTORY_BIND_REJECTED" | "DIRECTORY_USER_BIND_REJECTED"): DirectoryAuthError {
  if (error instanceof DirectoryAuthError) return error;
  if (transportErrorCode(error)) return new DirectoryAuthError("DIRECTORY_UNAVAILABLE", "Directory is unreachable");
  // Never carry the LDAP server text: it can include DNs, policy details or
  // credentials echoed by a misbehaving server.
  return new DirectoryAuthError(code, isInvalidCredentials(error) ? "Directory rejected the bind" : "Directory bind failed");
}

function searchError(error: unknown): DirectoryAuthError {
  if (error instanceof DirectoryAuthError) return error;
  if (transportErrorCode(error)) return new DirectoryAuthError("DIRECTORY_UNAVAILABLE", "Directory is unreachable");
  return new DirectoryAuthError("DIRECTORY_SEARCH_FAILED", "Directory search failed");
}

function tlsError(error: unknown): DirectoryAuthError {
  if (error instanceof DirectoryAuthError) return error;
  return new DirectoryAuthError("DIRECTORY_UNAVAILABLE", "TLS negotiation failed");
}

const defaultClientFactory: LdapClientFactory = (options) =>
  new Client({
    url: options.url,
    timeout: options.timeout,
    connectTimeout: options.connectTimeout,
    tlsOptions: options.tlsOptions,
  }) as unknown as LdapClientLike;

function attributeValues(entry: LdapEntryLike, attribute: string, binaryAsHex = false): string[] {
  const key = Object.keys(entry).find((candidate) => candidate.toLowerCase() === attribute.toLowerCase());
  if (!key) return [];
  const raw = entry[key];
  if (raw === undefined || raw === null) return [];
  const values = Array.isArray(raw) ? raw : [raw];
  const out: string[] = [];
  for (const value of values) {
    if (Buffer.isBuffer(value)) {
      if (binaryAsHex) out.push(value.toString("hex").toLowerCase());
      continue;
    }
    const text = String(value).trim();
    if (text) out.push(text);
  }
  return out;
}

function firstAttribute(entry: LdapEntryLike, attribute: string): string {
  return attributeValues(entry, attribute)[0] ?? "";
}

function normalizeKey(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized.length > 1024 || /[\u0000-\u001f\u007f]/.test(normalized)) {
    throw new DirectoryAuthError("DIRECTORY_ENTRY_INVALID", "Directory entry has no usable identifier");
  }
  return normalized;
}

function usernameFromUser(user: DirectoryUser): string {
  const source = user.username || user.email.split("@")[0] || "user";
  const cleaned = source
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 32);
  return cleaned || "user";
}

function toDirectoryUser(entry: LdapEntryLike, settings: LdapRuntimeSettings): DirectoryUser {
  if (!entry.dn || /[\u0000-\u001f\u007f]/.test(entry.dn)) {
    throw new DirectoryAuthError("DIRECTORY_ENTRY_INVALID", "Directory entry has no DN");
  }
  const uniqueId = attributeValues(entry, settings.uniqueIdAttribute, true)[0] ?? "";
  const emailRaw =
    firstAttribute(entry, settings.emailAttribute) || firstAttribute(entry, "userPrincipalName");
  const email = isEmailLike(emailRaw) ? emailRaw.toLowerCase() : "";
  const sam = firstAttribute(entry, "sAMAccountName");
  const displayName = (
    firstAttribute(entry, settings.displayNameAttribute) ||
    firstAttribute(entry, "cn") ||
    sam ||
    email.split("@")[0] ||
    "کاربر دایرکتوری"
  )
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, 120);
  const groups = [...new Set(attributeValues(entry, settings.groupAttribute))]
    .filter((group) => group.length <= 1024 && !/[\u0000-\u001f\u007f]/.test(group))
    .slice(0, 200);
  return {
    directoryKey: normalizeKey(uniqueId || entry.dn),
    dn: entry.dn.trim(),
    username: (sam || email.split("@")[0] || firstAttribute(entry, "cn") || "user").toLowerCase(),
    email,
    displayName,
    groups,
  };
}

/**
 * LDAP adapter. Each operation opens its own client; the service connection is
 * never reused for the user bind. All errors are converted to stable codes so
 * a directory response cannot reach the browser or the audit log.
 */
export function createLdapDirectoryAdapter(options: {
  settings: LdapRuntimeSettings;
  bindPassword: string;
  clientFactory?: LdapClientFactory;
}): DirectoryAdapter {
  const { settings, bindPassword } = options;
  const factory = options.clientFactory ?? defaultClientFactory;
  const tlsOptions: LdapTlsOptions = { rejectUnauthorized: settings.tlsVerify, minVersion: "TLSv1.2" };
  const clientOptions = {
    url: settings.url,
    timeout: settings.operationTimeoutMs,
    connectTimeout: settings.connectTimeoutMs,
    tlsOptions,
  };

  async function openClient(): Promise<LdapClientLike> {
    const client = factory(clientOptions);
    if (settings.startTls) {
      if (!client.startTLS) {
        await client.unbind().catch(() => undefined);
        throw new DirectoryAuthError("DIRECTORY_SETTINGS_INVALID", "Client does not support StartTLS");
      }
      try {
        await client.startTLS!(tlsOptions);
      } catch (error) {
        await client.unbind().catch(() => undefined);
        throw tlsError(error);
      }
    }
    return client;
  }

  async function withClient<T>(operation: (client: LdapClientLike) => Promise<T>): Promise<T> {
    const client = await openClient();
    try {
      return await operation(client);
    } finally {
      await client.unbind().catch(() => undefined);
    }
  }

  async function serviceBind(client: LdapClientLike): Promise<void> {
    try {
      await client.bind(settings.bindDn, bindPassword);
    } catch (error) {
      throw bindError(error, "DIRECTORY_BIND_REJECTED");
    }
  }

  async function userBind(dn: string, password: string): Promise<void> {
    const client = await openClient();
    try {
      await client.bind(dn, password);
    } catch (error) {
      throw bindError(error, "DIRECTORY_USER_BIND_REJECTED");
    } finally {
      await client.unbind().catch(() => undefined);
    }
  }

  const searchTimeLimitSeconds = Math.max(1, Math.ceil(settings.operationTimeoutMs / 1000));

  return {
    async verifyServiceBind() {
      await withClient(async (client) => {
        await serviceBind(client);
        try {
          await client.search(settings.baseDn, {
            scope: "base",
            filter: "(objectClass=*)",
            attributes: ["1.1"],
            sizeLimit: 1,
            timeLimit: searchTimeLimitSeconds,
            derefAliases: "never",
          });
        } catch (error) {
          throw searchError(error);
        }
      });
    },

    async authenticate(login, password) {
      // Validate the template and escape the login before opening a socket.
      let filter: string;
      try {
        filter = buildLdapUserFilter(settings.userFilter, login);
      } catch {
        throw new DirectoryAuthError("DIRECTORY_SETTINGS_INVALID", "User search filter is invalid");
      }

      return withClient(async (client) => {
        await serviceBind(client);
        let entries: LdapEntryLike[];
        try {
          const result = await client.search(settings.baseDn, {
            scope: "sub",
            filter,
            attributes: [
              settings.uniqueIdAttribute,
              settings.emailAttribute,
              settings.displayNameAttribute,
              settings.groupAttribute,
              "sAMAccountName",
              "cn",
              "userPrincipalName",
            ].filter((value, index, all) => value.length > 0 && all.indexOf(value) === index),
            sizeLimit: 2,
            timeLimit: searchTimeLimitSeconds,
            derefAliases: "never",
            // AD objectGUID is binary; ldapts returns a lossy string unless the
            // attribute is requested explicitly as a Buffer.
            ...(settings.uniqueIdAttribute.toLowerCase() === "objectguid"
              ? { explicitBufferAttributes: [settings.uniqueIdAttribute] }
              : {}),
          });
          entries = result.searchEntries;
        } catch (error) {
          throw searchError(error);
        }

        if (entries.length === 0) return null;
        if (entries.length > 1) {
          throw new DirectoryAuthError("DIRECTORY_USER_AMBIGUOUS", "Directory search is not unique");
        }
        const entry = entries[0]!;
        await userBind(entry.dn, password);
        return toDirectoryUser(entry, settings);
      });
    },
  };
}

const defaultAdapterFactory: DirectoryAdapterFactory = (settings, bindPassword) =>
  createLdapDirectoryAdapter({ settings, bindPassword });

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

const PROVIDER_COLUMNS = `id, org_id, provider_type, name, enabled, url, base_dn, bind_dn,
  bind_password_encrypted, user_filter, group_attribute, unique_id_attribute,
  email_attribute, display_name_attribute, group_role_map, jit_provisioning,
  start_tls, tls_verify, connect_timeout_ms, operation_timeout_ms, last_test_at,
  last_test_ok, last_error_code, created_at, updated_at`;

export async function resolveDirectoryOrgId(db: Db): Promise<string | null> {
  const row = (await db.query<{ id: string }>("SELECT id FROM organizations ORDER BY created_at LIMIT 1")).rows[0];
  return row?.id ?? null;
}

export async function loadLdapProvider(db: Db, orgId: string): Promise<LdapProviderRow | null> {
  const row = (
    await db.query<LdapProviderRow>(
      `SELECT ${PROVIDER_COLUMNS} FROM directory_providers WHERE org_id=$1 AND provider_type=$2 LIMIT 1`,
      [orgId, LDAP_PROVIDER_TYPE],
    )
  ).rows[0];
  return row ?? null;
}

function parseGroupRoleMap(value: unknown): LdapGroupRoleMapping[] {
  const parsed = LdapGroupRoleMapSchema.safeParse(value);
  if (!parsed.success) {
    throw new DirectoryAuthError("DIRECTORY_SETTINGS_INVALID", "Directory group mapping is invalid");
  }
  return parsed.data;
}

export function providerRuntimeSettings(row: LdapProviderRow): LdapRuntimeSettings {
  return {
    id: row.id,
    orgId: row.org_id,
    name: row.name,
    enabled: row.enabled,
    url: row.url,
    baseDn: row.base_dn,
    bindDn: row.bind_dn,
    userFilter: row.user_filter,
    groupAttribute: row.group_attribute,
    uniqueIdAttribute: row.unique_id_attribute,
    emailAttribute: row.email_attribute,
    displayNameAttribute: row.display_name_attribute,
    groupRoleMap: parseGroupRoleMap(row.group_role_map),
    jitProvisioning: row.jit_provisioning,
    startTls: row.start_tls,
    tlsVerify: row.tls_verify,
    connectTimeoutMs: row.connect_timeout_ms,
    operationTimeoutMs: row.operation_timeout_ms,
  };
}

function toPolicyInput(settings: LdapRuntimeSettings): LdapSettingsInput {
  return {
    name: settings.name,
    enabled: settings.enabled,
    url: settings.url,
    baseDn: settings.baseDn,
    bindDn: settings.bindDn,
    userFilter: settings.userFilter,
    groupAttribute: settings.groupAttribute,
    uniqueIdAttribute: settings.uniqueIdAttribute,
    emailAttribute: settings.emailAttribute,
    displayNameAttribute: settings.displayNameAttribute,
    groupRoleMap: settings.groupRoleMap,
    jitProvisioning: settings.jitProvisioning,
    startTls: settings.startTls,
    tlsVerify: settings.tlsVerify,
    connectTimeoutMs: settings.connectTimeoutMs,
    operationTimeoutMs: settings.operationTimeoutMs,
  };
}

function assertRuntimePolicy(settings: LdapRuntimeSettings, config: RuntimeConfig): void {
  const policy = validateLdapSecurityPolicy(toPolicyInput(settings), { production: config.isProduction });
  if (!policy.ok) throw new DirectoryAuthError("DIRECTORY_SETTINGS_INVALID", policy.message);
}

export function toAdminLdapSettings(row: LdapProviderRow | null): AdminLdapSettings {
  if (!row) {
    return {
      configured: false,
      name: "LDAP / Active Directory",
      enabled: false,
      url: "",
      baseDn: "",
      bindDn: "",
      hasBindPassword: false,
      userFilter: LDAP_DEFAULT_USER_FILTER,
      groupAttribute: LDAP_DEFAULT_GROUP_ATTRIBUTE,
      uniqueIdAttribute: LDAP_DEFAULT_UNIQUE_ID_ATTRIBUTE,
      emailAttribute: LDAP_DEFAULT_EMAIL_ATTRIBUTE,
      displayNameAttribute: LDAP_DEFAULT_DISPLAY_NAME_ATTRIBUTE,
      groupRoleMap: [],
      jitProvisioning: false,
      startTls: false,
      tlsVerify: true,
      connectTimeoutMs: 5000,
      operationTimeoutMs: 10000,
      lastTestAt: null,
      lastTestOk: null,
      lastErrorCode: null,
      updatedAt: null,
    };
  }
  const mappings = LdapGroupRoleMapSchema.safeParse(row.group_role_map);
  return {
    configured: true,
    name: row.name,
    enabled: row.enabled,
    url: row.url,
    baseDn: row.base_dn,
    bindDn: row.bind_dn,
    hasBindPassword: Boolean(row.bind_password_encrypted),
    userFilter: row.user_filter,
    groupAttribute: row.group_attribute,
    uniqueIdAttribute: row.unique_id_attribute,
    emailAttribute: row.email_attribute,
    displayNameAttribute: row.display_name_attribute,
    groupRoleMap: mappings.success ? mappings.data : [],
    jitProvisioning: row.jit_provisioning,
    startTls: row.start_tls,
    tlsVerify: row.tls_verify,
    connectTimeoutMs: row.connect_timeout_ms,
    operationTimeoutMs: row.operation_timeout_ms,
    lastTestAt: row.last_test_at ? new Date(row.last_test_at).toISOString() : null,
    lastTestOk: row.last_test_ok,
    lastErrorCode: row.last_error_code,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

async function resolveRoleIds(db: Db, orgId: string, roleKeys: readonly string[]): Promise<string[]> {
  const unique = [...new Set(roleKeys.map((key) => key.toLowerCase()))];
  if (unique.length === 0) return [];
  const rows = (
    await db.query<{ id: string; key: string }>(
      "SELECT id, key FROM roles WHERE org_id=$1 AND lower(key) = ANY($2::text[])",
      [orgId, unique],
    )
  ).rows;
  const byKey = new Map(rows.map((row) => [row.key.toLowerCase(), row.id]));
  const missing = unique.filter((key) => !byKey.has(key));
  if (missing.length > 0) {
    throw new ApiError(
      503,
      "DIRECTORY_ROLE_MAPPING_INVALID",
      "نقش نگاشت‌شده در سازمان وجود ندارد؛ مدیر باید نگاشت گروه به نقش را اصلاح کند",
      { missing },
    );
  }
  return unique.map((key) => byKey.get(key)!);
}

/**
 * Stores the provider row. The bind password is encrypted with the same
 * AES-256-GCM key used for MFA secrets. `null` means "keep the stored value";
 * it is never returned by any API.
 */
export async function saveLdapSettings(
  db: Db,
  config: RuntimeConfig,
  orgId: string,
  input: LdapSettingsInput,
  actor?: { roleKeys: readonly string[]; permissions: readonly string[] },
): Promise<LdapProviderRow> {
  const policy = validateLdapSecurityPolicy(input, { production: config.isProduction });
  if (!policy.ok) throw badRequest(policy.message, { code: policy.code });

  const existing = await loadLdapProvider(db, orgId);
  if (input.enabled && !input.bindPassword && !existing?.bind_password_encrypted) {
    throw badRequest("برای فعال‌سازی ورود دایرکتوری، رمز اتصال حساب سرویس لازم است", {
      code: "LDAP_BIND_PASSWORD_MISSING",
    });
  }

  const roleKeys = [...new Set(input.groupRoleMap.map((mapping) => mapping.role.toLowerCase()))];
  if (roleKeys.length > 0) {
    const roles = (
      await db.query<{ key: string; permissions: string[] }>(
        "SELECT key, permissions FROM roles WHERE org_id=$1 AND lower(key) = ANY($2::text[])",
        [orgId, roleKeys],
      )
    ).rows;
    const found = new Set(roles.map((role) => role.key.toLowerCase()));
    const missing = roleKeys.filter((key) => !found.has(key));
    if (missing.length > 0) {
      throw badRequest("نگاشت گروه به نقشی اشاره می‌کند که در این سازمان وجود ندارد", {
        code: "LDAP_ROLE_MAPPING_INVALID",
        missing,
      });
    }
    // A delegated settings administrator must not be able to map a directory
    // group to a role that holds permissions they do not have themselves.
    // super_admin is the explicit break-glass role and may do so.
    if (actor && !actor.roleKeys.includes("super_admin")) {
      const actorPermissions = new Set(actor.permissions);
      const escalating = roles.filter((role) =>
        (role.permissions ?? []).some((permission) => !actorPermissions.has(permission)),
      );
      if (escalating.length > 0) {
        throw forbidden(
          "نمی‌توانید گروهی را به نقشی با مجوزهای بیشتر از خودتان نگاشت کنید",
          "ROLE_ESCALATION_DENIED",
        );
      }
    }
  }

  const encryptedPassword = input.bindPassword
    ? encryptSecret(input.bindPassword, config.SESSION_SECRET)
    : null;

  const row = (
    await db.query<LdapProviderRow>(
      `INSERT INTO directory_providers
         (org_id, provider_type, name, enabled, url, base_dn, bind_dn,
          bind_password_encrypted, user_filter, group_attribute, unique_id_attribute,
          email_attribute, display_name_attribute, group_role_map, jit_provisioning,
          start_tls, tls_verify, connect_timeout_ms, operation_timeout_ms)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19)
       ON CONFLICT (org_id, provider_type) DO UPDATE SET
         name=EXCLUDED.name,
         enabled=EXCLUDED.enabled,
         url=EXCLUDED.url,
         base_dn=EXCLUDED.base_dn,
         bind_dn=EXCLUDED.bind_dn,
         bind_password_encrypted=COALESCE(EXCLUDED.bind_password_encrypted, directory_providers.bind_password_encrypted),
         user_filter=EXCLUDED.user_filter,
         group_attribute=EXCLUDED.group_attribute,
         unique_id_attribute=EXCLUDED.unique_id_attribute,
         email_attribute=EXCLUDED.email_attribute,
         display_name_attribute=EXCLUDED.display_name_attribute,
         group_role_map=EXCLUDED.group_role_map,
         jit_provisioning=EXCLUDED.jit_provisioning,
         start_tls=EXCLUDED.start_tls,
         tls_verify=EXCLUDED.tls_verify,
         connect_timeout_ms=EXCLUDED.connect_timeout_ms,
         operation_timeout_ms=EXCLUDED.operation_timeout_ms,
         last_test_at=NULL,
         last_test_ok=NULL,
         last_error_code=NULL,
         updated_at=now()
       RETURNING ${PROVIDER_COLUMNS}`,
      [
        orgId,
        LDAP_PROVIDER_TYPE,
        input.name,
        input.enabled,
        input.url,
        input.baseDn,
        input.bindDn,
        encryptedPassword,
        input.userFilter,
        input.groupAttribute,
        input.uniqueIdAttribute,
        input.emailAttribute,
        input.displayNameAttribute,
        JSON.stringify(input.groupRoleMap),
        input.jitProvisioning,
        input.startTls,
        input.tlsVerify,
        input.connectTimeoutMs,
        input.operationTimeoutMs,
      ],
    )
  ).rows[0];
  if (!row) throw new Error("directory provider upsert returned no row");
  return row;
}

/**
 * Binds with the stored service account and reads the base entry. Returns a
 * stable code only; the LDAP error text is never returned or persisted.
 */
export async function testLdapConnection(
  db: Db,
  config: RuntimeConfig,
  provider: LdapProviderRow,
  adapterFactory: DirectoryAdapterFactory = defaultAdapterFactory,
): Promise<LdapTestResult> {
  if (!provider.bind_password_encrypted) {
    throw badRequest("رمز اتصال حساب سرویس ذخیره نشده است", { code: "LDAP_BIND_PASSWORD_MISSING" });
  }
  const storedBindPassword = provider.bind_password_encrypted;
  const started = Date.now();
  let ok = false;
  let code = "DIRECTORY_UNAVAILABLE";
  try {
    const settings = providerRuntimeSettings(provider);
    const policy = validateLdapSecurityPolicy(toPolicyInput(settings), { production: config.isProduction });
    if (!policy.ok) {
      code = policy.code;
    } else {
      let password: string | null = null;
      try {
        password = decryptSecret(storedBindPassword, config.SESSION_SECRET);
      } catch {
        code = "DIRECTORY_SECRET_UNREADABLE";
      }
      if (password !== null) {
        const adapter = adapterFactory(settings, password);
        await adapter.verifyServiceBind();
        ok = true;
        code = "OK";
      }
    }
  } catch (error) {
    code = error instanceof DirectoryAuthError ? error.code : "DIRECTORY_UNAVAILABLE";
  }
  const elapsedMs = Math.max(0, Math.min(60_000, Date.now() - started));
  await db.query(
    "UPDATE directory_providers SET last_test_at=now(), last_test_ok=$2, last_error_code=$3 WHERE id=$1",
    [provider.id, ok, ok ? null : code],
  );
  return { ok, code, elapsedMs, testedAt: new Date().toISOString() };
}

// ---------------------------------------------------------------------------
// Login flow
// ---------------------------------------------------------------------------

interface DirectoryIdentityRow {
  user_id: string;
  status: string;
  totp_enabled: boolean;
  locked_until: Date | null;
}

interface UserAuthStateRow {
  id: string;
  status: string;
  totp_enabled: boolean;
  locked_until: Date | null;
}

export type DirectoryAccessDecision =
  | "ACCOUNT_DISABLED"
  | "ACCOUNT_LOCKED"
  | "DIRECTORY_MFA_REQUIRED"
  | null;

/**
 * Pure local-account gate. Directory authentication never bypasses a local
 * suspension, lockout or TOTP requirement. Exported for unit tests; the route
 * uses the same function immediately before session issuance.
 */
export function directoryUserAccessDecision(
  user: { status: string; totp_enabled: boolean; locked_until: Date | null },
  now = Date.now(),
): DirectoryAccessDecision {
  if (user.status !== "active") return "ACCOUNT_DISABLED";
  if (user.locked_until && new Date(user.locked_until).getTime() > now) return "ACCOUNT_LOCKED";
  if (user.totp_enabled) return "DIRECTORY_MFA_REQUIRED";
  return null;
}

export interface DirectoryLoginMeta {
  ip: string;
  userAgent: string;
}

export interface DirectoryLoginOptions {
  adapterFactory?: DirectoryAdapterFactory;
}

async function auditDirectoryFailure(
  db: Db,
  orgId: string,
  reason: string,
  meta: DirectoryLoginMeta,
  actorLabel: string,
): Promise<void> {
  await recordAudit(db, {
    orgId,
    category: "security",
    severity: "warning",
    actorType: "anonymous",
    actorLabel: actorLabel.slice(0, 320),
    action: "auth.directory_login_failed",
    ip: meta.ip,
    userAgent: meta.userAgent,
    detail: { reason },
  }).catch(() => undefined);
}

async function failLogin(
  db: Db,
  orgId: string,
  reason: string,
  meta: DirectoryLoginMeta,
  identifier: string,
  error: ApiError,
): Promise<never> {
  await auditDirectoryFailure(db, orgId, reason, meta, identifier);
  throw error;
}

async function loadUserAuthState(db: Db, orgId: string, userId: string): Promise<UserAuthStateRow | null> {
  return (
    await db.query<UserAuthStateRow>(
      "SELECT id, status, totp_enabled, locked_until FROM users WHERE id=$1 AND org_id=$2",
      [userId, orgId],
    )
  ).rows[0] ?? null;
}

/**
 * Re-checks the local account immediately before session issuance (and again
 * after provisioning) so a race with TOTP enablement or suspension cannot
 * produce a full session. Directory credentials never bypass local MFA.
 */
async function assertDirectoryUserAllowed(
  db: Db,
  orgId: string,
  userId: string,
  meta: DirectoryLoginMeta,
  identifier: string,
): Promise<void> {
  const user = await loadUserAuthState(db, orgId, userId);
  if (!user) {
    return failLogin(
      db,
      orgId,
      "account_disabled",
      meta,
      identifier,
      unauthorized("این حساب غیرفعال است", "ACCOUNT_DISABLED"),
    );
  }
  const decision = directoryUserAccessDecision(user);
  if (decision === "ACCOUNT_DISABLED") {
    return failLogin(
      db,
      orgId,
      "account_disabled",
      meta,
      identifier,
      unauthorized("این حساب غیرفعال است", "ACCOUNT_DISABLED"),
    );
  }
  if (decision === "ACCOUNT_LOCKED") {
    return failLogin(
      db,
      orgId,
      "account_locked",
      meta,
      identifier,
      unauthorized("حساب موقتاً قفل شده است. بعداً دوباره تلاش کنید", "ACCOUNT_LOCKED"),
    );
  }
  if (decision === "DIRECTORY_MFA_REQUIRED") {
    return failLogin(
      db,
      orgId,
      "mfa_step_up_unsupported",
      meta,
      identifier,
      forbidden(
        "برای این حساب ورود دومرحله‌ای فعال است و ورود دایرکتوری هنوز از مرحله‌ی دوم پشتیبانی نمی‌کند؛ با مدیر سامانه تماس بگیرید",
        "DIRECTORY_MFA_REQUIRED",
      ),
    );
  }
}

async function reconcileDirectoryRoles(db: Db, userId: string, roleIds: readonly string[]): Promise<void> {
  await withTransaction(db, async (client) => {
    await client.query("DELETE FROM user_roles WHERE user_id=$1", [userId]);
    for (const roleId of roleIds) {
      await client.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [
        userId,
        roleId,
      ]);
    }
  });
}

async function resolveLoginRoles(
  db: Db,
  orgId: string,
  roleKeys: readonly string[],
  meta: DirectoryLoginMeta,
  identifier: string,
): Promise<string[]> {
  try {
    return await resolveRoleIds(db, orgId, roleKeys);
  } catch (error) {
    if (error instanceof ApiError) return failLogin(db, orgId, error.code.toLowerCase(), meta, identifier, error);
    throw error;
  }
}

async function chooseUsername(client: PoolClient, orgId: string, base: string): Promise<string> {
  const normalized = (base || "directory").slice(0, 32);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? normalized : `${normalized}-${attempt + 1}`;
    const exists = await client.query("SELECT 1 FROM users WHERE org_id=$1 AND lower(username)=lower($2)", [
      orgId,
      candidate,
    ]);
    if (!exists.rows[0]) return candidate;
  }
  return `${normalized}-${randomToken(4).toLowerCase()}`;
}

async function provisionDirectoryUser(input: {
  db: Db;
  orgId: string;
  provider: LdapProviderRow;
  directoryUser: DirectoryUser;
  roleIds: readonly string[];
  meta: DirectoryLoginMeta;
}): Promise<{ userId: string; provisioned: boolean }> {
  const { db, orgId, provider, directoryUser, roleIds, meta } = input;
  return withTransaction(db, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `directory:${provider.id}:${directoryUser.directoryKey}`,
    ]);
    const raced = (
      await client.query<{ user_id: string }>(
        "SELECT user_id FROM directory_identities WHERE provider_id=$1 AND directory_key=$2",
        [provider.id, directoryUser.directoryKey],
      )
    ).rows[0];
    if (raced) return { userId: raced.user_id, provisioned: false };

    if (directoryUser.email) {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `directory-email:${orgId}:${directoryUser.email}`,
      ]);
      const conflict = (
        await client.query<{ id: string }>(
          "SELECT id FROM users WHERE org_id=$1 AND lower(email)=lower($2) LIMIT 1",
          [orgId, directoryUser.email],
        )
      ).rows[0];
      if (conflict) {
        throw new ApiError(
          403,
          "DIRECTORY_ACCOUNT_NOT_LINKED",
          "حساب محلی با این ایمیل وجود دارد اما به دایرکتوری متصل نشده است؛ با مدیر سامانه تماس بگیرید",
        );
      }
    }

    const username = await chooseUsername(client, orgId, usernameFromUser(directoryUser));
    const inserted = (
      await client.query<{ id: string }>(
        `INSERT INTO users (org_id, email, username, display_name, password_hash, status, must_change_password)
         VALUES ($1,$2,$3,$4,$5,'active',false)
         RETURNING id`,
        [
          orgId,
          directoryUser.email,
          username,
          directoryUser.displayName,
          DIRECTORY_NO_PASSWORD_HASH,
        ],
      )
    ).rows[0]!;
    const userId = inserted.id;
    for (const roleId of roleIds) {
      await client.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [
        userId,
        roleId,
      ]);
    }
    await client.query("INSERT INTO user_preferences (user_id, locale) VALUES ($1,'fa') ON CONFLICT DO NOTHING", [
      userId,
    ]);
    await client.query(
      `INSERT INTO directory_identities
         (org_id, provider_id, user_id, directory_key, directory_dn, username, email)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        orgId,
        provider.id,
        userId,
        directoryUser.directoryKey,
        directoryUser.dn.slice(0, 1024),
        username,
        directoryUser.email.slice(0, 320),
      ],
    );
    await recordAudit(client as unknown as Db, {
      orgId,
      category: "security",
      severity: "warning",
      actorType: "system",
      actorId: userId,
      actorLabel: directoryUser.email || directoryUser.username,
      action: "auth.directory_account_provisioned",
      ip: meta.ip,
      userAgent: meta.userAgent,
      detail: { provider: provider.name, mappedRoles: roleIds.length },
    });
    return { userId, provisioned: true };
  });
}

/**
 * Completes an LDAP login after the user bind. Fails closed on every
 * configuration, mapping or account-state error; the caller only receives a
 * session for an active, non-MFA local account.
 */
export async function authenticateDirectoryLogin(
  db: Db,
  config: RuntimeConfig,
  input: DirectoryLoginInput,
  meta: DirectoryLoginMeta,
  options: DirectoryLoginOptions = {},
): Promise<{ result: LoginResult; provisioned: boolean }> {
  const orgId = await resolveDirectoryOrgId(db);
  if (!orgId) {
    throw serviceUnavailable("ورود دایرکتوری پیکربندی نشده است", "DIRECTORY_NOT_CONFIGURED");
  }
  const provider = await loadLdapProvider(db, orgId);
  if (!provider || !provider.enabled || !provider.bind_password_encrypted) {
    return failLogin(
      db,
      orgId,
      "not_configured",
      meta,
      input.identifier,
      serviceUnavailable("ورود دایرکتوری در دسترس نیست", "DIRECTORY_NOT_CONFIGURED"),
    );
  }
  const storedBindPassword = provider.bind_password_encrypted;

  let settings: LdapRuntimeSettings;
  let bindPassword: string;
  try {
    settings = providerRuntimeSettings(provider);
    assertRuntimePolicy(settings, config);
    bindPassword = decryptSecret(storedBindPassword, config.SESSION_SECRET);
  } catch {
    return failLogin(
      db,
      orgId,
      "settings_or_secret_invalid",
      meta,
      input.identifier,
      serviceUnavailable(
        "پیکربندی یا رمز ذخیره‌شده‌ی دایرکتوری قابل استفاده نیست؛ مدیر باید آن را اصلاح کند",
        "DIRECTORY_UNAVAILABLE",
      ),
    );
  }

  const adapter = (options.adapterFactory ?? defaultAdapterFactory)(settings, bindPassword);
  let directoryUser: DirectoryUser | null;
  try {
    directoryUser = await adapter.authenticate(input.identifier, input.password);
  } catch (error) {
    const code = error instanceof DirectoryAuthError ? error.code : "DIRECTORY_UNAVAILABLE";
    if (code === "DIRECTORY_USER_BIND_REJECTED" || code === "DIRECTORY_USER_AMBIGUOUS") {
      return failLogin(
        db,
        orgId,
        code.toLowerCase(),
        meta,
        input.identifier,
        unauthorized("نام کاربری یا رمز عبور نادرست است", "INVALID_CREDENTIALS"),
      );
    }
    return failLogin(
      db,
      orgId,
      code.toLowerCase(),
      meta,
      input.identifier,
      serviceUnavailable("سرویس دایرکتوری در دسترس نیست", "DIRECTORY_UNAVAILABLE"),
    );
  }
  if (!directoryUser) {
    return failLogin(
      db,
      orgId,
      "user_not_found",
      meta,
      input.identifier,
      unauthorized("نام کاربری یا رمز عبور نادرست است", "INVALID_CREDENTIALS"),
    );
  }

  const identity = (
    await db.query<DirectoryIdentityRow>(
      `SELECT di.user_id, u.status, u.totp_enabled, u.locked_until
         FROM directory_identities di
         JOIN users u ON u.id = di.user_id
        WHERE di.org_id=$1 AND di.provider_id=$2 AND di.directory_key=$3
        LIMIT 1`,
      [orgId, provider.id, directoryUser.directoryKey],
    )
  ).rows[0];

  const roleKeys = mappedRoleKeysForGroups(directoryUser.groups, settings.groupRoleMap);

  let userId: string;
  let provisioned = false;
  if (identity) {
    await assertDirectoryUserAllowed(db, orgId, identity.user_id, meta, input.identifier);
    userId = identity.user_id;
    const roleIds = await resolveLoginRoles(db, orgId, roleKeys, meta, input.identifier);
    await reconcileDirectoryRoles(db, userId, roleIds);
  } else {
    if (directoryUser.email) {
      const conflict = (
        await db.query<{ id: string }>(
          "SELECT id FROM users WHERE org_id=$1 AND lower(email)=lower($2) LIMIT 1",
          [orgId, directoryUser.email],
        )
      ).rows[0];
      if (conflict) {
        return failLogin(
          db,
          orgId,
          "account_not_linked",
          meta,
          input.identifier,
          forbidden(
            "حساب محلی با این ایمیل وجود دارد اما به دایرکتوری متصل نشده است؛ با مدیر سامانه تماس بگیرید",
            "DIRECTORY_ACCOUNT_NOT_LINKED",
          ),
        );
      }
    }
    if (!settings.jitProvisioning) {
      return failLogin(
        db,
        orgId,
        "provisioning_disabled",
        meta,
        input.identifier,
        forbidden(
          "حساب محلی برای این هویت وجود ندارد و ایجاد خودکار حساب غیرفعال است؛ با مدیر سامانه تماس بگیرید",
          "DIRECTORY_PROVISIONING_DISABLED",
        ),
      );
    }
    if (!directoryUser.email || !isEmailLike(directoryUser.email)) {
      return failLogin(
        db,
        orgId,
        "email_required",
        meta,
        input.identifier,
        forbidden(
          "برای ایجاد خودکار حساب، ایمیل معتبر از دایرکتوری لازم است",
          "DIRECTORY_EMAIL_REQUIRED",
        ),
      );
    }
    let outcome: { userId: string; provisioned: boolean };
    const roleIds = await resolveLoginRoles(db, orgId, roleKeys, meta, input.identifier);
    try {
      outcome = await provisionDirectoryUser({
        db,
        orgId,
        provider,
        directoryUser,
        roleIds,
        meta,
      });
    } catch (error) {
      if (error instanceof ApiError) {
        return failLogin(db, orgId, error.code.toLowerCase(), meta, input.identifier, error);
      }
      throw error;
    }
    userId = outcome.userId;
    provisioned = outcome.provisioned;
    if (!outcome.provisioned) {
      await assertDirectoryUserAllowed(db, orgId, userId, meta, input.identifier);
      await reconcileDirectoryRoles(db, userId, roleIds);
    }
  }

  // Final check closes the window between the first state read and session
  // issuance (e.g. an admin enables TOTP or suspends the account concurrently).
  await assertDirectoryUserAllowed(db, orgId, userId, meta, input.identifier);

  await db.query(
    `UPDATE directory_identities
        SET last_login_at=now(), directory_dn=$3, username=$4, email=$5
      WHERE provider_id=$1 AND directory_key=$2`,
    [
      provider.id,
      directoryUser.directoryKey,
      directoryUser.dn.slice(0, 1024),
      directoryUser.username.slice(0, 64),
      directoryUser.email.slice(0, 320),
    ],
  );
  await db.query(
    "UPDATE users SET failed_login_count=0, locked_until=NULL, last_login_at=now() WHERE id=$1",
    [userId],
  );

  const result = await issueSessionForUser(db, config, userId, meta, "directory");

  await recordAudit(db, {
    orgId,
    category: "security",
    actorType: "user",
    actorId: userId,
    actorLabel: directoryUser.email || directoryUser.username,
    action: "auth.directory_login",
    ip: meta.ip,
    userAgent: meta.userAgent,
    detail: {
      provider: provider.name,
      provisioned,
      mappedRoles: roleKeys.length,
      // Deliberately no DN, group values, password, filter or LDAP error.
    },
  });

  return { result, provisioned };
}
