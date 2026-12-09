/**
 * Server-side mapping from a NetPlus RDP target/policy to Guacamole RDP
 * connection parameters.
 *
 * Everything here is server-side state. A browser must never be able to supply
 * a host, port, username, password, security mode, certificate mode, drive
 * path, printer name or monitor. Parameters not relevant to the current policy
 * are set to an explicit safe value rather than omitted, so guacd defaults
 * cannot silently widen a channel.
 *
 * This module does not decode RDP or implement virtual channels. Guacd/FreeRDP
 * own CLIPRDR, RDPSND, AUDIO_INPUT, RDPDR and the print/PDF stream. The gateway
 * only authorizes the session, maps policy to guacd parameters, and relays the
 * resulting Guacamole instructions.
 */
import { RdpGatewayError } from "./errors.js";

const HOST_PATTERN = /^[A-Za-z0-9:.[\]_-]+$/;
const TARGET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const FINGERPRINT_PATTERN = /^[A-Fa-f0-9]{64}$/;

export type RdpSecurityMode = "nla" | "tls" | "negotiate" | "rdp";
export type RdpCertificateMode = "pinned" | "tofu";
export type RdpExecutionMode = "desktop" | "remoteapp";
export type RdpClipboardPolicy = "disabled" | "read" | "write" | "readwrite";
export type RdpFileTransferPolicy = "disabled" | "upload" | "download" | "both";

export interface RdpRemoteApp {
  readonly program: string;
  readonly directory?: string;
  readonly args?: string;
}

/** Admin-managed target. Never assembled from a browser request. */
export interface RdpTargetConfig {
  readonly id: string;
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly domain?: string;
  readonly security: RdpSecurityMode;
  readonly certificateMode: RdpCertificateMode;
  readonly certificateFingerprints: readonly string[];
  readonly mode: RdpExecutionMode;
  readonly remoteApp?: RdpRemoteApp;
  readonly initialProgram?: string;
  readonly width: number;
  readonly height: number;
  readonly dpi: number;
  readonly keyboardLayout?: string;
}

/** Credential obtained from the per-launch prompt model or a future vault. */
export interface RdpCredential {
  readonly username: string;
  readonly password: string;
  readonly domain?: string;
}

/** The subset of application/assignment policy that gates RDP channels. */
export interface RdpSessionPolicy {
  readonly clipboard: RdpClipboardPolicy;
  readonly fileTransfer: RdpFileTransferPolicy;
  readonly printing: boolean;
  readonly audio: boolean;
  readonly microphone: boolean;
}

export interface RdpGatewayChannelConfig {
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
}

export interface RdpConnectionParameterInput {
  readonly target: RdpTargetConfig;
  readonly credential: RdpCredential;
  readonly policy: unknown;
  readonly config: RdpGatewayChannelConfig;
  readonly sessionId: string;
}

export interface RdpChannelSummary {
  readonly clipboard: RdpClipboardPolicy;
  readonly fileTransfer: RdpFileTransferPolicy;
  readonly printing: boolean;
  readonly audio: boolean;
  readonly microphone: boolean;
  readonly drive: boolean;
}

export interface RdpAuditSummary {
  readonly targetId: string;
  readonly mode: RdpExecutionMode;
  readonly security: Exclude<RdpSecurityMode, "rdp"> | "rdp";
  readonly width: number;
  readonly height: number;
  readonly dpi: number;
  readonly channels: RdpChannelSummary;
}

export interface RdpConnectionParameters {
  readonly parameters: Readonly<Record<string, string>>;
  readonly channels: RdpChannelSummary;
  readonly audit: RdpAuditSummary;
}

export const DISABLED_RDP_POLICY: RdpSessionPolicy = {
  clipboard: "disabled",
  fileTransfer: "disabled",
  printing: false,
  audio: false,
  microphone: false,
};

const CLIPBOARD_VALUES = new Set<RdpClipboardPolicy>([
  "disabled",
  "read",
  "write",
  "readwrite",
]);
const FILE_TRANSFER_VALUES = new Set<RdpFileTransferPolicy>([
  "disabled",
  "upload",
  "download",
  "both",
]);
const SECURITY_VALUES = new Set<RdpSecurityMode>([
  "nla",
  "tls",
  "negotiate",
  "rdp",
]);

