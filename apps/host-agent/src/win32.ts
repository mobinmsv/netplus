import koffi from "koffi";
import { execFileSync, spawn } from "node:child_process";
import type { CursorShape, RemoteWindowState } from "@netplus/shared";
import {
  cursorShapeFromHandle,
  normalizeCursorPosition,
  SYSTEM_CURSOR_RESOURCES,
  type ScreenRect,
} from "./cursor-shape.js";

/**
 * Minimal, documented Win32 interop for input, cursor metadata and text clipboard.
 * Capture, window enumeration and DPI data come from node-screenshots (XCap).
 * This module deliberately exposes no arbitrary process/command API.
 */
const user32 = koffi.load("user32.dll");
const dwmapi = koffi.load("dwmapi.dll");

const MOUSEINPUT = koffi.struct("MOUSEINPUT", {
  dx: "long",
  dy: "long",
  mouseData: "uint32",
  dwFlags: "uint32",
  time: "uint32",
  dwExtraInfo: "uint64",
});
const KEYBDINPUT = koffi.struct("KEYBDINPUT", {
  wVk: "uint16",
  wScan: "uint16",
  dwFlags: "uint32",
  time: "uint32",
  dwExtraInfo: "uint64",
});
const HARDWAREINPUT = koffi.struct("HARDWAREINPUT", {
  uMsg: "uint32",
  wParamL: "uint16",
  wParamH: "uint16",
});
const INPUTUNION = koffi.union("INPUTUNION", { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT });
const INPUT = koffi.struct("INPUT", { type: "uint32", u: INPUTUNION });
const INPUT_SIZE = koffi.sizeof(INPUT);
const POINT = koffi.struct("POINT", { x: "long", y: "long" });
const CURSORINFO = koffi.struct("CURSORINFO", {
  cbSize: "uint32",
  flags: "uint32",
  hCursor: "uintptr_t",
  ptScreenPos: POINT,
});
const CURSORINFO_SIZE = koffi.sizeof(CURSORINFO);

const SendInput = user32.func("uint32 __stdcall SendInput(uint32 cInputs, INPUT *pInputs, int cbSize)");
const SetCursorPos = user32.func("bool __stdcall SetCursorPos(int X, int Y)");
const RECT = koffi.struct("RECT", { left: "long", top: "long", right: "long", bottom: "long" });
const GetWindowRect = user32.func("bool __stdcall GetWindowRect(uintptr_t hWnd, _Out_ RECT *lpRect)");
const SetWindowPos = user32.func(
  "bool __stdcall SetWindowPos(uintptr_t hWnd, uintptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint32 uFlags)",
);
const ShowWindow = user32.func("bool __stdcall ShowWindow(uintptr_t hWnd, int nCmdShow)");
const IsWindow = user32.func("bool __stdcall IsWindow(uintptr_t hWnd)");
const IsZoomed = user32.func("bool __stdcall IsZoomed(uintptr_t hWnd)");
const IsIconic = user32.func("bool __stdcall IsIconic(uintptr_t hWnd)");
const PostMessageW = user32.func("bool __stdcall PostMessageW(uintptr_t hWnd, uint32 Msg, uintptr_t wParam, intptr_t lParam)");
const SW_MINIMIZE = 6;
const SW_MAXIMIZE = 3;
const SW_RESTORE = 9;
const WM_CLOSE = 0x0010;
const DwmGetWindowAttribute = dwmapi.func(
  "long __stdcall DwmGetWindowAttribute(uintptr_t hwnd, uint32 dwAttribute, _Out_ RECT *pvAttribute, uint32 cbAttribute)",
);
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const GetCursorPos = user32.func("bool __stdcall GetCursorPos(_Out_ POINT *lpPoint)");
const GetCursorInfo = user32.func("bool __stdcall GetCursorInfo(_Out_ CURSORINFO *pci)");
const LoadCursorW = user32.func("uintptr_t __stdcall LoadCursorW(uintptr_t hInstance, uintptr_t lpCursorName)");
const IsWindowVisible = user32.func("bool __stdcall IsWindowVisible(uintptr_t hWnd)");
const SetForegroundWindow = user32.func("bool __stdcall SetForegroundWindow(uintptr_t hWnd)");
const GetForegroundWindow = user32.func("uintptr_t __stdcall GetForegroundWindow()");
const GetWindowThreadProcessId = user32.func("uint32 __stdcall GetWindowThreadProcessId(uintptr_t hWnd, _Out_ uint32 *lpdwProcessId)");
const mouseEvent = user32.func("void __stdcall mouse_event(uint32 dwFlags, uint32 dx, uint32 dy, uint32 dwData, uint64 dwExtraInfo)");

