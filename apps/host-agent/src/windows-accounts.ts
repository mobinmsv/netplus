import { createRequire } from "node:module";
import {
  WINDOWS_ACCOUNT_DESCRIPTION_MAX,
  WINDOWS_ACCOUNT_PASSWORD_MAX,
  WINDOWS_ACCOUNT_PASSWORD_MIN,
  isValidWindowsUsername,
  type HostAccountsResultMessage,
  type WindowsAccountCreateInput,
  type WindowsAccountError,
  type WindowsAccountErrorCode,
  type WindowsAccountSummary,
  type WindowsAccountsData,
} from "@netplus/shared";
import { collectWindowsDiscovery } from "./windows-discovery.js";
import { currentTokenElevation, currentUserSid } from "./wts-session.js";

/**
 * Windows local account management through koffi/netapi32.
 *
 * The agent runs non-elevated on this lab host, so every mutation first checks
 * the process token and returns BLOCKED_PRIVILEGE before calling NetAPI. No
 * arbitrary command, executable path or group name is accepted: the only group
 * this module ever edits is Remote Desktop Users (S-1-5-32-555), resolved to
 * its localized name, and Administrators is never offered.
 *
 * Passwords exist only in this module's call scope. They are never logged,
 * audited, returned, stored, or included in an error message.
 */

const requireHere = createRequire(import.meta.url);
const koffiModule = () => requireHere("koffi") as typeof import("koffi");

const UF_ACCOUNTDISABLE = 0x0002;
const UF_SCRIPT = 0x0001;
const USER_PRIV_USER = 1;
const LG_INCLUDE_INDIRECT = 0x1;
const MAX_PREFERRED_LENGTH = 0xffffffff;
const BUILTIN_ADMINISTRATORS = "S-1-5-32-544";
const BUILTIN_USERS = "S-1-5-32-545";
const BUILTIN_REMOTE_DESKTOP_USERS = "S-1-5-32-555";
const SID_TYPE_USER = 1;

const ERROR_ACCESS_DENIED = 5;
const ERROR_INVALID_PARAMETER = 87;
const ERROR_USER_EXISTS = 1316;
const ERROR_USER_NOT_FOUND = 1321;
const ERROR_PASSWORD_RESTRICTION = 1325;
const ERROR_SPECIAL_ACCOUNT = 1373;
const ERROR_SPECIAL_GROUP = 1374;
const ERROR_SPECIAL_USER = 1375;
const ERROR_MEMBER_NOT_IN_ALIAS = 1377;
const ERROR_MEMBER_IN_ALIAS = 1378;
const ERROR_NO_SUCH_MEMBER = 1387;
const NERR_BAD_PASSWORD = 2203;
const NERR_USER_NOT_FOUND = 2221;
const NERR_USER_EXISTS = 2224;
const NERR_PASSWORD_TOO_SHORT = 2245;

interface NativeApi {
  fn: Record<string, (...args: unknown[]) => unknown>;
}

let structsReady = false;
let native: NativeApi | null | undefined;

function structDefinitions(koffi: typeof import("koffi")): void {
  if (structsReady) return;
  // LPWSTR fields are void* so Buffers can be passed/decoded explicitly. The
  // x64 USER_INFO_1 layout is 56 bytes; koffi computes it per architecture.
  koffi.struct("NP_ACCT_USER_INFO_1", {
    usri1_name: "void*",
    usri1_password: "void*",
    usri1_password_age: "uint32",
    usri1_priv: "uint32",
    usri1_home_dir: "void*",
    usri1_comment: "void*",
    usri1_flags: "uint32",
    usri1_script_path: "void*",
  });
  koffi.struct("NP_ACCT_LGRMI_3", { lgrmi3_domainandname: "void*" });
  koffi.struct("NP_ACCT_LGRPI_0", { lgrui0_name: "void*" });
  koffi.struct("NP_ACCT_USER_INFO_1003", { usri1003_password: "void*" });
  structsReady = true;
}

