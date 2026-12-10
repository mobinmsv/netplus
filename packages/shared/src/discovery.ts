import { z } from "zod";

/**
 * Windows user/session discovery and host capability contracts.
 *
 * The SID is the primary account identity. Usernames are display labels only:
 * the same name can exist in the local SAM and in one or more domains. Nothing
 * in these contracts carries a password, hash, token or credential material.
 */

export const WINDOWS_ACCOUNT_TYPES = [
  "local",
  "domain",
  "builtin",
  "service",
  "computer",
  "trust",
  "unknown",
] as const;
export type WindowsAccountType = (typeof WINDOWS_ACCOUNT_TYPES)[number];

export const WINDOWS_SESSION_STATES = [
  "active",
  "connected",
  "connect_query",
  "shadow",
  "disconnected",
  "idle",
  "listen",
  "reset",
  "down",
  "init",
  "unknown",
] as const;
export type WindowsSessionState = (typeof WINDOWS_SESSION_STATES)[number];

export const REMOTE_SESSION_ELIGIBILITY = ["yes", "no", "unknown"] as const;
export type RemoteSessionEligibility = (typeof REMOTE_SESSION_ELIGIBILITY)[number];

export const WindowsUserAccountSchema = z
  .object({
    /** Resolved SID string; null only for a session record whose account could not be resolved. */
    sid: z.string().min(3).max(256).nullable(),
    username: z.string().min(1).max(256),
    displayName: z.string().max(256).nullable(),
    domain: z.string().max(256).nullable(),
    accountType: z.enum(WINDOWS_ACCOUNT_TYPES),
    enabled: z.boolean().nullable(),
    guest: z.boolean(),
    service: z.boolean(),
    sessionIds: z.array(z.number().int().min(0).max(4_294_967_295)).max(64),
    sessionStates: z.array(z.enum(WINDOWS_SESSION_STATES)).max(64),
    logonTypes: z.array(z.string().max(64)).max(16),
    remoteSessionEligible: z.enum(REMOTE_SESSION_ELIGIBILITY),
    /** Bounded machine-readable reason, never a secret. */
    remoteSessionReason: z.string().max(128),
    sources: z.array(z.enum(["local", "domain", "logon", "session"])).min(1).max(4),
  })
  .strict();
export type WindowsUserAccount = z.infer<typeof WindowsUserAccountSchema>;

export const WindowsSessionInfoSchema = z
  .object({
    id: z.number().int().min(0).max(4_294_967_295),
    state: z.enum(WINDOWS_SESSION_STATES),
    stationName: z.string().max(256).nullable(),
    username: z.string().max(256).nullable(),
    domain: z.string().max(256).nullable(),
    userSid: z.string().max(256).nullable(),
    logonType: z.string().max(64).nullable(),
    clientName: z.string().max(256).nullable(),
    clientAddress: z.string().max(256).nullable(),
    current: z.boolean(),
    remote: z.boolean().nullable(),
  })
  .strict();
export type WindowsSessionInfo = z.infer<typeof WindowsSessionInfoSchema>;

export const HostResourceInfoSchema = z
  .object({
    collectedAt: z.string().datetime(),
    cpuCount: z.number().int().min(0).max(4096),
    freeMemMb: z.number().int().min(0),
    totalMemMb: z.number().int().min(0),
  })
  .strict();
export type HostResourceInfo = z.infer<typeof HostResourceInfoSchema>;

export const HOST_OS_PRODUCT_TYPES = ["client", "server", "domain_controller", "unknown"] as const;
export const RDS_SESSION_HOST_ROLES = ["installed", "not_installed", "unknown"] as const;
export const RDS_LICENSING_MODES = ["per-user", "per-device", "unknown"] as const;
export const SUPPORT_LEVELS = ["yes", "no", "limited", "unknown"] as const;

