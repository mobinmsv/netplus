import koffi from "koffi";
import { spawn } from "node:child_process";

/**
 * Minimal, documented Win32 interop for input and text clipboard.
 * Capture, window enumeration and DPI data come from node-screenshots (XCap).
 * This module deliberately exposes no arbitrary process/command API.
 */
const user32 = koffi.load("user32.dll");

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

const SendInput = user32.func("uint32 __stdcall SendInput(uint32 cInputs, INPUT *pInputs, int cbSize)");
const SetCursorPos = user32.func("bool __stdcall SetCursorPos(int X, int Y)");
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

export function setCursor(x: number, y: number): void {
  SetCursorPos(Math.round(x), Math.round(y));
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
function waitForFocus(ms = 70): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    /* Atomics may be unavailable on unusual runtimes; the click still proceeds. */
  }
}

export function focusWindow(hwnd: number): void {
  try {
    const current = asNumber(GetForegroundWindow());
    if (current !== hwnd) {
      SetForegroundWindow(hwnd);
      waitForFocus(70);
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
    }, 4000);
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
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`clipboard write exited ${code}`))));
  });
}