function nativeApi(): NativeApi {
  if (native !== undefined) {
    if (!native) throw new AccountOperationError("UNSUPPORTED_PLATFORM", "Windows NetAPI is unavailable");
    return native;
  }
  if (process.platform !== "win32") {
    native = null;
    throw new AccountOperationError("UNSUPPORTED_PLATFORM", "Windows account management requires Windows");
  }
  try {
    const koffi = koffiModule();
    structDefinitions(koffi);
    const netapi32 = koffi.load("netapi32.dll");
    const advapi32 = koffi.load("advapi32.dll");
    const kernel32 = koffi.load("kernel32.dll");
    const fn: NativeApi["fn"] = {
      GetLastError: kernel32.func("uint32 __stdcall GetLastError()"),
      LocalFree: kernel32.func("void* __stdcall LocalFree(void *hMem)"),
      NetApiBufferFree: netapi32.func("uint32 __stdcall NetApiBufferFree(void *bufptr)"),
      NetUserAdd: netapi32.func(
        "uint32 __stdcall NetUserAdd(const char16_t *servername, uint32 level, void *buf, _Out_ uint32 *parm_err)",
      ),
      NetUserDel: netapi32.func("uint32 __stdcall NetUserDel(const char16_t *servername, const char16_t *username)"),
      NetUserSetInfo: netapi32.func(
        "uint32 __stdcall NetUserSetInfo(const char16_t *servername, const char16_t *username, uint32 level, void *buf, _Out_ uint32 *parm_err)",
      ),
      NetUserGetInfo: netapi32.func(
        "uint32 __stdcall NetUserGetInfo(const char16_t *servername, const char16_t *username, uint32 level, _Out_ void **bufptr)",
      ),
      NetUserGetLocalGroups: netapi32.func(
        "uint32 __stdcall NetUserGetLocalGroups(const char16_t *servername, const char16_t *username, uint32 level, uint32 flags, _Out_ void **bufptr, uint32 maxpref, _Out_ uint32 *entriesread, _Out_ uint32 *totalentries)",
      ),
      NetLocalGroupAddMembers: netapi32.func(
        "uint32 __stdcall NetLocalGroupAddMembers(const char16_t *servername, const char16_t *groupname, uint32 level, void *buf, uint32 totalentries)",
      ),
      NetLocalGroupDelMembers: netapi32.func(
        "uint32 __stdcall NetLocalGroupDelMembers(const char16_t *servername, const char16_t *groupname, uint32 level, void *buf, uint32 totalentries)",
      ),
      LookupAccountNameW: advapi32.func(
        "bool __stdcall LookupAccountNameW(const char16_t *system, const char16_t *account, void *sid, _Inout_ uint32 *cbSid, void *domain, _Inout_ uint32 *cchDomain, _Out_ int *use)",
      ),
      LookupAccountSidW: advapi32.func(
        "bool __stdcall LookupAccountSidW(const char16_t *system, void *sid, void *name, _Inout_ uint32 *cchName, void *domain, _Inout_ uint32 *cchDomain, _Out_ int *use)",
      ),
      ConvertSidToStringSidW: advapi32.func(
        "bool __stdcall ConvertSidToStringSidW(void *sid, _Out_ void **stringSid)",
      ),
      ConvertStringSidToSidW: advapi32.func(
        "bool __stdcall ConvertStringSidToSidW(const char16_t *stringSid, _Out_ void **sid)",
      ),
    };
    native = { fn };
    return native;
  } catch {
    native = null;
    throw new AccountOperationError("UNSUPPORTED_PLATFORM", "Windows NetAPI could not be loaded");
  }
}

class AccountOperationError extends Error {
  constructor(
    readonly code: WindowsAccountErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AccountOperationError";
  }
}

function decodeWide(pointer: unknown): string | null {
  if (!pointer) return null;
  return String(koffiModule().decode(pointer, "char16_t", -1));
}

function wideBuffer(value: string): Buffer {
  return Buffer.from(`${value}\0`, "utf16le");
}

function lastError(api: NativeApi): number {
  return Number(api.fn.GetLastError!());
}

