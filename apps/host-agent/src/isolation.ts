import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { release } from "node:os";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import {
  evaluateApplicationKindForIsolation,
  evaluateHostIsolationLaunch,
  requirementForMode,
  summarizeIsolationHealth,
  type IsolationCheck,
  type IsolationHealth,
  type IsolationMode,
  type IsolationPolicyState,
} from "@netplus/shared";
import {
  buildAppLockerPolicy,
  buildWdacPolicy,
  classifyAppLockerReadback,
  evaluateExecutableApproval,
  loadIsolationPolicy,
  validatePolicyDocuments,
  type IsolationPolicyFile,
  type PolicyValidationResult,
} from "./isolation-policy.js";
import { appContainerBoundaryValue, measureAppContainerBoundary } from "./appcontainer.js";

/**
 * Windows isolation primitives for the host agent.
 *
 * This module is intentionally small and explicit about what it proves:
 *
 * - `CreateRestrictedToken` with `DISABLE_MAX_PRIVILEGE` and disabled
 *   administrators SIDs gives the child a least-privilege token.
 * - A Job Object applies lifetime, active-process, memory and UI limits.
 * - `CreateDesktop`/`SetThreadDesktop` create and verify a private desktop.
 * - NTFS ACLs are applied with `SetNamedSecurityInfoW` (not shelling out to
 *   icacls), with a safe path check under a configured root.
 *
 * Important boundary limit: a restricted token alone is NOT a per-user file
 * boundary. The same user SID remains in the token, so files outside the
 * session directory are still reachable through the user's own ACLs. A real
 * per-session file boundary requires an AppContainer (or a distinct Windows
 * identity). AppContainer is probed here but not yet used for launches, so
 * health reports `fileBoundary: "acl-only"` and the production gate refuses
 * restricted sessions unless an operator explicitly permits the weaker lab
 * profile. This is deliberate fail-closed behaviour, not silent enforcement.
 */

export class IsolationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly win32Code?: number,
  ) {
    super(message);
    this.name = "IsolationError";
  }
}

export interface IsolationLimits {
  activeProcessLimit: number;
  processMemoryMb: number;
  jobMemoryMb: number;
  /** Apply JOB_OBJECT_UILIMIT_* restrictions. */
  uiRestrictions: boolean;
}

export const DEFAULT_ISOLATION_LIMITS: IsolationLimits = {
  activeProcessLimit: 4,
  processMemoryMb: 768,
  jobMemoryMb: 1536,
  uiRestrictions: true,
};

export interface IsolationHostConfig {
  mode: IsolationMode;
  root: string;
  /** Optional approved-executable policy path; validated by isolation-policy.ts. */
  policyPath?: string | null;
  /** Lab-only escape hatch: allow ACL-only file isolation. */
  allowAclOnlyFileBoundary?: boolean;
}

export interface IsolatedProcess {
  pid: number;
  /** Resolves with the process exit code, or null if it could not be observed. */
  wait: () => Promise<number | null>;
  onExit: (listener: (code: number | null) => void) => void;
  terminate: () => Promise<void>;
  sessionDirectory: string | null;
  privateDesktop: string | null;
}

interface Win32Api {
  kernel32: unknown;
  advapi32: unknown;
  user32: unknown;
  userenv: unknown | null;
  fn: Record<string, (...args: unknown[]) => unknown>;
  structs: {
    startupInfo: string;
    processInfo: string;
    securityAttributes: string;
    sidAndAttributes: string;
  };
  sizes: {
    startupInfo: number;
    securityAttributes: number;
  };
}

let apiCache: Win32Api | null | undefined;
let apiError: string | null = null;
let userSidCache: string | null = null;
const requireHere = createRequire(import.meta.url);
const koffiModule = () => requireHere("koffi") as typeof import("koffi");

