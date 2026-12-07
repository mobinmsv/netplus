/**
 * Pure shared-folder policy shared by the control plane and tests.
 *
 * A shared folder is org-scoped. The owner and administrators with
 * `files.manage` always write; an org-visible folder is readable by every
 * active user in the organization; a restricted folder needs a direct or
 * group grant. A write grant wins over a read grant and over org visibility.
 * There is no explicit deny grant in this slice.
 */
import { validateTransferFilename } from "./files.js";

export type SharedFolderVisibility = "org" | "restricted";
export type SharedFolderRole = "read" | "write";
export type SharedFolderPrincipalType = "user" | "group";

export interface SharedFolderGrant {
  principalType: SharedFolderPrincipalType;
  principalId: string;
  role: SharedFolderRole;
}

export type SharedFolderAccess = "none" | "read" | "write";

export interface SharedFolderAccessInput {
  userId: string;
  groupIds: readonly string[];
  ownerId: string;
  visibility: SharedFolderVisibility;
  grants: readonly SharedFolderGrant[];
  canManage: boolean;
}

export function resolveSharedFolderAccess(input: SharedFolderAccessInput): SharedFolderAccess {
  if (input.canManage || input.ownerId === input.userId) return "write";
  let grantedRead = false;
  for (const grant of input.grants) {
    const applies =
      grant.principalType === "user"
        ? grant.principalId === input.userId
        : input.groupIds.includes(grant.principalId);
    if (!applies) continue;
    if (grant.role === "write") return "write";
    grantedRead = true;
  }
  if (grantedRead) return "read";
  return input.visibility === "org" ? "read" : "none";
}

export function canDeleteSharedFolder(input: Pick<SharedFolderAccessInput, "userId" | "ownerId" | "canManage">): boolean {
  return input.canManage || input.ownerId === input.userId;
}

export const SHARED_FOLDER_NAME_MAX = 80;

export type SharedFolderNameResult =
  | { ok: true; name: string }
  | { ok: false; code: "FOLDER_NAME_INVALID" | "FOLDER_NAME_RESERVED" };

/** A folder is a display name, never a path component. */
export function validateSharedFolderName(input: string): SharedFolderNameResult {
  const result = validateTransferFilename(input);
  if (!result.ok) {
    return { ok: false, code: result.code === "FILE_NAME_RESERVED" ? "FOLDER_NAME_RESERVED" : "FOLDER_NAME_INVALID" };
  }
  if (result.filename.length > SHARED_FOLDER_NAME_MAX) return { ok: false, code: "FOLDER_NAME_INVALID" };
  return { ok: true, name: result.filename };
}

/** Byte accounting is inclusive: exactly filling the quota is allowed. */
export function sharedQuotaExceeded(usedBytes: number, incomingBytes: number, quotaBytes: number): boolean {
  return Math.max(0, usedBytes) + Math.max(0, incomingBytes) > Math.max(0, quotaBytes);
}