function mapNetApiError(status: number): WindowsAccountErrorCode {
  if (status === ERROR_ACCESS_DENIED) return "BLOCKED_PRIVILEGE";
  if (status === ERROR_USER_EXISTS || status === NERR_USER_EXISTS) return "ACCOUNT_EXISTS";
  if (status === ERROR_USER_NOT_FOUND || status === NERR_USER_NOT_FOUND) return "ACCOUNT_NOT_FOUND";
  if (status === ERROR_INVALID_PARAMETER) return "VALIDATION_FAILED";
  if ([ERROR_PASSWORD_RESTRICTION, NERR_BAD_PASSWORD, NERR_PASSWORD_TOO_SHORT, 2246, 2247, 2248, 2249].includes(status)) {
    return "PASSWORD_REJECTED";
  }
  if ([ERROR_SPECIAL_ACCOUNT, ERROR_SPECIAL_GROUP, ERROR_SPECIAL_USER].includes(status)) return "PROTECTED_ACCOUNT";
  return "ACCOUNT_OPERATION_FAILED";
}

function operationError(status: number, context: string): AccountOperationError {
  const code = mapNetApiError(status);
  // The numeric NetAPI status is safe; no payload or password is included.
  return new AccountOperationError(code, `${context} failed (NetAPI ${status})`);
}

/**
 * Accounts that must never be deleted or disabled through the product, even by
 * an elevated administrator. SID identity, never a localized username.
 */
export function protectedAccountReason(sid: string | null, currentSid: string | null): string | null {
  if (!sid) return "UNRESOLVED_SID";
  const upper = sid.toUpperCase();
  if (currentSid && upper === currentSid.toUpperCase()) return "CURRENT_USER";
  if (upper === "S-1-5-18" || upper === "S-1-5-19" || upper === "S-1-5-20") return "SYSTEM_ACCOUNT";
  if (upper.startsWith("S-1-5-32-")) return "BUILTIN_GROUP";
  const rid = upper.split("-").at(-1);
  if (rid === "500") return "BUILTIN_ADMINISTRATOR";
  if (rid === "501") return "BUILTIN_GUEST";
  // DefaultAccount (503) and WDAGUtilityAccount (504) are OS-managed.
  if (rid === "503" || rid === "504") return "SYSTEM_MANAGED_ACCOUNT";
  return null;
}

export function mapNetApiStatusForTests(status: number): WindowsAccountErrorCode {
  return mapNetApiError(status);
}

function validatePassword(password: string): void {
  if (password.length < WINDOWS_ACCOUNT_PASSWORD_MIN || password.length > WINDOWS_ACCOUNT_PASSWORD_MAX) {
    throw new AccountOperationError("INVALID_PASSWORD", "Password must be between 8 and 256 characters");
  }
}

function validateCreate(input: WindowsAccountCreateInput): void {
  if (!isValidWindowsUsername(input.username)) {
    throw new AccountOperationError("INVALID_USERNAME", "Username is not a valid local Windows account name");
  }
  validatePassword(input.password);
  if (input.description !== undefined && input.description.length > WINDOWS_ACCOUNT_DESCRIPTION_MAX) {
    throw new AccountOperationError("INVALID_DESCRIPTION", "Description must be at most 256 characters");
  }
}

interface LocalAccountInfo {
  sid: string | null;
  name: string;
  domain: string | null;
  flags: number;
  description: string | null;
}

function lookupAccountName(name: string): { sid: string; domain: string | null } | null {
  const api = nativeApi();
  const sidBuffer = Buffer.alloc(256);
  const cbSid = [sidBuffer.length];
  const domainBuffer = Buffer.alloc(512);
  const cchDomain = [256];
  const use = [0];
  if (!api.fn.LookupAccountNameW!(null, name, sidBuffer, cbSid, domainBuffer, cchDomain, use)) return null;
  const text = [null];
  if (!api.fn.ConvertSidToStringSidW!(sidBuffer, text) || !text[0]) return null;
  try {
    return { sid: decodeWide(text[0])!, domain: decodeWide(domainBuffer) };
  } finally {
    api.fn.LocalFree!(text[0]);
  }
}