function structDefinitions(koffi: typeof import("koffi")): void {
  koffi.struct("NETPLUS_SID_AND_ATTRIBUTES", { Sid: "void*", Attributes: "uint32" });
  koffi.struct("NETPLUS_STARTUPINFOW", {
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
  koffi.struct("NETPLUS_PROCESS_INFORMATION", {
    hProcess: "void*",
    hThread: "void*",
    dwProcessId: "uint32",
    dwThreadId: "uint32",
  });
  koffi.struct("NETPLUS_SECURITY_ATTRIBUTES", {
    nLength: "uint32",
    lpSecurityDescriptor: "void*",
    bInheritHandle: "bool",
  });
}

function loadApi(): Win32Api | null {
  if (process.platform !== "win32") {
    apiError = "ISOLATION_UNSUPPORTED_PLATFORM: Windows APIs are unavailable on this platform";
    return null;
  }
  if (apiCache !== undefined) return apiCache;
  try {
    // Lazy require keeps the pure policy module importable on non-Windows CI.
    const koffi = koffiModule();
    structDefinitions(koffi);
    const kernel32 = koffi.load("kernel32.dll");
    const advapi32 = koffi.load("advapi32.dll");
    const user32 = koffi.load("user32.dll");
    let userenv: unknown = null;
    try {
      userenv = koffi.load("userenv.dll");
    } catch {
      userenv = null;
    }
    const fn: Record<string, (...args: unknown[]) => unknown> = {
      GetCurrentProcess: kernel32.func("void* __stdcall GetCurrentProcess()"),
      GetCurrentThreadId: kernel32.func("uint32 __stdcall GetCurrentThreadId()"),
      GetLastError: kernel32.func("uint32 __stdcall GetLastError()"),
      CloseHandle: kernel32.func("bool __stdcall CloseHandle(void *hObject)"),
      LocalFree: kernel32.func("void* __stdcall LocalFree(void *hMem)"),
      WaitForSingleObject: kernel32.func("uint32 __stdcall WaitForSingleObject(void *hHandle, uint32 dwMilliseconds)"),
      GetExitCodeProcess: kernel32.func("bool __stdcall GetExitCodeProcess(void *hProcess, _Out_ uint32 *lpExitCode)"),
      TerminateProcess: kernel32.func("bool __stdcall TerminateProcess(void *hProcess, uint32 uExitCode)"),
      ResumeThread: kernel32.func("uint32 __stdcall ResumeThread(void *hThread)"),
      CreateJobObjectW: kernel32.func("void* __stdcall CreateJobObjectW(void *lpJobAttributes, const char16_t *lpName)"),
      SetInformationJobObject: kernel32.func(
        "bool __stdcall SetInformationJobObject(void *hJob, int JobObjectInformationClass, void *lpJobObjectInformation, uint32 cbJobObjectInformationLength)",
      ),
      AssignProcessToJobObject: kernel32.func("bool __stdcall AssignProcessToJobObject(void *hJob, void *hProcess)"),
      TerminateJobObject: kernel32.func("bool __stdcall TerminateJobObject(void *hJob, uint32 uExitCode)"),
      OpenProcessToken: advapi32.func("bool __stdcall OpenProcessToken(void *ProcessHandle, uint32 DesiredAccess, _Out_ void **TokenHandle)"),
      CreateRestrictedToken: advapi32.func(
        "bool __stdcall CreateRestrictedToken(void *ExistingTokenHandle, uint32 Flags, uint32 DisableSidCount, NETPLUS_SID_AND_ATTRIBUTES *SidsToDisable, uint32 DeletePrivilegeCount, void *PrivilegesToDelete, uint32 RestrictedSidCount, NETPLUS_SID_AND_ATTRIBUTES *SidsToRestrict, _Out_ void **NewTokenHandle)",
      ),
      ConvertStringSidToSidW: advapi32.func(
        "bool __stdcall ConvertStringSidToSidW(const char16_t *StringSid, _Out_ void **Sid)",
      ),
      ConvertSidToStringSidW: advapi32.func(
        "bool __stdcall ConvertSidToStringSidW(void *Sid, _Out_ void **StringSid)",
      ),
      GetTokenInformation: advapi32.func(
        "bool __stdcall GetTokenInformation(void *TokenHandle, int TokenInformationClass, void *TokenInformation, uint32 TokenInformationLength, _Out_ uint32 *ReturnLength)",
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
      CreateProcessAsUserW: advapi32.func(
        "bool __stdcall CreateProcessAsUserW(void *hToken, const char16_t *lpApplicationName, void *lpCommandLine, void *lpProcessAttributes, void *lpThreadAttributes, bool bInheritHandles, uint32 dwCreationFlags, void *lpEnvironment, const char16_t *lpCurrentDirectory, NETPLUS_STARTUPINFOW *lpStartupInfo, NETPLUS_PROCESS_INFORMATION *lpProcessInformation)",
      ),
      CreateDesktopW: user32.func(
        "void* __stdcall CreateDesktopW(const char16_t *lpszDesktop, const char16_t *lpszDevice, void *pDevmode, uint32 dwFlags, uint32 dwDesiredAccess, NETPLUS_SECURITY_ATTRIBUTES *lpsa)",
      ),
      CloseDesktop: user32.func("bool __stdcall CloseDesktop(void *hDesktop)"),
      GetThreadDesktop: user32.func("void* __stdcall GetThreadDesktop(uint32 dwThreadId)"),
      SetThreadDesktop: user32.func("bool __stdcall SetThreadDesktop(void *hDesktop)"),
      GetForegroundWindow: user32.func("uintptr_t __stdcall GetForegroundWindow()"),
      GetWindowThreadProcessId: user32.func(
        "uint32 __stdcall GetWindowThreadProcessId(uintptr_t hWnd, _Out_ uint32 *lpdwProcessId)",
      ),
    };
    if (userenv) {
      fn.DeriveAppContainerSidFromAppContainerName = (userenv as { func: (proto: string) => (...args: unknown[]) => unknown }).func(
        "int32 __stdcall DeriveAppContainerSidFromAppContainerName(const char16_t *pszAppContainerName, _Out_ void **ppSidAppContainerSid)",
      );
    }
    const api: Win32Api = {
      kernel32,
      advapi32,
      user32,
      userenv,
      fn,
      structs: {
        startupInfo: "NETPLUS_STARTUPINFOW",
        processInfo: "NETPLUS_PROCESS_INFORMATION",
        securityAttributes: "NETPLUS_SECURITY_ATTRIBUTES",
        sidAndAttributes: "NETPLUS_SID_AND_ATTRIBUTES",
      },
      sizes: {
        startupInfo: koffi.sizeof("NETPLUS_STARTUPINFOW"),
        securityAttributes: koffi.sizeof("NETPLUS_SECURITY_ATTRIBUTES"),
      },
    };
    apiCache = api;
    return api;
  } catch (error) {
    apiCache = null;
    apiError = `ISOLATION_NATIVE_LOAD_FAILED: ${(error as Error).message}`;
    return null;
  }
}

function lastError(api: Win32Api): number {
  return Number(api.fn.GetLastError!());
}

function win32Message(code: number): string {
  return `Win32 error ${code}`;
}

function closeHandle(api: Win32Api, handle: unknown): void {
  if (handle) {
    try {
      api.fn.CloseHandle!(handle);
    } catch {
      /* closing is best effort */
    }
  }
}

function freeLocal(api: Win32Api, pointer: unknown): void {
  if (pointer) {
    try {
      api.fn.LocalFree!(pointer);
    } catch {
      /* freeing is best effort */
    }
  }
}

function decodeSid(api: Win32Api, pointer: unknown): string {
  const text = koffiModule().decode(pointer, "char16_t", -1) as string;
  freeLocal(api, pointer);
  return text;
}

function sidPtr(api: Win32Api, sid: string): unknown {
  const out = [null] as unknown[];
  if (!api.fn.ConvertStringSidToSidW!(sid, out) || !out[0]) {
    throw new IsolationError("ISOLATION_SID_INVALID", `Could not parse SID ${sid}`, lastError(api));
  }
  return out[0];
}

function currentUserSid(api: Win32Api): string {
  if (userSidCache) return userSidCache;
  const token = [null] as unknown[];
  // TOKEN_QUERY
  if (!api.fn.OpenProcessToken!(api.fn.GetCurrentProcess!(), 0x0008, token) || !token[0]) {
    throw new IsolationError("ISOLATION_TOKEN_OPEN_FAILED", "OpenProcessToken failed", lastError(api));
  }
  try {
    const needed = [0] as number[];
    api.fn.GetTokenInformation!(token[0], 1, null, 0, needed);
    const buffer = Buffer.alloc(Number(needed[0]));
    if (!api.fn.GetTokenInformation!(token[0], 1, buffer, buffer.length, needed)) {
      throw new IsolationError("ISOLATION_TOKEN_QUERY_FAILED", "GetTokenInformation(TokenUser) failed", lastError(api));
    }
    // TOKEN_USER begins with SID_AND_ATTRIBUTES { PSID Sid; DWORD Attributes }.
    // Decode the pointer, not the pointer+attributes as one integer; the
    // 32-bit build and a nonzero Attributes field would corrupt the number.
    const sid = koffiModule().decode(buffer, 0, "void*") as unknown;
    const out = [null] as unknown[];
    if (!sid || !api.fn.ConvertSidToStringSidW!(sid, out) || !out[0]) {
      throw new IsolationError("ISOLATION_SID_INVALID", "ConvertSidToStringSidW failed", lastError(api));
    }
    const text = decodeSid(api, out[0]);
    userSidCache = text;
    return text;
  } finally {
    closeHandle(api, token[0]);
  }
}

/** Exported for diagnostics/tests. */
export function getCurrentWindowsUserSid(): string {
  const api = loadApi();
  if (!api) throw new IsolationError("ISOLATION_NATIVE_UNAVAILABLE", apiError ?? "native API unavailable");
  return currentUserSid(api);
}

/**
 * Builds an explicit DACL. `inherit` applies object/container inheritance to
 * directories; files use a leaf ACL.
 */
function buildAcl(api: Win32Api, sids: readonly string[], inherit: boolean): Buffer {
  const acl = Buffer.alloc(4096);
  if (!api.fn.InitializeAcl!(acl, acl.length, 2)) {
    throw new IsolationError("ISOLATION_ACL_INIT_FAILED", "InitializeAcl failed", lastError(api));
  }
  const flags = inherit ? 0x1 | 0x2 : 0;
  for (const sid of sids) {
    const ptr = sidPtr(api, sid);
    if (!api.fn.AddAccessAllowedAceEx!(acl, 2, flags, 0x001f01ff, ptr)) {
      throw new IsolationError("ISOLATION_ACL_ACE_FAILED", `AddAccessAllowedAceEx failed for ${sid}`, lastError(api));
    }
    freeLocal(api, ptr);
  }
  return acl;
}

function applyDirectoryAcl(api: Win32Api, path: string, sids: readonly string[]): void {
  const acl = buildAcl(api, sids, true);
  // SE_FILE_OBJECT = 1, DACL_SECURITY_INFORMATION = 4,
  // PROTECTED_DACL_SECURITY_INFORMATION = 0x80000000 (stops inheritance).
  const rc = Number(
    api.fn.SetNamedSecurityInfoW!(
      Buffer.from(`${path}\0`, "utf16le"),
      1,
      0x80000004,
      null,
      null,
      acl,
      null,
    ),
  );
  if (rc !== 0) {
    throw new IsolationError("ISOLATION_ACL_APPLY_FAILED", `SetNamedSecurityInfoW failed (${rc})`, rc);
  }
}

/** Pure path check, exported for unit tests. */
export function sessionDirectoryPath(root: string, sessionId: string): string {
  if (!isAbsolute(root)) throw new IsolationError("ISOLATION_ROOT_NOT_ABSOLUTE", "Isolation root must be an absolute path");
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(sessionId) || sessionId === "." || sessionId === "..") {
    throw new IsolationError("ISOLATION_SESSION_ID_INVALID", "Session id contains unsafe path characters");
  }
  const candidate = resolve(root, sessionId);
  const rel = relative(root, candidate);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel) || rel.includes(`..${sep}`)) {
    throw new IsolationError("ISOLATION_PATH_ESCAPE", "Session directory escapes the configured isolation root");
  }
  return candidate;
}

