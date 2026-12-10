import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { capture, primaryMonitor } from "./capture.js";
import { currentTokenElevation, currentUserSid, currentWindowsSessionId, processSessionId } from "./wts-session.js";

/**
 * Worker-side Windows diagnostics.
 *
 * This module runs inside the user's interactive session (never Session 0). It
 * reports identity, the window station/desktop, the windows on its own desktop,
 * a process snapshot, clipboard availability (never contents), and a bounded
 * capture probe. It does not inject input in this cycle.
 */

const requireHere = createRequire(import.meta.url);
const koffiModule = () => requireHere("koffi") as typeof import("koffi");

const UOI_NAME = 2;
const CF_UNICODETEXT = 13;
const TH32CS_SNAPPROCESS = 0x00000002;
const MAX_WINDOWS = 64;
const MAX_TITLE = 256;

let structsReady = false;
let apiCache: DiagnosticsApi | null | undefined;

interface DiagnosticsApi {
  fn: Record<string, (...args: unknown[]) => unknown>;
  processEntrySize: number;
  rectSize: number;
  enumProc: ReturnType<ReturnType<typeof koffiModule>["proto"]>;
  koffi: ReturnType<typeof koffiModule>;
}

function structs(koffi: ReturnType<typeof koffiModule>): void {
  if (structsReady) return;
  koffi.struct("NPW_PROCESSENTRY32W", {
    dwSize: "uint32",
    cntUsage: "uint32",
    th32ProcessID: "uint32",
    th32DefaultHeapID: "void*",
    th32ModuleID: "uint32",
    cntThreads: "uint32",
    th32ParentProcessID: "uint32",
    pcPriClassBase: "int32",
    dwFlags: "uint32",
    szExeFile: "uint16[260]",
  });
  koffi.struct("NPW_RECT", { left: "int32", top: "int32", right: "int32", bottom: "int32" });
  structsReady = true;
}

