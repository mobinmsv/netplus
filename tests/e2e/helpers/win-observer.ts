import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Read-only Windows instrumentation for browser E2E tests.
 *
 * It runs tests/e2e/fixtures/win-observer.ps1, which only queries Win32 state
 * (EnumWindows/GetWindowRect/IsIconic/IsZoomed/GetForegroundWindow/GetCursorPos)
 * and cannot steal focus or change window state. This is the "observer" the
 * acceptance tests use around remote input.
 */

export interface ObservedWindow {
  hwnd: number;
  title: string;
  className: string;
  pid: number;
  processName: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  minimized: boolean;
  maximized: boolean;
}

export interface DesktopObservation {
  foreground: number;
  cursor: { x: number; y: number };
  screen: { width: number; height: number };
  windows: ObservedWindow[];
}

const SCRIPT = fileURLToPath(new URL("../fixtures/win-observer.ps1", import.meta.url));

export function observeDesktop(): DesktopObservation {
  if (process.platform !== "win32") throw new Error("Windows observation needs win32");
  if (!existsSync(SCRIPT)) throw new Error(`observer missing: ${SCRIPT}`);
  const output = execFileSync(
    "powershell",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", SCRIPT],
    { encoding: "utf8", timeout: 20_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
  ).trim();
  // PowerShell 5.1 may emit a UTF-8 BOM when redirected.
  const cleaned = output.replace(/^\uFEFF/, "");
  return JSON.parse(cleaned) as DesktopObservation;
}

/** The foreground window record, or null when Windows reports no foreground. */
export function foregroundWindow(observation = observeDesktop()): ObservedWindow | null {
  return observation.windows.find((window) => window.hwnd === observation.foreground) ?? null;
}

/** Finds a visible top-level window by class name (e.g. CabinetWClass). */
export function findWindow(
  observation: DesktopObservation,
  predicate: (window: ObservedWindow) => boolean,
): ObservedWindow | null {
  return observation.windows.find(predicate) ?? null;
}

/** Waits for a predicate over real desktop state without touching focus. */
export async function waitForDesktop(
  predicate: (observation: DesktopObservation) => boolean,
  timeoutMs = 15_000,
  intervalMs = 250,
): Promise<DesktopObservation> {
  const deadline = Date.now() + timeoutMs;
  let last: DesktopObservation | null = null;
  for (;;) {
    last = observeDesktop();
    if (predicate(last)) return last;
    if (Date.now() > deadline) {
      throw new Error(`desktop observation timed out; last=${JSON.stringify(last).slice(0, 700)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