const INPUT_KEYBOARD = 1;
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_UNICODE = 0x0004;
const KEYEVENTF_EXTENDEDKEY = 0x0001;
const MOUSEEVENTF_LEFTDOWN = 0x0002;
const MOUSEEVENTF_LEFTUP = 0x0004;
const MOUSEEVENTF_RIGHTDOWN = 0x0008;
const MOUSEEVENTF_RIGHTUP = 0x0010;
const MOUSEEVENTF_MIDDLEDOWN = 0x0020;
const MOUSEEVENTF_MIDDLEUP = 0x0040;
const MOUSEEVENTF_WHEEL = 0x0800;
const MOUSEEVENTF_HWHEEL = 0x1000;
const CURSOR_SHOWING = 0x0001;

export const VK: Record<string, number> = {
  Backspace: 0x08,
  Tab: 0x09,
  Enter: 0x0d,
  NumpadEnter: 0x0d,
  ShiftLeft: 0x10,
  ShiftRight: 0x10,
  ControlLeft: 0x11,
  ControlRight: 0x11,
  AltLeft: 0x12,
  AltRight: 0x12,
  Pause: 0x13,
  CapsLock: 0x14,
  Escape: 0x1b,
  Space: 0x20,
  PageUp: 0x21,
  PageDown: 0x22,
  End: 0x23,
  Home: 0x24,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
  PrintScreen: 0x2c,
  Insert: 0x2d,
  Delete: 0x2e,
  MetaLeft: 0x5b,
  MetaRight: 0x5c,
  ContextMenu: 0x5d,
  Numpad0: 0x60,
  Numpad1: 0x61,
  Numpad2: 0x62,
  Numpad3: 0x63,
  Numpad4: 0x64,
  Numpad5: 0x65,
  Numpad6: 0x66,
  Numpad7: 0x67,
  Numpad8: 0x68,
  Numpad9: 0x69,
  NumpadMultiply: 0x6a,
  NumpadAdd: 0x6b,
  NumpadSubtract: 0x6d,
  NumpadDecimal: 0x6e,
  NumpadDivide: 0x6f,
  NumLock: 0x90,
  ScrollLock: 0x91,
  Semicolon: 0xba,
  Equal: 0xbb,
  Comma: 0xbc,
  Minus: 0xbd,
  Period: 0xbe,
  Slash: 0xbf,
  Backquote: 0xc0,
  BracketLeft: 0xdb,
  Backslash: 0xdc,
  BracketRight: 0xdd,
  Quote: 0xde,
};

for (let i = 0; i < 26; i++) VK[`Key${String.fromCharCode(65 + i)}`] = 0x41 + i;
for (let i = 0; i < 10; i++) VK[`Digit${i}`] = 0x30 + i;
for (let i = 1; i <= 24; i++) VK[`F${i}`] = 0x6f + i;

const EXTENDED = new Set([
  "Insert",
  "Delete",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "NumLock",
  "NumpadDivide",
  "NumpadEnter",
  "ControlRight",
  "AltRight",
  "PrintScreen",
  "MetaLeft",
  "MetaRight",
  "ContextMenu",
]);

function keyInput(vk: number, up: boolean, extended = false): { type: number; u: { ki: Record<string, number> } } {
  return {
    type: INPUT_KEYBOARD,
    u: {
      ki: {
        wVk: vk,
        wScan: 0,
        dwFlags: (up ? KEYEVENTF_KEYUP : 0) | (extended ? KEYEVENTF_EXTENDEDKEY : 0),
        time: 0,
        dwExtraInfo: 0,
      },
    },
  };
}

function unicodeInput(codeUnit: number, up: boolean): { type: number; u: { ki: Record<string, number> } } {
  return {
    type: INPUT_KEYBOARD,
    u: {
      ki: {
        wVk: 0,
        wScan: codeUnit,
        dwFlags: KEYEVENTF_UNICODE | (up ? KEYEVENTF_KEYUP : 0),
        time: 0,
        dwExtraInfo: 0,
      },
    },
  };
}

