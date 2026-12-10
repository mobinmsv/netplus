import { spawn } from "node:child_process";
import { createRequire } from "node:module";

/**
 * Windows Terminal Services / token / job primitives used by the Session
 * Supervisor. Kept separate from the capture agent so Session 0 can supervise
 * workers without importing any capture/input code.
 *
 * Every handle is closed in a finally block. Tokens are never logged or
 * stringified. User SIDs are logged only as an identity check, never a token.
 */

const requireHere = createRequire(import.meta.url);
const koffiModule = () => requireHere("koffi") as typeof import("koffi");

const WTS_CURRENT_SERVER_HANDLE = null;
const WTS_INFO_CLASS = {
  WTSUserName: 5,
  WTSDomainName: 7,
  WTSClientName: 10,
  WTSIsRemoteSession: 29,
} as const;
const WTS_STATE_ACTIVE = 0;
const WTS_STATE_DISCONNECTED = 4;

const TOKEN_ASSIGN_PRIMARY = 0x0001;
const TOKEN_DUPLICATE = 0x0002;
const TOKEN_QUERY = 0x0008;
const MAXIMUM_ALLOWED = 0x02000000;
const SECURITY_IMPERSONATION = 2;
const TOKEN_PRIMARY = 1;
const TOKEN_USER_CLASS = 1;
const TOKEN_SESSION_ID_CLASS = 12;

const PROCESS_TERMINATE = 0x0001;
const PROCESS_SET_QUOTA = 0x0100;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const SYNCHRONIZE = 0x00100000;
const CREATE_SUSPENDED = 0x00000004;
const CREATE_UNICODE_ENVIRONMENT = 0x00000400;
const CREATE_NO_WINDOW = 0x08000000;
const LOGON_WITH_PROFILE = 0x00000001;
const WAIT_TIMEOUT = 0x00000102;
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
const JOB_OBJECT_LIMIT_ACTIVE_PROCESS = 0x00000008;
const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION = 9;
const JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION = 1;
const ERROR_ACCESS_DENIED = 5;
const ERROR_INVALID_PARAMETER = 87;
const ERROR_PRIVILEGE_NOT_HELD = 1314;

let structsReady = false;
let native: NativeApi | null | undefined;
let nativeError: string | null = null;

interface NativeApi {
  kernel32: ReturnType<ReturnType<typeof koffiModule>["load"]>;
  advapi32: ReturnType<ReturnType<typeof koffiModule>["load"]>;
  wtsapi32: ReturnType<ReturnType<typeof koffiModule>["load"]>;
  userenv: ReturnType<ReturnType<typeof koffiModule>["load"]>;
  fn: Record<string, (...args: unknown[]) => unknown>;
  startupInfoSize: number;
}

function structDefinitions(koffi: ReturnType<typeof koffiModule>): void {
  if (structsReady) return;
  koffi.struct("NP2_WTS_SESSION_INFOW", {
    SessionId: "uint32",
    pWinStationName: "void*",
    State: "int32",
  });
  koffi.struct("NP2_STARTUPINFOW", {
    cb: "uint32",
    lpReserved: "str16",
    lpDesktop: "str16",
    lpTitle: "str16",
    dwX: "uint32",
    dwY: "uint32",
    dwXSize: "uint32",
    dwYSize: "uint32",
    dwXCountChars: "uint32",
    dwYCountChars: "uint32",
    dwFillAttribute: "uint32",
    dwFlags: "uint32",
    wShowWindow: "uint16",
    cbReserved2: "uint16",
    lpReserved2: "void*",
    hStdInput: "void*",
    hStdOutput: "void*",
    hStdError: "void*",
  });
  koffi.struct("NP2_PROCESS_INFORMATION", {
    hProcess: "void*",
    hThread: "void*",
    dwProcessId: "uint32",
    dwThreadId: "uint32",
  });
  structsReady = true;
}

