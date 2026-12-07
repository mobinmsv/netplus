/**
 * Admin-editable network configuration contract.
 *
 * Pure schemas and validation only: no Node, no filesystem, no database. The
 * API persists these values; the installer/lab PowerShell script reads the
 * same keys from the generated config file. A save never opens a port and
 * never edits Windows Firewall: applying is a separate, explicit action.
 */
import { z } from "zod";

export const NETWORK_BIND_MODES = ["loopback", "lan"] as const;
export type NetworkBindMode = (typeof NETWORK_BIND_MODES)[number];

export const NETWORK_SETTINGS_CODES = {
  invalid: "NETWORK_SETTINGS_INVALID",
  originInvalid: "NETWORK_ORIGIN_INVALID",
  originCredentials: "NETWORK_ORIGIN_CREDENTIALS",
  originPath: "NETWORK_ORIGIN_PATH",
  originLoopbackMismatch: "NETWORK_ORIGIN_LOOPBACK_MISMATCH",
  portConflict: "NETWORK_PORT_CONFLICT",
  applyUnavailable: "NETWORK_APPLY_UNAVAILABLE",
  applyFailed: "NETWORK_APPLY_FAILED",
  rollbackUnavailable: "NETWORK_ROLLBACK_UNAVAILABLE",
} as const;

/** Deterministic error codes so routes and tests do not depend on copy. */
export class NetworkSettingsError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "NetworkSettingsError";
  }
}

export const NetworkSettingsInputSchema = z
  .object({
    bindMode: z.enum(NETWORK_BIND_MODES),
    httpPort: z.number().int().min(1).max(65535),
    tlsPort: z.number().int().min(1).max(65535).nullable(),
    publicOrigin: z.string().trim().min(1).max(2048),
    firewallOptIn: z.boolean(),
  })
  .strict();

export type NetworkSettingsInput = z.infer<typeof NetworkSettingsInputSchema>;

export interface NetworkSettingsView extends NetworkSettingsInput {
  updatedAt: string | null;
  updatedBy: string | null;
}

export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1") return true;
  return /^127(?:\.\d{1,3}){3}$/.test(host);
}

/**
 * Validates cross-field rules and returns a normalized value. The public
 * origin is reduced to its origin (scheme, host, port); credentials, a path,
 * a query or a fragment are refused instead of silently discarded.
 */
export function validateNetworkSettings(input: unknown): NetworkSettingsInput {
  const parsed = NetworkSettingsInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new NetworkSettingsError(
      NETWORK_SETTINGS_CODES.invalid,
      "تنظیمات شبکه معتبر نیست",
    );
  }
  const settings = parsed.data;
  if (settings.tlsPort !== null && settings.tlsPort === settings.httpPort) {
    throw new NetworkSettingsError(
      NETWORK_SETTINGS_CODES.portConflict,
      "درگاه HTTP و TLS باید متفاوت باشند",
    );
  }

  let url: URL;
  try {
    url = new URL(settings.publicOrigin);
  } catch {
    throw new NetworkSettingsError(
      NETWORK_SETTINGS_CODES.originInvalid,
      "نشانی عمومی معتبر نیست",
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new NetworkSettingsError(
      NETWORK_SETTINGS_CODES.originInvalid,
      "نشانی عمومی باید http یا https باشد",
    );
  }
  if (url.username || url.password) {
    throw new NetworkSettingsError(
      NETWORK_SETTINGS_CODES.originCredentials,
      "نشانی عمومی نباید نام کاربری یا گذرواژه داشته باشد",
    );
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new NetworkSettingsError(
      NETWORK_SETTINGS_CODES.originPath,
      "نشانی عمومی فقط باید origin باشد، بدون مسیر یا پارامتر",
    );
  }

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const loopback = isLoopbackHostname(host);
  if (settings.bindMode === "loopback" && !loopback) {
    throw new NetworkSettingsError(
      NETWORK_SETTINGS_CODES.originLoopbackMismatch,
      "در حالت فقط loopback، نشانی عمومی باید localhost یا 127.0.0.1 باشد",
    );
  }
  if (
    settings.bindMode === "lan" &&
    (loopback || host === "0.0.0.0" || host === "::")
  ) {
    throw new NetworkSettingsError(
      NETWORK_SETTINGS_CODES.originLoopbackMismatch,
      "در حالت LAN، نشانی عمومی باید نام میزبان یا IP واقعی شبکه باشد",
    );
  }

  return { ...settings, publicOrigin: url.origin };
}

/** Defaults mirror the current environment so the first GET is honest. */
export function defaultNetworkSettings(env: {
  host: string;
  port: number;
  publicOrigin: string;
}): NetworkSettingsInput {
  // Display the runtime value honestly even when it would fail a save; the
  // form's own validation explains the mismatch on the next PUT.
  let publicOrigin = env.publicOrigin;
  try {
    const url = new URL(env.publicOrigin);
    if (url.protocol === "http:" || url.protocol === "https:")
      publicOrigin = url.origin;
  } catch {
    // Keep the raw value so the administrator can see and correct it.
  }
  return {
    bindMode: isLoopbackHostname(env.host) ? "loopback" : "lan",
    httpPort: env.port,
    tlsPort: null,
    publicOrigin,
    firewallOptIn: false,
  };
}
