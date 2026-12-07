import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { win32 } from "node:path";

const requireHere = createRequire(import.meta.url);

/**
 * AppContainer launch adapter and file boundary for the NetPlus host agent.
 *
 * This module is the only place in the agent that creates an AppContainer
 * profile and a process token carrying an AppContainer SID. It is deliberately
 * explicit about what it proves:
 *
 * - The profile SID comes from `CreateAppContainerProfile` (or
 *   `DeriveAppContainerSidFromAppContainerName` for an existing profile).
 * - The child is created with a least-privilege restricted token plus a
 *   `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` attribute, which is the
 *   documented way to create an AppContainer process. `SetTokenInformation`
 *   with `TokenAppContainerSid` is attempted and recorded, but this Windows 11
 *   build rejects it with ERROR_INVALID_PARAMETER; the process attribute is
 *   the measured path.
 * - After creation, the child process token is opened and measured:
 *   `TokenIsAppContainer` must be 1, `TokenAppContainerSid` must equal the
 *   profile SID, and every capability SID allowed by policy must appear in
 *   `TokenCapabilities`. A launch that cannot prove this is terminated and
 *   refused.
 *
 * File boundary:
 * - The session directory is the only host path granted modify access to the
 *   AppContainer SID. The directory ACL also keeps the current user, SYSTEM and
 *   Administrators for cleanup. The package SID receives modify, not full
 *   control, so it cannot rewrite the session DACL or take ownership.
 * - The AppContainer profile folder created by Windows (under
 *   `%LOCALAPPDATA%\Packages\<name>`) and its TEMP directory are implicitly
 *   available to the package SID. They are app-scoped package storage, not the
 *   user's profile, and are deleted with the profile.
 * - Required system read paths (SystemRoot/System32/SysWOW64 and the
 *   executable's directory) are not modified. They are served by the default
 *   `ALL APPLICATION PACKAGES` grants on the machine. If an app's directory is
 *   not readable, the launch fails closed; the adapter never applies a
 *   machine-wide or broad user-profile ACL.
 * - No browser-supplied path, drive root, user profile root, UNC path or
 *   removable volume is accepted as the session directory.
 *
 * This is NOT full OS isolation and NOT RDS/VM isolation. AppContainer does not
 * create a private desktop, does not stop a sandboxed process from spawning
 * another sandboxed process (the Job active-process limit is what denies
 * that), and does not replace AppLocker/WDAC or a separate Windows identity.
 * The Windows probe measures file, registry, shell, network and
 * desktop-creation denials; it does not claim interactive-desktop input
 * isolation. The adversarial multi-user/RDS acceptance remains P-042/E1.
 */

export type AppContainerCapability = "internetClient" | "internetClientServer" | "privateNetworkClientServer";

export const APPCONTAINER_CAPABILITY_SIDS: Readonly<Record<AppContainerCapability, string>> = Object.freeze({
  internetClient: "S-1-15-3-1",
  internetClientServer: "S-1-15-3-2",
  privateNetworkClientServer: "S-1-15-3-3",
});

const CAPABILITY_NAMES = Object.keys(APPCONTAINER_CAPABILITY_SIDS) as AppContainerCapability[];

export interface AppContainerPolicy {
  version: 1;
  /** Explicit capability allowlist. Empty means no network/file-library caps. */
  capabilities: AppContainerCapability[];
  /**
   * Optional absolute read-only paths (for example a shared resource folder).
   * They are never added to the writable set and never granted by this adapter.
   */
  readOnlyPaths?: string[];
}

export const DEFAULT_APPCONTAINER_POLICY: AppContainerPolicy = Object.freeze({
  version: 1,
  capabilities: Object.freeze([]) as unknown as AppContainerCapability[],
});

export interface AppContainerPlanInput {
  sessionId: string;
  executablePath: string;
  sessionDirectory: string;
  workingDirectory?: string;
  policy?: AppContainerPolicy;
  /** Test/diagnostic override; production uses SystemRoot. */
  systemRoot?: string;
  /** Test/diagnostic override; production uses process.env. */
  baseEnvironment?: NodeJS.ProcessEnv;
}

export interface AppContainerPlan {
  /** Deterministic profile-name base. The launcher appends a random suffix. */
  profileName: string;
  sessionDirectory: string;
  workingDirectory: string;
  /** The only host path this adapter grants to the package SID. */
  writablePaths: string[];
  /** Paths that must be readable but are never granted or modified here. */
  readOnlyPaths: string[];
  environment: Record<string, string>;
  capabilityNames: AppContainerCapability[];
  capabilitySids: string[];
}

export class AppContainerError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly win32Code?: number,
    public readonly hresult?: number,
  ) {
    super(message);
    this.name = "AppContainerError";
  }
}

const SESSION_ID = /^[A-Za-z0-9._-]{1,120}$/;
const PROFILE_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{1,46}[A-Za-z0-9])$/;

function invalidPath(path: string, code = "APPCONTAINER_PATH_INVALID"): never {
  throw new AppContainerError(code, `Unsafe or invalid Windows path: ${path.slice(0, 200)}`);
}

/**
 * Normalizes and validates an absolute Windows path. Rejects environment
 * variables, wildcards, traversal before normalization and drive/UNC roots.
 */