function send(inputs: ReturnType<typeof keyInput>[]): number {
  if (inputs.length === 0) return 0;
  return Number(SendInput(inputs.length, inputs, INPUT_SIZE));
}

export function typeUnicode(text: string): void {
  for (const char of text) {
    const units = char.length > 1 ? [char.charCodeAt(0), char.charCodeAt(1)] : [char.charCodeAt(0)];
    for (const unit of units) {
      if (Number.isNaN(unit)) continue;
      send([unicodeInput(unit, false), unicodeInput(unit, true)]);
    }
  }
}

export function keyDown(code: string): void {
  const vk = VK[code];
  if (!vk) return;
  send([keyInput(vk, false, EXTENDED.has(code))]);
}

export function keyUp(code: string): void {
  const vk = VK[code];
  if (!vk) return;
  send([keyInput(vk, true, EXTENDED.has(code))]);
}

export function pressKey(code: string): void {
  keyDown(code);
  keyUp(code);
}

/**
 * Resolves the root process and all of its descendants. Browsers and Electron
 * apps frequently create the visible top-level window in a child/content
 * process, so matching only the launched PID misses the real window. This
 * snapshot is used only during launch/reconnect, never for arbitrary control.
 */
export function getProcessDescendants(rootPid: number): Set<number> {
  const result = new Set<number>([rootPid]);
  try {
    const raw = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress",
      ],
      { encoding: "utf8", timeout: 5000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    );
    const parsed = JSON.parse(raw) as Array<{ ProcessId: number; ParentProcessId: number }> | { ProcessId: number; ParentProcessId: number };
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    const children = new Map<number, number[]>();
    for (const row of rows) {
      if (!Number.isFinite(row.ProcessId) || !Number.isFinite(row.ParentProcessId)) continue;
      const list = children.get(row.ParentProcessId) ?? [];
      list.push(row.ProcessId);
      children.set(row.ParentProcessId, list);
    }
    const queue = [rootPid];
    while (queue.length > 0) {
      const parent = queue.shift()!;
      for (const child of children.get(parent) ?? []) {
        if (result.has(child)) continue;
        result.add(child);
        queue.push(child);
      }
    }
  } catch {
    // Fall back to the root PID only; the caller still applies normal window
    // ownership/visibility checks.
  }
  return result;
}


/** Process IDs for an executable basename, used as a launch fallback when a
 * browser delegates the visible window to an already-running instance. */
export function getProcessIdsByExecutableName(executablePath: string): Set<number> {
  const result = new Set<number>();
  const normalized = executablePath.replaceAll("\\", "/");
  const base = normalized.slice(normalized.lastIndexOf("/") + 1).replace(/\.exe$/i, "");
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(base)) return result;
  try {
    const raw = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", `Get-Process -Name '${base}' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id`],
      { encoding: "utf8", timeout: 5000, windowsHide: true, maxBuffer: 1024 * 1024 },
    );
    for (const line of raw.split(String.fromCharCode(10))) {
      const id = Number(line.trim());
      if (Number.isInteger(id) && id > 0) result.add(id);
    }
  } catch {
    /* fall through */
  }
  return result;
}

export function setCursor(x: number, y: number): void {
  SetCursorPos(Math.round(x), Math.round(y));
}

/**
 * Pure mapping from raw Win32 flags to the protocol's coarse window state.
 * `minimized` wins over `maximized` because an iconic window must be restored
 * before it can be maximized; `closed` wins over both. Exported for unit tests
 * that must not touch a real window.
 */
export function windowStateFromFlags(flags: {
  exists: boolean;
  minimized: boolean;
  maximized: boolean;
}): RemoteWindowState {
  if (!flags.exists) return "closed";
  if (flags.minimized) return "minimized";
  if (flags.maximized) return "maximized";
  return "normal";
}

/**
 * Reads the coarse state of the session-owned top-level window. The agent
 * passes an HWND it captured itself; the browser never supplies one.
 */
export function getWindowState(hwnd: number): RemoteWindowState {
  if (!hwnd || !Number.isFinite(hwnd)) return "closed";
  try {
    if (!IsWindow(hwnd)) return "closed";
    return windowStateFromFlags({
      exists: true,
      minimized: Boolean(IsIconic(hwnd)),
      maximized: Boolean(IsZoomed(hwnd)),
    });
  } catch {
    return "closed";
  }
}