function load(): NativeApi | null {
  if (process.platform !== "win32") {
    nativeError = "SUPERVISOR_UNSUPPORTED_PLATFORM";
    return null;
  }
  if (native !== undefined) return native;
  try {
    const koffi = koffiModule();
    structDefinitions(koffi);
    const kernel32 = koffi.load("kernel32.dll");
    const advapi32 = koffi.load("advapi32.dll");
    const wtsapi32 = koffi.load("wtsapi32.dll");
    const userenv = koffi.load("userenv.dll");
    const fn: Record<string, (...args: unknown[]) => unknown> = {
      GetLastError: kernel32.func("uint32 __stdcall GetLastError()"),
      CloseHandle: kernel32.func("bool __stdcall CloseHandle(void *hObject)"),
      GetCurrentProcess: kernel32.func("void* __stdcall GetCurrentProcess()"),
      GetProcessId: kernel32.func("uint32 __stdcall GetProcessId(void *Process)"),
      ProcessIdToSessionId: kernel32.func(
        "bool __stdcall ProcessIdToSessionId(uint32 dwProcessId, _Out_ uint32 *pSessionId)",
      ),
      WTSGetActiveConsoleSessionId: kernel32.func("uint32 __stdcall WTSGetActiveConsoleSessionId()"),
      OpenProcess: kernel32.func(
        "void* __stdcall OpenProcess(uint32 dwDesiredAccess, bool bInheritHandle, uint32 dwProcessId)",
      ),
      WaitForSingleObject: kernel32.func(
        "uint32 __stdcall WaitForSingleObject(void *hHandle, uint32 dwMilliseconds)",
      ),
      GetProcessTimes: kernel32.func(
        "bool __stdcall GetProcessTimes(void *hProcess, _Out_ int64 *lpCreationTime, _Out_ int64 *lpExitTime, _Out_ int64 *lpKernelTime, _Out_ int64 *lpUserTime)",
      ),
      TerminateProcess: kernel32.func("bool __stdcall TerminateProcess(void *hProcess, uint32 uExitCode)"),
      ResumeThread: kernel32.func("uint32 __stdcall ResumeThread(void *hThread)"),
      CreateJobObjectW: kernel32.func("void* __stdcall CreateJobObjectW(void *lpJobAttributes, const char16_t *lpName)"),
      CreateMutexW: kernel32.func("void* __stdcall CreateMutexW(void *lpMutexAttributes, bool bInitialOwner, const char16_t *lpName)"),
      SetInformationJobObject: kernel32.func(
        "bool __stdcall SetInformationJobObject(void *hJob, int JobObjectInformationClass, void *lpJobObjectInformation, uint32 cbJobObjectInformationLength)",
      ),
      QueryInformationJobObject: kernel32.func(
        "bool __stdcall QueryInformationJobObject(void *hJob, int JobObjectInformationClass, void *lpJobObjectInformation, uint32 cbJobObjectInformationLength, _Out_ uint32 *lpReturnLength)",
      ),
      AssignProcessToJobObject: kernel32.func("bool __stdcall AssignProcessToJobObject(void *hJob, void *hProcess)"),
      TerminateJobObject: kernel32.func("bool __stdcall TerminateJobObject(void *hJob, uint32 uExitCode)"),
      OpenProcessToken: advapi32.func(
        "bool __stdcall OpenProcessToken(void *ProcessHandle, uint32 DesiredAccess, _Out_ void **TokenHandle)",
      ),
      DuplicateTokenEx: advapi32.func(
        "bool __stdcall DuplicateTokenEx(void *hExistingToken, uint32 dwDesiredAccess, void *lpTokenAttributes, int ImpersonationLevel, int TokenType, _Out_ void **phNewToken)",
      ),
      GetTokenInformation: advapi32.func(
        "bool __stdcall GetTokenInformation(void *TokenHandle, int TokenInformationClass, void *TokenInformation, uint32 TokenInformationLength, _Out_ uint32 *ReturnLength)",
      ),
      ConvertSidToStringSidW: advapi32.func(
        "bool __stdcall ConvertSidToStringSidW(void *Sid, _Out_ void **StringSid)",
      ),
      ConvertStringSidToSidW: advapi32.func(
        "bool __stdcall ConvertStringSidToSidW(const char16_t *StringSid, _Out_ void **Sid)",
      ),
      InitializeAcl: advapi32.func("bool __stdcall InitializeAcl(void *pAcl, uint32 nAclLength, uint32 dwAclRevision)"),
      AddAccessAllowedAceEx: advapi32.func(
        "bool __stdcall AddAccessAllowedAceEx(void *pAcl, uint32 dwAceRevision, uint32 AceFlags, uint32 AccessMask, void *pSid)",
      ),
      InitializeSecurityDescriptor: advapi32.func(
        "bool __stdcall InitializeSecurityDescriptor(void *pSecurityDescriptor, uint32 dwRevision)",
      ),
      SetSecurityDescriptorDacl: advapi32.func(
        "bool __stdcall SetSecurityDescriptorDacl(void *pSecurityDescriptor, bool bDaclPresent, void *pDacl, bool bDaclDefaulted)",
      ),
      SetNamedSecurityInfoW: advapi32.func(
        "uint32 __stdcall SetNamedSecurityInfoW(char16_t *pObjectName, int ObjectType, uint32 SecurityInfo, void *psidOwner, void *psidGroup, void *pDacl, void *pSacl)",
      ),
      GetNamedSecurityInfoW: advapi32.func(
        "uint32 __stdcall GetNamedSecurityInfoW(char16_t *pObjectName, int ObjectType, uint32 SecurityInfo, _Out_ void **ppSidOwner, _Out_ void **ppSidGroup, _Out_ void **ppDacl, _Out_ void **ppSacl, _Out_ void **ppSecurityDescriptor)",
      ),
      GetSecurityDescriptorOwner: advapi32.func(
        "bool __stdcall GetSecurityDescriptorOwner(void *pSecurityDescriptor, _Out_ void **ppSidOwner, _Out_ bool *lpbOwnerDefaulted)",
      ),
      LocalFree: kernel32.func("void* __stdcall LocalFree(void *hMem)"),
      CreateProcessAsUserW: advapi32.func(
        "bool __stdcall CreateProcessAsUserW(void *hToken, const char16_t *lpApplicationName, void *lpCommandLine, void *lpProcessAttributes, void *lpThreadAttributes, bool bInheritHandles, uint32 dwCreationFlags, void *lpEnvironment, const char16_t *lpCurrentDirectory, NP2_STARTUPINFOW *lpStartupInfo, NP2_PROCESS_INFORMATION *lpProcessInformation)",
      ),
      CreateProcessWithTokenW: advapi32.func(
        "bool __stdcall CreateProcessWithTokenW(void *hToken, uint32 dwLogonFlags, const char16_t *lpApplicationName, void *lpCommandLine, uint32 dwCreationFlags, void *lpEnvironment, const char16_t *lpCurrentDirectory, NP2_STARTUPINFOW *lpStartupInfo, NP2_PROCESS_INFORMATION *lpProcessInformation)",
      ),
      WTSEnumerateSessionsW: wtsapi32.func(
        "bool __stdcall WTSEnumerateSessionsW(void *hServer, uint32 Reserved, uint32 Version, _Out_ void **ppSessionInfo, _Out_ uint32 *pCount)",
      ),
      WTSQuerySessionInformationW: wtsapi32.func(
        "bool __stdcall WTSQuerySessionInformationW(void *hServer, uint32 SessionId, int WTSInfoClass, _Out_ void **ppBuffer, _Out_ uint32 *pBytesReturned)",
      ),
      WTSFreeMemory: wtsapi32.func("void __stdcall WTSFreeMemory(void *pMemory)"),
      WTSQueryUserToken: wtsapi32.func(
        "bool __stdcall WTSQueryUserToken(uint32 SessionId, _Out_ void **phToken)",
      ),
      CreateEnvironmentBlock: userenv.func(
        "bool __stdcall CreateEnvironmentBlock(_Out_ void **lpEnvironment, void *hToken, bool bInherit)",
      ),
      DestroyEnvironmentBlock: userenv.func("bool __stdcall DestroyEnvironmentBlock(void *lpEnvironment)"),
    };
    native = {
      kernel32,
      advapi32,
      wtsapi32,
      userenv,
      fn,
      startupInfoSize: koffi.sizeof("NP2_STARTUPINFOW"),
    };
    return native;
  } catch (error) {
    native = null;
    nativeError = `SUPERVISOR_NATIVE_LOAD_FAILED: ${(error as Error).message}`;
    return null;
  }
}