function load(): DiagnosticsApi | null {
  if (process.platform !== "win32") return null;
  if (apiCache !== undefined) return apiCache;
  try {
    const koffi = koffiModule();
    structs(koffi);
    const user32 = koffi.load("user32.dll");
    const kernel32 = koffi.load("kernel32.dll");
    const advapi32 = koffi.load("advapi32.dll");
    const fn: Record<string, (...args: unknown[]) => unknown> = {
      GetCurrentProcess: kernel32.func("void* __stdcall GetCurrentProcess()"),
      GetCurrentProcessId: kernel32.func("uint32 __stdcall GetCurrentProcessId()"),
      GetCurrentThreadId: kernel32.func("uint32 __stdcall GetCurrentThreadId()"),
      CloseHandle: kernel32.func("bool __stdcall CloseHandle(void *h)"),
      GetProcessHandleCount: kernel32.func(
        "bool __stdcall GetProcessHandleCount(void *hProcess, _Out_ uint32 *pdwHandleCount)",
      ),
      CreateToolhelp32Snapshot: kernel32.func(
        "void* __stdcall CreateToolhelp32Snapshot(uint32 dwFlags, uint32 th32ProcessID)",
      ),
      Process32FirstW: kernel32.func(
        "bool __stdcall Process32FirstW(void *hSnapshot, void *lppe)",
      ),
      Process32NextW: kernel32.func(
        "bool __stdcall Process32NextW(void *hSnapshot, void *lppe)",
      ),
      GetForegroundWindow: user32.func("void* __stdcall GetForegroundWindow()"),
      GetThreadDesktop: user32.func("void* __stdcall GetThreadDesktop(uint32 dwThreadId)"),
      GetProcessWindowStation: user32.func("void* __stdcall GetProcessWindowStation()"),
      GetUserObjectInformationW: user32.func(
        "bool __stdcall GetUserObjectInformationW(void *hObj, int nIndex, void *pvInfo, uint32 nLength, _Out_ uint32 *lpnLengthNeeded)",
      ),
      EnumDesktopWindows: user32.func(
        "bool __stdcall EnumDesktopWindows(void *hDesktop, void *lpfn, intptr_t lParam)",
      ),
      SendMessageTimeoutW: user32.func(
        "intptr_t __stdcall SendMessageTimeoutW(void *hWnd, uint32 Msg, uintptr_t wParam, void *lParam, uint32 fuFlags, uint32 uTimeout, void *lpdwResult)",
      ),
      GetClassNameW: user32.func(
        "int __stdcall GetClassNameW(void *hWnd, void *lpString, int nMaxCount)",
      ),
      GetWindowRect: user32.func("bool __stdcall GetWindowRect(void *hWnd, void *lpRect)"),
      IsWindowVisible: user32.func("bool __stdcall IsWindowVisible(void *hWnd)"),
      IsIconic: user32.func("bool __stdcall IsIconic(void *hWnd)"),
      IsZoomed: user32.func("bool __stdcall IsZoomed(void *hWnd)"),
      GetWindowThreadProcessId: user32.func(
        "uint32 __stdcall GetWindowThreadProcessId(void *hWnd, _Out_ uint32 *lpdwProcessId)",
      ),
      IsClipboardFormatAvailable: user32.func("bool __stdcall IsClipboardFormatAvailable(uint32 format)"),
      GetClipboardSequenceNumber: user32.func("uint32 __stdcall GetClipboardSequenceNumber()"),
      GetUserNameW: advapi32.func("bool __stdcall GetUserNameW(void *lpBuffer, _Out_ uint32 *pcchBuffer)"),
    };
    apiCache = {
      fn,
      processEntrySize: koffi.sizeof("NPW_PROCESSENTRY32W"),
      rectSize: koffi.sizeof("NPW_RECT"),
      enumProc: koffi.proto("bool NPW_EnumWindowsProc(void *hwnd, intptr_t lParam)"),
      koffi,
    };
    return apiCache;
  } catch {
    apiCache = null;
    return null;
  }
}

function api(): DiagnosticsApi {
  const loaded = load();
  if (!loaded) throw new Error("worker diagnostics are only available on Windows");
  return loaded;
}

function wide(pointer: unknown): string {
  if (!pointer) return "";
  return String(api().koffi.decode(pointer, "char16_t", -1));
}

function objectName(handle: unknown): string {
  if (!handle) return "";
  const a = api();
  const buffer = Buffer.alloc(512);
  const needed = [0] as number[];
  if (!a.fn.GetUserObjectInformationW!(handle, UOI_NAME, buffer, buffer.length, needed)) return "";
  return wide(buffer);
}

function windowText(a: DiagnosticsApi, hwnd: unknown, className: boolean): string {
  const buffer = Buffer.alloc(MAX_TITLE * 2);
  if (className) {
    const length = Number(a.fn.GetClassNameW!(hwnd, buffer, MAX_TITLE));
    if (length <= 0) return "";
    return a.koffi.decode(buffer, "char16_t", -1) as string;
  }
  // NEVER call GetWindowTextW for a foreign window: it sends WM_GETTEXT and
  // can block the worker event loop (and therefore heartbeats) on a hung app.
  // SendMessageTimeoutW with SMTO_ABORTIFHUNG|SMTO_BLOCK bounds the call.
  const WM_GETTEXT = 0x000d;
  const SMTO_BLOCK_ABORTIFHUNG = 0x0001 | 0x0002;
  const ok = Number(
    a.fn.SendMessageTimeoutW!(hwnd, WM_GETTEXT, MAX_TITLE, buffer, SMTO_BLOCK_ABORTIFHUNG, 50, null),
  );
  if (!ok) return "";
  return a.koffi.decode(buffer, "char16_t", -1) as string;
}