export type WindowControlAction = "minimize" | "maximize" | "restore" | "close";

/**
 * Applies a coarse control action to the session-owned window. `close` posts
 * WM_CLOSE instead of terminating the process, so the application still runs
 * its normal save/confirm flow. Returns false when Windows rejected the call.
 */
export function controlWindow(hwnd: number, action: WindowControlAction): boolean {
  if (!hwnd || !Number.isFinite(hwnd)) return false;
  try {
    if (!IsWindow(hwnd)) return false;
    if (action === "close") {
      return Boolean(PostMessageW(hwnd, WM_CLOSE, 0, 0));
    }
    const command = action === "minimize" ? SW_MINIMIZE : action === "maximize" ? SW_MAXIMIZE : SW_RESTORE;
    ShowWindow(hwnd, command);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resizes the session-owned top-level window. The caller supplies the HWND
 * from its own captured target; no browser-provided window handle is accepted.
 * Returns false when Windows rejected the request (fixed-size dialogs, etc.).
 */
export function resizeWindow(hwnd: number, width: number, height: number): boolean {
  if (!hwnd || !Number.isFinite(width) || !Number.isFinite(height)) return false;
  const w = Math.max(320, Math.min(3840, Math.round(width)));
  const h = Math.max(240, Math.min(2160, Math.round(height)));
  // SetWindowPos on a maximized window keeps the maximized state on some apps
  // (notably Firefox/Electron). Restore it first so the requested size is real.
  if (IsZoomed(hwnd)) ShowWindow(hwnd, SW_RESTORE);
  const rect = { left: 0, top: 0, right: 0, bottom: 0 };
  if (!GetWindowRect(hwnd, rect)) return false;
  // The remote view shows the window's visible frame. Windows reserves an
  // invisible resize border around every top-level window, so SetWindowPos
  // with the requested width produces a visibly smaller window. Add the
  // difference measured from DWM so the browser's content area and the
  // captured frame agree and the shell does not enter a fit/shrink loop.
  let outerWidth = w;
  let outerHeight = h;
  const visible = { left: 0, top: 0, right: 0, bottom: 0 };
  if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, visible, koffi.sizeof(RECT)) === 0) {
    const chromeWidth = rect.right - rect.left - (visible.right - visible.left);
    const chromeHeight = rect.bottom - rect.top - (visible.bottom - visible.top);
    if (chromeWidth > 0 && chromeWidth < 80) outerWidth = w + chromeWidth;
    if (chromeHeight > 0 && chromeHeight < 120) outerHeight = h + chromeHeight;
  }
  return Boolean(SetWindowPos(hwnd, 0, rect.left, rect.top, outerWidth, outerHeight, 0x0004 | 0x0010));
}

/** Moves a session-owned top-level window without changing its size/z-order. */
export function moveWindow(hwnd: number, x: number, y: number): boolean {
  if (!hwnd || !Number.isFinite(x) || !Number.isFinite(y) || !IsWindow(hwnd)) return false;
  if (IsZoomed(hwnd)) ShowWindow(hwnd, SW_RESTORE);
  return Boolean(SetWindowPos(hwnd, 0, Math.round(x), Math.round(y), 0, 0, 0x0001 | 0x0004));
}

/** Current OS cursor position in physical screen coordinates. */
export function getCursorPosition(): { x: number; y: number } | null {
  try {
    const buffer = Buffer.allocUnsafe(koffi.sizeof(POINT));
    if (!GetCursorPos(buffer)) return null;
    const point = koffi.decode(buffer, POINT) as { x: number; y: number };
    return { x: Number(point.x), y: Number(point.y) };
  } catch {
    return null;
  }
}

export function mouseButton(button: number, action: "down" | "up"): void {
  const flag =
    button === 2
      ? action === "down"
        ? MOUSEEVENTF_RIGHTDOWN
        : MOUSEEVENTF_RIGHTUP
      : button === 1
        ? action === "down"
          ? MOUSEEVENTF_MIDDLEDOWN
          : MOUSEEVENTF_MIDDLEUP
        : action === "down"
          ? MOUSEEVENTF_LEFTDOWN
          : MOUSEEVENTF_LEFTUP;
  mouseEvent(flag, 0, 0, 0, 0);
}