/**
 * Creates a per-session directory under the configured root and applies a
 * protected NTFS DACL: current user, SYSTEM, Administrators and any explicit
 * AppContainer SID. No secrets are written here.
 */
export function provisionSessionDirectory(root: string, sessionId: string, extraSids: readonly string[] = []): string {
  const api = loadApi();
  if (!api) throw new IsolationError("ISOLATION_NATIVE_UNAVAILABLE", apiError ?? "native API unavailable");
  const directory = sessionDirectoryPath(root, sessionId);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  applyDirectoryAcl(api, root, [currentUserSid(api), "S-1-5-18", "S-1-5-32-544"]);
  applyDirectoryAcl(api, directory, [currentUserSid(api), "S-1-5-18", "S-1-5-32-544", ...extraSids]);
  return directory;
}

function createRestrictedToken(api: Win32Api): unknown {
  const token = [null] as unknown[];
  // TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_QUERY
  if (!api.fn.OpenProcessToken!(api.fn.GetCurrentProcess!(), 0x0001 | 0x0002 | 0x0008, token) || !token[0]) {
    throw new IsolationError("ISOLATION_TOKEN_OPEN_FAILED", "OpenProcessToken failed", lastError(api));
  }
  try {
    const adminSid = sidPtr(api, "S-1-5-32-544");
    const adminMember = sidPtr(api, "S-1-5-114");
    const disabled = [
      { Sid: adminSid, Attributes: 0 },
      { Sid: adminMember, Attributes: 0 },
    ];
    const restricted = [null] as unknown[];
    // DISABLE_MAX_PRIVILEGE = 0x1. Restricting SIDs are intentionally not
    // used: a restricting SID without an ACL grant on System32 prevents DLL
    // loading (STATUS_DLL_NOT_FOUND / ACCESS_DENIED). The supported file
    // boundary is an AppContainer, probed separately and not silently
    // substituted with a weaker claim.
    if (!api.fn.CreateRestrictedToken!(token[0], 0x1, disabled.length, disabled, 0, null, 0, null, restricted) || !restricted[0]) {
      throw new IsolationError("ISOLATION_RESTRICTED_TOKEN_FAILED", "CreateRestrictedToken failed", lastError(api));
    }
    freeLocal(api, adminSid);
    freeLocal(api, adminMember);
    return restricted[0];
  } finally {
    closeHandle(api, token[0]);
  }
}