function lookupAccountSid(sid: string): { name: string; domain: string | null; use: number } | null {
  const api = nativeApi();
  const sidPointer = [null];
  if (!api.fn.ConvertStringSidToSidW!(sid, sidPointer) || !sidPointer[0]) return null;
  try {
    const nameBuffer = Buffer.alloc(512);
    const cchName = [256];
    const domainBuffer = Buffer.alloc(512);
    const cchDomain = [256];
    const use = [0];
    if (!api.fn.LookupAccountSidW!(null, sidPointer[0], nameBuffer, cchName, domainBuffer, cchDomain, use)) {
      return null;
    }
    return { name: decodeWide(nameBuffer) ?? "", domain: decodeWide(domainBuffer), use: use[0]! };
  } finally {
    api.fn.LocalFree!(sidPointer[0]);
  }
}

function readLocalAccount(name: string): LocalAccountInfo | null {
  const api = nativeApi();
  const buffer = [null];
  const status = Number(api.fn.NetUserGetInfo!(null, name, 1, buffer));
  if (status !== 0 || !buffer[0]) return null;
  try {
    const info = koffiModule().decode(buffer[0], "NP_ACCT_USER_INFO_1") as {
      usri1_name: unknown;
      usri1_comment: unknown;
      usri1_flags: number;
    };
    const samName = decodeWide(info.usri1_name) ?? name;
    const resolved = lookupAccountName(samName);
    return {
      sid: resolved?.sid ?? null,
      name: samName,
      domain: resolved?.domain ?? null,
      flags: Number(info.usri1_flags) || 0,
      description: decodeWide(info.usri1_comment),
    };
  } finally {
    api.fn.NetApiBufferFree!(buffer[0]);
  }
}

function readLocalGroups(username: string): string[] | null {
  const api = nativeApi();
  const buffer = [null];
  const entriesRead = [0];
  const totalEntries = [0];
  const status = Number(
    api.fn.NetUserGetLocalGroups!(
      null,
      username,
      0,
      LG_INCLUDE_INDIRECT,
      buffer,
      MAX_PREFERRED_LENGTH,
      entriesRead,
      totalEntries,
    ),
  );
  if (status !== 0 || !buffer[0]) return null;
  try {
    const count = Math.min(Number(entriesRead[0]) || 0, 128);
    if (count === 0) return [];
    const entries = koffiModule().decode(buffer[0], "NP_ACCT_LGRPI_0", count) as { lgrui0_name: unknown }[];
    const groups: string[] = [];
    for (const entry of Array.isArray(entries) ? entries : [entries]) {
      const name = decodeWide(entry.lgrui0_name);
      if (name && !groups.includes(name)) groups.push(name);
    }
    return groups;
  } finally {
    api.fn.NetApiBufferFree!(buffer[0]);
  }
}

/** Localized name of a well-known local group, resolved from its SID. */
function localGroupName(sid: string): string | null {
  const resolved = lookupAccountSid(sid);
  return resolved && resolved.name ? resolved.name : null;
}

const groupNameCache = new Map<string, string | null>();

/** Group names are stable for the process lifetime; avoid a syscall per row. */
function cachedLocalGroupName(sid: string): string | null {
  if (!groupNameCache.has(sid)) groupNameCache.set(sid, localGroupName(sid));
  return groupNameCache.get(sid) ?? null;
}

function groupMatches(groups: string[], localizedName: string | null, englishName: string): boolean {
  const wanted = new Set([englishName.toLowerCase()]);
  if (localizedName) wanted.add(localizedName.toLowerCase());
  return groups.some((group) => wanted.has(group.toLowerCase()));
}

export function groupMembershipFlags(
  groups: string[],
  administratorsName: string | null,
  remoteDesktopName: string | null,
): { administrators: boolean; remoteDesktopUsers: boolean } {
  return {
    administrators: groupMatches(groups, administratorsName, "Administrators"),
    remoteDesktopUsers: groupMatches(groups, remoteDesktopName, "Remote Desktop Users"),
  };
}