export interface WorkerIdentity {
  pid: number;
  windowsSessionId: number;
  userSid: string | null;
  userName: string;
  station: string;
  desktop: string;
  tokenElevated: boolean | null;
  tokenElevationType: number | null;
  foregroundPid: number;
  handleCount: number;
  generation: string;
}

export interface DesktopWindowInfo {
  hwnd: string;
  pid: number;
  title: string;
  className: string;
  visible: boolean;
  iconic: boolean;
  zoomed: boolean;
  foreground: boolean;
  rect: { x: number; y: number; width: number; height: number };
}

export interface ProcessSnapshot {
  sameSession: number;
  total: number;
  ownPid: number;
  parentPid: number;
}

export interface ClipboardState {
  textAvailable: boolean;
  sequenceNumber: number;
}

export interface CaptureProbe {
  width: number;
  height: number;
  bytes: number;
  source: string;
}

export interface WorkerStatus {
  version: 1;
  generation: string;
  startedAt: number;
  identity: WorkerIdentity;
  windows: DesktopWindowInfo[];
  windowsTruncated: boolean;
  processes: ProcessSnapshot;
  clipboard: ClipboardState;
  capture: CaptureProbe | null;
}

const generation = randomUUID();
const startedAt = Date.now();

export function collectWorkerIdentity(): WorkerIdentity {
  const a = api();
  const windowsSessionId = currentWindowsSessionId();
  const userSid = currentUserSid();
  const elevation = currentTokenElevation();
  const foreground = a.fn.GetForegroundWindow!();
  const foregroundPid = foreground ? numberOfPid(a, foreground) : 0;
  const handleCount = processHandleCount();
  const userName = (() => {
    const buffer = Buffer.alloc(256 * 2);
    const size = [256] as number[];
    if (a.fn.GetUserNameW!(buffer, size)) return a.koffi.decode(buffer, "char16_t", -1) as string;
    // GetUserNameW can fail in a console-less worker on some hosts; the
    // worker environment is the user's token environment, so this is a label
    // only (the SID remains the authoritative identity).
    return process.env.USERNAME ?? "";
  })();
  const stationHandle = a.fn.GetProcessWindowStation!();
  const desktopHandle = a.fn.GetThreadDesktop!(Number(a.fn.GetCurrentThreadId!()));
  return {
    pid: Number(a.fn.GetCurrentProcessId!()),
    windowsSessionId,
    userSid,
    userName,
    station: objectName(stationHandle),
    desktop: objectName(desktopHandle),
    tokenElevated: elevation?.elevated ?? null,
    tokenElevationType: elevation?.type ?? null,
    foregroundPid,
    handleCount,
    generation,
  };
}

function numberOfPid(a: DiagnosticsApi, hwnd: unknown): number {
  const pid = [0] as number[];
  a.fn.GetWindowThreadProcessId!(hwnd, pid);
  return Number(pid[0]);
}

export function enumerateDesktopWindows(max = MAX_WINDOWS): { windows: DesktopWindowInfo[]; truncated: boolean } {
  const a = api();
  const desktop = a.fn.GetThreadDesktop!(Number(a.fn.GetCurrentThreadId!()));
  if (!desktop) throw new Error("cannot resolve the worker desktop");
  const foreground = a.fn.GetForegroundWindow!();
  const windows: DesktopWindowInfo[] = [];
  let truncated = false;
  const callback = a.koffi.register((hwnd: unknown) => {
    if (windows.length >= max) {
      truncated = true;
      return false;
    }
    const rectBuffer = Buffer.alloc(a.rectSize);
    const rect = a.fn.GetWindowRect!(hwnd, rectBuffer)
      ? (a.koffi.decode(rectBuffer, "NPW_RECT") as { left: number; top: number; right: number; bottom: number })
      : { left: 0, top: 0, right: 0, bottom: 0 };
    windows.push({
      hwnd: `0x${a.koffi.address(hwnd).toString(16)}`,
      pid: numberOfPid(a, hwnd),
      title: windowText(a, hwnd, false),
      className: windowText(a, hwnd, true),
      visible: Boolean(a.fn.IsWindowVisible!(hwnd)),
      iconic: Boolean(a.fn.IsIconic!(hwnd)),
      zoomed: Boolean(a.fn.IsZoomed!(hwnd)),
      foreground: Boolean(foreground) && a.koffi.address(hwnd) === a.koffi.address(foreground),
      rect: {
        x: Number(rect.left),
        y: Number(rect.top),
        width: Math.max(0, Number(rect.right) - Number(rect.left)),
        height: Math.max(0, Number(rect.bottom) - Number(rect.top)),
      },
    });
    return true;
  }, a.koffi.pointer(a.enumProc));
  try {
    a.fn.EnumDesktopWindows!(desktop, callback, 0);
  } finally {
    a.koffi.unregister(callback);
  }
  return { windows, truncated };
}