export function normalizeAppContainerPath(input: string): string {
  if (typeof input !== "string" || input.length === 0) invalidPath(String(input));
  if (input.includes("\0") || /[*?%]/.test(input)) invalidPath(input);
  if (!win32.isAbsolute(input) && !/^[A-Za-z]:[\\/]/.test(input)) {
    throw new AppContainerError(
      "APPCONTAINER_PATH_INVALID",
      `The path must be an absolute Windows path: ${input.slice(0, 200)}`,
    );
  }
  const rawSegments = input.replace(/\//g, "\\").split("\\");
  if (rawSegments.some((segment) => segment === "..")) invalidPath(input);
  if (input.startsWith("\\\\")) {
    throw new AppContainerError(
      "APPCONTAINER_UNC_UNSUPPORTED",
      "UNC paths are not supported for the AppContainer file boundary; use a local NTFS session directory.",
    );
  }
  const normalized = win32.normalize(input);
  if (!win32.isAbsolute(normalized)) invalidPath(input);
  if (/^[A-Za-z]:\\?$/.test(normalized)) invalidPath(input);
  if (/^\\\\[^\\]+\\[^\\]+\\?$/.test(normalized)) invalidPath(input);
  return normalized;
}

function isBroadUserOrSystemPath(path: string): boolean {
  const lower = path.toLowerCase().replace(/\\+$/, "");
  if (/^[a-z]:$/.test(lower)) return true;
  if (/^[a-z]:\\users$/.test(lower)) return true;
  if (/^[a-z]:\\users\\[^\\]+$/.test(lower)) return true;
  if (/^[a-z]:\\windows$/.test(lower)) return true;
  if (/^[a-z]:\\windows\\temp$/.test(lower)) return true;
  if (/^[a-z]:\\programdata$/.test(lower)) return true;
  if (/^[a-z]:\\program files$/.test(lower)) return true;
  if (/^[a-z]:\\program files \(x86\)$/.test(lower)) return true;
  return false;
}

/** True when a path is a volume/user-profile/system-wide root. */
export function isBroadAppContainerPath(path: string): boolean {
  return isBroadUserOrSystemPath(path);
}

/** Session roots may not live inside the Windows or Program Files trees. */
function isUnsafeSessionRoot(path: string): boolean {
  const lower = path.toLowerCase().replace(/\\+$/, "");
  if (isBroadUserOrSystemPath(path)) return true;
  if (/^[a-z]:\\windows(\\|$)/.test(lower)) return true;
  if (/^[a-z]:\\program files( \(x86\))?(\\|$)/.test(lower)) return true;
  return false;
}

export function assertSafeSessionDirectory(input: string): string {
  const normalized = normalizeAppContainerPath(input);
  if (isUnsafeSessionRoot(normalized)) {
    throw new AppContainerError(
      "APPCONTAINER_SESSION_DIRECTORY_UNSAFE",
      "Unsafe AppContainer session directory: it must be an app/session-scoped folder, not a volume, user profile, Windows or Program Files path.",
    );
  }
  return normalized;
}

function assertSafeReadOnlyPath(input: string): string {
  const normalized = normalizeAppContainerPath(input);
  if (isBroadUserOrSystemPath(normalized)) {
    throw new AppContainerError(
      "APPCONTAINER_READ_ONLY_PATH_UNSAFE",
      "Unsafe AppContainer read-only path: it may not be a broad volume, user profile or system root.",
    );
  }
  return normalized;
}

function isInsideOrEqual(parent: string, candidate: string): boolean {
  const rel = win32.relative(parent.toLowerCase(), candidate.toLowerCase());
  return rel === "" || (rel !== ".." && !rel.startsWith("..\\") && !win32.isAbsolute(rel));
}

export function validateAppContainerProfileName(name: string): string {
  if (typeof name !== "string" || !PROFILE_NAME.test(name) || name.length < 3 || name.length > 50 || name.includes("..")) {
    throw new AppContainerError(
      "APPCONTAINER_PROFILE_NAME_INVALID",
      "The AppContainer profile name must be 3-50 characters of letters, digits, periods and dashes, with no leading/trailing period or consecutive periods.",
    );
  }
  return name;
}

/** Deterministic base profile name; the launcher adds a random suffix. */
export function appContainerProfileName(sessionId: string, executablePath: string): string {
  if (!SESSION_ID.test(sessionId) || sessionId === "." || sessionId === "..") {
    throw new AppContainerError("APPCONTAINER_SESSION_ID_INVALID", "Session id contains unsafe path characters.");
  }
  const executable = normalizeExecutablePath(executablePath);
  const hash = createHash("sha256").update(`${sessionId}\0${executable.toLowerCase()}`).digest("hex").slice(0, 16);
  return validateAppContainerProfileName(`NetPlus.Session.${hash}`);
}

function normalizeExecutablePath(input: string): string {
  if (typeof input !== "string" || input.length === 0) invalidPath(String(input));
  if (!/^[A-Za-z]:[\\/]|^\\\\/.test(input)) {
    throw new AppContainerError("APPCONTAINER_EXECUTABLE_INVALID", "Executable path must be absolute.");
  }
  if (!/\.exe$/i.test(input) || /[*?%]/.test(input) || input.includes("\0")) {
    throw new AppContainerError("APPCONTAINER_EXECUTABLE_INVALID", "Invalid executable path: it must be a literal .exe path.");
  }
  return normalizeAppContainerPath(input);
}

export function resolveAppContainerPolicy(policy: AppContainerPolicy = DEFAULT_APPCONTAINER_POLICY): AppContainerPolicy {
  if (!policy || policy.version !== 1) {
    throw new AppContainerError("APPCONTAINER_POLICY_VERSION", "AppContainer policy version must be 1.");
  }
  const capabilities: AppContainerCapability[] = [];
  for (const capability of policy.capabilities ?? []) {
    if (!CAPABILITY_NAMES.includes(capability)) {
      throw new AppContainerError(
        "APPCONTAINER_CAPABILITY_UNKNOWN",
        `Unknown AppContainer capability: ${String(capability).slice(0, 80)}`,
      );
    }
    if (!capabilities.includes(capability)) capabilities.push(capability);
  }
  const readOnlyPaths: string[] = [];
  for (const path of policy.readOnlyPaths ?? []) {
    const normalized = assertSafeReadOnlyPath(path);
    if (!readOnlyPaths.some((entry) => entry.toLowerCase() === normalized.toLowerCase())) readOnlyPaths.push(normalized);
  }
  return { version: 1, capabilities, ...(readOnlyPaths.length > 0 ? { readOnlyPaths } : {}) };
}

export function appContainerCapabilitySids(capabilities: readonly AppContainerCapability[]): string[] {
  return capabilities.map((capability) => APPCONTAINER_CAPABILITY_SIDS[capability]);
}

function buildEnvironment(
  sessionDirectory: string,
  systemRoot: string,
  base: NodeJS.ProcessEnv,
): Record<string, string> {
  const profile = win32.join(sessionDirectory, "profile");
  const environment: Record<string, string> = {
    SystemRoot: systemRoot,
    WINDIR: systemRoot,
    // A fixed system PATH, not the agent's PATH (which may contain private
    // tools or secret-bearing directories).
    PATH: `${win32.join(systemRoot, "System32")};${systemRoot}`,
    PATHEXT: ".COM;.EXE;.BAT;.CMD",
    COMSPEC: win32.join(systemRoot, "System32", "cmd.exe"),
    TEMP: win32.join(sessionDirectory, "temp"),
    TMP: win32.join(sessionDirectory, "temp"),
    USERPROFILE: profile,
    APPDATA: win32.join(profile, "AppData", "Roaming"),
    LOCALAPPDATA: win32.join(profile, "AppData", "Local"),
    HOMEDRIVE: normalizedDrive(sessionDirectory),
    HOMEPATH: normalizedHomePath(sessionDirectory),
  };
  for (const key of ["PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"]) {
    const value = base[key];
    if (value) environment[key] = value;
  }
  if (base.USERNAME) environment.USERNAME = base.USERNAME;
  if (base.USERDOMAIN) environment.USERDOMAIN = base.USERDOMAIN;
  return environment;
}

function normalizedDrive(path: string): string {
  return /^[A-Za-z]:/.test(path) ? path.slice(0, 2).toUpperCase() : "";
}

function normalizedHomePath(path: string): string {
  return /^[A-Za-z]:/.test(path) ? path.slice(2) : path;
}

/**
 * Pure planning for an AppContainer launch. This is the unit-tested contract;
 * the native launcher consumes it and never widens the writable set.
 */
export function planAppContainer(input: AppContainerPlanInput): AppContainerPlan {
  const sessionDirectory = assertSafeSessionDirectory(input.sessionDirectory);
  const executablePath = normalizeExecutablePath(input.executablePath);
  const profileName = appContainerProfileName(input.sessionId, executablePath);
  const workingDirectory = input.workingDirectory
    ? normalizeAppContainerPath(input.workingDirectory)
    : sessionDirectory;
  if (!isInsideOrEqual(sessionDirectory, workingDirectory)) {
    throw new AppContainerError(
      "APPCONTAINER_WORKING_DIRECTORY_ESCAPE",
      "The working directory must be inside the session directory; it cannot escape the AppContainer boundary.",
    );
  }

  const policy = resolveAppContainerPolicy(input.policy);
  const systemRoot = normalizeAppContainerPath(input.systemRoot ?? process.env.SystemRoot ?? "C:\\Windows");
  const executableDirectory = win32.dirname(executablePath);
  if (isBroadUserOrSystemPath(executableDirectory)) {
    throw new AppContainerError(
      "APPCONTAINER_EXECUTABLE_DIRECTORY_UNSAFE",
      "The executable may not live directly in a volume, user profile or system root; install it in an app-scoped directory.",
    );
  }
  const readOnly = new Set<string>();
  for (const path of [
    systemRoot,
    win32.join(systemRoot, "System32"),
    win32.join(systemRoot, "SysWOW64"),
    executableDirectory,
    ...(policy.readOnlyPaths ?? []),
  ]) {
    const normalized = normalizeAppContainerPath(path);
    if (normalized.toLowerCase() !== sessionDirectory.toLowerCase()) readOnly.add(normalized);
  }

  return {
    profileName,
    sessionDirectory,
    workingDirectory,
    writablePaths: [sessionDirectory],
    readOnlyPaths: [...readOnly],
    environment: buildEnvironment(sessionDirectory, systemRoot, input.baseEnvironment ?? process.env),
    capabilityNames: policy.capabilities,
    capabilitySids: appContainerCapabilitySids(policy.capabilities),
  };
}

export function evaluateAppContainerTokenMeasurement(input: {
  tokenIsAppContainer: boolean;
  tokenAppContainerSid: string | null;
  expectedAppContainerSid: string;
}): { ok: boolean; code: string; detail: string } {
  if (!input.tokenIsAppContainer) {
    return {
      ok: false,
      code: "APPCONTAINER_BOUNDARY_UNVERIFIED",
      detail: "The child process token is not an AppContainer token.",
    };
  }
  if (!input.tokenAppContainerSid || input.tokenAppContainerSid !== input.expectedAppContainerSid) {
    return {
      ok: false,
      code: "APPCONTAINER_SID_MISMATCH",
      detail: "The child process token does not carry the expected AppContainer profile SID.",
    };
  }
  return {
    ok: true,
    code: "APPCONTAINER_OK",
    detail: "The child process token carries the measured AppContainer profile SID.",
  };
}

export function appContainerBoundaryValue(measured: boolean): "appcontainer" | "acl-only" {
  return measured ? "appcontainer" : "acl-only";
}

/* ------------------------------------------------------------------------- */
/* Native AppContainer launch adapter                                        */
/* ------------------------------------------------------------------------- */

export interface AppContainerLimits {
  activeProcessLimit: number;
  processMemoryMb: number;
  jobMemoryMb: number;
  /** Apply JOB_OBJECT_UILIMIT_* restrictions. */
  uiRestrictions: boolean;
}

export const DEFAULT_APPCONTAINER_LIMITS: AppContainerLimits = {
  activeProcessLimit: 4,
  processMemoryMb: 768,
  jobMemoryMb: 1536,
  uiRestrictions: true,
};

export type AppContainerSetTokenInformation = "applied" | "unsupported" | "failed";

export interface AppContainerBoundaryEvidence {
  version: 1;
  profileName: string;
  appContainerSid: string;
  profileCreated: boolean;
  profileAlreadyExisted: boolean;
  /** Measured outcome of SetTokenInformation(TokenAppContainerSid). */
  setTokenInformation: AppContainerSetTokenInformation;
  setTokenInformationCode: number | null;
  /** The SECURITY_CAPABILITIES process attribute was required and applied. */
  processAttributeApplied: boolean;
  tokenIsAppContainer: boolean;
  tokenAppContainerSid: string | null;
  sessionDirectoryAclApplied: boolean;
  capabilityNames: AppContainerCapability[];
  capabilitySids: string[];
  /** Capability SIDs actually present in the measured child token. */
  measuredCapabilitySids: string[];
  measuredAt: string;
  cleanup: "pending" | "deleted" | "failed" | "left-existing";
  cleanupHresult: number | null;
}

/**
 * Structurally compatible with `IsolatedProcess` from isolation.ts, so the
 * integrator can swap the launch call without changing the agent's contract.
 * The extra fields carry the measured boundary evidence and profile lifecycle.
 */
export interface AppContainerProcess {
  pid: number;
  wait: () => Promise<number | null>;
  onExit: (listener: (code: number | null) => void) => void;
  terminate: () => Promise<void>;
  sessionDirectory: string;
  privateDesktop: null;
  fileBoundary: "appcontainer";
  profileName: string;
  appContainerSid: string;
  boundary: AppContainerBoundaryEvidence;
  /** Idempotent; call after exit or terminate so the profile is not in use. */
  cleanupProfile: () => Promise<{ deleted: boolean; hresult: number | null }>;
}

export interface AppContainerLaunchSpec {
  executablePath: string;
  arguments: string[];
  workingDirectory?: string;
  sessionDirectory: string;
  /** Session identity used for the profile hash; defaults to the directory name. */
  sessionId?: string;
  environment?: Record<string, string>;
  limits?: AppContainerLimits;
  policy?: AppContainerPolicy;
  /** Accepted for drop-in compatibility; P-040 provides no private desktop. */
  desktopMode?: "none";
  /** Test-only deterministic suffix. Production uses random bytes. */
  profileSuffix?: string;
}

export interface AppContainerMeasurement {
  ok: boolean;
  code: string;
  detail: string;
  profileName: string | null;
  appContainerSid: string | null;
  setTokenInformation: AppContainerSetTokenInformation | "not-run";
  tokenIsAppContainer: boolean;
  tokenAppContainerSid: string | null;
  cleanup: "deleted" | "failed" | "pending";
}

interface NativeApi {
  koffi: typeof import("koffi");
  fn: Record<string, (...args: unknown[]) => unknown>;
  structs: {
    startupInfoEx: string;
    processInfo: string;
    securityCapabilities: string;
    sidAndAttributes: string;
    tokenAppContainerInformation: string;
  };
  sizes: {
    startupInfoEx: number;
    securityCapabilities: number;
    sidAndAttributes: number;
  };
}

let nativeApiCache: NativeApi | null | undefined;
let nativeApiError: string | null = null;
let userSidCache: string | null = null;
let structsDefined = false;

function defineNativeStructs(koffi: typeof import("koffi")): void {
  if (structsDefined) return;
  koffi.struct("APPC_SID_AND_ATTRIBUTES", { Sid: "void*", Attributes: "uint32" });
  koffi.struct("APPC_STARTUPINFOW", {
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
  koffi.struct("APPC_STARTUPINFOEXW", { StartupInfo: "APPC_STARTUPINFOW", lpAttributeList: "void*" });
  koffi.struct("APPC_PROCESS_INFORMATION", {
    hProcess: "void*",
    hThread: "void*",
    dwProcessId: "uint32",
    dwThreadId: "uint32",
  });
  koffi.struct("APPC_SECURITY_CAPABILITIES", {
    AppContainerSid: "void*",
    Capabilities: "void*",
    CapabilityCount: "uint32",
    Reserved: "uint32",
  });
  koffi.struct("APPC_TOKEN_APPCONTAINER_INFORMATION", { TokenAppContainer: "void*" });
  structsDefined = true;
}

function loadNativeApi(): NativeApi | null {
  if (process.platform !== "win32") {
    nativeApiError = "APPCONTAINER_UNSUPPORTED_PLATFORM: AppContainer APIs are Windows-only";
    return null;
  }
  if (nativeApiCache !== undefined) return nativeApiCache;
  try {
    const koffi = requireHere("koffi") as typeof import("koffi");
    defineNativeStructs(koffi);
    const userenv = koffi.load("userenv.dll");
    const kernel32 = koffi.load("kernel32.dll");
    const advapi32 = koffi.load("advapi32.dll");
    const fn: Record<string, (...args: unknown[]) => unknown> = {
      CreateAppContainerProfile: userenv.func(
        "int32 __stdcall CreateAppContainerProfile(const char16_t *pszAppContainerName, const char16_t *pszDisplayName, const char16_t *pszDescription, void *pCapabilities, uint32 dwCapabilityCount, _Out_ void **ppSidAppContainerSid)",
      ),
      DeriveAppContainerSidFromAppContainerName: userenv.func(
        "int32 __stdcall DeriveAppContainerSidFromAppContainerName(const char16_t *pszAppContainerName, _Out_ void **ppSidAppContainerSid)",
      ),
      DeleteAppContainerProfile: userenv.func(
        "int32 __stdcall DeleteAppContainerProfile(const char16_t *pszAppContainerName)",
      ),
      GetCurrentProcess: kernel32.func("void* __stdcall GetCurrentProcess()"),
      GetLastError: kernel32.func("uint32 __stdcall GetLastError()"),
      CloseHandle: kernel32.func("bool __stdcall CloseHandle(void *hObject)"),
      LocalFree: kernel32.func("void* __stdcall LocalFree(void *hMem)"),
      OpenProcess: kernel32.func("void* __stdcall OpenProcess(uint32 dwDesiredAccess, bool bInheritHandle, uint32 dwProcessId)"),
      GetExitCodeProcess: kernel32.func("bool __stdcall GetExitCodeProcess(void *hProcess, _Out_ uint32 *lpExitCode)"),
      TerminateProcess: kernel32.func("bool __stdcall TerminateProcess(void *hProcess, uint32 uExitCode)"),
      ResumeThread: kernel32.func("uint32 __stdcall ResumeThread(void *hThread)"),
      CreateJobObjectW: kernel32.func("void* __stdcall CreateJobObjectW(void *lpJobAttributes, const char16_t *lpName)"),
      SetInformationJobObject: kernel32.func(
        "bool __stdcall SetInformationJobObject(void *hJob, int JobObjectInformationClass, void *lpJobObjectInformation, uint32 cbJobObjectInformationLength)",
      ),
      AssignProcessToJobObject: kernel32.func("bool __stdcall AssignProcessToJobObject(void *hJob, void *hProcess)"),
      TerminateJobObject: kernel32.func("bool __stdcall TerminateJobObject(void *hJob, uint32 uExitCode)"),
      InitializeProcThreadAttributeList: kernel32.func(
        "bool __stdcall InitializeProcThreadAttributeList(void *lpAttributeList, uint32 dwAttributeCount, uint32 dwFlags, _Inout_ uintptr_t *lpSize)",
      ),
      UpdateProcThreadAttribute: kernel32.func(
        "bool __stdcall UpdateProcThreadAttribute(void *lpAttributeList, uint32 dwFlags, uintptr_t Attribute, void *lpValue, uintptr_t cbSize, void *lpPreviousValue, uintptr_t *lpReturnSize)",
      ),
      DeleteProcThreadAttributeList: kernel32.func("void __stdcall DeleteProcThreadAttributeList(void *lpAttributeList)"),
      OpenProcessToken: advapi32.func(
        "bool __stdcall OpenProcessToken(void *ProcessHandle, uint32 DesiredAccess, _Out_ void **TokenHandle)",
      ),
      CreateRestrictedToken: advapi32.func(
        "bool __stdcall CreateRestrictedToken(void *ExistingTokenHandle, uint32 Flags, uint32 DisableSidCount, APPC_SID_AND_ATTRIBUTES *SidsToDisable, uint32 DeletePrivilegeCount, void *PrivilegesToDelete, uint32 RestrictedSidCount, void *SidsToRestrict, _Out_ void **NewTokenHandle)",
      ),
      SetTokenInformation: advapi32.func(
        "bool __stdcall SetTokenInformation(void *TokenHandle, int TokenInformationClass, void *TokenInformation, uint32 TokenInformationLength)",
      ),
      GetTokenInformation: advapi32.func(
        "bool __stdcall GetTokenInformation(void *TokenHandle, int TokenInformationClass, void *TokenInformation, uint32 TokenInformationLength, _Out_ uint32 *ReturnLength)",
      ),
      GetLengthSid: advapi32.func("uint32 __stdcall GetLengthSid(void *pSid)"),
      ConvertStringSidToSidW: advapi32.func(
        "bool __stdcall ConvertStringSidToSidW(const char16_t *StringSid, _Out_ void **Sid)",
      ),
      ConvertSidToStringSidW: advapi32.func(
        "bool __stdcall ConvertSidToStringSidW(void *Sid, _Out_ void **StringSid)",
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
        "bool __stdcall CreateProcessAsUserW(void *hToken, const char16_t *lpApplicationName, void *lpCommandLine, void *lpProcessAttributes, void *lpThreadAttributes, bool bInheritHandles, uint32 dwCreationFlags, void *lpEnvironment, const char16_t *lpCurrentDirectory, void *lpStartupInfo, APPC_PROCESS_INFORMATION *lpProcessInformation)",
      ),
    };
    const api: NativeApi = {
      koffi,
      fn,
      structs: {
        startupInfoEx: "APPC_STARTUPINFOEXW",
        processInfo: "APPC_PROCESS_INFORMATION",
        securityCapabilities: "APPC_SECURITY_CAPABILITIES",
        sidAndAttributes: "APPC_SID_AND_ATTRIBUTES",
        tokenAppContainerInformation: "APPC_TOKEN_APPCONTAINER_INFORMATION",
      },
      sizes: {
        startupInfoEx: koffi.sizeof("APPC_STARTUPINFOEXW"),
        securityCapabilities: koffi.sizeof("APPC_SECURITY_CAPABILITIES"),
        sidAndAttributes: koffi.sizeof("APPC_SID_AND_ATTRIBUTES"),
      },
    };
    nativeApiCache = api;
    return api;
  } catch (error) {
    nativeApiCache = null;
    nativeApiError = `APPCONTAINER_NATIVE_LOAD_FAILED: ${(error as Error).message}`;
    return null;
  }
}

function requireNativeApi(): NativeApi {
  const api = loadNativeApi();
  if (!api) throw new AppContainerError("APPCONTAINER_NATIVE_UNAVAILABLE", nativeApiError ?? "native API unavailable");
  return api;
}

function lastError(api: NativeApi): number {
  return Number(api.fn.GetLastError!());
}

function closeHandle(api: NativeApi, handle: unknown): void {
  if (handle) {
    try {
      api.fn.CloseHandle!(handle);
    } catch {
      /* closing is best effort */
    }
  }
}

function freeLocal(api: NativeApi, pointer: unknown): void {
  if (pointer) {
    try {
      api.fn.LocalFree!(pointer);
    } catch {
      /* freeing is best effort */
    }
  }
}

function sidPtr(api: NativeApi, sid: string): unknown {
  const out = [null] as unknown[];
  if (!api.fn.ConvertStringSidToSidW!(sid, out) || !out[0]) {
    throw new AppContainerError("APPCONTAINER_SID_INVALID", `Could not parse SID ${sid}`, lastError(api));
  }
  return out[0];
}

function sidString(api: NativeApi, pointer: unknown): string {
  const out = [null] as unknown[];
  if (!api.fn.ConvertSidToStringSidW!(pointer, out) || !out[0]) {
    throw new AppContainerError("APPCONTAINER_SID_INVALID", "ConvertSidToStringSidW failed", lastError(api));
  }
  const text = api.koffi.decode(out[0], "char16_t", -1) as string;
  freeLocal(api, out[0]);
  return text;
}

function currentUserSid(api: NativeApi): string {
  if (userSidCache) return userSidCache;
  const token = [null] as unknown[];
  if (!api.fn.OpenProcessToken!(api.fn.GetCurrentProcess!(), 0x0008, token) || !token[0]) {
    throw new AppContainerError("APPCONTAINER_TOKEN_OPEN_FAILED", "OpenProcessToken failed", lastError(api));
  }
  try {
    const needed = [0] as number[];
    api.fn.GetTokenInformation!(token[0], 1, null, 0, needed);
    const buffer = Buffer.alloc(Number(needed[0]));
    if (!api.fn.GetTokenInformation!(token[0], 1, buffer, buffer.length, needed)) {
      throw new AppContainerError("APPCONTAINER_TOKEN_QUERY_FAILED", "GetTokenInformation(TokenUser) failed", lastError(api));
    }
    const sid = Number(buffer.readBigUInt64LE(0));
    userSidCache = sidString(api, sid);
    return userSidCache;
  } finally {
    closeHandle(api, token[0]);
  }
}

interface AclEntry {
  sid: string;
  mask: number;
}

function buildAcl(api: NativeApi, entries: readonly AclEntry[], inherit: boolean): Buffer {
  const acl = Buffer.alloc(4096);
  if (!api.fn.InitializeAcl!(acl, acl.length, 2)) {
    throw new AppContainerError("APPCONTAINER_ACL_INIT_FAILED", "InitializeAcl failed", lastError(api));
  }
  const flags = inherit ? 0x1 | 0x2 : 0;
  for (const entry of entries) {
    const pointer = sidPtr(api, entry.sid);
    if (!api.fn.AddAccessAllowedAceEx!(acl, 2, flags, entry.mask, pointer)) {
      freeLocal(api, pointer);
      throw new AppContainerError("APPCONTAINER_ACL_ACE_FAILED", `AddAccessAllowedAceEx failed for ${entry.sid}`, lastError(api));
    }
    freeLocal(api, pointer);
  }
  return acl;
}

function applyDirectoryAcl(api: NativeApi, path: string, entries: readonly AclEntry[]): void {
  const acl = buildAcl(api, entries, true);
  // SE_FILE_OBJECT = 1, DACL_SECURITY_INFORMATION = 4,
  // PROTECTED_DACL_SECURITY_INFORMATION = 0x80000000 (stops inheritance).
  const rc = Number(
    api.fn.SetNamedSecurityInfoW!(Buffer.from(`${path}\0`, "utf16le"), 1, 0x80000004, null, null, acl, null),
  );
  if (rc !== 0) {
    throw new AppContainerError("APPCONTAINER_ACL_APPLY_FAILED", `SetNamedSecurityInfoW failed (${rc})`, rc);
  }
}

function provisionAppContainerSession(api: NativeApi, sessionDirectory: string, appContainerSid: string): void {
  mkdirSync(sessionDirectory, { recursive: true, mode: 0o700 });
  // Current user/SYSTEM/Administrators keep cleanup access. The package SID is
  // granted modify (not full), so the sandboxed process cannot rewrite the
  // session directory's DACL or take ownership, and it receives no grant on
  // the user profile, volume roots or system directories.
  applyDirectoryAcl(api, sessionDirectory, [
    { sid: currentUserSid(api), mask: 0x001f01ff },
    { sid: "S-1-5-18", mask: 0x001f01ff },
    { sid: "S-1-5-32-544", mask: 0x001f01ff },
    { sid: appContainerSid, mask: 0x001301bf },
  ]);
  for (const directory of [
    win32.join(sessionDirectory, "profile"),
    win32.join(sessionDirectory, "profile", "AppData", "Roaming"),
    win32.join(sessionDirectory, "profile", "AppData", "Local"),
    win32.join(sessionDirectory, "temp"),
  ]) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  }
}

function createRestrictedToken(api: NativeApi): unknown {
  const token = [null] as unknown[];
  if (!api.fn.OpenProcessToken!(api.fn.GetCurrentProcess!(), 0x0001 | 0x0002 | 0x0008, token) || !token[0]) {
    throw new AppContainerError("APPCONTAINER_TOKEN_OPEN_FAILED", "OpenProcessToken failed", lastError(api));
  }
  let adminSid: unknown = null;
  let adminMember: unknown = null;
  try {
    adminSid = sidPtr(api, "S-1-5-32-544");
    adminMember = sidPtr(api, "S-1-5-114");
    const disabled = [
      { Sid: adminSid, Attributes: 0 },
      { Sid: adminMember, Attributes: 0 },
    ];
    const restricted = [null] as unknown[];
    if (!api.fn.CreateRestrictedToken!(token[0], 0x1, disabled.length, disabled, 0, null, 0, null, restricted) || !restricted[0]) {
      throw new AppContainerError("APPCONTAINER_RESTRICTED_TOKEN_FAILED", "CreateRestrictedToken failed", lastError(api));
    }
    return restricted[0];
  } finally {
    freeLocal(api, adminSid);
    freeLocal(api, adminMember);
    closeHandle(api, token[0]);
  }
}

function createJob(api: NativeApi, limits: AppContainerLimits): unknown {
  const job = api.fn.CreateJobObjectW!(null, null);
  if (!job) throw new AppContainerError("APPCONTAINER_JOB_CREATE_FAILED", "CreateJobObjectW failed", lastError(api));
  const extended = Buffer.alloc(144);
  const flags = 0x2000 | 0x0008 | 0x0100 | 0x0200;
  extended.writeUInt32LE(flags, 16);
  extended.writeUInt32LE(Math.max(1, Math.min(64, Math.round(limits.activeProcessLimit))), 40);
  extended.writeBigUInt64LE(BigInt(Math.round(limits.processMemoryMb)) * 1024n * 1024n, 112);
  extended.writeBigUInt64LE(BigInt(Math.round(limits.jobMemoryMb)) * 1024n * 1024n, 120);
  if (!api.fn.SetInformationJobObject!(job, 9, extended, extended.length)) {
    closeHandle(api, job);
    throw new AppContainerError("APPCONTAINER_JOB_LIMIT_FAILED", "SetInformationJobObject(extended limits) failed", lastError(api));
  }
  if (limits.uiRestrictions) {
    const ui = Buffer.alloc(4);
    // Include JOB_OBJECT_UILIMIT_HANDLES (0x1): the sandboxed process must not
    // use user handles to modify other processes' windows. The remaining flags
    // restrict clipboard, exit, atoms, desktop switching and display settings.
    ui.writeUInt32LE(0x00000001 | 0x00000002 | 0x00000004 | 0x00000008 | 0x00000010 | 0x00000020 | 0x00000040 | 0x00000080, 0);
    if (!api.fn.SetInformationJobObject!(job, 4, ui, ui.length)) {
      closeHandle(api, job);
      throw new AppContainerError("APPCONTAINER_JOB_UI_FAILED", "SetInformationJobObject(UI restrictions) failed", lastError(api));
    }
  }
  return job;
}

function trySetTokenAppContainerSid(
  api: NativeApi,
  token: unknown,
  appContainerSid: unknown,
): { outcome: AppContainerSetTokenInformation; code: number | null } {
  const info = Buffer.alloc(api.koffi.sizeof("APPC_TOKEN_APPCONTAINER_INFORMATION"));
  info.writeBigUInt64LE(BigInt(api.koffi.address(appContainerSid)), 0);
  const applied = Boolean(api.fn.SetTokenInformation!(token, 31, info, info.length));
  if (applied) return { outcome: "applied", code: null };
  const code = lastError(api);
  // Windows 11 22000 rejects SetTokenInformation(TokenAppContainerSid) with
  // ERROR_INVALID_PARAMETER even though the documented process attribute works.
  return { outcome: code === 87 ? "unsupported" : "failed", code };
}

function resolveCapabilitySids(api: NativeApi, capabilities: readonly AppContainerCapability[]): unknown[] {
  const sids: unknown[] = [];
  try {
    for (const capability of capabilities) sids.push(sidPtr(api, APPCONTAINER_CAPABILITY_SIDS[capability]));
    return sids;
  } catch (error) {
    freeCapabilitySids(api, sids);
    throw error;
  }
}

function freeCapabilitySids(api: NativeApi, sids: readonly unknown[]): void {
  for (const sid of sids) freeLocal(api, sid);
}

function releaseProfileSid(api: NativeApi, profile: ProfileResult | null): void {
  if (profile?.sid) {
    freeLocal(api, profile.sid);
    profile.sid = null;
  }
}

interface ProfileResult {
  sid: unknown;
  sidText: string;
  created: boolean;
  alreadyExisted: boolean;
}

function createOrDeriveProfile(
  api: NativeApi,
  profileName: string,
  capabilitySids: readonly unknown[],
): ProfileResult {
  let capabilityBuffer: Buffer | null = null;
  let capabilityCount = 0;
  if (capabilitySids.length > 0) {
    const arrayType = api.koffi.array(api.structs.sidAndAttributes, capabilitySids.length);
    capabilityBuffer = Buffer.alloc(api.sizes.sidAndAttributes * capabilitySids.length);
    api.koffi.encode(
      capabilityBuffer,
      arrayType,
      capabilitySids.map((sid) => ({ Sid: sid, Attributes: 0x4 /* SE_GROUP_ENABLED */ })),
    );
    capabilityCount = capabilitySids.length;
  }
  const out = [null] as unknown[];
  const hr = Number(
    api.fn.CreateAppContainerProfile!(
      profileName,
      "NetPlus session",
      "NetPlus per-session AppContainer profile",
      capabilityBuffer,
      capabilityCount,
      out,
    ),
  );
  if (hr === 0 && out[0]) {
    return { sid: out[0], sidText: sidString(api, out[0]), created: true, alreadyExisted: false };
  }
  if ((hr >>> 0) === 0x800700b7) {
    const derived = [null] as unknown[];
    const deriveHr = Number(api.fn.DeriveAppContainerSidFromAppContainerName!(profileName, derived));
    if (deriveHr === 0 && derived[0]) {
      return { sid: derived[0], sidText: sidString(api, derived[0]), created: false, alreadyExisted: true };
    }
    throw new AppContainerError(
      "APPCONTAINER_PROFILE_DERIVE_FAILED",
      `DeriveAppContainerSidFromAppContainerName failed (0x${(deriveHr >>> 0).toString(16)})`,
      undefined,
      deriveHr >>> 0,
    );
  }
  throw new AppContainerError(
    "APPCONTAINER_PROFILE_CREATE_FAILED",
    `CreateAppContainerProfile failed (0x${(hr >>> 0).toString(16)})`,
    undefined,
    hr >>> 0,
  );
}

function deleteProfile(api: NativeApi, profileName: string): number {
  const hr = Number(api.fn.DeleteAppContainerProfile!(profileName));
  return hr >>> 0;
}

interface AttributeList {
  buffer: Buffer;
  securityCapabilities: Buffer;
  /** Kept alive until CreateProcessAsUserW returns; the struct points at it. */
  capabilities: Buffer | null;
}

function buildSecurityCapabilities(
  api: NativeApi,
  appContainerSid: unknown,
  capabilitySids: readonly unknown[],
): AttributeList {
  let capabilitiesPointer: Buffer | null = null;
  if (capabilitySids.length > 0) {
    const arrayType = api.koffi.array(api.structs.sidAndAttributes, capabilitySids.length);
    capabilitiesPointer = Buffer.alloc(api.sizes.sidAndAttributes * capabilitySids.length);
    api.koffi.encode(
      capabilitiesPointer,
      arrayType,
      capabilitySids.map((sid) => ({ Sid: sid, Attributes: 0x4 })),
    );
  }
  const size = [0] as number[];
  api.fn.InitializeProcThreadAttributeList!(null, 1, 0, size);
  if (!size[0]) {
    throw new AppContainerError("APPCONTAINER_ATTRIBUTE_LIST_FAILED", "InitializeProcThreadAttributeList returned no size", lastError(api));
  }
  const list = Buffer.alloc(Number(size[0]));
  if (!api.fn.InitializeProcThreadAttributeList!(list, 1, 0, size)) {
    throw new AppContainerError("APPCONTAINER_ATTRIBUTE_LIST_FAILED", "InitializeProcThreadAttributeList failed", lastError(api));
  }
  const securityCapabilities = Buffer.alloc(api.sizes.securityCapabilities);
  api.koffi.encode(securityCapabilities, api.structs.securityCapabilities, {
    AppContainerSid: appContainerSid,
    Capabilities: capabilitiesPointer,
    CapabilityCount: capabilitySids.length,
    Reserved: 0,
  });
  if (
    !api.fn.UpdateProcThreadAttribute!(
      list,
      0,
      0x00020009, // PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES
      securityCapabilities,
      api.sizes.securityCapabilities,
      null,
      null,
    )
  ) {
    const code = lastError(api);
    api.fn.DeleteProcThreadAttributeList!(list);
    throw new AppContainerError("APPCONTAINER_SECURITY_CAPABILITIES_FAILED", "UpdateProcThreadAttribute failed", code);
  }
  return { buffer: list, securityCapabilities, capabilities: capabilitiesPointer };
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

function buildCommandLine(executablePath: string, args: readonly string[]): string {
  return [executablePath, ...args].map(quoteArg).join(" ");
}

const PROTECTED_ENVIRONMENT = new Set([
  "SYSTEMROOT",
  "WINDIR",
  "PATH",
  "PATHEXT",
  "COMSPEC",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "HOMEDRIVE",
  "HOMEPATH",
]);

function environmentBlock(environment: Record<string, string>): Buffer {
  const entries = Object.entries(environment)
    .filter(([key, value]) => /^[A-Za-z_][A-Za-z0-9_()]*$/.test(key) && !value.includes("\0"))
    .sort(([a], [b]) => a.localeCompare(b));
  return Buffer.from(`${entries.map(([key, value]) => `${key}=${value}`).join("\0")}\0\0`, "utf16le");
}

function mergedEnvironment(plan: AppContainerPlan, extra: Record<string, string> | undefined): Record<string, string> {
  const merged = { ...plan.environment };
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (PROTECTED_ENVIRONMENT.has(key.toUpperCase())) continue;
    merged[key] = value;
  }
  return merged;
}

interface SuspendedProcess {
  hProcess: unknown;
  hThread: unknown;
  pid: number;
}

function createSuspendedAppContainerProcess(
  api: NativeApi,
  input: {
    token: unknown;
    executablePath: string;
    arguments: readonly string[];
    workingDirectory: string;
    environment: Record<string, string>;
    appContainerSid: unknown;
    capabilitySids: readonly unknown[];
  },
): SuspendedProcess {
  const attributeList = buildSecurityCapabilities(api, input.appContainerSid, input.capabilitySids);
  const startup = api.koffi.alloc(api.structs.startupInfoEx, 1);
  api.koffi.encode(startup, api.structs.startupInfoEx, {
    StartupInfo: { cb: api.sizes.startupInfoEx, lpDesktop: null },
    lpAttributeList: attributeList.buffer,
  });
  const processInfoBuffer = api.koffi.alloc(api.structs.processInfo, 1);
  const commandLine = Buffer.from(`${buildCommandLine(input.executablePath, input.arguments)}\0`, "utf16le");
  const environment = environmentBlock(input.environment);
  let created = false;
  try {
    created = Boolean(
      api.fn.CreateProcessAsUserW!(
        input.token,
        input.executablePath,
        commandLine,
        null,
        null,
        false,
        0x00000004 /* CREATE_SUSPENDED */ | 0x00000400 /* CREATE_UNICODE_ENVIRONMENT */ | 0x00080000 /* EXTENDED_STARTUPINFO_PRESENT */,
        environment,
        input.workingDirectory,
        startup,
        processInfoBuffer,
      ),
    );
  } finally {
    api.fn.DeleteProcThreadAttributeList!(attributeList.buffer);
  }
  if (!created) {
    const code = lastError(api);
    throw new AppContainerError(
      "APPCONTAINER_PROCESS_CREATE_FAILED",
      `CreateProcessAsUserW failed (${code}); the application may not be compatible with the AppContainer file boundary.`,
      code,
    );
  }
  const info = api.koffi.decode(processInfoBuffer, api.structs.processInfo) as {
    hProcess: unknown;
    hThread: unknown;
    dwProcessId: number;
  };
  return {
    hProcess: info.hProcess,
    hThread: info.hThread,
    pid: Number(info.dwProcessId),
  };
}

interface ChildTokenMeasurement {
  tokenIsAppContainer: boolean;
  tokenAppContainerSid: string | null;
  capabilitySids: string[];
}

function measureChildToken(api: NativeApi, pid: number): ChildTokenMeasurement {
  const processHandle = api.fn.OpenProcess!(0x1000, false, pid);
  if (!processHandle) {
    throw new AppContainerError("APPCONTAINER_CHILD_OPEN_FAILED", "OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION) failed", lastError(api));
  }
  const token = [null] as unknown[];
  try {
    if (!api.fn.OpenProcessToken!(processHandle, 0x0008, token) || !token[0]) {
      throw new AppContainerError("APPCONTAINER_CHILD_TOKEN_FAILED", "OpenProcessToken(child) failed", lastError(api));
    }
    const isContainer = Buffer.alloc(4);
    const needed = [0] as number[];
    if (!api.fn.GetTokenInformation!(token[0], 29, isContainer, 4, needed)) {
      throw new AppContainerError("APPCONTAINER_CHILD_TOKEN_FAILED", "GetTokenInformation(TokenIsAppContainer) failed", lastError(api));
    }
    let sidText: string | null = null;
    const sidNeeded = [0] as number[];
    api.fn.GetTokenInformation!(token[0], 31, null, 0, sidNeeded);
    if (Number(sidNeeded[0]) > 0) {
      const buffer = Buffer.alloc(Number(sidNeeded[0]));
      if (api.fn.GetTokenInformation!(token[0], 31, buffer, buffer.length, sidNeeded)) {
        const pointer = Number(buffer.readBigUInt64LE(0));
        if (pointer) sidText = sidString(api, pointer);
      }
    }
    const capabilitySids: string[] = [];
    const capabilitiesNeeded = [0] as number[];
    api.fn.GetTokenInformation!(token[0], 30, null, 0, capabilitiesNeeded);
    if (Number(capabilitiesNeeded[0]) >= 8) {
      const buffer = Buffer.alloc(Number(capabilitiesNeeded[0]));
      if (api.fn.GetTokenInformation!(token[0], 30, buffer, buffer.length, capabilitiesNeeded)) {
        const count = buffer.readUInt32LE(0);
        // TOKEN_GROUPS: DWORD GroupCount + 4 bytes padding, then
        // SID_AND_ATTRIBUTES[] (16 bytes each on x64).
        for (let index = 0; index < count; index++) {
          const offset = 8 + index * 16;
          if (offset + 8 > buffer.length) break;
          const pointer = Number(buffer.readBigUInt64LE(offset));
          if (pointer) capabilitySids.push(sidString(api, pointer));
        }
      }
    }
    return {
      tokenIsAppContainer: isContainer.readUInt32LE(0) !== 0,
      tokenAppContainerSid: sidText,
      capabilitySids,
    };
  } finally {
    closeHandle(api, token[0]);
    closeHandle(api, processHandle);
  }
}

function cleanupProfileSync(
  api: NativeApi,
  profileName: string,
  created: boolean,
  evidence: AppContainerBoundaryEvidence | null,
): { deleted: boolean; hresult: number | null } {
  if (!created) {
    if (evidence) {
      evidence.cleanup = "left-existing";
      evidence.cleanupHresult = null;
    }
    return { deleted: false, hresult: null };
  }
  const hr = deleteProfile(api, profileName);
  // HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND) means an earlier cleanup already
  // removed it; that is a successful cleanup for idempotence.
  const deleted = hr === 0 || hr === 0x80070002;
  if (evidence) {
    evidence.cleanup = deleted ? "deleted" : "failed";
    evidence.cleanupHresult = deleted ? null : hr;
  }
  return { deleted, hresult: deleted ? null : hr };
}

function profileNameFor(plan: AppContainerPlan, suffix: string | undefined): string {
  if (suffix !== undefined && !/^[a-z0-9]{1,8}$/.test(suffix)) {
    throw new AppContainerError("APPCONTAINER_PROFILE_SUFFIX_INVALID", "Profile suffix must be 1-8 lowercase hex characters.");
  }
  const generated = suffix ?? randomBytes(4).toString("hex");
  return validateAppContainerProfileName(`${plan.profileName}.${generated}`);
}

/** Keeps a user-chosen directory name from breaking profile derivation. */
function derivedSessionId(sessionDirectory: string): string {
  const base = win32.basename(sessionDirectory);
  return SESSION_ID.test(base) && base !== "." && base !== ".." ? base : "session";
}

/**
 * Launches an approved executable inside a measured AppContainer. The caller
 * supplies the executable (never a browser path); this function validates the
 * path, grants only the session directory, verifies the child token after
 * creation and refuses to return a process that is not actually sandboxed.
 */
export function launchAppContainerProcess(spec: AppContainerLaunchSpec): AppContainerProcess {
  const api = requireNativeApi();
  const plan = planAppContainer({
    sessionId: spec.sessionId ?? derivedSessionId(spec.sessionDirectory),
    executablePath: spec.executablePath,
    sessionDirectory: spec.sessionDirectory,
    ...(spec.workingDirectory ? { workingDirectory: spec.workingDirectory } : {}),
    ...(spec.policy ? { policy: spec.policy } : {}),
  });
  if (!existsSync(plan.workingDirectory)) {
    mkdirSync(plan.workingDirectory, { recursive: true, mode: 0o700 });
  }
  const profileName = profileNameFor(plan, spec.profileSuffix);
  const capabilitySids = resolveCapabilitySids(api, plan.capabilityNames);
  let capabilitiesReleased = false;
  const releaseCapabilities = () => {
    if (capabilitiesReleased) return;
    capabilitiesReleased = true;
    freeCapabilitySids(api, capabilitySids);
  };

  let profile: ProfileResult | null = null;
  let token: unknown = null;
  let job: unknown = null;
  let child: SuspendedProcess | null = null;
  const boundary: AppContainerBoundaryEvidence = {
    version: 1,
    profileName,
    appContainerSid: "",
    profileCreated: false,
    profileAlreadyExisted: false,
    setTokenInformation: "failed",
    setTokenInformationCode: null,
    processAttributeApplied: false,
    tokenIsAppContainer: false,
    tokenAppContainerSid: null,
    sessionDirectoryAclApplied: false,
    capabilityNames: [...plan.capabilityNames],
    capabilitySids: [...plan.capabilitySids],
    measuredCapabilitySids: [],
    measuredAt: new Date().toISOString(),
    cleanup: "pending",
    cleanupHresult: null,
  };

  try {
    profile = createOrDeriveProfile(api, profileName, capabilitySids);
    boundary.appContainerSid = profile.sidText;
    boundary.profileCreated = profile.created;
    boundary.profileAlreadyExisted = profile.alreadyExisted;
    provisionAppContainerSession(api, plan.sessionDirectory, profile.sidText);
    boundary.sessionDirectoryAclApplied = true;

    token = createRestrictedToken(api);
    const setInfo = trySetTokenAppContainerSid(api, token, profile.sid);
    boundary.setTokenInformation = setInfo.outcome;
    boundary.setTokenInformationCode = setInfo.code;

    job = createJob(api, spec.limits ?? DEFAULT_APPCONTAINER_LIMITS);
    child = createSuspendedAppContainerProcess(api, {
      token,
      executablePath: win32.normalize(spec.executablePath),
      arguments: spec.arguments,
      workingDirectory: plan.workingDirectory,
      environment: mergedEnvironment(plan, spec.environment),
      appContainerSid: profile.sid,
      capabilitySids,
    });
    boundary.processAttributeApplied = true;
    releaseCapabilities();
    releaseProfileSid(api, profile);

    // Measure the child token before it executes a single instruction.
    const childToken = measureChildToken(api, child.pid);
    boundary.tokenIsAppContainer = childToken.tokenIsAppContainer;
    boundary.tokenAppContainerSid = childToken.tokenAppContainerSid;
    const measured = evaluateAppContainerTokenMeasurement({
      tokenIsAppContainer: childToken.tokenIsAppContainer,
      tokenAppContainerSid: childToken.tokenAppContainerSid,
      expectedAppContainerSid: profile.sidText,
    });
    if (!measured.ok) {
      throw new AppContainerError(measured.code, measured.detail);
    }
    boundary.measuredCapabilitySids = childToken.capabilitySids;
    const missingCapabilities = plan.capabilitySids.filter((sid) => !childToken.capabilitySids.includes(sid));
    if (missingCapabilities.length > 0) {
      throw new AppContainerError(
        "APPCONTAINER_CAPABILITY_NOT_APPLIED",
        "The child token does not carry every capability allowed by the policy; the launch is refused.",
      );
    }

    if (!api.fn.AssignProcessToJobObject!(job, child.hProcess)) {
      throw new AppContainerError("APPCONTAINER_JOB_ASSIGN_FAILED", "AssignProcessToJobObject failed", lastError(api));
    }
    if (Number(api.fn.ResumeThread!(child.hThread)) === 0xffffffff) {
      throw new AppContainerError("APPCONTAINER_RESUME_FAILED", "ResumeThread failed", lastError(api));
    }
    closeHandle(api, child.hThread);
    child.hThread = null;
    closeHandle(api, token);
    token = null;

    const measuredPid = child.pid;
    const processHandle = child.hProcess;
    const jobHandle = job;
    const profileNameForCleanup = profileName;
    const profileCreated = profile.created;
    let finished = false;
    let exitCode: number | null = null;
    let cleanupDone = false;
    const listeners = new Set<(code: number | null) => void>();
    let poll: ReturnType<typeof setInterval> | null = null;

    const finish = (code: number | null) => {
      if (finished) return;
      finished = true;
      if (poll) clearInterval(poll);
      // Kill any surviving descendants before deleting the profile, otherwise
      // DeleteAppContainerProfile can fail because the profile is still in use.
      try {
        api.fn.TerminateJobObject!(jobHandle, 1);
      } catch {
        /* the job close below is the fallback */
      }
      closeHandle(api, jobHandle);
      closeHandle(api, processHandle);
      if (!cleanupDone) {
        cleanupDone = true;
        cleanupProfileSync(api, profileNameForCleanup, profileCreated, boundary);
      }
      for (const listener of listeners) listener(code);
      listeners.clear();
    };

    poll = setInterval(() => {
      if (finished) return;
      const code = [0] as number[];
      if (api.fn.GetExitCodeProcess!(processHandle, code)) {
        const value = Number(code[0]) >>> 0;
        if (value !== 259 /* STILL_ACTIVE */) {
          exitCode = value;
          finish(value);
        }
      }
    }, 250);

    const wait = () =>
      new Promise<number | null>((resolveExit) => {
        if (finished) {
          resolveExit(exitCode);
          return;
        }
        listeners.add((code) => resolveExit(code));
      });

    const cleanupProfile = async (): Promise<{ deleted: boolean; hresult: number | null }> => {
      if (cleanupDone) {
        return { deleted: boundary.cleanup === "deleted", hresult: boundary.cleanupHresult };
      }
      cleanupDone = true;
      return cleanupProfileSync(api, profileNameForCleanup, profileCreated, boundary);
    };

    const terminate = async () => {
      if (finished) return;
      finished = true;
      if (poll) clearInterval(poll);
      try {
        api.fn.TerminateJobObject!(jobHandle, 1);
      } catch {
        /* fall through to process termination */
      }
      try {
        api.fn.TerminateProcess!(processHandle, 1);
      } catch {
        /* best effort */
      }
      await cleanupProfile();
      closeHandle(api, processHandle);
      closeHandle(api, jobHandle);
      for (const listener of listeners) listener(null);
      listeners.clear();
    };

    return {
      pid: measuredPid,
      wait,
      onExit: (listener) => {
        if (finished) listener(exitCode);
        else listeners.add(listener);
      },
      terminate,
      sessionDirectory: plan.sessionDirectory,
      privateDesktop: null,
      fileBoundary: "appcontainer",
      profileName,
      appContainerSid: profile.sidText,
      boundary,
      cleanupProfile,
    };
  } catch (error) {
    releaseCapabilities();
    releaseProfileSid(api, profile);
    closeHandle(api, token);
    closeHandle(api, job);
    if (child) {
      try {
        api.fn.TerminateProcess!(child.hProcess, 1);
      } catch {
        /* best effort */
      }
      closeHandle(api, child.hThread);
      closeHandle(api, child.hProcess);
    }
    if (profile) cleanupProfileSync(api, profileName, profile.created, boundary);
    throw error;
  }
}

/** Sanitizes probe diagnostics so health/hello never carries user paths. */
function probeDetail(error: unknown, root: string, probeDirectory: string | null): string {
  let detail = error instanceof Error ? error.message : String(error);
  for (const path of [probeDirectory, root]) {
    if (path) detail = detail.split(path).join("<isolation-root>");
  }
  return detail.replace(/\s+/g, " ").slice(0, 300);
}

/**
 * Measures whether this host can create and apply a real AppContainer token.
 * The probe creates a profile, starts a harmless built-in process suspended,
 * reads the child token, then terminates it and deletes the profile. It never
 * resumes the child and never writes user data.
 */
export function measureAppContainerBoundary(options: { root: string }): AppContainerMeasurement {
  const base: AppContainerMeasurement = {
    ok: false,
    code: "APPCONTAINER_PROBE_FAILED",
    detail: "AppContainer probe did not run.",
    profileName: null,
    appContainerSid: null,
    setTokenInformation: "not-run",
    tokenIsAppContainer: false,
    tokenAppContainerSid: null,
    cleanup: "pending",
  };
  let api: NativeApi;
  try {
    api = requireNativeApi();
  } catch (error) {
    return {
      ...base,
      code: error instanceof AppContainerError ? error.code : base.code,
      detail: (error as Error).message.slice(0, 300),
    };
  }
  const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
  const executablePath = win32.join(systemRoot, "System32", "cmd.exe");
  if (!existsSync(executablePath)) {
    return { ...base, code: "APPCONTAINER_PROBE_EXECUTABLE_MISSING", detail: "cmd.exe is unavailable for the AppContainer probe." };
  }
  let probeDirectory: string | null = null;
  let profileName: string | null = null;
  let profile: ProfileResult | null = null;
  let token: unknown = null;
  let child: SuspendedProcess | null = null;
  let safeRoot: string;
  try {
    safeRoot = assertSafeSessionDirectory(options.root);
  } catch (error) {
    return {
      ...base,
      code: error instanceof AppContainerError ? error.code : "APPCONTAINER_PROBE_ROOT_UNSAFE",
      detail: probeDetail(error, options.root, null),
    };
  }
  try {
    mkdirSync(safeRoot, { recursive: true, mode: 0o700 });
    probeDirectory = mkdtempSync(win32.join(safeRoot, "appc-probe-"));
    profileName = validateAppContainerProfileName(`NetPlus.Probe.${randomBytes(6).toString("hex")}`);
    profile = createOrDeriveProfile(api, profileName, []);
    provisionAppContainerSession(api, probeDirectory, profile.sidText);
    token = createRestrictedToken(api);
    const setInfo = trySetTokenAppContainerSid(api, token, profile.sid);
    child = createSuspendedAppContainerProcess(api, {
      token,
      executablePath,
      arguments: ["/c", "exit 0"],
      workingDirectory: probeDirectory,
      environment: buildEnvironment(probeDirectory, systemRoot, process.env),
      appContainerSid: profile.sid,
      capabilitySids: [],
    });
    const childToken = measureChildToken(api, child.pid);
    const measured = evaluateAppContainerTokenMeasurement({
      tokenIsAppContainer: childToken.tokenIsAppContainer,
      tokenAppContainerSid: childToken.tokenAppContainerSid,
      expectedAppContainerSid: profile.sidText,
    });
    try {
      api.fn.TerminateProcess!(child.hProcess, 1);
    } catch {
      /* best effort */
    }
    releaseProfileSid(api, profile);
    const cleanup = cleanupProfileSync(api, profileName, profile.created, null);
    closeHandle(api, child.hThread);
    closeHandle(api, child.hProcess);
    child = null;
    return {
      ok: measured.ok,
      code: measured.code,
      detail: measured.detail,
      profileName,
      appContainerSid: profile.sidText,
      setTokenInformation: setInfo.outcome,
      tokenIsAppContainer: childToken.tokenIsAppContainer,
      tokenAppContainerSid: childToken.tokenAppContainerSid,
      cleanup: cleanup.deleted ? "deleted" : cleanup.hresult === null ? "pending" : "failed",
    };
  } catch (error) {
    if (child) {
      try {
        api.fn.TerminateProcess!(child.hProcess, 1);
      } catch {
        /* best effort */
      }
      closeHandle(api, child.hThread);
      closeHandle(api, child.hProcess);
      child = null;
    }
    const cleanup = profile && profileName ? cleanupProfileSync(api, profileName, profile.created, null) : null;
    releaseProfileSid(api, profile);
    return {
      ...base,
      profileName,
      appContainerSid: profile?.sidText ?? null,
      code: error instanceof AppContainerError ? error.code : "APPCONTAINER_PROBE_FAILED",
      detail: probeDetail(error, options.root, probeDirectory),
      cleanup: cleanup?.deleted ? "deleted" : "failed",
    };
  } finally {
    closeHandle(api, token);
    closeHandle(api, child?.hProcess);
    if (probeDirectory) {
      try {
        rmSync(probeDirectory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch {
        /* best effort; the profile itself is already deleted */
      }
    }
  }
}

/**
 * Deletes a profile by name. Exported for diagnostics/tests so a failed test
 * can clean up without creating a second profile. Returns the HRESULT.
 */
export function deleteAppContainerProfileByName(profileName: string): number {
  const api = requireNativeApi();
  const validated = validateAppContainerProfileName(profileName);
  return deleteProfile(api, validated);
}