function assertNoControl(value: string, label: string): void {
  if (/[\u0000\r\n]/.test(value)) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      `${label} must not contain control characters`,
    );
  }
}

function assertString(
  value: unknown,
  label: string,
  maxLength: number,
): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maxLength
  ) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      `${label} is invalid`,
    );
  }
  assertNoControl(value, label);
  return value;
}

function optionalString(
  value: unknown,
  label: string,
  maxLength: number,
): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return assertString(value, label, maxLength);
}

function assertInteger(
  value: unknown,
  label: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      `${label} must be an integer between ${min} and ${max}`,
    );
  }
  return value;
}

export function normalizeCertificateFingerprint(value: string): string {
  const hex = value.replace(/:/g, "").trim();
  if (!FINGERPRINT_PATTERN.test(hex)) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "certificate fingerprint must be a SHA-256 hex digest (64 hex characters, optional colons)",
    );
  }
  return hex.toUpperCase().match(/.{2}/g)!.join(":");
}

export function normalizeCertificateFingerprints(
  values: readonly string[],
): string[] {
  if (values.length > 16) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "too many RDP certificate fingerprints",
    );
  }
  return [
    ...new Set(values.map((value) => normalizeCertificateFingerprint(value))),
  ];
}

export function parseRdpTarget(raw: RdpTargetConfig): RdpTargetConfig {
  if (!raw || typeof raw !== "object") {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "RDP target is required",
    );
  }
  const id = assertString(raw.id, "RDP target id", 64);
  if (!TARGET_ID_PATTERN.test(id)) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "RDP target id has an invalid format",
    );
  }

  const host = assertString(raw.host, "RDP host", 253);
  if (
    !HOST_PATTERN.test(host) ||
    host.includes("://") ||
    host.includes("/") ||
    host.includes("@")
  ) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "RDP host must be a hostname or IP address without a scheme",
    );
  }

  const username = assertString(raw.username, "RDP username", 256);
  const domain = optionalString(raw.domain, "RDP domain", 256);
  const port = assertInteger(raw.port, "RDP port", 1, 65535);
  if (!SECURITY_VALUES.has(raw.security)) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "RDP security mode is invalid",
    );
  }
  if (raw.certificateMode !== "pinned" && raw.certificateMode !== "tofu") {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "RDP certificate mode is invalid",
    );
  }
  if (!Array.isArray(raw.certificateFingerprints)) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "RDP certificate fingerprints are invalid",
    );
  }
  for (const fingerprint of raw.certificateFingerprints) {
    if (typeof fingerprint !== "string") {
      throw new RdpGatewayError(
        "rdp_gateway_misconfigured",
        "RDP certificate fingerprints are invalid",
      );
    }
  }
  if (
    raw.certificateMode === "pinned" &&
    raw.certificateFingerprints.length === 0
  ) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "pinned RDP certificates require at least one SHA-256 fingerprint",
    );
  }
  if (raw.mode !== "desktop" && raw.mode !== "remoteapp") {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "RDP execution mode is invalid",
    );
  }

  const width = assertInteger(raw.width, "RDP width", 640, 7680) & ~3;
  const height = assertInteger(raw.height, "RDP height", 480, 4320);
  const dpi = assertInteger(raw.dpi, "RDP DPI", 72, 240);

  let remoteApp: RdpRemoteApp | undefined;
  if (raw.mode === "remoteapp") {
    if (!raw.remoteApp || typeof raw.remoteApp !== "object") {
      throw new RdpGatewayError(
        "rdp_gateway_misconfigured",
        "RemoteApp mode requires a remote application",
      );
    }
    const program = assertString(
      raw.remoteApp.program,
      "RemoteApp program",
      1024,
    );
    const directory = optionalString(
      raw.remoteApp.directory,
      "RemoteApp directory",
      1024,
    );
    const args = optionalString(
      raw.remoteApp.args,
      "RemoteApp arguments",
      4096,
    );
    remoteApp = {
      program,
      ...(directory ? { directory } : {}),
      ...(args ? { args } : {}),
    };
  }

  const initialProgram = optionalString(
    raw.initialProgram,
    "RDP initial program",
    1024,
  );
  const keyboardLayout = optionalString(
    raw.keyboardLayout,
    "RDP keyboard layout",
    64,
  );
  if (keyboardLayout && !/^[a-z0-9-]+$/.test(keyboardLayout)) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "RDP keyboard layout has an invalid format",
    );
  }

  return {
    id,
    host,
    port,
    username,
    ...(domain ? { domain } : {}),
    security: raw.security,
    certificateMode: raw.certificateMode,
    certificateFingerprints: normalizeCertificateFingerprints(
      raw.certificateFingerprints,
    ),
    mode: raw.mode,
    ...(remoteApp ? { remoteApp } : {}),
    ...(initialProgram ? { initialProgram } : {}),
    width,
    height,
    dpi,
    ...(keyboardLayout ? { keyboardLayout } : {}),
  };
}