function createJob(api: Win32Api, limits: IsolationLimits): unknown {
  const job = api.fn.CreateJobObjectW!(null, null);
  if (!job) throw new IsolationError("ISOLATION_JOB_CREATE_FAILED", "CreateJobObjectW failed", lastError(api));
  // JOBOBJECT_EXTENDED_LIMIT_INFORMATION is 144 bytes on x64.
  // LimitFlags offset 16; ActiveProcessLimit offset 40; ProcessMemoryLimit
  // offset 112; JobMemoryLimit offset 120.
  const extended = Buffer.alloc(144);
  const flags = 0x2000 /* KILL_ON_JOB_CLOSE */ | 0x0008 /* ACTIVE_PROCESS */ | 0x0100 /* PROCESS_MEMORY */ | 0x0200 /* JOB_MEMORY */;
  extended.writeUInt32LE(flags, 16);
  extended.writeUInt32LE(Math.max(1, Math.min(64, Math.round(limits.activeProcessLimit))), 40);
  extended.writeBigUInt64LE(BigInt(Math.round(limits.processMemoryMb)) * 1024n * 1024n, 112);
  extended.writeBigUInt64LE(BigInt(Math.round(limits.jobMemoryMb)) * 1024n * 1024n, 120);
  if (!api.fn.SetInformationJobObject!(job, 9, extended, extended.length)) {
    closeHandle(api, job);
    throw new IsolationError("ISOLATION_JOB_LIMIT_FAILED", "SetInformationJobObject(extended limits) failed", lastError(api));
  }
  if (limits.uiRestrictions) {
    // JOB_OBJECT_UILIMIT_READCLIPBOARD | WRITECLIPBOARD | SYSTEMPARAMETERS |
    // DISPLAYSETTINGS | GLOBALATOMS | DESKTOP | EXITWINDOWS.
    const ui = Buffer.alloc(4);
    ui.writeUInt32LE(0x00000002 | 0x00000004 | 0x00000008 | 0x00000010 | 0x00000020 | 0x00000040 | 0x00000080, 0);
    if (!api.fn.SetInformationJobObject!(job, 4, ui, ui.length)) {
      closeHandle(api, job);
      throw new IsolationError("ISOLATION_JOB_UI_FAILED", "SetInformationJobObject(UI restrictions) failed", lastError(api));
    }
  }
  return job;
}

interface PrivateDesktop {
  name: string;
  handle: unknown;
}

function createPrivateDesktop(api: Win32Api, name: string, extraSids: readonly string[] = []): PrivateDesktop {
  const acl = buildAcl(api, [currentUserSid(api), "S-1-5-18", "S-1-5-32-544", ...extraSids], false);
  const descriptor = Buffer.alloc(64);
  if (!api.fn.InitializeSecurityDescriptor!(descriptor, 1)) {
    throw new IsolationError("ISOLATION_DESKTOP_SD_FAILED", "InitializeSecurityDescriptor failed", lastError(api));
  }
  if (!api.fn.SetSecurityDescriptorDacl!(descriptor, true, acl, false)) {
    throw new IsolationError("ISOLATION_DESKTOP_SD_FAILED", "SetSecurityDescriptorDacl failed", lastError(api));
  }
  const attributes = {
    nLength: api.sizes.securityAttributes,
    lpSecurityDescriptor: descriptor,
    bInheritHandle: false,
  };
  const handle = api.fn.CreateDesktopW!(name, null, null, 0, 0x000f01ff, attributes);
  if (!handle) throw new IsolationError("ISOLATION_DESKTOP_CREATE_FAILED", "CreateDesktopW failed", lastError(api));
  return { name, handle };
}

function closePrivateDesktop(api: Win32Api, desktop: PrivateDesktop): void {
  closeHandle(api, desktop.handle);
}

/** Verifies SetThreadDesktop works on this host, then restores the thread. */
function probeThreadDesktop(api: Win32Api, desktop: PrivateDesktop): void {
  const original = api.fn.GetThreadDesktop!(api.fn.GetCurrentThreadId!());
  if (!original) throw new IsolationError("ISOLATION_DESKTOP_PROBE_FAILED", "GetThreadDesktop failed", lastError(api));
  if (!api.fn.SetThreadDesktop!(desktop.handle)) {
    throw new IsolationError("ISOLATION_DESKTOP_SET_THREAD_FAILED", "SetThreadDesktop failed", lastError(api));
  }
  if (!api.fn.SetThreadDesktop!(original)) {
    throw new IsolationError("ISOLATION_DESKTOP_RESTORE_FAILED", "SetThreadDesktop(restore) failed", lastError(api));
  }
}