export class SessionSupervisorWin32Error extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly win32Code?: number,
  ) {
    super(message);
    this.name = "SessionSupervisorWin32Error";
  }
}

export interface WtsSessionInfo {
  windowsSessionId: number;
  station: string;
  state: number;
  active: boolean;
  username: string;
  domain: string;
  clientName?: string | null;
  remote?: boolean | null;
}

export interface SpawnWorkerInput {
  windowsSessionId: number;
  expectedUserSid: string;
  workerScript: string;
  nodePath: string;
  environment: Record<string, string>;
  workingDirectory: string;
}

export interface SpawnedWorkerProcess {
  pid: number;
  creationTime: bigint;
  windowsSessionId: number;
  userSid: string;
  tokenSource: "wts-token" | "current-token" | "current-process";
  job: unknown | null;
}

export interface JobStats {
  activeProcesses: number;
  totalProcesses: number;
  totalTerminatedProcesses: number;
  cpuTime100ns: bigint;
  peakJobMemoryBytes: bigint;
  peakProcessMemoryBytes: bigint;
}

function api(): NativeApi {
  const loaded = load();
  if (!loaded) throw new SessionSupervisorWin32Error("SUPERVISOR_UNAVAILABLE", nativeError ?? "Windows APIs unavailable");
  return loaded;
}

function lastError(a: NativeApi): number {
  return Number(a.fn.GetLastError!());
}

function close(a: NativeApi, handle: unknown): void {
  if (handle) a.fn.CloseHandle!(handle);
}

function decodeWide(pointer: unknown): string {
  if (!pointer) return "";
  const koffi = koffiModule();
  return String(koffi.decode(pointer, "char16_t", -1));
}

export function enumerateWtsSessions(): WtsSessionInfo[] {
  const a = api();
  const sessionsPtr = [null] as unknown[];
  const count = [0] as number[];
  if (!a.fn.WTSEnumerateSessionsW!(WTS_CURRENT_SERVER_HANDLE, 0, 1, sessionsPtr, count) || !sessionsPtr[0]) {
    throw new SessionSupervisorWin32Error(
      "WTS_ENUMERATE_FAILED",
      "WTSEnumerateSessionsW failed",
      lastError(a),
    );
  }
  try {
    const rows = koffiModule().decode(sessionsPtr[0], "NP2_WTS_SESSION_INFOW", Number(count[0] ?? 0)) as Array<{
      SessionId: number;
      pWinStationName: unknown;
      State: number;
    }>;
    return rows.map((row) => {
      const id = Number(row.SessionId);
      const username = sessionString(a, id, WTS_INFO_CLASS.WTSUserName);
      const domain = sessionString(a, id, WTS_INFO_CLASS.WTSDomainName);
      const clientName = sessionString(a, id, WTS_INFO_CLASS.WTSClientName);
      const remoteValue = sessionDword(a, id, WTS_INFO_CLASS.WTSIsRemoteSession);
      return {
        windowsSessionId: id,
        station: decodeWide(row.pWinStationName),
        state: Number(row.State),
        active: Number(row.State) === WTS_STATE_ACTIVE,
        username,
        domain,
        clientName: clientName || null,
        remote: remoteValue === null ? null : remoteValue !== 0,
      };
    });
  } finally {
    a.fn.WTSFreeMemory!(sessionsPtr[0]);
  }
}

function sessionString(a: NativeApi, sessionId: number, infoClass: number): string {
  const buffer = [null] as unknown[];
  const bytes = [0] as number[];
  if (!a.fn.WTSQuerySessionInformationW!(WTS_CURRENT_SERVER_HANDLE, sessionId, infoClass, buffer, bytes) || !buffer[0]) {
    return "";
  }
  try {
    return decodeWide(buffer[0]);
  } finally {
    a.fn.WTSFreeMemory!(buffer[0]);
  }
}

/** Reads a DWORD session property (e.g. WTSIsRemoteSession); null on failure. */
function sessionDword(a: NativeApi, sessionId: number, infoClass: number): number | null {
  const buffer = [null] as unknown[];
  const bytes = [0] as number[];
  if (!a.fn.WTSQuerySessionInformationW!(WTS_CURRENT_SERVER_HANDLE, sessionId, infoClass, buffer, bytes) || !buffer[0]) {
    return null;
  }
  try {
    if (Number(bytes[0] ?? 0) < 4) return null;
    return Number(koffiModule().decode(buffer[0], "uint32"));
  } finally {
    a.fn.WTSFreeMemory!(buffer[0]);
  }
}

export function closeNativeHandle(handle: unknown): void {
  if (!handle) return;
  const a = load();
  if (a) a.fn.CloseHandle!(handle);
}

export function activeConsoleSessionId(): number {
  return Number(api().fn.WTSGetActiveConsoleSessionId!());
}

export function currentWindowsSessionId(): number {
  const a = api();
  const out = [0] as number[];
  if (!a.fn.ProcessIdToSessionId!(process.pid, out)) {
    throw new SessionSupervisorWin32Error("PROCESS_SESSION_FAILED", "ProcessIdToSessionId failed", lastError(a));
  }
  return Number(out[0]);
}

export function processSessionId(pid: number): number | null {
  const a = api();
  const out = [0] as number[];
  return a.fn.ProcessIdToSessionId!(pid, out) ? Number(out[0]) : null;
}

