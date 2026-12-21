import { z } from "zod";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import { resolveRdpGatewayConfig, type RdpGatewayConfig } from "./transport/rdp-gateway/config.js";
import { parseTrustedProxyList, type ParsedCidr } from "./lib/ip.js";

// The monorepo scripts execute with cwd=apps/api, while operators usually keep
// .env at the repository root. Load the first existing file without overriding
// variables that were explicitly exported by the process supervisor.
const envCandidates = [
  process.env.DOTENV_CONFIG_PATH,
  resolve(process.cwd(), ".env"),
  resolve(process.cwd(), "../../.env"),
].filter((v): v is string => Boolean(v));
for (const candidate of envCandidates) {
  if (existsSync(candidate)) {
    loadDotenv({ path: candidate, override: false, quiet: true });
    break;
  }
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().default("127.0.0.1"),
  PUBLIC_ORIGIN: z.string().default("http://localhost:5173"),
  DATABASE_URL: z.string().default("postgres://postgres@localhost:5432/netplus"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  SESSION_SECRET: z.string().min(32).default("netplus-development-secret-change-me"),
  LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10000).default(10),
  // Windows credential validation endpoint; disabled unless the operator opts in.
  WINDOWS_AUTH_ENABLED: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  CONTROL_KEY_DIR: z.string().default(".data/keys"),
  TRUST_PROXY: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  // X-Forwarded-For is honoured by the network access policy only when the TCP
  // peer is in this list. TRUST_PROXY alone does not make an arbitrary header
  // trusted for security decisions.
  TRUSTED_PROXIES: z.string().default(""),
  // Safe local-console bootstrap: loopback bypasses network policies unless an
  // operator explicitly disables it. A save that would lock out the current
  // administrator still requires confirmLockout.
  ACCESS_CONTROL_LOOPBACK_BYPASS: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  ACCESS_CONTROL_CACHE_SECONDS: z.coerce.number().int().min(0).max(300).default(5),
  // Optional local, licensed MaxMind MMDB. No download and no bundled data;
  // the resolver reports unavailable until the operator supplies a real file.
  GEOIP_MMDB_PATH: z.string().trim().max(4096).optional(),
  SEED_ADMIN_EMAIL: z.string().email().default("admin@netplus.local"),
  SEED_ADMIN_PASSWORD: z.string().default(""),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  METRICS_TOKEN: z.string().min(16).max(200).optional(),
  RECORDING_DIR: z.string().default(".data/recordings"),
  RECORDING_MAX_MB: z.coerce.number().int().min(64).max(1_000_000).default(2048),
  RECORDING_FPS: z.coerce.number().int().min(1).max(30).default(2),
  // Session file transfer spool. Bytes are held only while a transfer is
  // pending; PostgreSQL stores metadata/audit, never file content.
  FILE_TRANSFER_DIR: z.string().default(".data/file-transfers"),
  FILE_TRANSFER_MAX_MB: z.coerce.number().int().min(1).max(10240).default(256),
  FILE_TRANSFER_SESSION_QUOTA_MB: z.coerce.number().int().min(1).max(102400).default(1024),
  FILE_TRANSFER_RETENTION_MINUTES: z.coerce.number().int().min(5).max(10080).default(60),
  // Optional malware/DLP scanner. Empty command disables the hook; when set,
  // the file is appended as one argument and a non-zero/timeout/missing binary
  // rejects the transfer. Args are a JSON string array (for example
  // ["--no-summary"] for clamdscan); no shell is used.
  FILE_TRANSFER_SCAN_COMMAND: z.string().trim().max(1024).default(""),
  FILE_TRANSFER_SCAN_ARGS: z.string().default("[]"),
  FILE_TRANSFER_SCAN_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(600).default(60),
  // Persistent org-scoped shared folders. Bytes live in a server-side blob
  // store, not on a host drive; per-file, per-folder and per-org limits are
  // enforced transactionally at upload start and completion.
  SHARED_DIR: z.string().default(".data/shared"),
  SHARED_FILE_MAX_MB: z.coerce.number().int().min(1).max(10240).default(64),
  SHARED_FOLDER_QUOTA_MB: z.coerce.number().int().min(1).max(1_048_576).default(2048),
  SHARED_ORG_QUOTA_MB: z.coerce.number().int().min(1).max(4_194_304).default(20_480),
  SHARED_TRASH_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  // WebAuthn relying party. WEBAUTHN_ORIGIN is a comma-separated allow-list of
  // page origins; it defaults to PUBLIC_ORIGIN. The RP ID must be a registrable
  // domain suffix of every listed origin. Browsers need a domain (localhost is
  // allowed); a bare IP origin works only in synthetic test harnesses.
  WEBAUTHN_RP_ID: z.string().trim().min(1).max(253).optional(),
  WEBAUTHN_RP_NAME: z.string().trim().min(1).max(100).default("NetPlus"),
  WEBAUTHN_ORIGIN: z.string().optional(),
  WEBAUTHN_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(30).max(600).default(120),
  // Generic OpenID Connect SSO (Authorization Code + PKCE). Issuer, client id
  // and redirect URI must be supplied together; a partial configuration aborts
  // startup rather than silently disabling or half-enabling federation.
  OIDC_ISSUER: z.string().trim().max(2048).optional(),
  OIDC_CLIENT_ID: z.string().trim().min(1).max(255).optional(),
  // Optional: omitted means a public client that authenticates with PKCE only.
  OIDC_CLIENT_SECRET: z.string().min(1).max(4096).optional(),
  OIDC_REDIRECT_URI: z.string().trim().max(2048).optional(),
  OIDC_SCOPES: z.string().trim().max(1000).default("openid email profile"),
  OIDC_AUTO_PROVISION: z.enum(["true", "false"]).default("false"),
  OIDC_AUTO_LINK_BY_VERIFIED_EMAIL: z.enum(["true", "false"]).default("false"),
  OIDC_DEFAULT_ROLE: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i, "OIDC_DEFAULT_ROLE must be a role key")
    .default("user"),
  OIDC_PROVIDER_NAME: z.string().trim().min(1).max(80).default("SSO"),
  OIDC_TRANSACTION_TTL_SECONDS: z.coerce.number().int().min(60).max(1800).default(600),
  // Isolation is fail-closed in production: a host must report measured
  // restricted isolation and a verified per-session file boundary. Tests and
  // local development default off so the synthetic fake agent keeps working.
  REQUIRE_APP_ISOLATION: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  ISOLATION_PROFILE: z.enum(["off", "restricted", "restricted-desktop"]).default("restricted"),
  ISOLATION_REQUIRE_FILE_BOUNDARY: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  // RDP product gateway. Enabled by default; disable only as an emergency
  // installation kill-switch. Virtual channels stay off until the application
  // policy allows them. RDP_ALLOWED_TARGETS is no longer required: launches are
  // bound to server-created application launch records.
  RDP_GATEWAY_ENABLED: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
  RDP_GATEWAY_ID: z.string().trim().min(1).max(64).default("netplus"),
  GUACD_HOST: z.string().trim().min(1).max(253).default("127.0.0.1"),
  GUACD_PORT: z.coerce.number().int().min(1).max(65535).default(4822),
  RDP_GATEWAY_TICKET_TTL_SECONDS: z.coerce.number().int().min(5).max(60).default(30),
  RDP_GATEWAY_MAX_SESSIONS: z.coerce.number().int().min(1).max(1000).default(20),
  RDP_GATEWAY_IDLE_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  RDP_GATEWAY_MAX_SECONDS: z.coerce.number().int().min(60).max(172800).default(28800),
  RDP_ALLOWED_TARGETS: z.string().default(""),
  RDP_PRINTING_ENABLED: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  RDP_PRINTING_LICENSE_ACKNOWLEDGED: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  RDP_AUDIO_ENABLED: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  RDP_MICROPHONE_ENABLED: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  RDP_DRIVE_ENABLED: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  RDP_DRIVE_ROOT: z.string().default(""),
  RDP_ALLOW_LEGACY_SECURITY: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  RDP_ALLOW_TOFU_CERTIFICATES: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  RDP_TIMEZONE: z.string().default(""),
  RDP_MAX_INSTRUCTION_BYTES: z.coerce.number().int().min(1024).max(10 * 1024 * 1024).default(1_048_576),
});

