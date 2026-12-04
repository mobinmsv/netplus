/**
 * Resolved, validated RDP gateway configuration.
 *
 * Every channel is off by default. A configuration flag can only *permit* a
 * channel; the application/assignment policy must also allow it. Printing has
 * an explicit licence acknowledgement because Guacamole's PDF pipeline needs
 * Ghostscript (AGPL-3.0 or commercial) on the guacd host. This project does
 * not bundle Ghostscript and cannot verify the guacd host's licence state.
 */
import { RdpGatewayError } from "./errors.js";

export interface RdpGatewayConfig {
  readonly enabled: boolean;
  readonly gatewayId: string;
  readonly guacdHost: string;
  readonly guacdPort: number;
  readonly ticketTtlSeconds: number;
  readonly maxSessions: number;
  readonly idleMs: number;
  readonly maxMs: number;
  readonly allowedTargetIds: readonly string[];
  readonly printing: {
    readonly enabled: boolean;
    readonly licenseAcknowledged: boolean;
  };
  readonly audioEnabled: boolean;
  readonly microphoneEnabled: boolean;
  readonly drive: { readonly enabled: boolean; readonly root: string };
  readonly allowLegacySecurity: boolean;
  readonly allowTofuCertificates: boolean;
  readonly timezone: string;
  readonly maxInstructionBytes: number;
}

/** Shape supplied by `loadConfig`; booleans have already been parsed. */
export interface RdpGatewayEnvInput {
  readonly RDP_GATEWAY_ENABLED: boolean;
  readonly RDP_GATEWAY_ID: string;
  readonly GUACD_HOST: string;
  readonly GUACD_PORT: number;
  readonly RDP_GATEWAY_TICKET_TTL_SECONDS: number;
  readonly RDP_GATEWAY_MAX_SESSIONS: number;
  readonly RDP_GATEWAY_IDLE_SECONDS: number;
  readonly RDP_GATEWAY_MAX_SECONDS: number;
  readonly RDP_ALLOWED_TARGETS: string;
  readonly RDP_PRINTING_ENABLED: boolean;
  readonly RDP_PRINTING_LICENSE_ACKNOWLEDGED: boolean;
  readonly RDP_AUDIO_ENABLED: boolean;
  readonly RDP_MICROPHONE_ENABLED: boolean;
  readonly RDP_DRIVE_ENABLED: boolean;
  readonly RDP_DRIVE_ROOT: string;
  readonly RDP_ALLOW_LEGACY_SECURITY: boolean;
  readonly RDP_ALLOW_TOFU_CERTIFICATES: boolean;
  readonly RDP_TIMEZONE: string;
  readonly RDP_MAX_INSTRUCTION_BYTES: number;
}

const HOST_PATTERN = /^[A-Za-z0-9:.[\]_-]+$/;
const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const TARGET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const DRIVE_ROOT_PATTERN = /^\/[A-Za-z0-9._/-]+$/;
const TIMEZONE_PATTERN = /^[A-Za-z0-9_+\-/]{1,64}$/;

function fail(message: string): never {
  throw new RdpGatewayError("rdp_gateway_misconfigured", message);
}