export function parseRdpCredential(raw: RdpCredential): RdpCredential {
  if (!raw || typeof raw !== "object") {
    throw new RdpGatewayError(
      "rdp_connect_failed",
      "RDP credential is required",
    );
  }
  const username = assertString(raw.username, "RDP credential username", 256);
  const password = raw.password;
  if (
    typeof password !== "string" ||
    password.length === 0 ||
    password.length > 4096
  ) {
    throw new RdpGatewayError(
      "rdp_connect_failed",
      "RDP credential password is required",
    );
  }
  if (password.includes("\u0000")) {
    throw new RdpGatewayError(
      "rdp_connect_failed",
      "RDP credential contains an invalid character",
    );
  }
  const domain = optionalString(raw.domain, "RDP credential domain", 256);
  return { username, password, ...(domain ? { domain } : {}) };
}

/**
 * Normalize the policy. An absent policy means every channel is disabled.
 * Malformed values deny the launch instead of silently widening a channel.
 * Multi-monitor and recording are explicitly denied because Guacamole 1.6.x
 * cannot provide them; pretending otherwise would be a false capability.
 */
export function parseRdpPolicy(raw: unknown): RdpSessionPolicy {
  if (raw === undefined || raw === null) return DISABLED_RDP_POLICY;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new RdpGatewayError(
      "rdp_policy_denied",
      "RDP session policy is malformed",
    );
  }
  const policy = raw as Record<string, unknown>;

  const clipboard = policy.clipboard ?? "disabled";
  if (
    typeof clipboard !== "string" ||
    !CLIPBOARD_VALUES.has(clipboard as RdpClipboardPolicy)
  ) {
    throw new RdpGatewayError(
      "rdp_policy_denied",
      "RDP clipboard policy is invalid",
    );
  }

  const fileTransfer = policy.fileTransfer ?? "disabled";
  if (
    typeof fileTransfer !== "string" ||
    !FILE_TRANSFER_VALUES.has(fileTransfer as RdpFileTransferPolicy)
  ) {
    throw new RdpGatewayError(
      "rdp_policy_denied",
      "RDP file transfer policy is invalid",
    );
  }

  for (const key of ["printing", "audio", "microphone"] as const) {
    const value = policy[key];
    if (value !== undefined && typeof value !== "boolean") {
      throw new RdpGatewayError(
        "rdp_policy_denied",
        `RDP ${key} policy is invalid`,
      );
    }
  }

  if (policy.multiMonitor === true) {
    throw new RdpGatewayError(
      "rdp_policy_denied",
      "RDP multi-monitor is not supported by Guacamole 1.6.x and cannot be enabled",
    );
  }
  if (policy.sessionRecording === true) {
    throw new RdpGatewayError(
      "rdp_policy_denied",
      "RDP session recording is not implemented",
    );
  }

  return {
    clipboard: clipboard as RdpClipboardPolicy,
    fileTransfer: fileTransfer as RdpFileTransferPolicy,
    printing: policy.printing === true,
    audio: policy.audio === true,
    microphone: policy.microphone === true,
  };
}