export type AppConfig = z.infer<typeof EnvSchema> & {
  isProduction: boolean;
  isTest: boolean;
  sessionTtlMs: number;
  keyDir: string;
  secureCookies: boolean;
  recordingDir: string;
  recordingMaxMb: number;
  recordingFps: number;
  fileTransferDir: string;
  fileTransferMaxMb: number;
  fileTransferSessionQuotaMb: number;
  fileTransferRetentionMinutes: number;
  fileTransferScanCommand: string;
  fileTransferScanArgs: string[];
  fileTransferScanTimeoutMs: number;
  sharedDir: string;
  sharedFileMaxMb: number;
  sharedFolderQuotaMb: number;
  sharedOrgQuotaMb: number;
  sharedTrashRetentionDays: number;
  webauthnRpId: string;
  webauthnRpName: string;
  webauthnOrigins: string[];
  webauthnChallengeTtlMs: number;
  oidc: OidcClientConfig | null;
  isolationRequired: boolean;
  isolationProfile: "off" | "restricted" | "restricted-desktop";
  isolationRequireFileBoundary: boolean;
  windowsAuthEnabled: boolean;
  rdpGateway: RdpGatewayConfig;
  trustedProxies: ParsedCidr[];
  accessControlLoopbackBypass: boolean;
  accessControlCacheMs: number;
  geoipMmdbPath: string | null;
};