function environmentBlock(environment: Record<string, string>): Buffer {
  // CREATE_UNICODE_ENVIRONMENT expects a sorted UTF-16 block ending in a
  // double NUL. Only an allow-listed Windows base environment plus the
  // caller-provided app environment is passed: the agent's full environment
  // may contain secrets and is not inherited into a restricted app.
  const allow = [
    "SystemRoot",
    "WINDIR",
    "PATH",
    "PATHEXT",
    "COMSPEC",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMW6432",
    "PROGRAMDATA",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "HOMEDRIVE",
    "HOMEPATH",
    "USERNAME",
    "USERDOMAIN",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
  ];
  const base: Record<string, string> = {};
  for (const key of allow) {
    const value = process.env[key];
    if (value) base[key] = value;
  }
  const entries = Object.entries({ ...base, ...environment })
    .filter(([key]) => /^[A-Za-z_][A-Za-z0-9_()]*$/.test(key))
    .sort(([a], [b]) => a.localeCompare(b));
  const text = entries.map(([key, value]) => `${key}=${value}`).join("\0") + "\0\0";
  return Buffer.from(text, "utf16le");
}

export interface IsolatedLaunchSpec {
  executablePath: string;
  arguments: string[];
  workingDirectory: string;
  environment: Record<string, string>;
  desktopMode?: "none" | "private";
  desktopName?: string;
  limits?: IsolationLimits;
  sessionDirectory?: string | null;
  extraAclSids?: string[];
}