function parseTargetIds(raw: string): string[] {
  const ids = raw
    .split(/[\s,]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  for (const id of ids) {
    if (!TARGET_ID_PATTERN.test(id)) {
      fail(`RDP_ALLOWED_TARGETS contains an invalid target id: ${id}`);
    }
  }
  return [...new Set(ids)];
}

function validateDriveRoot(raw: string): string {
  if (
    !DRIVE_ROOT_PATTERN.test(raw) ||
    raw === "/" ||
    raw.endsWith("/") ||
    raw.includes("//")
  ) {
    fail(
      "RDP_DRIVE_ROOT must be an absolute, confined POSIX path such as /var/lib/netplus/drive",
    );
  }
  if (raw.split("/").some((part) => part === ".." || part === ".")) {
    fail("RDP_DRIVE_ROOT must not contain traversal segments");
  }
  return raw;
}

export function resolveRdpGatewayConfig(
  env: RdpGatewayEnvInput,
): RdpGatewayConfig {
  const gatewayId = env.RDP_GATEWAY_ID.trim();
  if (!ID_PATTERN.test(gatewayId))
    fail("RDP_GATEWAY_ID must be a simple identifier");

  const guacdHost = env.GUACD_HOST.trim();
  if (
    !HOST_PATTERN.test(guacdHost) ||
    guacdHost.includes("://") ||
    guacdHost.includes("/") ||
    guacdHost.includes("@")
  ) {
    fail("GUACD_HOST must be a hostname or IP address without a scheme");
  }
  if (
    !Number.isInteger(env.GUACD_PORT) ||
    env.GUACD_PORT < 1 ||
    env.GUACD_PORT > 65535
  ) {
    fail("GUACD_PORT is invalid");
  }

  const ttl = env.RDP_GATEWAY_TICKET_TTL_SECONDS;
  if (!Number.isInteger(ttl) || ttl < 5 || ttl > 60) {
    fail("RDP_GATEWAY_TICKET_TTL_SECONDS must be between 5 and 60");
  }
  if (
    !Number.isInteger(env.RDP_GATEWAY_MAX_SESSIONS) ||
    env.RDP_GATEWAY_MAX_SESSIONS < 1
  ) {
    fail("RDP_GATEWAY_MAX_SESSIONS must be a positive integer");
  }
  if (
    !Number.isInteger(env.RDP_GATEWAY_IDLE_SECONDS) ||
    env.RDP_GATEWAY_IDLE_SECONDS < 60
  ) {
    fail("RDP_GATEWAY_IDLE_SECONDS must be at least 60");
  }
  if (
    !Number.isInteger(env.RDP_GATEWAY_MAX_SECONDS) ||
    env.RDP_GATEWAY_MAX_SECONDS < 60
  ) {
    fail("RDP_GATEWAY_MAX_SECONDS must be at least 60");
  }
  if (env.RDP_GATEWAY_MAX_SECONDS < env.RDP_GATEWAY_IDLE_SECONDS) {
    fail(
      "RDP_GATEWAY_MAX_SECONDS must be greater than or equal to RDP_GATEWAY_IDLE_SECONDS",
    );
  }

  const allowedTargetIds = parseTargetIds(env.RDP_ALLOWED_TARGETS);

  if (env.RDP_PRINTING_ENABLED && !env.RDP_PRINTING_LICENSE_ACKNOWLEDGED) {
    fail(
      "RDP_PRINTING_ENABLED requires RDP_PRINTING_LICENSE_ACKNOWLEDGED=true after the Ghostscript AGPL/commercial decision",
    );
  }

  let driveRoot = "";
  if (env.RDP_DRIVE_ENABLED) {
    if (!env.RDP_DRIVE_ROOT) fail("RDP_DRIVE_ENABLED requires RDP_DRIVE_ROOT");
    driveRoot = validateDriveRoot(env.RDP_DRIVE_ROOT.trim());
  }

  const timezone = env.RDP_TIMEZONE.trim();
  if (timezone && !TIMEZONE_PATTERN.test(timezone)) {
    fail("RDP_TIMEZONE must be an IANA timezone name or empty");
  }

  if (
    !Number.isInteger(env.RDP_MAX_INSTRUCTION_BYTES) ||
    env.RDP_MAX_INSTRUCTION_BYTES < 1024 ||
    env.RDP_MAX_INSTRUCTION_BYTES > 10 * 1024 * 1024
  ) {
    fail("RDP_MAX_INSTRUCTION_BYTES must be between 1024 and 10485760");
  }

  return {
    enabled: env.RDP_GATEWAY_ENABLED,
    gatewayId,
    guacdHost,
    guacdPort: env.GUACD_PORT,
    ticketTtlSeconds: ttl,
    maxSessions: env.RDP_GATEWAY_MAX_SESSIONS,
    idleMs: env.RDP_GATEWAY_IDLE_SECONDS * 1000,
    maxMs: env.RDP_GATEWAY_MAX_SECONDS * 1000,
    allowedTargetIds,
    printing: {
      enabled: env.RDP_PRINTING_ENABLED,
      licenseAcknowledged: env.RDP_PRINTING_LICENSE_ACKNOWLEDGED,
    },
    audioEnabled: env.RDP_AUDIO_ENABLED,
    microphoneEnabled: env.RDP_MICROPHONE_ENABLED,
    drive: { enabled: env.RDP_DRIVE_ENABLED, root: driveRoot },
    allowLegacySecurity: env.RDP_ALLOW_LEGACY_SECURITY,
    allowTofuCertificates: env.RDP_ALLOW_TOFU_CERTIFICATES,
    timezone,
    maxInstructionBytes: env.RDP_MAX_INSTRUCTION_BYTES,
  };
}