/** Resolved, validated OIDC client settings. Never contains user tokens. */
export interface OidcClientConfig {
  issuer: string;
  clientId: string;
  clientSecret: string | null;
  redirectUri: string;
  scopes: string[];
  autoProvision: boolean;
  autoLinkByEmail: boolean;
  defaultRole: string;
  providerName: string;
  transactionTtlMs: number;
}

export interface ControlKeys {
  privateKeyPem: string;
  publicKeyPem: string;
}

/** Configuration after asynchronous key material has been loaded. */
export type RuntimeConfig = AppConfig & { controlKeys: ControlKeys };

function parseWebAuthnOrigin(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid WebAuthn origin: ${raw}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`WebAuthn origin must use http(s): ${raw}`);
  }
  return url.origin;
}

function resolveWebAuthn(value: z.infer<typeof EnvSchema>): Pick<
  AppConfig,
  "webauthnRpId" | "webauthnRpName" | "webauthnOrigins" | "webauthnChallengeTtlMs"
> {
  const origins = [
    ...new Set(
      (value.WEBAUTHN_ORIGIN ?? value.PUBLIC_ORIGIN)
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
        .map(parseWebAuthnOrigin),
    ),
  ];
  if (origins.length === 0) throw new Error("WEBAUTHN_ORIGIN must list at least one page origin");
  const rpId = (value.WEBAUTHN_RP_ID ?? new URL(origins[0]!).hostname).toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(rpId) || rpId.includes("..")) {
    throw new Error(`WEBAUTHN_RP_ID is not a valid domain: ${rpId}`);
  }
  for (const origin of origins) {
    const url = new URL(origin);
    if (url.hostname !== rpId && !url.hostname.endsWith(`.${rpId}`)) {
      throw new Error(`WebAuthn origin ${origin} is outside RP ID ${rpId}`);
    }
    // Browsers only expose WebAuthn on secure contexts. Loopback is the one
    // conventional development exception; production must be HTTPS.
    if (value.NODE_ENV === "production" && url.protocol !== "https:" && url.hostname !== "localhost") {
      throw new Error(`WebAuthn origin must use HTTPS in production: ${origin}`);
    }
  }
  return {
    webauthnRpId: rpId,
    webauthnRpName: value.WEBAUTHN_RP_NAME,
    webauthnOrigins: origins,
    webauthnChallengeTtlMs: value.WEBAUTHN_CHALLENGE_TTL_SECONDS * 1000,
  };
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
}