function quoteArg(value: string): string {
  if (value.length === 0) return '""';
  if (!/[\s"]/.test(value)) return value;
  let out = '"';
  let slashes = 0;
  for (const char of value) {
    if (char === "\\") {
      slashes++;
    } else if (char === '"') {
      out += "\\".repeat(slashes * 2 + 1) + '"';
      slashes = 0;
    } else {
      out += "\\".repeat(slashes) + char;
      slashes = 0;
    }
  }
  out += "\\".repeat(slashes * 2) + '"';
  return out;
}

/** Exported for unit tests and reuse by process.ts. */
export function buildWindowsCommandLine(executablePath: string, args: readonly string[]): string {
  return [executablePath, ...args].map(quoteArg).join(" ");
}

/**
 * Launches a process with the isolation primitives described above.
 * The child is created suspended, assigned to the Job, then resumed, so the
 * active-process limit applies from the first instruction.
 */
export function launchIsolatedProcess(spec: IsolatedLaunchSpec): IsolatedProcess {
  const api = loadApi();
  if (!api) throw new IsolationError("ISOLATION_NATIVE_UNAVAILABLE", apiError ?? "native API unavailable");
  if (!/^[a-zA-Z]:[\\/]|^\\\\/.test(spec.executablePath)) {
    throw new IsolationError("ISOLATION_EXECUTABLE_INVALID", "Executable path must be absolute");
  }
  const executablePath = spec.executablePath.replace(/\//g, "\\");
  if (!existsSync(executablePath)) {
    throw new IsolationError("ISOLATION_EXECUTABLE_MISSING", `Executable does not exist: ${executablePath}`);
  }
  const workingDirectory = (spec.workingDirectory || dirname(executablePath)).replace(/\//g, "\\");
  if (!existsSync(workingDirectory)) {
    throw new IsolationError("ISOLATION_WORKING_DIRECTORY_MISSING", `Working directory does not exist: ${workingDirectory}`);
  }

  let token: unknown = null;
  let job: unknown = null;
  let desktop: PrivateDesktop | null = null;
  try {
    token = createRestrictedToken(api);
    job = createJob(api, spec.limits ?? DEFAULT_ISOLATION_LIMITS);
    if (spec.desktopMode === "private") {
      const name = spec.desktopName ?? `NetPlus-${randomBytes(6).toString("hex")}`;
      desktop = createPrivateDesktop(api, name, spec.extraAclSids ?? []);
      probeThreadDesktop(api, desktop);
    }

    const command = buildWindowsCommandLine(executablePath, spec.arguments);
    const commandLine = Buffer.from(`${command}\0`, "utf16le");
    const environment = environmentBlock(spec.environment);
    const startup = {
      cb: api.sizes.startupInfo,
      lpDesktop: desktop ? `winsta0\\${desktop.name}` : null,
    };
    const processInfoBuffer = koffiModule().alloc(api.structs.processInfo, 1);
    const koffi = koffiModule();
    const created = api.fn.CreateProcessAsUserW!(
      token,
      executablePath,
      commandLine,
      null,
      null,
      false,
      0x00000004 /* CREATE_SUSPENDED */ | 0x00000400 /* CREATE_UNICODE_ENVIRONMENT */,
      environment,
      workingDirectory,
      startup,
      processInfoBuffer,
    );
    if (!created) {
      throw new IsolationError("ISOLATION_PROCESS_CREATE_FAILED", "CreateProcessAsUserW failed", lastError(api));
    }
    const info = koffi.decode(processInfoBuffer, api.structs.processInfo) as {
      hProcess: unknown;
      hThread: unknown;
      dwProcessId: number;
    };
    closeHandle(api, token);
    token = null;

    if (!api.fn.AssignProcessToJobObject!(job, info.hProcess)) {
      const code = lastError(api);
      try {
        api.fn.TerminateProcess!(info.hProcess, 1);
      } catch {
        /* best effort */
      }
      closeHandle(api, info.hThread);
      closeHandle(api, info.hProcess);
      throw new IsolationError("ISOLATION_JOB_ASSIGN_FAILED", "AssignProcessToJobObject failed", code);
    }
    if (Number(api.fn.ResumeThread!(info.hThread)) === 0xffffffff) {
      const code = lastError(api);
      try {
        api.fn.TerminateProcess!(info.hProcess, 1);
      } catch {
        /* best effort */
      }
      closeHandle(api, info.hThread);
      closeHandle(api, info.hProcess);
      throw new IsolationError("ISOLATION_RESUME_FAILED", "ResumeThread failed", code);
    }
    closeHandle(api, info.hThread);

    const pid = Number(info.dwProcessId);
    let exitCode: number | null = null;
    let finished = false;
    const listeners = new Set<(code: number | null) => void>();
    const poll = setInterval(() => {
      if (finished) return;
      const code: number[] = [0];
      if (api.fn.GetExitCodeProcess!(info.hProcess, code)) {
        const value = Number(code[0]) >>> 0;
        // STILL_ACTIVE = 259
        if (value !== 259) {
          finished = true;
          exitCode = value;
          clearInterval(poll);
          for (const listener of listeners) listener(value);
          closeHandle(api, info.hProcess);
          closeHandle(api, job);
          if (desktop) closePrivateDesktop(api, desktop);
        }
      }
    }, 250);
    // Do not unref this timer: wait() must be able to observe a short-lived
    // process even when the caller has no other event-loop refs. The interval
    // is cleared as soon as the process exits or is terminated.

    const wait = () =>
      new Promise<number | null>((resolveExit) => {
        if (finished) {
          resolveExit(exitCode);
          return;
        }
        listeners.add((code) => resolveExit(code));
      });

    const terminate = async () => {
      if (finished) return;
      finished = true;
      clearInterval(poll);
      try {
        api.fn.TerminateJobObject!(job, 1);
      } catch {
        /* fall through to process termination */
      }
      try {
        api.fn.TerminateProcess!(info.hProcess, 1);
      } catch {
        /* best effort */
      }
      closeHandle(api, info.hProcess);
      closeHandle(api, job);
      if (desktop) closePrivateDesktop(api, desktop);
      for (const listener of listeners) listener(null);
      listeners.clear();
    };

    return {
      pid,
      wait,
      onExit: (listener) => {
        if (finished) listener(exitCode);
        else listeners.add(listener);
      },
      terminate,
      sessionDirectory: spec.sessionDirectory ?? null,
      privateDesktop: desktop?.name ?? null,
    };
  } catch (error) {
    closeHandle(api, token);
    closeHandle(api, job);
    if (desktop) closePrivateDesktop(api, desktop);
    throw error;
  }
}

function check(id: string, fn: () => void): IsolationCheck {
  try {
    fn();
    return { id, ok: true };
  } catch (error) {
    const isolationError = error instanceof IsolationError ? error : null;
    return {
      id,
      ok: false,
      code: isolationError?.code ?? `ISOLATION_${id.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_FAILED`,
      detail: (error as Error).message.slice(0, 300),
    };
  }
}

function probePolicyFiles(config: IsolationHostConfig): {
  appLocker: IsolationHealth["appLockerPolicy"];
  wdac: IsolationHealth["wdacPolicy"];
  policy: IsolationPolicyFile | null;
  result: PolicyValidationResult | null;
} {
  if (!config.policyPath) return { appLocker: "not-configured", wdac: "not-configured", policy: null, result: null };
  const loaded = loadIsolationPolicy(config.policyPath);
  if (!loaded.policy) return { appLocker: "invalid", wdac: "invalid", policy: null, result: loaded.result };
  try {
    const docs = {
      appLocker: buildAppLockerPolicy(loaded.policy, currentUserSidOrPlaceholder()).document,
      appLockerXml: buildAppLockerPolicy(loaded.policy, currentUserSidOrPlaceholder()).xml,
      wdac: buildWdacPolicy(loaded.policy).document,
      wdacXml: buildWdacPolicy(loaded.policy).xml,
    };
    const validation = validatePolicyDocuments(docs);
    return {
      appLocker: validation.ok ? "validated" : "invalid",
      wdac: validation.ok ? "validated" : "invalid",
      policy: loaded.policy,
      result: validation,
    };
  } catch (error) {
    return {
      appLocker: "invalid",
      wdac: "invalid",
      policy: loaded.policy,
      result: { ok: false, errors: [(error as Error).message], warnings: [] },
    };
  }
}

const EFFECTIVE_POLICY_TIMEOUT_MS = 8000;

/**
 * Reads the machine's effective AppLocker policy. The in-box cmdlet works
 * without elevation and returns an empty document when no policy is applied;
 * every failure is reported as `invalid` instead of being treated as success.
 */
function probeEffectiveAppLockerPolicy(generatedXml: string): { state: IsolationPolicyState; detail: string } {
  if (process.platform !== "win32") {
    return { state: "invalid", detail: "Effective-policy readback is supported on Windows only." };
  }
  let xml: string;
  try {
    xml = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", "Get-AppLockerPolicy -Effective -Xml"],
      { encoding: "utf8", timeout: EFFECTIVE_POLICY_TIMEOUT_MS, windowsHide: true },
    );
  } catch {
    return {
      state: "invalid",
      detail: "Get-AppLockerPolicy -Effective returned no policy (cmdlet or policy service unavailable).",
    };
  }
  return classifyAppLockerReadback(generatedXml, xml);
}

function currentUserSidOrPlaceholder(): string {
  try {
    const api = loadApi();
    return api ? currentUserSid(api) : "S-1-5-32-545";
  } catch {
    // Document generation is offline review material; the placeholder never
    // grants anything and is clearly not applied by this process.
    return "S-1-5-32-545";
  }
}

/**
 * Measures the host and produces a fail-closed health object. This is called
 * at agent startup and advertised in the hello message.
 */
export function runIsolationHealthCheck(config: IsolationHostConfig): IsolationHealth {
  const mode = config.mode;
  const platform = `${process.platform} ${release()}`;
  if (mode === "off") {
    return summarizeIsolationHealth({
      mode,
      platform,
      checks: [{ id: "explicit-demo-mode", ok: true, detail: "Isolation explicitly disabled by operator" }],
      privateDesktop: "not-used",
      fileBoundary: "none",
      appLockerPolicy: "not-configured",
      wdacPolicy: "not-configured",
      fatalCheckIds: [],
    });
  }

  const api = loadApi();
  const checks: IsolationCheck[] = [];
  if (!api) {
    checks.push({ id: "native-api", ok: false, code: "ISOLATION_NATIVE_UNAVAILABLE", detail: apiError ?? "native API unavailable" });
    return summarizeIsolationHealth({
      mode,
      platform,
      checks,
      privateDesktop: "unavailable",
      fileBoundary: "unknown",
      appLockerPolicy: "not-configured",
      wdacPolicy: "not-configured",
      fatalCheckIds: ["native-api"],
    });
  }

  checks.push(
    check("restricted-token", () => {
      const token = createRestrictedToken(api);
      closeHandle(api, token);
    }),
  );
  checks.push(
    check("job-object", () => {
      const job = createJob(api, DEFAULT_ISOLATION_LIMITS);
      closeHandle(api, job);
    }),
  );

  let desktopUsable = false;
  checks.push(
    check("private-desktop", () => {
      const desktop = createPrivateDesktop(api, `NetPlus-Probe-${randomBytes(4).toString("hex")}`);
      try {
        probeThreadDesktop(api, desktop);
        desktopUsable = true;
      } finally {
        closePrivateDesktop(api, desktop);
      }
    }),
  );

  checks.push(
    check("session-directory", () => {
      mkdirSync(config.root, { recursive: true, mode: 0o700 });
      const probe = mkdtempSync(`${config.root}${sep}.probe-`);
      try {
        applyDirectoryAcl(api, probe, [currentUserSid(api), "S-1-5-18", "S-1-5-32-544"]);
      } finally {
        rmSync(probe, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      }
      // The root itself is protected so other standard users cannot create
      // sibling session directories.
      applyDirectoryAcl(api, config.root, [currentUserSid(api), "S-1-5-18", "S-1-5-32-544"]);
    }),
  );

  checks.push(
    check("foreground-query", () => {
      const hwnd = api.fn.GetForegroundWindow!();
      const pid = [0] as number[];
      api.fn.GetWindowThreadProcessId!(hwnd, pid);
      const value = Number(pid[0] ?? 0);
      if (hwnd && (!Number.isInteger(value) || value < 0)) {
        throw new IsolationError("ISOLATION_FOREGROUND_QUERY_FAILED", "GetWindowThreadProcessId returned an invalid pid");
      }
    }),
  );

  let appContainerApi = false;
  checks.push(
    check("appcontainer-api", () => {
      if (!api.userenv || !api.fn.DeriveAppContainerSidFromAppContainerName) {
        throw new IsolationError("ISOLATION_APPCONTAINER_UNAVAILABLE", "userenv AppContainer APIs are unavailable");
      }
      const out = [null] as unknown[];
      const hr = Number(api.fn.DeriveAppContainerSidFromAppContainerName!("NetPlus.Isolation.Probe", out));
      if (hr !== 0 || !out[0]) {
        throw new IsolationError("ISOLATION_APPCONTAINER_SID_FAILED", `DeriveAppContainerSidFromAppContainerName returned 0x${(hr >>> 0).toString(16)}`);
      }
      appContainerApi = true;
      freeLocal(api, out[0]);
    }),
  );

  // Private desktop works at the Win32 level, but the current in-process
  // capture/input stack cannot enumerate or inject into a non-active desktop.
  // A per-desktop session worker is required; until it exists the strict
  // profile must fail closed instead of showing a black or unresponsive app.
  checks.push({
    id: "private-desktop-interactive-capture",
    ok: mode !== "restricted-desktop",
    ...(mode === "restricted-desktop"
      ? {
          code: "ISOLATION_PRIVATE_DESKTOP_WORKER_REQUIRED",
          detail: "Private desktop is created, but in-process capture/input cannot cross desktops; a session worker is required.",
        }
      : { detail: "Not required by the selected profile." }),
  });

  // AppContainer is the supported per-session file boundary. The API check
  // above only proves userenv is loadable; this check creates a profile,
  // starts a real child suspended with the security-capabilities attribute and
  // reads the child token. The boundary is reported as AppContainer only when
  // that measurement succeeds.
  let appContainerMeasured = false;
  let appContainerDetail = "AppContainer launch was not measured.";
  let appContainerCode = "ISOLATION_FILE_BOUNDARY_UNVERIFIED";
  try {
    const measurement = measureAppContainerBoundary({ root: config.root });
    appContainerMeasured = measurement.ok;
    appContainerDetail = measurement.detail;
    appContainerCode = measurement.code;
    checks.push({
      id: "appcontainer-boundary",
      ok: measurement.ok,
      ...(measurement.ok ? { detail: measurement.detail } : { code: measurement.code, detail: measurement.detail }),
    });
    if (measurement.ok && measurement.cleanup !== "deleted") {
      checks.push({
        id: "appcontainer-cleanup",
        ok: false,
        code: "APPCONTAINER_PROFILE_CLEANUP_FAILED",
        detail: "The AppContainer probe profile could not be deleted; a stale per-user profile may remain.",
      });
    }
  } catch (error) {
    appContainerDetail = "The AppContainer probe threw an unexpected error; see the agent diagnostic log.";
    checks.push({
      id: "appcontainer-boundary",
      ok: false,
      code: "APPCONTAINER_PROBE_FAILED",
      detail: appContainerDetail,
    });
    appContainerCode = "APPCONTAINER_PROBE_FAILED";
  }
  checks.push({
    id: "file-boundary",
    ok: appContainerMeasured,
    ...(appContainerMeasured
      ? { detail: "Measured AppContainer token/SID boundary; the session directory is the only host path this adapter grants to the package SID." }
      : {
          code: "ISOLATION_FILE_BOUNDARY_UNVERIFIED",
          detail: appContainerApi
            ? `AppContainer APIs are present, but the measured launch probe failed (${appContainerCode}): ${appContainerDetail}`
            : "AppContainer APIs are unavailable; file boundary is ACL-only.",
        }),
  });

  const policy = probePolicyFiles(config);
  // The generated document proves intent; the machine's effective policy proves
  // whether child-process control is actually applied. Readback failures never
  // block a launch (AppContainer is the measured file boundary) but they must
  // degrade health and stay visible.
  let appLockerPolicy: IsolationPolicyState = policy.appLocker;
  if (config.policyPath && policy.policy && policy.result?.ok) {
    const generatedXml = buildAppLockerPolicy(policy.policy, currentUserSidOrPlaceholder()).xml;
    const readback = probeEffectiveAppLockerPolicy(generatedXml);
    appLockerPolicy = readback.state;
    checks.push({
      id: "applocker-effective-policy",
      ok: readback.state === "validated",
      ...(readback.state === "validated"
        ? { detail: readback.detail }
        : {
            code:
              readback.state === "not-configured"
                ? "ISOLATION_APPLOCKER_NOT_ENFORCED"
                : "ISOLATION_APPLOCKER_POLICY_DRIFT",
            detail: readback.detail,
          }),
    });
  }
  if (config.policyPath) {
    const policyOk = Boolean(policy.result?.ok);
    checks.push({
      id: "approved-executables",
      ok: policyOk,
      ...(policyOk
        ? { detail: "Approved executable identities validated; review documents generated in memory only." }
        : {
            code: "ISOLATION_APPROVED_IDENTITIES_INVALID",
            detail: (policy.result?.errors ?? ["policy could not be validated"]).slice(0, 3).join("; ").slice(0, 300),
          }),
    });
  } else {
    checks.push({
      id: "approved-executables",
      ok: false,
      code: "ISOLATION_APPROVED_IDENTITIES_UNCONFIGURED",
      detail: "No approved-executable policy was configured; production restricted launches must fail closed.",
    });
  }

  const fatalCheckIds = ["native-api", "restricted-token", "job-object", "session-directory", "foreground-query"];
  if (mode === "restricted-desktop") fatalCheckIds.push("private-desktop", "private-desktop-interactive-capture");
  // Production restricted mode requires a reviewed executable policy. The lab
  // escape hatch (--allow-acl-only-isolation) keeps it as a warning so a
  // non-production host can still exercise the token/job/ACL primitives.
  if (config.allowAclOnlyFileBoundary !== true) fatalCheckIds.push("approved-executables");
  if (config.policyPath && policy.result && !policy.result.ok) fatalCheckIds.push("approved-executables");

  return summarizeIsolationHealth({
    mode,
    platform,
    checks,
    privateDesktop: desktopUsable ? (mode === "restricted-desktop" ? "enforced" : "not-used") : "unavailable",
    fileBoundary: appContainerBoundaryValue(appContainerMeasured),
    appLockerPolicy,
    wdacPolicy: policy.wdac,
    fatalCheckIds,
  });
}

export interface IsolationLaunchEvaluation {
  allowed: boolean;
  code: string;
  message: string;
}

/** Convenience wrapper used by the agent launch path. */
export function evaluateAgentIsolationLaunch(
  health: IsolationHealth,
  appKind: "application" | "desktop",
  options: { requireFileBoundary: boolean },
): IsolationLaunchEvaluation {
  const requirement = requirementForMode(health.mode, { requireFileBoundary: options.requireFileBoundary });
  const kind = evaluateApplicationKindForIsolation(requirement, appKind);
  if (!kind.allowed) return kind;
  const decision = evaluateHostIsolationLaunch(health, requirement);
  return { allowed: decision.allowed, code: decision.code, message: decision.message };
}

/**
 * Checks an executable against the approved identity list. The agent calls
 * this before launch; a missing policy fails closed when the profile requires
 * approval. The policy file contains paths and hashes only, never secrets.
 */
export function evaluateApprovedExecutable(
  policy: IsolationPolicyFile | null,
  executablePath: string,
): { allowed: boolean; code: string; message: string; sha256?: string } {
  if (!policy) {
    return {
      allowed: false,
      code: "ISOLATION_APPROVED_IDENTITIES_UNCONFIGURED",
      message: "No approved-executable policy is configured.",
    };
  }
  try {
    const identity = fileIdentity(executablePath);
    const decision = evaluateExecutableApproval(policy, executablePath, identity.sha256);
    return { allowed: decision.approved, code: decision.code, message: decision.message, sha256: identity.sha256 };
  } catch (error) {
    return {
      allowed: false,
      code: "ISOLATION_EXECUTABLE_UNREADABLE",
      message: (error as Error).message.slice(0, 300),
    };
  }
}

/** Exported for diagnostics: hash an executable without writing secrets. */
export function fileIdentity(path: string): { sha256: string; size: number } {
  const { readFileSync, statSync } = requireHere("node:fs") as typeof import("node:fs");
  const data = readFileSync(path);
  return { sha256: createHash("sha256").update(data).digest("hex"), size: statSync(path).size };
}
