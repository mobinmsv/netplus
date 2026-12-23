import { z } from "zod";
import { WINDOWS_ACCOUNT_TYPES, WINDOWS_SESSION_STATES } from "./discovery.js";

/**
 * Windows local account management contract (control plane ↔ host agent).
 *
 * Passwords exist only inside a create request and a single NetUserAdd call:
 * they are never logged, audited, returned or stored by NetPlus. All mutations
 * require an elevated agent; the agent refuses with BLOCKED_PRIVILEGE before
 * touching NetAPI otherwise. Administrators membership is never offered.
 */

export const WINDOWS_ACCOUNT_ACTIONS = ["list", "create", "delete", "set-enabled", "set-rdp", "set-password"] as const;
export type WindowsAccountAction = (typeof WINDOWS_ACCOUNT_ACTIONS)[number];

export const WINDOWS_ACCOUNT_ERROR_CODES = [
  "BLOCKED_PRIVILEGE",
  "ACCOUNT_EXISTS",
  "ACCOUNT_NOT_FOUND",
  "ACCOUNT_HAS_SESSION",
  "PROTECTED_ACCOUNT",
  "INVALID_USERNAME",
  "INVALID_PASSWORD",
  "INVALID_DESCRIPTION",
  "VALIDATION_FAILED",
  "PASSWORD_REJECTED",
  "RDP_GROUP_FAILED",
  "ACCOUNT_OPERATION_FAILED",
  "UNSUPPORTED_PLATFORM",
] as const;
export type WindowsAccountErrorCode = (typeof WINDOWS_ACCOUNT_ERROR_CODES)[number];

export const WINDOWS_ACCOUNT_USERNAME_MAX = 20;
export const WINDOWS_ACCOUNT_PASSWORD_MIN = 8;
export const WINDOWS_ACCOUNT_PASSWORD_MAX = 256;
export const WINDOWS_ACCOUNT_DESCRIPTION_MAX = 256;

/**
 * Local SAM username rules: 1..20 chars, no \ / [ ] : ; | = , + * ? < > ",
 * no control characters, not "." or "..", no trailing dot. Leading/trailing
 * spaces are rejected because Windows silently trims them.
 */
export function isValidWindowsUsername(value: string): boolean {
  if (value.length < 1 || value.length > WINDOWS_ACCOUNT_USERNAME_MAX) return false;
  if (value !== value.trim()) return false;
  if (value === "." || value === ".." || value.endsWith(".")) return false;
  return !/[\\/[\]:;|=,+*?"<>\u0000-\u001f\u007f]/.test(value);
}

export const WindowsAccountUsernameSchema = z
  .string()
  .min(1)
  .max(WINDOWS_ACCOUNT_USERNAME_MAX)
  .refine(isValidWindowsUsername, { message: "invalid_windows_username" });

export const WindowsAccountPasswordSchema = z
  .string()
  .min(WINDOWS_ACCOUNT_PASSWORD_MIN)
  .max(WINDOWS_ACCOUNT_PASSWORD_MAX);

export const WindowsAccountDescriptionSchema = z.string().max(WINDOWS_ACCOUNT_DESCRIPTION_MAX);

export const WindowsAccountSidSchema = z
  .string()
  .min(3)
  .max(184)
  .regex(/^S-1-5-\d+(-\d+)*$/i, "invalid_sid");

export const WindowsAccountCreateInputSchema = z
  .strictObject({
    username: WindowsAccountUsernameSchema,
    password: WindowsAccountPasswordSchema,
    description: WindowsAccountDescriptionSchema.optional(),
    rdp: z.boolean().default(false),
  });

export const WindowsAccountLinkInputSchema = z.strictObject({
  hostId: z.string().uuid(),
  sid: WindowsAccountSidSchema,
});

export type WindowsAccountLinkInput = z.infer<typeof WindowsAccountLinkInputSchema>;

export const WindowsAccountPayloadSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list"), payload: z.strictObject({}) }),
  z.strictObject({ action: z.literal("create"), payload: WindowsAccountCreateInputSchema }),
  z.strictObject({ action: z.literal("delete"), payload: z.strictObject({ sid: WindowsAccountSidSchema }) }),
  z.strictObject({
    action: z.literal("set-enabled"),
    payload: z.strictObject({ sid: WindowsAccountSidSchema, enabled: z.boolean() }),
  }),
  z.strictObject({
    action: z.literal("set-rdp"),
    payload: z.strictObject({ sid: WindowsAccountSidSchema, rdp: z.boolean() }),
  }),
  z.strictObject({
    action: z.literal("set-password"),
    payload: z.strictObject({ sid: WindowsAccountSidSchema, password: WindowsAccountPasswordSchema }),
  }),
]);

export type WindowsAccountActionPayload = z.infer<typeof WindowsAccountPayloadSchema>;
export type WindowsAccountCreateInput = z.infer<typeof WindowsAccountCreateInputSchema>;

export interface WindowsAccountSummary {
  /** Real SID resolved after creation; null only when enumeration could not resolve it. */
  sid: string | null;
  username: string;
  domain: string | null;
  accountType: (typeof WINDOWS_ACCOUNT_TYPES)[number];
  enabled: boolean | null;
  description: string | null;
  /** Local SAM accounts can be managed through NetAPI on this host. */
  local: boolean;
  groups: string[];
  administrators: boolean;
  remoteDesktopUsers: boolean;
  sessionIds: number[];
  sessionStates: (typeof WINDOWS_SESSION_STATES)[number][];
  /** Why this account may not be deleted/disabled, if it is protected. */
  protectedReason: string | null;
}

export interface WindowsAccountsData {
  elevated: boolean;
  accounts?: WindowsAccountSummary[];
  account?: WindowsAccountSummary;
}

export interface WindowsAccountError {
  code: WindowsAccountErrorCode;
  message: string;
}

/** Agent → control-plane result. Never carries a password. */
export type HostAccountsResultMessage =
  | { type: "host.accounts.result"; requestId: string; ok: true; data: WindowsAccountsData }
  | { type: "host.accounts.result"; requestId: string; ok: false; error: WindowsAccountError };

export const WindowsAccountSummarySchema = z
  .strictObject({
    sid: z.string().min(3).max(256).nullable(),
    username: z.string().min(1).max(256),
    domain: z.string().max(256).nullable(),
    accountType: z.enum(WINDOWS_ACCOUNT_TYPES),
    enabled: z.boolean().nullable(),
    description: z.string().max(WINDOWS_ACCOUNT_DESCRIPTION_MAX).nullable(),
    local: z.boolean(),
    groups: z.array(z.string().min(1).max(256)).max(64),
    administrators: z.boolean(),
    remoteDesktopUsers: z.boolean(),
    sessionIds: z.array(z.number().int().min(0).max(4_294_967_295)).max(64),
    sessionStates: z.array(z.enum(WINDOWS_SESSION_STATES)).max(64),
    protectedReason: z.string().max(128).nullable(),
  });

export const WindowsAccountsDataSchema = z
  .strictObject({
    elevated: z.boolean(),
    accounts: z.array(WindowsAccountSummarySchema).max(500).optional(),
    account: WindowsAccountSummarySchema.optional(),
  });