/** WTSQueryUserToken requires LocalSystem + SE_TCB. */
export function queryUserToken(windowsSessionId: number): unknown | null {
  const a = api();
  const token = [null] as unknown[];
  if (!a.fn.WTSQueryUserToken!(windowsSessionId, token) || !token[0]) return null;
  return token[0];
}

export function duplicateCurrentToken(): unknown | null {
  const a = api();
  const current = [null] as unknown[];
  if (!a.fn.OpenProcessToken!(a.fn.GetCurrentProcess!(), TOKEN_DUPLICATE | TOKEN_QUERY, current) || !current[0]) {
    return null;
  }
  try {
    return duplicatePrimary(a, current[0]) ?? null;
  } finally {
    close(a, current[0]);
  }
}

function duplicatePrimary(a: NativeApi, token: unknown): unknown | null {
  const primary = [null] as unknown[];
  if (
    !a.fn.DuplicateTokenEx!(
      token,
      MAXIMUM_ALLOWED,
      null,
      SECURITY_IMPERSONATION,
      TOKEN_PRIMARY,
      primary,
    ) ||
    !primary[0]
  ) {
    return null;
  }
  return primary[0];
}

export interface TokenSecurity {
  integrityRid: number | null;
  appContainer: boolean | null;
  elevated: boolean | null;
  elevationType: number | null;
  groupsCount: number;
  adminGroup: "enabled" | "deny_only" | "absent";
  privilegesCount: number;
  /** SeDebugPrivilege is present in the token (enabled or disabled). */
  debugPrivilegePresent: boolean;
  /** SeDebugPrivilege is present and enabled (SE_PRIVILEGE_ENABLED). */
  debugPrivilegeEnabled: boolean;
}

function sidString(a: NativeApi, sid: unknown): string | null {
  if (!sid) return null;
  const text = [null] as unknown[];
  if (!a.fn.ConvertSidToStringSidW!(sid, text) || !text[0]) return null;
  try {
    return decodeWide(text[0]);
  } finally {
    a.fn.LocalFree!(text[0]);
  }
}

/** Read-only token security facts; no token handle leaves this function. */
export function currentTokenSecurity(): TokenSecurity {
  const a = api();
  const token = [null] as unknown[];
  if (!a.fn.OpenProcessToken!(a.fn.GetCurrentProcess!(), TOKEN_QUERY, token) || !token[0]) {
    throw new SessionSupervisorWin32Error("TOKEN_OPEN_FAILED", "OpenProcessToken failed", lastError(a));
  }
  try {
    const returned = [0] as number[];
    const readDword = (infoClass: number): number | null => {
      const buffer = Buffer.alloc(4);
      if (!a.fn.GetTokenInformation!(token[0], infoClass, buffer, buffer.length, returned)) return null;
      return buffer.readUInt32LE(0);
    };
    const elevatedValue = readDword(20 /* TokenElevation */);
    const elevationType = readDword(18 /* TokenElevationType */);
    const appContainerValue = readDword(29 /* TokenIsAppContainer */);

    let integrityRid: number | null = null;
    const integrity = Buffer.alloc(256);
    if (a.fn.GetTokenInformation!(token[0], 25 /* TokenIntegrityLevel */, integrity, integrity.length, returned)) {
      const koffi = koffiModule();
      const sid = koffi.decode(integrity, 0, "void*") as unknown;
      const sidText = sidString(a, sid);
      if (sidText) integrityRid = Number(sidText.split("-").at(-1)) || null;
    }

    let groupsCount = 0;
    let adminGroup: TokenSecurity["adminGroup"] = "absent";
    const groups = Buffer.alloc(64 * 1024);
    if (a.fn.GetTokenInformation!(token[0], 2 /* TokenGroups */, groups, groups.length, returned)) {
      const count = Math.min(512, groups.readUInt32LE(0));
      groupsCount = count;
      // TOKEN_GROUPS is a DWORD count, 4 bytes of padding, then
      // SID_AND_ATTRIBUTES entries (16 bytes on x64: 8-byte PSID + DWORD
      // attributes + 4-byte padding). Reading at offset 8 is essential; the
      // old offset 4 decoded garbage and silently reported "absent".
      const koffi = koffiModule();
      for (let index = 0; index < count; index++) {
        const offset = 8 + index * 16;
        if (offset + 16 > groups.length) break;
        const sid = koffi.decode(groups, offset, "void*") as unknown;
        const attributes = groups.readUInt32LE(offset + 8);
        if (sidString(a, sid) === "S-1-5-32-544") {
          adminGroup = (attributes & 0x10) !== 0 ? "deny_only" : "enabled";
          break;
        }
      }
    }

    let privilegesCount = 0;
    let debugPrivilegePresent = false;
    let debugPrivilegeEnabled = false;
    const privileges = Buffer.alloc(64 * 1024);
    if (a.fn.GetTokenInformation!(token[0], 3 /* TokenPrivileges */, privileges, privileges.length, returned)) {
      const count = Math.min(256, privileges.readUInt32LE(0));
      privilegesCount = count;
      // LUID_AND_ATTRIBUTES is 12 bytes (8-byte LUID + DWORD attributes); the
      // array starts after the 4-byte count (see A-01 in the 2026-12-10 audit).
      for (let index = 0; index < count; index++) {
        const offset = 4 + index * 12;
        if (offset + 12 > privileges.length) break;
        const luidLow = privileges.readUInt32LE(offset);
        const luidHigh = privileges.readUInt32LE(offset + 4);
        const attributes = privileges.readUInt32LE(offset + 8);
        if (luidLow === 20 /* SeDebugPrivilege */ && luidHigh === 0) {
          debugPrivilegePresent = true;
          debugPrivilegeEnabled = (attributes & 0x2) !== 0;
          break;
        }
      }
    }

    return {
      integrityRid,
      appContainer: appContainerValue === null ? null : appContainerValue !== 0,
      elevated: elevatedValue === null ? null : elevatedValue !== 0,
      elevationType,
      groupsCount,
      adminGroup,
      privilegesCount,
      debugPrivilegePresent,
      debugPrivilegeEnabled,
    };
  } finally {
    close(a, token[0]);
  }
}