export function wheel(deltaX: number, deltaY: number): void {
  if (deltaY !== 0) mouseEvent(MOUSEEVENTF_WHEEL, 0, 0, (-deltaY) & 0xffffffff, 0);
  if (deltaX !== 0) mouseEvent(MOUSEEVENTF_HWHEEL, 0, 0, (-deltaX) & 0xffffffff, 0);
}

function asNumber(value: unknown): number {
  if (typeof value === "bigint") return Number(value);
  return Number(value);
}

/** Waits briefly for a foreground transition. This only runs when focus actually
 * changes, so steady-state input is never delayed. */
function waitForFocus(ms = 70, hwnd?: number): void {
  try {
    const buffer = new Int32Array(new SharedArrayBuffer(4));
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      // A successful SetForegroundWindow is normally effective immediately;
      // polling avoids a fixed 70 ms stall on every key/click. If focus is
      // refused, wait the full budget once rather than silently misdelivering.
      if (hwnd && asNumber(GetForegroundWindow()) === hwnd) return;
      Atomics.wait(buffer, 0, 0, 2);
    }
  } catch {
    /* Atomics may be unavailable on unusual runtimes; the click still proceeds. */
  }
}

export function focusWindow(hwnd: number): void {
  try {
    const current = asNumber(GetForegroundWindow());
    if (current !== hwnd) {
      SetForegroundWindow(hwnd);
      waitForFocus(70, hwnd);
    }
  } catch {
    /* focus is best-effort; input still gets delivered to the captured window when active */
  }
}

export function isWindowFocused(hwnd: number): boolean {
  try {
    return asNumber(GetForegroundWindow()) === hwnd;
  } catch {
    return false;
  }
}

/** Whether a window is currently visible to the user. */
export function isWindowVisible(hwnd: number): boolean {
  try {
    return Boolean(IsWindowVisible(hwnd));
  } catch {
    return false;
  }
}

let cursorHandles: Map<number, CursorShape> | null = null;

/** Loads the system cursor handles once. Only coarse shapes are retained. */
function cursorHandleMap(): ReadonlyMap<number, CursorShape> {
  if (cursorHandles) return cursorHandles;
  const map = new Map<number, CursorShape>();
  for (const [shape, resource] of SYSTEM_CURSOR_RESOURCES) {
    try {
      const handle = asNumber(LoadCursorW(0, resource));
      if (!Number.isFinite(handle) || handle === 0) continue;
      // Prefer the more specific shape if Windows ever aliases two resources.
      if (shape !== "arrow" || !map.has(handle)) map.set(handle, shape);
    } catch {
      // A missing system cursor must not disable the remote cursor overlay.
    }
  }
  cursorHandles = map;
  return map;
}

export interface CursorState {
  visible: boolean;
  /** Normalized 0..1 inside the captured source rectangle. */
  x: number;
  y: number;
  shape: CursorShape;
}

export const HIDDEN_CURSOR: CursorState = { visible: false, x: 0, y: 0, shape: "arrow" };

/**
 * Reads the OS cursor position and visibility, then normalizes it against the
 * rectangle that was actually captured. No cursor handle or screen coordinate
 * leaves this module.
 */
export function getCursorState(rect: ScreenRect): CursorState {
  try {
    const pointBuffer = Buffer.allocUnsafe(koffi.sizeof(POINT));
    if (!GetCursorPos(pointBuffer)) return HIDDEN_CURSOR;
    const point = koffi.decode(pointBuffer, POINT) as { x: number; y: number };
    const position = normalizeCursorPosition(Number(point.x), Number(point.y), rect);

    const infoBuffer = Buffer.allocUnsafe(CURSORINFO_SIZE);
    koffi.encode(infoBuffer, CURSORINFO, {
      cbSize: CURSORINFO_SIZE,
      flags: 0,
      hCursor: 0,
      ptScreenPos: { x: 0, y: 0 },
    });
    if (!GetCursorInfo(infoBuffer)) return HIDDEN_CURSOR;
    const info = koffi.decode(infoBuffer, CURSORINFO) as {
      flags: number;
      hCursor: number | bigint;
      ptScreenPos: { x: number; y: number };
    };
    const showing = (Number(info.flags) & CURSOR_SHOWING) !== 0;
    return {
      visible: showing && position.inside,
      x: position.x,
      y: position.y,
      shape: cursorShapeFromHandle(asNumber(info.hCursor), cursorHandleMap()),
    };
  } catch {
    return HIDDEN_CURSOR;
  }
}