/**
 * Build a per-session guacd drive path. The root is a guacd-side POSIX path,
 * not a path on the API host and not the user's local disk. Directory creation
 * is deliberately disabled (`create-drive-path=false`): the operator/caller
 * must provision the confined directory, so a missing root fails closed.
 */
export function drivePathForSession(root: string, sessionId: string): string {
  if (
    !/^\/[A-Za-z0-9._/-]+$/.test(root) ||
    root === "/" ||
    root.endsWith("/") ||
    root.includes("//")
  ) {
    throw new RdpGatewayError(
      "rdp_drive_unavailable",
      "RDP drive root must be an absolute, confined POSIX path",
    );
  }
  if (root.split("/").some((part) => part === ".." || part === ".")) {
    throw new RdpGatewayError(
      "rdp_drive_unavailable",
      "RDP drive root must not contain traversal segments",
    );
  }
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    throw new RdpGatewayError(
      "rdp_drive_unavailable",
      "RDP session id is invalid for a drive path",
    );
  }
  return `${root}/${sessionId}`;
}

function securityParameter(
  mode: RdpSecurityMode,
  allowLegacy: boolean,
): string {
  if (mode === "rdp" && !allowLegacy) {
    throw new RdpGatewayError(
      "rdp_policy_denied",
      "legacy RDP security is disabled; use NLA or TLS in any non-isolated environment",
    );
  }
  return mode === "negotiate" ? "any" : mode;
}

export function buildRdpConnectionParameters(
  input: RdpConnectionParameterInput,
): RdpConnectionParameters {
  const target = parseRdpTarget(input.target);
  const credential = parseRdpCredential(input.credential);
  const policy = parseRdpPolicy(input.policy);
  const { config, sessionId } = input;

  if (!SESSION_ID_PATTERN.test(sessionId)) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "RDP session id has an invalid format",
    );
  }

  const printingEnabled =
    config.printing.enabled &&
    config.printing.licenseAcknowledged &&
    policy.printing;
  const audioEnabled = config.audioEnabled && policy.audio;
  const microphoneEnabled = config.microphoneEnabled && policy.microphone;

  let driveEnabled = false;
  let drivePath = "";
  if (config.drive.enabled && policy.fileTransfer !== "disabled") {
    if (!config.drive.root) {
      throw new RdpGatewayError(
        "rdp_drive_unavailable",
        "RDP drive redirection is enabled without a drive root",
      );
    }
    drivePath = drivePathForSession(config.drive.root, sessionId);
    driveEnabled = true;
  }

  const disableCopy =
    policy.clipboard === "disabled" || policy.clipboard === "write";
  const disablePaste =
    policy.clipboard === "disabled" || policy.clipboard === "read";
  const disableDownload = policy.fileTransfer === "upload";
  const disableUpload = policy.fileTransfer === "download";

  const parameters: Record<string, string> = {
    hostname: target.host,
    port: String(target.port),
    timeout: "15",
    username: credential.username,
    password: credential.password,
    ...((credential.domain ?? target.domain)
      ? { domain: credential.domain ?? target.domain! }
      : {}),
    width: String(target.width),
    height: String(target.height),
    dpi: String(target.dpi),
    "color-depth": "32",
    security: securityParameter(target.security, config.allowLegacySecurity),
    // Never let guacd trust an invalid certificate silently. Pinned
    // fingerprints are mandatory unless the operator explicitly opted into
    // first-use trust for a lab.
    "ignore-cert": "false",
    "cert-tofu": target.certificateMode === "tofu" ? "true" : "false",
    "cert-fingerprints": target.certificateFingerprints.map((fingerprint) => `sha256:${fingerprint}`).join(","),
    "disable-auth": "false",
    "client-name": "NetPlus",
    "disable-audio": audioEnabled ? "false" : "true",
    "enable-audio-input": microphoneEnabled ? "true" : "false",
    "enable-printing": printingEnabled ? "true" : "false",
    ...(printingEnabled ? { "printer-name": "NetPlus PDF" } : {}),
    "enable-drive": driveEnabled ? "true" : "false",
    ...(driveEnabled
      ? {
          "drive-name": "NetPlus Session",
          "drive-path": drivePath,
          "create-drive-path": "false",
          "disable-download": disableDownload ? "true" : "false",
          "disable-upload": disableUpload ? "true" : "false",
        }
      : {}),
    "disable-copy": disableCopy ? "true" : "false",
    "disable-paste": disablePaste ? "true" : "false",
    "normalize-clipboard": "preserve",
    "resize-method": "display-update",
    "read-only": "false",
    "enable-touch": "false",
    ...(target.keyboardLayout
      ? { "server-layout": target.keyboardLayout }
      : {}),
    ...(target.mode === "remoteapp" && target.remoteApp
      ? {
          "remote-app": target.remoteApp.program,
          ...(target.remoteApp.directory
            ? { "remote-app-dir": target.remoteApp.directory }
            : {}),
          ...(target.remoteApp.args
            ? { "remote-app-args": target.remoteApp.args }
            : {}),
        }
      : {}),
    ...(target.initialProgram
      ? { "initial-program": target.initialProgram }
      : {}),
    ...(config.timezone ? { timezone: config.timezone } : {}),
  };

  if (target.certificateMode === "tofu" && !config.allowTofuCertificates) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "RDP certificate TOFU is disabled; pin the host certificate instead",
    );
  }

  const channels: RdpChannelSummary = {
    clipboard: policy.clipboard,
    fileTransfer: policy.fileTransfer,
    printing: printingEnabled,
    audio: audioEnabled,
    microphone: microphoneEnabled,
    drive: driveEnabled,
  };

  return {
    parameters,
    channels,
    audit: {
      targetId: target.id,
      mode: target.mode,
      security: target.security,
      width: target.width,
      height: target.height,
      dpi: target.dpi,
      channels,
    },
  };
}