function summarize(
  info: LocalAccountInfo,
  currentSid: string | null,
  groups: string[] | null,
  sessionIds: number[],
  sessionStates: WindowsAccountSummary["sessionStates"],
): WindowsAccountSummary {
  const membership = groupMembershipFlags(
    groups ?? [],
    cachedLocalGroupName(BUILTIN_ADMINISTRATORS),
    cachedLocalGroupName(BUILTIN_REMOTE_DESKTOP_USERS),
  );
  return {
    sid: info.sid,
    username: info.name,
    domain: info.domain,
    accountType: "local",
    enabled: (info.flags & UF_ACCOUNTDISABLE) === 0,
    description: info.description,
    local: true,
    groups: (groups ?? []).slice(0, 64),
    administrators: membership.administrators,
    remoteDesktopUsers: membership.remoteDesktopUsers,
    sessionIds: sessionIds.slice(0, 64),
    sessionStates: sessionStates.slice(0, 64),
    protectedReason: protectedAccountReason(info.sid, currentSid),
  };
}

function listAccounts(): WindowsAccountsData {
  const report = collectWindowsDiscovery({ includeUsers: true });
  const elevated = currentTokenElevation()?.elevated ?? false;
  const currentSid = currentUserSid();
  const administratorsName = cachedLocalGroupName(BUILTIN_ADMINISTRATORS);
  const remoteDesktopName = cachedLocalGroupName(BUILTIN_REMOTE_DESKTOP_USERS);
  const accounts = report.users.map((account): WindowsAccountSummary => {
    const local = account.accountType === "local";
    const groups = local && account.username ? readLocalGroups(account.username) : null;
    const info = local && account.username ? readLocalAccount(account.username) : null;
    const membership = groupMembershipFlags(groups ?? [], administratorsName, remoteDesktopName);
    return {
      sid: account.sid,
      username: account.username,
      domain: account.domain,
      accountType: account.accountType,
      enabled: account.enabled,
      description: info?.description ?? null,
      local,
      groups: (groups ?? []).slice(0, 64),
      administrators: membership.administrators,
      remoteDesktopUsers: membership.remoteDesktopUsers,
      sessionIds: account.sessionIds.slice(0, 64),
      sessionStates: account.sessionStates.slice(0, 64),
      protectedReason: protectedAccountReason(account.sid, currentSid),
    };
  });
  return { elevated, accounts };
}

function requireElevated(): void {
  const elevation = currentTokenElevation();
  if (!elevation || !elevation.elevated) {
    throw new AccountOperationError(
      "BLOCKED_PRIVILEGE",
      "The host agent is not running elevated; Windows account changes require an Administrator token",
    );
  }
}

function resolveMutableAccount(sid: string): LocalAccountInfo {
  const currentSid = currentUserSid();
  const protection = protectedAccountReason(sid, currentSid);
  if (protection) throw new AccountOperationError("PROTECTED_ACCOUNT", `Account is protected (${protection})`);
  const resolved = lookupAccountSid(sid);
  if (!resolved || resolved.use !== SID_TYPE_USER) {
    throw new AccountOperationError("ACCOUNT_NOT_FOUND", "No local Windows user account matches this SID");
  }
  const info = readLocalAccount(resolved.name);
  if (!info || !info.sid || info.sid.toUpperCase() !== sid.toUpperCase()) {
    throw new AccountOperationError("ACCOUNT_NOT_FOUND", "No local Windows user account matches this SID");
  }
  return info;
}