export interface ProcessAccessProbe {
  query: boolean;
  terminate: boolean;
  queryError: number | null;
  terminateError: number | null;
}

/** Tests OpenProcess access only; never calls TerminateProcess. */
export function probeProcessAccess(pid: number): ProcessAccessProbe {
  const a = api();
  const query = a.fn.OpenProcess!(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
  const queryError = query ? null : lastError(a);
  if (query) close(a, query);
  const terminate = a.fn.OpenProcess!(PROCESS_TERMINATE, false, pid);
  const terminateError = terminate ? null : lastError(a);
  if (terminate) close(a, terminate);
  return { query: Boolean(query), terminate: Boolean(terminate), queryError, terminateError };
}

export function currentUserSid(): string | null {
  const a = api();
  const token = [null] as unknown[];
  if (!a.fn.OpenProcessToken!(a.fn.GetCurrentProcess!(), TOKEN_QUERY, token) || !token[0]) return null;
  try {
    return tokenUserSid(token[0]);
  } finally {
    close(a, token[0]);
  }
}

export function currentTokenElevation(): { elevated: boolean; type: number } | null {
  const a = api();
  const token = [null] as unknown[];
  if (!a.fn.OpenProcessToken!(a.fn.GetCurrentProcess!(), TOKEN_QUERY, token) || !token[0]) return null;
  try {
    const returned = [0] as number[];
    const elevatedBuffer = Buffer.alloc(4);
    const elevated = a.fn.GetTokenInformation!(token[0], 20 /* TokenElevation */, elevatedBuffer, 4, returned);
    const typeBuffer = Buffer.alloc(4);
    const typed = a.fn.GetTokenInformation!(token[0], 18 /* TokenElevationType */, typeBuffer, 4, returned);
    return {
      elevated: elevated ? elevatedBuffer.readUInt32LE(0) !== 0 : false,
      type: typed ? typeBuffer.readUInt32LE(0) : 0,
    };
  } finally {
    close(a, token[0]);
  }
}

function stringSid(a: NativeApi, value: string): unknown {
  const out = [null] as unknown[];
  if (!a.fn.ConvertStringSidToSidW!(value, out) || !out[0]) {
    throw new SessionSupervisorWin32Error("SID_CONVERT_FAILED", "cannot convert SID " + value, lastError(a));
  }
  return out[0];
}

/**
 * Replace the DACL of a directory with SYSTEM + Administrators only, and block
 * inheritance. The supervisor state directory drives a SYSTEM-level orphan
 * kill, so it must not be writable by standard users: ProgramData grants Users
 * Write with container inheritance by default.
 */
export function protectDirectory(path: string, sids: string[]): void {
  const a = api();
  if (sids.length === 0 || sids.length > 8) throw new SessionSupervisorWin32Error("ACL_SIDS_INVALID", "invalid SID list");
  const pointers = sids.map((sid) => stringSid(a, sid));
  try {
    const acl = Buffer.alloc(2048);
    if (!a.fn.InitializeAcl!(acl, acl.length, 2)) {
      throw new SessionSupervisorWin32Error("ACL_INIT_FAILED", "InitializeAcl failed", lastError(a));
    }
    for (const pointer of pointers) {
      // OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE, FILE_ALL_ACCESS.
      if (!a.fn.AddAccessAllowedAceEx!(acl, 2, 0x3, 0x001f01ff, pointer)) {
        throw new SessionSupervisorWin32Error("ACL_ADD_FAILED", "AddAccessAllowedAceEx failed", lastError(a));
      }
    }
    // SetNamedSecurityInfoW takes a PACL for pDacl, not a SECURITY_DESCRIPTOR.
    const result = Number(
      a.fn.SetNamedSecurityInfoW!(
        path,
        1 /* SE_FILE_OBJECT */,
        0x4 /* DACL_SECURITY_INFORMATION */ | 0x80000000 /* PROTECTED_DACL_SECURITY_INFORMATION */,
        null,
        null,
        acl,
        null,
      ),
    );
    if (result !== 0) {
      throw new SessionSupervisorWin32Error("ACL_APPLY_FAILED", "SetNamedSecurityInfoW failed", result);
    }
  } finally {
    for (const pointer of pointers) a.fn.LocalFree!(pointer);
  }
}

/** Reads the owner SID of a directory; null when it cannot be read. */
export function directoryOwnerSid(path: string): string | null {
  const a = api();
  const owner = [null] as unknown[];
  const group = [null] as unknown[];
  const dacl = [null] as unknown[];
  const sacl = [null] as unknown[];
  const descriptor = [null] as unknown[];
  const result = Number(
    a.fn.GetNamedSecurityInfoW!(
      path,
      1 /* SE_FILE_OBJECT */,
      0x1 /* OWNER_SECURITY_INFORMATION */,
      owner,
      group,
      dacl,
      sacl,
      descriptor,
    ),
  );
  if (result !== 0 || !descriptor[0]) return null;
  try {
    const sid = [null] as unknown[];
    const defaulted = [false] as boolean[];
    if (!a.fn.GetSecurityDescriptorOwner!(descriptor[0], sid, defaulted) || !sid[0]) return null;
    const text = [null] as unknown[];
    if (!a.fn.ConvertSidToStringSidW!(sid[0], text) || !text[0]) return null;
    try {
      return decodeWide(text[0]);
    } finally {
      a.fn.LocalFree!(text[0]);
    }
  } finally {
    a.fn.LocalFree!(descriptor[0]);
  }
}

/** State directories drive a SYSTEM-level orphan kill; keep them admin-only. */
export function protectDirectoryForSystem(path: string): void {
  protectDirectory(path, ["S-1-5-18", "S-1-5-32-544"]);
}

export interface SupervisorMutex {
  handle: unknown;
  alreadyExists: boolean;
}

/** A named mutex prevents a second supervisor from reaping/spawning on one host. */
export function acquireSupervisorMutex(name: string): SupervisorMutex | null {
  const a = api();
  const handle = a.fn.CreateMutexW!(null, true, name);
  if (!handle) return null;
  return { handle, alreadyExists: lastError(a) === 183 /* ERROR_ALREADY_EXISTS */ };
}

export function releaseSupervisorMutex(mutex: SupervisorMutex | null): void {
  if (!mutex) return;
  const a = load();
  if (a) a.fn.CloseHandle!(mutex.handle);
}

export function tokenSessionId(token: unknown): number | null {
  const a = api();
  const buffer = Buffer.alloc(4);
  const returned = [0] as number[];
  if (!a.fn.GetTokenInformation!(token, TOKEN_SESSION_ID_CLASS, buffer, buffer.length, returned)) {
    return null;
  }
  return buffer.readUInt32LE(0);
}

export function tokenUserSid(token: unknown): string | null {
  const a = api();
  const buffer = Buffer.alloc(256);
  const returned = [0] as number[];
  if (!a.fn.GetTokenInformation!(token, TOKEN_USER_CLASS, buffer, buffer.length, returned)) {
    return null;
  }
  // TOKEN_USER starts with SID_AND_ATTRIBUTES { PSID Sid; DWORD Attributes; }.
  const koffi = koffiModule();
  const sid = koffi.decode(buffer, 0, "void*") as unknown;
  if (!sid) return null;
  const text = [null] as unknown[];
  if (!a.fn.ConvertSidToStringSidW!(sid, text) || !text[0]) return null;
  try {
    return decodeWide(text[0]);
  } finally {
    a.fn.LocalFree!(text[0]);
  }
}

function readEnvironmentBlock(pointer: unknown): Record<string, string> {
  if (!pointer) return {};
  const koffi = koffiModule();
  const readUnit = koffi.decode as unknown as (value: unknown, offset: number, type: string) => number;
  const entries: Record<string, string> = {};
  let offset = 0;
  let chars: number[] = [];
  let emptyRun = 0;
  // Walk UTF-16 units until two consecutive NULs. Bounded to avoid a bad pointer
  // running forever; Windows environment blocks are capped far below this.
  for (let guard = 0; guard < 65536; guard++) {
    const unit = Number(readUnit(pointer, offset, "uint16"));
    offset += 2;
    if (unit === 0) {
      if (chars.length === 0) {
        emptyRun += 1;
        if (emptyRun >= 1) break;
        continue;
      }
      const entry = String.fromCharCode(...chars);
      chars = [];
      emptyRun = 0;
      const equals = entry.indexOf("=");
      if (equals > 0) entries[entry.slice(0, equals).toUpperCase()] = entry.slice(equals + 1);
      continue;
    }
    emptyRun = 0;
    chars.push(unit);
  }
  return entries;
}

function buildEnvironmentBlock(base: Record<string, string>, extra: Record<string, string>): Buffer {
  const merged = new Map<string, string>();
  for (const [key, value] of Object.entries({ ...base, ...extra })) {
    merged.set(key.toUpperCase(), `${key}=${value}`);
  }
  const sorted = [...merged.values()].sort((left, right) => left.toUpperCase().localeCompare(right.toUpperCase()));
  const text = `${sorted.join("\0")}\0\0`;
  if (text.length > 32767) throw new SessionSupervisorWin32Error("ENVIRONMENT_TOO_LARGE", "worker environment block exceeds the Windows limit");
  return Buffer.from(text, "utf16le");
}

function creationTime(a: NativeApi, processHandle: unknown): bigint | null {
  const created = [0n] as bigint[];
  const exited = [0n] as bigint[];
  const kernel = [0n] as bigint[];
  const user = [0n] as bigint[];
  if (!a.fn.GetProcessTimes!(processHandle, created, exited, kernel, user)) return null;
  return BigInt(created[0] ?? 0n);
}

export function processCreationTime(pid: number): bigint | null {
  const a = api();
  const handle = a.fn.OpenProcess!(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, false, pid);
  if (!handle) return null;
  try {
    return creationTime(a, handle);
  } finally {
    close(a, handle);
  }
}

export function processAlive(pid: number, expectedCreationTime: bigint | null): boolean {
  const a = api();
  const handle = a.fn.OpenProcess!(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, false, pid);
  if (!handle) {
    const code = lastError(a);
    if (code === ERROR_INVALID_PARAMETER || code === 0) return false;
    if (code === ERROR_ACCESS_DENIED) return true;
    return true;
  }
  try {
    if (expectedCreationTime === null || expectedCreationTime === 0n) return false;
    const actual = creationTime(a, handle);
    if (actual === null || actual !== expectedCreationTime) return false;
    return Number(a.fn.WaitForSingleObject!(handle, 0)) === WAIT_TIMEOUT;
  } finally {
    close(a, handle);
  }
}

export function terminateProcess(pid: number, expectedCreationTime: bigint | null): boolean {
  const a = api();
  const handle = a.fn.OpenProcess!(PROCESS_TERMINATE | SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
  if (!handle) return false;
  try {
    if (expectedCreationTime === null || expectedCreationTime === 0n) return false;
    const actual = creationTime(a, handle);
    if (actual === null || actual !== expectedCreationTime) return false;
    return Boolean(a.fn.TerminateProcess!(handle, 1));
  } finally {
    close(a, handle);
  }
}

function terminatePid(a: NativeApi, pid: number): void {
  // Only used for a process this supervisor created in the same call chain;
  // callers with a verified creation time must use terminateProcess instead.
  const handle = a.fn.OpenProcess!(PROCESS_TERMINATE, false, pid);
  if (!handle) return;
  try {
    a.fn.TerminateProcess!(handle, 1);
  } finally {
    close(a, handle);
  }
}

function createKillOnCloseJob(a: NativeApi): unknown {
  const job = a.fn.CreateJobObjectW!(null, null);
  if (!job) throw new SessionSupervisorWin32Error("JOB_CREATE_FAILED", "CreateJobObjectW failed", lastError(a));
  const info = Buffer.alloc(144);
  info.writeUInt32LE(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS, 16);
  info.writeUInt32LE(64, 40);
  if (!a.fn.SetInformationJobObject!(job, JOB_OBJECT_EXTENDED_LIMIT_INFORMATION, info, info.length)) {
    const code = lastError(a);
    close(a, job);
    throw new SessionSupervisorWin32Error("JOB_LIMIT_FAILED", "SetInformationJobObject failed", code);
  }
  return job;
}

function commandLineFor(nodePath: string, workerScript: string): Buffer {
  // CreateProcessAsUserW may modify the command line buffer.
  return Buffer.from(`"${nodePath}" "${workerScript}"\0`, "utf16le");
}

function spawnInfo(a: NativeApi, desktop: string): Record<string, unknown> {
  return {
    cb: a.startupInfoSize,
    lpReserved: null,
    lpDesktop: desktop,
    lpTitle: "",
    dwX: 0,
    dwY: 0,
    dwXSize: 0,
    dwYSize: 0,
    dwXCountChars: 0,
    dwYCountChars: 0,
    dwFillAttribute: 0,
    dwFlags: 0,
    wShowWindow: 0,
    cbReserved2: 0,
    lpReserved2: null,
    hStdInput: null,
    hStdOutput: null,
    hStdError: null,
  };
}

function verifyToken(a: NativeApi, token: unknown, expectedSession: number, expectedSid: string): void {
  const session = tokenSessionId(token);
  if (session !== expectedSession) {
    throw new SessionSupervisorWin32Error(
      "TOKEN_SESSION_MISMATCH",
      `token session ${session ?? "unknown"} does not match ${expectedSession}`,
    );
  }
  const sid = tokenUserSid(token);
  if (!sid) throw new SessionSupervisorWin32Error("TOKEN_SID_UNAVAILABLE", "cannot read the token user SID");
  if (sid.toUpperCase() !== expectedSid.toUpperCase()) {
    throw new SessionSupervisorWin32Error("TOKEN_SID_MISMATCH", "token SID does not match the target session user");
  }
}

export function spawnWorkerProcess(input: SpawnWorkerInput): SpawnedWorkerProcess {
  const a = api();
  const expectedSid = input.expectedUserSid;
  const currentSession = currentWindowsSessionId();
  let token: unknown | null = null;
  let tokenSource: SpawnedWorkerProcess["tokenSource"];
  let job: unknown | null = null;
  let primary: unknown | null = null;
  let envBlock: unknown | null = null;
  const processInfo = koffiModule().alloc("NP2_PROCESS_INFORMATION", 1);
  let created = false;

  try {
    token = queryUserToken(input.windowsSessionId);
    if (token) {
      tokenSource = "wts-token";
    } else if (input.windowsSessionId === currentSession) {
      token = duplicateCurrentToken();
      tokenSource = "current-token";
    } else {
      throw new SessionSupervisorWin32Error(
        "TOKEN_UNAVAILABLE",
        "WTSQueryUserToken failed; a SYSTEM service with SE_TCB is required for another user session",
      );
    }
    if (!token) throw new SessionSupervisorWin32Error("TOKEN_UNAVAILABLE", "cannot obtain a user token for the target session");

    verifyToken(a, token, input.windowsSessionId, expectedSid);
    primary = duplicatePrimary(a, token);
    if (!primary) throw new SessionSupervisorWin32Error("TOKEN_DUPLICATE_FAILED", "DuplicateTokenEx failed", lastError(a));

    if (!a.fn.CreateEnvironmentBlock!(envBlock = [null], primary, false) || !(envBlock as unknown[])[0]) {
      // Not fatal on all hosts; fall through with a minimal environment built
      // from the supervisor's allow-listed variables.
      envBlock = null;
    }
    const baseEnvironment = envBlock ? readEnvironmentBlock((envBlock as unknown[])[0]) : {};
    const environment = buildEnvironmentBlock(baseEnvironment, input.environment);
    job = createKillOnCloseJob(a);

    const startup = spawnInfo(a, "winsta0\\default");
    const commandLine = commandLineFor(input.nodePath, input.workerScript);
    const flags = CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED | CREATE_NO_WINDOW;
    created = Boolean(
      a.fn.CreateProcessAsUserW!(
        primary,
        null,
        commandLine,
        null,
        null,
        false,
        flags,
        environment,
        input.workingDirectory,
        startup,
        processInfo,
      ),
    );
    let spawnCode = created ? 0 : lastError(a);
    if (!created && spawnCode === ERROR_PRIVILEGE_NOT_HELD) {
      created = Boolean(
        a.fn.CreateProcessWithTokenW!(
          primary,
          LOGON_WITH_PROFILE,
          null,
          commandLine,
          flags,
          environment,
          input.workingDirectory,
          startup,
          processInfo,
        ),
      );
      spawnCode = created ? 0 : lastError(a);
    }
    if (!created && input.windowsSessionId === currentSession) {
      // Standalone developer fallback: the supervisor already runs as the
      // session user, so a normal spawn stays in the correct session. The
      // service path must use the token APIs above.
      tokenSource = "current-process";
      const child = spawn(input.nodePath, [input.workerScript], {
        cwd: input.workingDirectory,
        env: { ...process.env, ...input.environment },
        windowsHide: true,
        stdio: "ignore",
        detached: false,
      });
      child.unref();
      if (!child.pid) throw new SessionSupervisorWin32Error("PROCESS_SPAWN_FAILED", "spawn failed");
      const creation = processCreationTime(child.pid);
      if (!creation || creation === 0n) {
        child.kill("SIGKILL");
        throw new SessionSupervisorWin32Error(
          "CREATION_TIME_UNAVAILABLE",
          "fallback worker has no stable creation time",
        );
      }
      const actualSession = processSessionId(child.pid);
      if (actualSession !== input.windowsSessionId) {
        terminateProcess(child.pid, creation);
        throw new SessionSupervisorWin32Error(
          "WORKER_SESSION_MISMATCH",
          `fallback worker started in session ${actualSession ?? "unknown"}, expected ${input.windowsSessionId}`,
        );
      }
      const opened = a.fn.OpenProcess!(PROCESS_SET_QUOTA | PROCESS_TERMINATE | SYNCHRONIZE, false, child.pid);
      let assigned = false;
      if (opened) {
        try {
          assigned = Boolean(a.fn.AssignProcessToJobObject!(job, opened));
        } finally {
          close(a, opened);
        }
      }
      if (!assigned) {
        terminateProcess(child.pid, creation);
        throw new SessionSupervisorWin32Error(
          "JOB_ASSIGN_FAILED",
          "fallback worker could not be assigned to the kill-on-close job",
        );
      }
      const sid = processUserSidByPid(child.pid) ?? expectedSid;
      return {
        pid: child.pid,
        creationTime: creation ?? 0n,
        windowsSessionId: actualSession,
        userSid: sid,
        tokenSource,
        job,
      };
    }
    if (!created) {
      throw new SessionSupervisorWin32Error(
        "PROCESS_CREATE_FAILED",
        `CreateProcessAsUserW/CreateProcessWithTokenW failed (${spawnCode})`,
        spawnCode,
      );
    }

    const koffi = koffiModule();
    const info = koffi.decode(processInfo, "NP2_PROCESS_INFORMATION") as {
      hProcess: unknown;
      hThread: unknown;
      dwProcessId: number;
    };
    const pid = Number(info.dwProcessId);
    let creation: bigint | null = null;
    try {
      // The process is still suspended: verify the session before it can run a
      // single instruction, so a reused PID can never be mis-terminated later.
      const actualSession = processSessionId(pid);
      if (actualSession !== input.windowsSessionId) {
        a.fn.TerminateProcess!(info.hProcess, 1);
        throw new SessionSupervisorWin32Error(
          "WORKER_SESSION_MISMATCH",
          `worker started in session ${actualSession ?? "unknown"}, expected ${input.windowsSessionId}`,
        );
      }
      // Capture the creation time while the worker is still suspended; a
      // worker without a stable identity is terminated by handle, never by PID.
      creation = processCreationTime(pid);
      if (!creation || creation === 0n) {
        a.fn.TerminateProcess!(info.hProcess, 1);
        throw new SessionSupervisorWin32Error(
          "CREATION_TIME_UNAVAILABLE",
          "worker has no stable creation time; refusing to supervise it",
        );
      }
      if (!a.fn.AssignProcessToJobObject!(job, info.hProcess)) {
        throw new SessionSupervisorWin32Error("JOB_ASSIGN_FAILED", "AssignProcessToJobObject failed", lastError(a));
      }
      if (Number(a.fn.ResumeThread!(info.hThread)) === 0xffffffff) {
        throw new SessionSupervisorWin32Error("PROCESS_RESUME_FAILED", "ResumeThread failed", lastError(a));
      }
    } catch (error) {
      try {
        a.fn.TerminateProcess!(info.hProcess, 1);
      } catch {
        /* best effort */
      }
      throw error;
    } finally {
      close(a, info.hThread);
      close(a, info.hProcess);
    }

    return {
      pid,
      creationTime: creation ?? 0n,
      windowsSessionId: input.windowsSessionId,
      userSid: expectedSid,
      tokenSource,
      job,
    };
  } catch (error) {
    if (job) close(a, job);
    throw error;
  } finally {
    if (envBlock && (envBlock as unknown[])[0]) a.fn.DestroyEnvironmentBlock!((envBlock as unknown[])[0]);
    if (primary) close(a, primary);
    if (token) close(a, token);
  }
}

/** Best-effort SID of a process, used only to label a fallback spawn. */
function processUserSidByPid(pid: number): string | null {
  const a = api();
  const processHandle = a.fn.OpenProcess!(0x0400 /* PROCESS_QUERY_INFORMATION */, false, pid);
  if (!processHandle) return null;
  try {
    const token = [null] as unknown[];
    if (!a.fn.OpenProcessToken!(processHandle, TOKEN_QUERY, token) || !token[0]) return null;
    try {
      return tokenUserSid(token[0]);
    } finally {
      close(a, token[0]);
    }
  } finally {
    close(a, processHandle);
  }
}

export function terminateJob(job: unknown, reason: string): boolean {
  if (!job) return false;
  const a = api();
  return Boolean(a.fn.TerminateJobObject!(job, 1));
}

export function closeJob(job: unknown): void {
  if (!job) return;
  close(api(), job);
}

export function readJobStats(job: unknown): JobStats | null {
  if (!job) return null;
  const a = api();
  const basic = Buffer.alloc(48);
  const returned = [0] as number[];
  if (!a.fn.QueryInformationJobObject!(job, JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION, basic, basic.length, returned)) {
    return null;
  }
  const extended = Buffer.alloc(144);
  const returnedExtended = [0] as number[];
  const hasExtended = Boolean(
    a.fn.QueryInformationJobObject!(
      job,
      JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
      extended,
      extended.length,
      returnedExtended,
    ),
  );
  const user = basic.readBigInt64LE(0);
  const kernel = basic.readBigInt64LE(8);
  return {
    activeProcesses: basic.readUInt32LE(40),
    totalProcesses: basic.readUInt32LE(36),
    totalTerminatedProcesses: basic.readUInt32LE(44),
    cpuTime100ns: user + kernel,
    peakJobMemoryBytes: hasExtended ? extended.readBigUInt64LE(136) : 0n,
    peakProcessMemoryBytes: hasExtended ? extended.readBigUInt64LE(128) : 0n,
  };
}