const CORE_REQUIRED_ARGUMENTS = [
  "hostname",
  "port",
  "username",
  "password",
  "security",
  "width",
  "height",
  "disable-audio",
  "enable-printing",
  "enable-drive",
];

/**
 * Map guacd's advertised argument names to values **in guacd's order**.
 * Unknown/new parameters are sent as empty strings, which tells guacd to use
 * its own default. Required parameters must be advertised; otherwise the
 * handshake fails closed rather than guessing an order.
 */
export function buildConnectValues(
  argNames: readonly string[],
  parameters: Readonly<Record<string, string>>,
  channels: RdpChannelSummary,
): string[] {
  if (argNames.length === 0 || argNames.length > 256) {
    throw new RdpGatewayError(
      "rdp_guacd_protocol_error",
      "guacd advertised an invalid argument list",
    );
  }
  const seen = new Set<string>();
  for (const name of argNames) {
    if (typeof name !== "string" || name.length === 0 || name.length > 128) {
      throw new RdpGatewayError(
        "rdp_guacd_protocol_error",
        "guacd advertised an invalid argument name",
      );
    }
    if (seen.has(name)) {
      throw new RdpGatewayError(
        "rdp_guacd_protocol_error",
        "guacd advertised duplicate argument names",
      );
    }
    seen.add(name);
  }
  for (const name of CORE_REQUIRED_ARGUMENTS) {
    if (!seen.has(name)) {
      throw new RdpGatewayError(
        "rdp_guacd_protocol_error",
        `guacd did not advertise the required RDP parameter "${name}"`,
      );
    }
  }
  if (channels.microphone && !seen.has("enable-audio-input")) {
    throw new RdpGatewayError(
      "rdp_guacd_protocol_error",
      "guacd does not support microphone redirection",
    );
  }
  if (channels.drive && !seen.has("drive-path")) {
    throw new RdpGatewayError(
      "rdp_guacd_protocol_error",
      "guacd does not support drive redirection",
    );
  }
  if (channels.printing && !seen.has("enable-printing")) {
    throw new RdpGatewayError(
      "rdp_guacd_protocol_error",
      "guacd does not support printing",
    );
  }
  return argNames.map((name) => parameters[name] ?? "");
}