function createAccount(input: WindowsAccountCreateInput): WindowsAccountsData {
  validateCreate(input);
  requireElevated();
  const api = nativeApi();
  if (readLocalAccount(input.username)) {
    throw new AccountOperationError("ACCOUNT_EXISTS", "A local account with this name already exists");
  }
  const nameBuffer = wideBuffer(input.username);
  const passwordBuffer = wideBuffer(input.password);
  const commentBuffer = wideBuffer(input.description ?? "");
  const infoBuffer = Buffer.alloc(koffiModule().sizeof("NP_ACCT_USER_INFO_1"));
  koffiModule().encode(infoBuffer, "NP_ACCT_USER_INFO_1", {
    usri1_name: nameBuffer,
    usri1_password: passwordBuffer,
    usri1_password_age: 0,
    usri1_priv: USER_PRIV_USER,
    usri1_home_dir: null,
    usri1_comment: input.description ? commentBuffer : null,
    usri1_flags: UF_SCRIPT,
    usri1_script_path: null,
  });
  const parmError = [0];
  let status: number;
  try {
    status = Number(api.fn.NetUserAdd!(null, 1, infoBuffer, parmError));
  } finally {
    // The password exists only for the NetUserAdd call.
    passwordBuffer.fill(0);
    infoBuffer.fill(0);
  }
  if (status !== 0) throw operationError(status, "NetUserAdd");

  const created = readLocalAccount(input.username);
  // NetUserAdd does not add the account to Users; without it the account has
  // no interactive-logon right and does not appear on the sign-in screen.
  for (const groupSid of requiredGroupSids(input.rdp)) {
    try {
      setLocalGroupMembership(input.username, groupSid, true);
    } catch (error) {
      // Do not leave a half-configured account behind. Report the failure;
      // if rollback also fails the message says so without exposing secrets.
      const rollback = Number(api.fn.NetUserDel!(null, input.username));
      const suffix = rollback === 0 ? "account rolled back" : `rollback failed (NetAPI ${rollback})`;
      const code = groupSid === BUILTIN_REMOTE_DESKTOP_USERS ? "RDP_GROUP_FAILED" : "ACCOUNT_OPERATION_FAILED";
      throw new AccountOperationError(code, `Local group ${groupSid} membership failed; ${suffix}`);
    }
  }
  if (!created) {
    throw new AccountOperationError(
      "ACCOUNT_OPERATION_FAILED",
      "The account was created but could not be read back for confirmation",
    );
  }
  return { elevated: true, account: summarize(created, currentUserSid(), readLocalGroups(created.name), [], []) };
}

/** Standard users get Users (interactive logon); RDP is an explicit opt-in. */
export function requiredGroupSids(rdp: boolean): string[] {
  return rdp ? [BUILTIN_USERS, BUILTIN_REMOTE_DESKTOP_USERS] : [BUILTIN_USERS];
}

function setRemoteDesktopAccess(username: string, enabled: boolean): void {
  setLocalGroupMembership(username, BUILTIN_REMOTE_DESKTOP_USERS, enabled);
}

function setLocalGroupMembership(username: string, groupSid: string, enabled: boolean): void {
  const api = nativeApi();
  const groupName = cachedLocalGroupName(groupSid);
  if (!groupName) {
    throw new AccountOperationError("ACCOUNT_OPERATION_FAILED", `Local group ${groupSid} is missing`);
  }
  const memberBuffer = Buffer.alloc(koffiModule().sizeof("NP_ACCT_LGRMI_3"));
  koffiModule().encode(memberBuffer, "NP_ACCT_LGRMI_3", { lgrmi3_domainandname: wideBuffer(username) });
  const status = Number(
    enabled
      ? api.fn.NetLocalGroupAddMembers!(null, groupName, 3, memberBuffer, 1)
      : api.fn.NetLocalGroupDelMembers!(null, groupName, 3, memberBuffer, 1),
  );
  const idempotent = enabled ? ERROR_MEMBER_IN_ALIAS : ERROR_MEMBER_NOT_IN_ALIAS;
  if (status !== 0 && status !== idempotent && status !== ERROR_NO_SUCH_MEMBER) {
    throw operationError(status, enabled ? "NetLocalGroupAddMembers" : "NetLocalGroupDelMembers");
  }
}

function setEnabled(sid: string, enabled: boolean): WindowsAccountsData {
  requireElevated();
  const info = resolveMutableAccount(sid);
  const api = nativeApi();
  const flags = enabled ? info.flags & ~UF_ACCOUNTDISABLE : info.flags | UF_ACCOUNTDISABLE;
  const flagsBuffer = Buffer.alloc(4);
  flagsBuffer.writeUInt32LE(flags >>> 0, 0);
  const parmError = [0];
  const status = Number(api.fn.NetUserSetInfo!(null, info.name, 1008, flagsBuffer, parmError));
  if (status !== 0) throw operationError(status, "NetUserSetInfo");
  const updated = readLocalAccount(info.name) ?? info;
  return { elevated: true, account: summarize(updated, currentUserSid(), readLocalGroups(updated.name), [], []) };
}

