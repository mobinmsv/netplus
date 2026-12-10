import {
  VK,
  controlWindow,
  focusWindow,
  getCursorPosition,
  getWindowProcessId,
  getWindowState,
  isWindowFocused,
  isWindowVisible,
  keyDown,
  keyUp,
  mouseButton,
  moveWindow,
  pressKey,
  resizeWindow,
  setCursor,
  typeUnicode,
  wheel,
} from "./win32.js";
import { currentWindowsSessionId, processSessionId } from "./wts-session.js";

/**
 * Input and window operations executed inside the session worker.
 *
 * Every window handle is checked to belong to a process in the worker's own
 * Windows session before any focus/move/control call. Keyboard/mouse input is
 * injected with SendInput, which targets the worker's input desktop; it cannot
 * cross a Windows session. Only the authenticated supervisor can send these
 * requests; the control plane remains responsible for user authorization.
 */

export class WorkerInputError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "WorkerInputError";
  }
}

function asInt(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isInteger(number) ? number : null;
}

function assertOwnedWindow(rawHwnd: unknown): number {
  const hwnd = asInt(rawHwnd);
  if (hwnd === null || hwnd <= 0) throw new WorkerInputError("invalid_window", "invalid window handle");
  const pid = getWindowProcessId(hwnd);
  if (!pid) throw new WorkerInputError("invalid_window", "window does not exist");
  const session = processSessionId(pid);
  if (session !== currentWindowsSessionId()) {
    throw new WorkerInputError("foreign_session", "window belongs to another Windows session");
  }
  return hwnd;
}

export function executeWindow(args: Record<string, unknown>): Record<string, unknown> {
  const hwnd = assertOwnedWindow(args.hwnd);
  const action = String(args.action ?? "");
  if (action === "state") {
    return {
      hwnd,
      state: getWindowState(hwnd),
      focused: isWindowFocused(hwnd),
      visible: isWindowVisible(hwnd),
    };
  }
  if (action === "focus") {
    focusWindow(hwnd);
    return { hwnd, ok: true, state: getWindowState(hwnd), focused: isWindowFocused(hwnd) };
  }
  if (action === "minimize" || action === "maximize" || action === "restore" || action === "close") {
    const ok = controlWindow(hwnd, action);
    return { hwnd, ok, state: getWindowState(hwnd), focused: isWindowFocused(hwnd) };
  }
  if (action === "move") {
    const x = asInt(args.x);
    const y = asInt(args.y);
    if (x === null || y === null) throw new WorkerInputError("invalid_position", "x/y must be integers");
    const ok = moveWindow(hwnd, x, y);
    return { hwnd, ok, state: getWindowState(hwnd) };
  }
  if (action === "resize") {
    const width = asInt(args.width);
    const height = asInt(args.height);
    if (width === null || height === null) throw new WorkerInputError("invalid_size", "width/height must be integers");
    const ok = resizeWindow(hwnd, width, height);
    return { hwnd, ok, state: getWindowState(hwnd) };
  }
  throw new WorkerInputError("invalid_action", "unknown window action");
}

export function executeInput(args: Record<string, unknown>): Record<string, unknown> {
  const kind = String(args.kind ?? "");
  if (kind === "key") {
    const action = String(args.action ?? "");
    const code = String(args.code ?? "");
    if (!code || code.length > 40 || !VK[code]) {
      throw new WorkerInputError("invalid_key", "unknown key code");
    }
    if (action === "down") keyDown(code);
    else if (action === "up") keyUp(code);
    else if (action === "press") pressKey(code);
    else throw new WorkerInputError("invalid_action", "key action must be down/up/press");
    return { ok: true };
  }
  if (kind === "text") {
    const text = String(args.text ?? "");
    if (!text || text.length > 256) throw new WorkerInputError("invalid_text", "text must be 1..256 chars");
    typeUnicode(text);
    return { ok: true, length: text.length };
  }
  if (kind === "mouse") {
    const action = String(args.action ?? "");
    const x = asInt(args.x);
    const y = asInt(args.y);
    if (action === "move" || action === "click") {
      if (x === null || y === null) throw new WorkerInputError("invalid_position", "x/y must be integers");
      setCursor(Math.max(0, Math.min(32767, x)), Math.max(0, Math.min(32767, y)));
      if (action === "move") return { ok: true, cursor: getCursorPosition() };
    }
    const button = asInt(args.button) ?? 0;
    if (![0, 1, 2].includes(button)) throw new WorkerInputError("invalid_button", "button must be 0/1/2");
    if (action === "down") mouseButton(button, "down");
    else if (action === "up") mouseButton(button, "up");
    else if (action === "click") {
      mouseButton(button, "down");
      mouseButton(button, "up");
    } else if (action === "wheel") {
      const dx = asInt(args.deltaX) ?? 0;
      const dy = asInt(args.deltaY) ?? 0;
      wheel(Math.max(-10_000, Math.min(10_000, dx)), Math.max(-10_000, Math.min(10_000, dy)));
    } else {
      throw new WorkerInputError("invalid_action", "mouse action must be move/down/up/click/wheel");
    }
    return { ok: true, cursor: getCursorPosition() };
  }
  throw new WorkerInputError("invalid_input", "input kind must be key/text/mouse");
}