function parseOidcUrl(raw: string, label: string, production: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} is not a valid absolute URL`);
  }
  if (url.username || url.password) throw new Error(`${label} must not contain user information`);
  if (url.hash) throw new Error(`${label} must not contain a fragment`);
  const https = url.protocol === "https:";
  // A loopback HTTP IdP is a development/test convenience only. In production,
  // a local process could impersonate it, so HTTPS is mandatory there.
  const loopbackHttp = url.protocol === "http:" && isLoopbackHost(url.hostname) && !production;
  if (!https && !loopbackHttp) {
    throw new Error(`${label} must use HTTPS (plain HTTP is allowed only on loopback outside production)`);
  }
  return url;
}

/**
 * OIDC is opt-in. No OIDC variables means disabled; a partial set is a
 * misconfiguration and aborts startup (fail closed). Redirect and issuer URLs
 * are validated once here so request data can never choose the redirect target.
 */
function resolveOidc(value: z.infer<typeof EnvSchema>): OidcClientConfig | null {
  const issuerRaw = value.OIDC_ISSUER?.trim() ?? "";
  const clientId = value.OIDC_CLIENT_ID?.trim() ?? "";
  const secretRaw = value.OIDC_CLIENT_SECRET?.trim() ?? "";
  const redirectRaw = value.OIDC_REDIRECT_URI?.trim() ?? "";
  if (!issuerRaw && !clientId && !secretRaw && !redirectRaw) return null;
  if (!issuerRaw || !clientId || !redirectRaw) {
    throw new Error("OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_REDIRECT_URI must be set together (or all left unset)");
  }
  const issuerUrl = parseOidcUrl(issuerRaw, "OIDC_ISSUER", value.NODE_ENV === "production");
  if (issuerUrl.search) throw new Error("OIDC_ISSUER must not contain a query string");
  const redirectUrl = parseOidcUrl(redirectRaw, "OIDC_REDIRECT_URI", value.NODE_ENV === "production");
  if (redirectUrl.search) throw new Error("OIDC_REDIRECT_URI must not contain a query string; state is added at runtime");
  if (redirectUrl.pathname === "/" || redirectUrl.pathname === "") {
    throw new Error("OIDC_REDIRECT_URI must point at the OIDC callback path, not the portal root");
  }

  const scopes = [
    ...new Set(
      value.OIDC_SCOPES.split(/\s+/)
        .map((scope) => scope.trim())
        .filter(Boolean),
    ),
  ];
  if (scopes.length === 0 || scopes.length > 20) throw new Error("OIDC_SCOPES must list between 1 and 20 scopes");
  for (const scope of scopes) {
    if (!/^[A-Za-z0-9._:-]{1,100}$/.test(scope)) throw new Error(`OIDC_SCOPES contains an invalid scope: ${scope}`);
  }
  if (!scopes.includes("openid")) scopes.unshift("openid");

  return {
    issuer: issuerUrl.toString(),
    clientId,
    clientSecret: secretRaw || null,
    redirectUri: redirectUrl.toString(),
    scopes,
    autoProvision: value.OIDC_AUTO_PROVISION === "true",
    autoLinkByEmail: value.OIDC_AUTO_LINK_BY_VERIFIED_EMAIL === "true",
    defaultRole: value.OIDC_DEFAULT_ROLE,
    providerName: value.OIDC_PROVIDER_NAME,
    transactionTtlMs: value.OIDC_TRANSACTION_TTL_SECONDS * 1000,
  };
}

function parseScannerArgs(raw: string): string[] {
  if (!raw.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("FILE_TRANSFER_SCAN_ARGS must be a JSON string array");
  }
  if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== "string")) {
    throw new Error("FILE_TRANSFER_SCAN_ARGS must be a JSON string array");
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  const value = parsed.data;
  const webauthn = resolveWebAuthn(value);
  const oidc = resolveOidc(value);
  const trustedProxies = parseTrustedProxyList(value.TRUSTED_PROXIES);
  if (value.NODE_ENV === "production" && /change[-_ ]?me|development|example|replace[-_ ]?with/i.test(value.SESSION_SECRET)) {
    throw new Error("SESSION_SECRET must be a real random secret in production (no development/example placeholder)");
  }
  if (value.NODE_ENV === "production" && value.COOKIE_SECURE === false) {
    throw new Error("COOKIE_SECURE cannot be disabled in production");
  }
  return {
    ...value,
    isProduction: value.NODE_ENV === "production",
    isTest: value.NODE_ENV === "test",
    sessionTtlMs: value.SESSION_TTL_HOURS * 60 * 60 * 1000,
    keyDir: resolve(value.CONTROL_KEY_DIR),
    secureCookies: value.COOKIE_SECURE ?? value.NODE_ENV === "production",
    recordingDir: resolve(value.RECORDING_DIR),
    recordingMaxMb: value.RECORDING_MAX_MB,
    recordingFps: value.RECORDING_FPS,
    fileTransferDir: resolve(value.FILE_TRANSFER_DIR),
    fileTransferMaxMb: value.FILE_TRANSFER_MAX_MB,
    fileTransferSessionQuotaMb: value.FILE_TRANSFER_SESSION_QUOTA_MB,
    fileTransferRetentionMinutes: value.FILE_TRANSFER_RETENTION_MINUTES,
    fileTransferScanCommand: value.FILE_TRANSFER_SCAN_COMMAND,
    fileTransferScanArgs: parseScannerArgs(value.FILE_TRANSFER_SCAN_ARGS),
    fileTransferScanTimeoutMs: value.FILE_TRANSFER_SCAN_TIMEOUT_SECONDS * 1000,
    sharedDir: resolve(value.SHARED_DIR),
    sharedFileMaxMb: value.SHARED_FILE_MAX_MB,
    sharedFolderQuotaMb: value.SHARED_FOLDER_QUOTA_MB,
    sharedOrgQuotaMb: value.SHARED_ORG_QUOTA_MB,
    sharedTrashRetentionDays: value.SHARED_TRASH_RETENTION_DAYS,
    ...webauthn,
    oidc,
    isolationRequired: value.REQUIRE_APP_ISOLATION ?? value.NODE_ENV === "production",
    isolationProfile: value.ISOLATION_PROFILE,
    isolationRequireFileBoundary: value.ISOLATION_REQUIRE_FILE_BOUNDARY ?? true,
    windowsAuthEnabled: value.WINDOWS_AUTH_ENABLED,
    trustedProxies,
    accessControlLoopbackBypass: value.ACCESS_CONTROL_LOOPBACK_BYPASS,
    accessControlCacheMs: value.ACCESS_CONTROL_CACHE_SECONDS * 1000,
    geoipMmdbPath: value.GEOIP_MMDB_PATH ? resolve(value.GEOIP_MMDB_PATH) : null,
    rdpGateway: resolveRdpGatewayConfig({
      RDP_GATEWAY_ENABLED: value.RDP_GATEWAY_ENABLED,
      RDP_GATEWAY_ID: value.RDP_GATEWAY_ID,
      GUACD_HOST: value.GUACD_HOST,
      GUACD_PORT: value.GUACD_PORT,
      RDP_GATEWAY_TICKET_TTL_SECONDS: value.RDP_GATEWAY_TICKET_TTL_SECONDS,
      RDP_GATEWAY_MAX_SESSIONS: value.RDP_GATEWAY_MAX_SESSIONS,
      RDP_GATEWAY_IDLE_SECONDS: value.RDP_GATEWAY_IDLE_SECONDS,
      RDP_GATEWAY_MAX_SECONDS: value.RDP_GATEWAY_MAX_SECONDS,
      RDP_ALLOWED_TARGETS: value.RDP_ALLOWED_TARGETS,
      RDP_PRINTING_ENABLED: value.RDP_PRINTING_ENABLED,
      RDP_PRINTING_LICENSE_ACKNOWLEDGED: value.RDP_PRINTING_LICENSE_ACKNOWLEDGED,
      RDP_AUDIO_ENABLED: value.RDP_AUDIO_ENABLED,
      RDP_MICROPHONE_ENABLED: value.RDP_MICROPHONE_ENABLED,
      RDP_DRIVE_ENABLED: value.RDP_DRIVE_ENABLED,
      RDP_DRIVE_ROOT: value.RDP_DRIVE_ROOT,
      RDP_ALLOW_LEGACY_SECURITY: value.RDP_ALLOW_LEGACY_SECURITY,
      RDP_ALLOW_TOFU_CERTIFICATES: value.RDP_ALLOW_TOFU_CERTIFICATES,
      RDP_TIMEZONE: value.RDP_TIMEZONE,
      RDP_MAX_INSTRUCTION_BYTES: value.RDP_MAX_INSTRUCTION_BYTES,
    }),
  };
}
