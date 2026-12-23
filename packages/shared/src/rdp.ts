/**
 * Shared contract for the RDP product slice (P-050, TR-003 M3).
 *
 * This file deliberately contains no Node or DOM APIs. It describes the
 * admin-managed target model and the launch response the browser receives.
 * Desktop mode runs the official IronRDP WASM client over the RDCleanPath
 * relay; the legacy Guacamole WS route remains. It does not imply full RDS,
 * CAL or RemoteApp/RAIL acceptance (docs/RDP_IRONRDP.md).
 *
 * Registration: `packages/shared/src/index.ts` must add
 *   export * from "./rdp.js";
 * The integrator owns that file.
 */
import { z } from "zod";

export const RDP_SECURITY_MODES = ["nla", "tls", "negotiate", "rdp"] as const;
export const RDP_CERTIFICATE_MODES = ["pinned", "tofu"] as const;
export const RDP_EXECUTION_MODES = ["desktop", "remoteapp"] as const;

export type RdpSecurityMode = (typeof RDP_SECURITY_MODES)[number];
export type RdpCertificateMode = (typeof RDP_CERTIFICATE_MODES)[number];
export type RdpExecutionMode = (typeof RDP_EXECUTION_MODES)[number];

/** Browser-facing WebSocket path. The ticket is passed as query data. */
export const RDP_WS_PATH = "/ws/rdp";
/** IronRDP RDCleanPath WebSocket path (real RDP protocol in WASM). */
export const RDP_CLEANPATH_WS_PATH = "/ws/rdp/cleanpath";
/** Optional non-browser ticket subprotocol prefix. */
export const RDP_TICKET_PROTOCOL_PREFIX = "np-rdp.v1.";
/** Subprotocol requested by the official Guacamole.WebSocketTunnel. */
export const RDP_GUACAMOLE_SUBPROTOCOL = "guacamole";

/** RFC 1123-ish hostname or IP literal only; no scheme, userinfo or slash. */
export const RDP_TARGET_HOST_PATTERN = /^[A-Za-z0-9:.[\]_-]+$/;
/** SHA-256 fingerprint as 64 hex characters, optionally colon-separated. */
export const RDP_CERT_FINGERPRINT_PATTERN =
  /^(?:[A-Fa-f0-9]{64}|(?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2})$/;

/**
 * Admin target input. The browser never submits `rdpHost`/`rdpPort` or a
 * credential on the launch path; these fields are for the admin API only.
 * Credentials are intentionally absent from the model: a server-side
 * credential provider is still a blocker.
 */
export const RdpTargetInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    hostId: z.string().uuid(),
    applicationId: z.string().uuid().nullable().optional(),
    rdpHost: z.string().trim().min(1).max(253).regex(RDP_TARGET_HOST_PATTERN),
    rdpPort: z.number().int().min(1).max(65535).default(3389),
    domain: z.string().max(256).default(""),
    username: z.string().trim().min(1).max(256),
    security: z.enum(RDP_SECURITY_MODES).default("nla"),
    certificateMode: z.enum(RDP_CERTIFICATE_MODES).default("pinned"),
    certificateFingerprints: z
      .array(z.string().regex(RDP_CERT_FINGERPRINT_PATTERN))
      .max(16)
      .default([]),
    executionMode: z.enum(RDP_EXECUTION_MODES).default("desktop"),
    /** RemoteApp (RAIL) program; required when executionMode is remoteapp. */
    remoteAppProgram: z.string().trim().max(512).default(""),
    remoteAppArguments: z.string().max(2048).default(""),
    remoteAppWorkingDirectory: z.string().trim().max(512).default(""),
    width: z.number().int().min(640).max(7680).default(1920),
    height: z.number().int().min(480).max(4320).default(1080),
    dpi: z.number().int().min(72).max(240).default(96),
    enabled: z.boolean().default(true),
  })
  .strict();

export type RdpTargetInput = z.infer<typeof RdpTargetInputSchema>;

/** Never includes a host address, username or credential. */
export interface RdpTargetSummary {
  readonly id: string;
  readonly name: string;
  readonly hostId: string;
  readonly applicationId: string | null;
  readonly executionMode: RdpExecutionMode;
  readonly width: number;
  readonly height: number;
  readonly enabled: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Explicit truth table. `productAvailable` stays false until TR-003 M3 E1. */
export interface RdpCapabilitySnapshot {
  readonly tunnelScaffold: boolean;
  readonly realGuacdAcceptance: boolean;
  readonly browserClient: boolean;
  readonly rdpRendering: boolean;
  /** IronRDP RemoteApp/RAIL client path verified on the lab Windows host (host allow-list required). */
  readonly remoteApp: boolean;
  readonly printing: boolean;
  readonly audioOutput: boolean;
  readonly microphone: boolean;
  readonly driveRedirection: boolean;
  readonly multiMonitor: boolean;
  readonly rdsIntegration: boolean;
  readonly productRoute: boolean;
  readonly productAvailable: boolean;
}

export interface RdpTargetListResponse {
  readonly targets: readonly RdpTargetSummary[];
  readonly capabilities: RdpCapabilitySnapshot;
}

export interface RdpLaunchApplicationSummary {
  readonly id: string;
  readonly name: string;
  readonly kind: "desktop" | "application";
  readonly icon?: string;
}

export interface RdpLaunchPolicy {
  readonly audio: boolean;
  readonly microphone: boolean;
  readonly webcam: boolean;
  readonly printing: boolean;
  readonly fileTransfer: "disabled" | "upload" | "download" | "both";
  readonly clipboard: "disabled" | "read" | "write" | "readwrite";
}

export interface RdpLaunchResponse {
  /** Server-side launch record; the RDCleanPath WebSocket and wallpaper are bound to it. */
  readonly launchId: string;
  /** Session row created for this launch (chat, recording and portal events). */
  readonly sessionId: string;
  /** One-time browser session token for the optional RDP side-channel WS. */
  readonly wsToken: string;
  readonly ticket: string;
  /** ISO-8601; the ticket is one-time and short-lived. */
  readonly expiresAt: string;
  readonly ticketTtlSeconds: number;
  readonly protocol: "ironrdp";
  readonly wsPath: string;
  /** Server-pinned RDP destination reported by the authenticated host agent. */
  readonly destination: string;
  /** Display name of the host selected for this launch. */
  readonly hostName: string;
  readonly mode: RdpExecutionMode;
  /** Effective policy snapshot used by browser media, printing, chat and recording. */
  readonly policy: RdpLaunchPolicy;
  /** True when session recording was enabled in the effective policy at launch. */
  readonly recording: boolean;
  /** Linked Windows account created for the portal user on the target host. */
  readonly credentialHint: {
    readonly username: string;
    readonly domain: string;
    /** False when a shared desktop runs under an assigned Windows account. */
    readonly isOwnAccount: boolean;
  };
  /** Server-configured RemoteApp program; present only for remoteapp mode. */
  readonly remoteApp?: {
    readonly program: string;
    readonly arguments: string;
    readonly workingDirectory: string;
  };
  /** Authorized host wallpaper URL for RAIL mode (absent in desktop mode). */
  readonly wallpaperUrl?: string;
  readonly application: RdpLaunchApplicationSummary;
  readonly capabilities: RdpCapabilitySnapshot;
}
