import { z } from "zod";

/** Windows SID string; the account identity used by the broker. */
export const WINDOWS_SID_PATTERN = /^S-1-5-\d+(-\d+)*$/;

export const WindowsLogonSchema = z
  .object({
    /** Local account name or domain account name; never trusted alone. */
    username: z.string().trim().min(1).max(256),
    /** Used only for the LogonUser call; never stored or logged. */
    password: z.string().min(1).max(500),
    /** "." or a machine name for a local account; a domain for a domain logon. */
    domain: z.string().trim().min(1).max(256).optional(),
  })
  .strict();
export type WindowsLogonInput = z.infer<typeof WindowsLogonSchema>;

export const WindowsIdentityLinkSchema = z
  .object({
    sid: z.string().trim().regex(WINDOWS_SID_PATTERN).max(256),
    username: z.string().trim().min(1).max(256),
    domain: z.string().trim().max(256).nullable().optional(),
    disabled: z.boolean().optional(),
  })
  .strict();
export type WindowsIdentityLinkInput = z.infer<typeof WindowsIdentityLinkSchema>;

export const BrokerSessionCreateSchema = z
  .object({
    applicationId: z.string().uuid(),
    monitorId: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  })
  .strict();
export type BrokerSessionCreateInput = z.infer<typeof BrokerSessionCreateSchema>;

export interface WindowsIdentity {
  sid: string;
  username: string;
  domain: string | null;
  provider: string;
  disabled: boolean;
}

/** Result of a Windows credential validation; contains no credential. */
export interface WindowsLogonResult {
  ok: boolean;
  sid?: string;
  username?: string;
  domain?: string | null;
  error?: "INVALID_CREDENTIALS" | "WINDOWS_AUTH_UNSUPPORTED" | "LOGON_FAILED";
}