export const HostCapabilitySchema = z
  .object({
    collectedAt: z.string().datetime(),
    os: z
      .object({
        productName: z.string().max(256).nullable(),
        edition: z.string().max(128).nullable(),
        version: z.string().max(64).nullable(),
        build: z.string().max(32).nullable(),
        ubr: z.number().int().min(0).nullable(),
        productType: z.enum(HOST_OS_PRODUCT_TYPES),
        installationType: z.string().max(64).nullable(),
      })
      .strict(),
    rds: z
      .object({
        terminalServicesPresent: z.boolean(),
        sessionHostRole: z.enum(RDS_SESSION_HOST_ROLES),
        licensingMode: z.enum(RDS_LICENSING_MODES),
        licensingConfigured: z.boolean().nullable(),
        installedCalCount: z.number().int().min(0).max(1_000_000).nullable(),
        gracePeriodDays: z.number().int().min(0).max(100_000).nullable(),
        terminalServicesEnabled: z.boolean().nullable(),
      })
      .strict(),
    sessions: z
      .object({
        total: z.number().int().min(0).max(4_294_967_295),
        active: z.number().int().min(0).max(4_294_967_295),
        connected: z.number().int().min(0).max(4_294_967_295),
        disconnected: z.number().int().min(0).max(4_294_967_295),
        listening: z.number().int().min(0).max(4_294_967_295),
        other: z.number().int().min(0).max(4_294_967_295),
        currentSessionId: z.number().int().min(0).max(4_294_967_295).nullable(),
      })
      .strict(),
    /** Real capability fields consumed by the Session Broker. */
    accountDiscovery: z.boolean(),
    localUsers: z.boolean(),
    domainUsers: z.boolean(),
    activeSessions: z.boolean().nullable(),
    disconnectedSessions: z.boolean().nullable(),
    independentSessionSupport: z.enum(SUPPORT_LEVELS),
    /** "unknown" means the licensing/CAL configuration could not be read; never guessed. */
    concurrentSessionCapacity: z.union([z.number().int().min(0).max(1_000_000), z.literal("unknown")]),
    applicationPublishingSupport: z.boolean(),
    fullDesktopSupport: z.boolean(),
    domainJoined: z.boolean().nullable(),
    domainName: z.string().max(256).nullable(),
    virtualization: z
      .object({
        hostIsVm: z.boolean().nullable(),
        hypervisorPresent: z.boolean().nullable(),
        hyperVFeature: z.enum(["enabled", "disabled", "unknown"]),
      })
      .strict(),
    warnings: z.array(z.string().max(160)).max(20),
  })
  .strict();
export type HostCapability = z.infer<typeof HostCapabilitySchema>;

export const WINDOWS_DISCOVERY_MAX_USERS = 500;
export const WINDOWS_DISCOVERY_MAX_SESSIONS = 200;

export const HostDiscoveryReportSchema = z
  .object({
    version: z.literal(1),
    capability: HostCapabilitySchema,
    users: z.array(WindowsUserAccountSchema).max(WINDOWS_DISCOVERY_MAX_USERS),
    sessions: z.array(WindowsSessionInfoSchema).max(WINDOWS_DISCOVERY_MAX_SESSIONS),
    usersTruncated: z.boolean(),
    sessionsTruncated: z.boolean(),
    resources: HostResourceInfoSchema.nullable().optional(),
  })
  .strict();
export type HostDiscoveryReport = z.infer<typeof HostDiscoveryReportSchema>;

/** Usable-account decision. "unknown" is deliberate: group policy and Remote Desktop user rights decide login, not enumeration. */
export function evaluateRemoteSessionEligibility(input: {
  enabled: boolean | null;
  guest: boolean;
  service: boolean;
  accountType: WindowsAccountType;
  independentSessionSupport: HostCapability["independentSessionSupport"];
}): { eligible: RemoteSessionEligibility; reason: string } {
  if (input.service) return { eligible: "no", reason: "SERVICE_ACCOUNT" };
  if (input.guest) return { eligible: "no", reason: "GUEST_ACCOUNT" };
  if (input.accountType === "computer") return { eligible: "no", reason: "COMPUTER_ACCOUNT" };
  if (input.accountType === "trust") return { eligible: "no", reason: "TRUST_ACCOUNT" };
  if (input.enabled === false) return { eligible: "no", reason: "ACCOUNT_DISABLED" };
  if (input.enabled === null) return { eligible: "unknown", reason: "ACCOUNT_STATE_UNKNOWN" };
  if (input.independentSessionSupport === "no") {
    return { eligible: "unknown", reason: "HOST_SINGLE_SESSION" };
  }
  if (input.independentSessionSupport === "unknown") {
    return { eligible: "unknown", reason: "HOST_CAPABILITY_UNKNOWN" };
  }
  // Enabled human account on a host that could host independent sessions, but
  // group membership + the "Allow log on through Remote Desktop Services" user
  // right + CALs are not proven by enumeration.
  return { eligible: "unknown", reason: "REMOTE_RIGHT_NOT_VERIFIED" };
}