export function processSnapshot(): ProcessSnapshot {
  const a = api();
  const ownPid = Number(a.fn.GetCurrentProcessId!());
  const ownSession = currentWindowsSessionId();
  const snapshot = a.fn.CreateToolhelp32Snapshot!(TH32CS_SNAPPROCESS, 0);
  if (
    !snapshot ||
    a.koffi.address(snapshot) === 0xffffffffffffffffn ||
    a.koffi.address(snapshot) === 0xffffffffn
  ) {
    throw new Error("CreateToolhelp32Snapshot failed");
  }
  try {
    const entry = a.koffi.alloc("NPW_PROCESSENTRY32W", 1) as Buffer;
    a.koffi.encode(entry, "NPW_PROCESSENTRY32W", { dwSize: a.processEntrySize });
    let sameSession = 0;
    let total = 0;
    let parentPid = 0;
    let ok = Boolean(a.fn.Process32FirstW!(snapshot, entry));
    while (ok) {
      const row = a.koffi.decode(entry, "NPW_PROCESSENTRY32W") as {
        th32ProcessID: number;
        th32ParentProcessID: number;
      };
      const pid = Number(row.th32ProcessID);
      total += 1;
      if (processSessionId(pid) === ownSession) {
        sameSession += 1;
        if (pid === ownPid) parentPid = Number(row.th32ParentProcessID);
      }
      ok = Boolean(a.fn.Process32NextW!(snapshot, entry));
    }
    return { sameSession, total, ownPid, parentPid };
  } finally {
    const a2 = api();
    a2.fn.CloseHandle!(snapshot);
  }
}

export function clipboardState(): ClipboardState {
  const a = api();
  return {
    textAvailable: Boolean(a.fn.IsClipboardFormatAvailable!(CF_UNICODETEXT)),
    sequenceNumber: Number(a.fn.GetClipboardSequenceNumber!()),
  };
}

export function processHandleCount(): number {
  const a = api();
  const out = [0] as number[];
  return a.fn.GetProcessHandleCount!(a.fn.GetCurrentProcess!(), out) ? Number(out[0]) : -1;
}

export async function captureProbe(): Promise<CaptureProbe | null> {
  const monitor = primaryMonitor();
  const result = await capture({ kind: "desktop", monitor }, 50, 0.25);
  if (!result) return null;
  return {
    width: result.width,
    height: result.height,
    bytes: result.jpeg.length,
    source: result.source,
  };
}

export async function collectWorkerStatus(options: { includeCapture: boolean }): Promise<WorkerStatus> {
  const identity = collectWorkerIdentity();
  const { windows, truncated } = enumerateDesktopWindows();
  const processes = processSnapshot();
  const clipboard = clipboardState();
  const captureResult = options.includeCapture ? await captureProbe().catch(() => null) : null;
  return {
    version: 1,
    generation,
    startedAt,
    identity,
    windows,
    windowsTruncated: truncated,
    processes,
    clipboard,
    capture: captureResult,
  };
}