function processIdForWindow(hwnd: number): number | null {
  try {
    const pid = [0];
    GetWindowThreadProcessId(hwnd, pid);
    const value = Number(pid[0]);
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Returns the owning process id for a window, or null if it cannot be read. */
export function getWindowProcessId(hwnd: number): number | null {
  return processIdForWindow(hwnd);
}

/** Returns the process id owning the current foreground window, or null. */
export function getForegroundProcessId(): number | null {
  try {
    const hwnd = asNumber(GetForegroundWindow());
    return hwnd ? processIdForWindow(hwnd) : null;
  } catch {
    return null;
  }
}

/** Text-only clipboard bridge using the OS clipboard. No file or HTML formats. */
export async function readClipboardText(): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-Clipboard -Raw"], {
      windowsHide: true,
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("clipboard read timed out"));
    }, 15_000);
    child.stdout.on("data", (chunk) => (out += chunk.toString()));
    child.stderr.on("data", (chunk) => (err += chunk.toString()));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", () => {
      clearTimeout(timer);
      if (err) reject(new Error(err));
      else resolve(out.replace(/\r?\n$/, ""));
    });
  });
}

export async function writeClipboardText(text: string): Promise<void> {
  const encoded = Buffer.from(text, "utf8").toString("base64");
  const script = `$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')); Set-Clipboard -Value $t`;
  await new Promise<void>((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("clipboard write timed out"));
    }, 15_000);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`clipboard write exited ${code}`));
    });
  });
}

/**
 * Reads the Windows file list (CF_HDROP) as absolute paths. Runs Windows
 * PowerShell in STA because the clipboard APIs require it. Returns an empty
 * list when the clipboard has no file format; throws only when PowerShell
 * itself fails so the agent can report a real error rather than "no files".
 */
export async function readClipboardFileList(): Promise<string[]> {
  const script = [
    "$ErrorActionPreference='Stop'",
    "$files=@()",
    "try { $files=@(Get-Clipboard -Format FileDropList -ErrorAction Stop | ForEach-Object { $_.FullName }) } catch { $files=@() }",
    "ConvertTo-Json -InputObject @($files) -Compress",
  ].join("; ");
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", script], { windowsHide: true });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("clipboard file-list read timed out"));
    }, 20_000);
    child.stdout.on("data", (chunk) => (out += chunk.toString()));
    child.stderr.on("data", (chunk) => (err += chunk.toString()));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(err.trim() || `clipboard file-list read exited ${code}`));
      else resolve(out);
    });
  });
  try {
    const parsed = JSON.parse(output) as unknown;
    if (typeof parsed === "string") return [parsed];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is string => typeof entry === "string");
  } catch {
    return [];
  }
}

/**
 * Sets the Windows clipboard file list (CF_HDROP) so Explorer and applications
 * can paste the files with Ctrl+V. The paths must already have been confined
 * and policy-checked by the caller; an invalid path makes the PowerShell call
 * fail, which the agent reports as a failure instead of pretending success.
 */
export async function writeClipboardFileList(paths: string[]): Promise<void> {
  if (paths.length === 0 || paths.length > 20) throw new Error("clipboard file list has an invalid length");
  const encoded = Buffer.from(JSON.stringify(paths), "utf8").toString("base64");
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms",
    `$json=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))`,
    // Do not wrap the result in @(): in Windows PowerShell 5.1 a JSON array
    // comes back as one Object[] object, and the unary comma-like wrapping
    // would make N paths a single newline-joined string. Direct assignment
    // keeps the array enumerable for the foreach below.
    "$items=ConvertFrom-Json -InputObject $json",
    "$list=New-Object System.Collections.Specialized.StringCollection",
    "foreach($p in $items){ [void]$list.Add([string]$p) }",
    "[System.Windows.Forms.Clipboard]::SetFileDropList($list)",
  ].join("; ");
  await new Promise<void>((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", script], { windowsHide: true });
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("clipboard file-list write timed out"));
    }, 20_000);
    child.stderr.on("data", (chunk) => (err += chunk.toString()));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(err.trim() || `clipboard file-list write exited ${code}`));
    });
  });
}
