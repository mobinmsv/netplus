import { z } from "zod";

/** Shared contracts for elevated host management used by RDP/RAIL. */

export const HOST_RDP_CERT_PATTERN = /^[A-Fa-f0-9]{64}$/;

export interface HostRdpInfo {
  readonly port: number;
  readonly certificateSha256: string;
  /** Whether the agent token can manage Windows accounts and the RemoteApp allow-list. */
  readonly managementElevated: boolean;
}

export interface RemoteAppSyncEntry {
  readonly applicationId: string;
  readonly name: string;
  readonly executablePath: string;
}

export interface RemoteAppSyncResult {
  readonly ok: boolean;
  readonly syncedPaths: string[];
  readonly error?: { readonly code: string; readonly message: string };
}

export interface HostWallpaperResult {
  readonly ok: boolean;
  readonly mimeType?: string;
  readonly sha256?: string;
  readonly dataBase64?: string;
  readonly error?: string;
}

export const RemoteAppSyncEntrySchema = z
  .strictObject({
    applicationId: z.string().uuid(),
    name: z.string().trim().min(1).max(120),
    executablePath: z.string().trim().min(1).max(1024),
  })
  .strict();

export const HostWallpaperRequestSchema = z
  .strictObject({
    sid: z.string().min(3).max(184).regex(/^S-1-5-\d+(-\d+)*$/i),
    username: z.string().min(1).max(256),
  })
  .strict();