function setRdp(sid: string, enabled: boolean): WindowsAccountsData {
  requireElevated();
  const info = resolveMutableAccount(sid);
  setRemoteDesktopAccess(info.name, enabled);
  const updated = readLocalAccount(info.name) ?? info;
  return { elevated: true, account: summarize(updated, currentUserSid(), readLocalGroups(updated.name), [], []) };
}

function setPassword(sid: string, password: string): WindowsAccountsData {
  requireElevated();
  validatePassword(password);
  const info = resolveMutableAccount(sid);
  const api = nativeApi();
  const passwordBuffer = wideBuffer(password);
  const infoBuffer = Buffer.alloc(koffiModule().sizeof("NP_ACCT_USER_INFO_1003"));
  const parmError = [0];
  let status: number;
  try {
    koffiModule().encode(infoBuffer, "NP_ACCT_USER_INFO_1003", { usri1003_password: passwordBuffer });
    status = Number(api.fn.NetUserSetInfo!(null, info.name, 1003, infoBuffer, parmError));
  } finally {
    passwordBuffer.fill(0);
    infoBuffer.fill(0);
  }
  if (status !== 0) throw operationError(status, "NetUserSetInfo(password)");
  const updated = readLocalAccount(info.name) ?? info;
  return { elevated: true, account: summarize(updated, currentUserSid(), readLocalGroups(updated.name), [], []) };
}

function deleteAccount(sid: string): WindowsAccountsData {
  requireElevated();
  const info = resolveMutableAccount(sid);
  const report = collectWindowsDiscovery({ includeUsers: true });
  const live = report.users.find((account) => account.sid?.toUpperCase() === sid.toUpperCase());
  if (live && live.sessionIds.length > 0) {
    throw new AccountOperationError("ACCOUNT_HAS_SESSION", "The account has an active or disconnected Windows session");
  }
  const status = Number(nativeApi().fn.NetUserDel!(null, info.name));
  if (status !== 0) throw operationError(status, "NetUserDel");
  // Return the pre-delete identity so the control plane can audit a username
  // and the UI can refresh without inventing a tombstone.
  return { elevated: true, account: summarize(info, currentUserSid(), null, live?.sessionIds ?? [], live?.sessionStates ?? []) };
}

function errorResult(error: unknown): WindowsAccountError {
  if (error instanceof AccountOperationError) return { code: error.code, message: error.message.slice(0, 300) };
  return { code: "ACCOUNT_OPERATION_FAILED", message: "Windows account operation failed" };
}

/** Single entry point used by agent.ts. Never logs or returns the request. */
export function handleWindowsAccountsRequest(message: {
  requestId: string;
  action: "list" | "create" | "delete" | "set-enabled" | "set-rdp" | "set-password";
  payload: unknown;
}): HostAccountsResultMessage {
  const fail = (error: unknown): HostAccountsResultMessage => ({
    type: "host.accounts.result",
    requestId: message.requestId,
    ok: false,
    error: errorResult(error),
  });
  if (process.platform !== "win32") {
    return fail(new AccountOperationError("UNSUPPORTED_PLATFORM", "Windows account management requires Windows"));
  }
  try {
    switch (message.action) {
      case "list":
        return { type: "host.accounts.result", requestId: message.requestId, ok: true, data: listAccounts() };
      case "create":
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: createAccount(message.payload as WindowsAccountCreateInput),
        };
      case "delete":
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: deleteAccount((message.payload as { sid: string }).sid),
        };
      case "set-enabled":
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: setEnabled((message.payload as { sid: string }).sid, (message.payload as { enabled: boolean }).enabled),
        };
      case "set-rdp":
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: setRdp((message.payload as { sid: string }).sid, (message.payload as { rdp: boolean }).rdp),
        };
      case "set-password":
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: setPassword(
            (message.payload as { sid: string }).sid,
            (message.payload as { password: string }).password,
          ),
        };
    }
  } catch (error) {
    return fail(error);
  }
  // Only reachable if a caller bypasses control validation.
  return fail(new AccountOperationError("VALIDATION_FAILED", "Unsupported Windows account action"));
}
