import sharp from "sharp";
import { Monitor, Window, type Image } from "node-screenshots";
import type { MonitorInfo } from "@netplus/shared";
import { analyzeFrameBlackness } from "./frame-analysis.js";
import { getProcessDescendants, getProcessIdsByExecutableName, isWindowFocused, isWindowVisible } from "./win32.js";

export { analyzeFrameBlackness } from "./frame-analysis.js";
export type { FrameBlackness, FrameBlacknessOptions } from "./frame-analysis.js";

export type CaptureTarget =
  | { kind: "window"; window: Window; hwnd: number; pid: number; rootPid?: number; executablePath?: string }
  | { kind: "desktop"; monitor: Monitor };

export type CaptureSource = "window" | "desktop" | "composited-screen";

export interface CaptureResult {
  jpeg: Buffer;
  width: number;
  height: number;
  sourceRect: { x: number; y: number; width: number; height: number };
  /**
   * How the pixels were obtained. `composited-screen` is a fallback: the
   * primary monitor's composited desktop was cropped to the target window.
   * It is not Windows Graphics Capture.
   */
  source: CaptureSource;
}

export function primaryMonitor(): Monitor | null {
  const monitors = Monitor.all();
  return monitors.find((monitor) => monitor.isPrimary()) ?? monitors[0] ?? null;
}

/**
 * Every physical display in a stable order (top-left first). Used in the
 * signed hello so the control plane can offer monitor placement to desktop
 * sessions. The id is the OS monitor handle, valid for this agent lifecycle.
 */
export function listMonitors(): MonitorInfo[] {
  return Monitor.all()
    .map((monitor) => ({
      id: monitor.id(),
      name: monitor.name(),
      x: monitor.x(),
      y: monitor.y(),
      width: monitor.width(),
      height: monitor.height(),
      primary: monitor.isPrimary(),
      scaleFactor: monitor.scaleFactor(),
    }))
    .filter((monitor) => Number.isInteger(monitor.id) && monitor.id >= 0 && monitor.width > 0 && monitor.height > 0)
    .sort((a, b) => a.x - b.x || a.y - b.y || a.id - b.id)
    .slice(0, 16);
}

/**
 * Resolves an explicit monitor id against the live monitor list. A requested
 * id that disappeared must fail the switch/launch instead of silently falling
 * back to the primary display.
 */
export function monitorForId(monitorId: number): Monitor | null {
  if (!Number.isInteger(monitorId) || monitorId < 0) return null;
  return Monitor.all().find((monitor) => monitor.id() === monitorId) ?? null;
}

export async function waitForWindow(
  pid: number,
  timeoutMs = 20_000,
  shouldStop: () => boolean = () => false,
  executablePath = "",
): Promise<Window | null> {
  const deadline = Date.now() + timeoutMs;
  const startedAt = Date.now();
  while (Date.now() < deadline && !shouldStop()) {
    const processIds = getProcessDescendants(pid);
    if (executablePath && Date.now() - startedAt > 4_000) {
      // Browsers and Electron frequently hand the window to an existing
      // instance that is not a child of the launcher. Fall back to the
      // explicitly authorized executable name, never to an arbitrary window.
      for (const candidateId of getProcessIdsByExecutableName(executablePath)) processIds.add(candidateId);
    }
    const candidates = Window.all()
      .filter((window) => processIds.has(window.pid()))
      .filter((window) => !window.isMinimized())
      .filter((window) => isWindowVisible(window.id()))
      .filter((window) => window.width() > 80 && window.height() > 50)
      .filter((window) => window.title().trim().length > 0)
      .sort((a, b) => b.z() - a.z());
    if (candidates[0]) return candidates[0];
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  return null;
}

export function refreshWindow(target: CaptureTarget): CaptureTarget {
  if (target.kind === "desktop") return target;
  const visibleCandidates = () =>
    Window.all()
      .filter((window) => !window.isMinimized())
      .filter((window) => isWindowVisible(window.id()))
      .filter((window) => window.width() > 80 && window.height() > 50)
      .sort((a, b) => b.z() - a.z());
  let candidates = visibleCandidates().filter((window) => window.pid() === target.pid);
  // Prefer the same HWND while it is still alive; otherwise take the top window
  // that belongs to the launched process. Windows of other processes are never
  // captured in application-only mode.
  let chosen = candidates.find((window) => window.id() === target.hwnd) ?? candidates[0];
  if (!chosen && target.rootPid) {
    // A browser/Electron child window can disappear while another delegated
    // instance remains. Try the root process tree and the authorized executable
    // before declaring the session closed.
    const pids = getProcessDescendants(target.rootPid);
    if (target.executablePath) {
      for (const id of getProcessIdsByExecutableName(target.executablePath)) pids.add(id);
    }
    chosen = visibleCandidates().find((window) => pids.has(window.pid()));
  }
  return chosen
    ? { kind: "window", window: chosen, hwnd: chosen.id(), pid: chosen.pid(), rootPid: target.rootPid, executablePath: target.executablePath }
    : target;
}

async function encodeFrame(
  image: Image,
  quality: number,
  scale: number,
  sourceRect: CaptureResult["sourceRect"],
  source: CaptureSource,
  rawOverride?: Buffer,
): Promise<CaptureResult | null> {
  if (image.width < 2 || image.height < 2) return null;
  const targetWidth = Math.max(320, Math.round(image.width * Math.min(1, Math.max(0.25, scale))));
  const targetHeight = Math.max(200, Math.round(image.height * Math.min(1, Math.max(0.25, scale))));
  const raw = rawOverride ?? (await image.toRaw());
  const jpeg = await sharp(raw, { raw: { width: image.width, height: image.height, channels: 4 } })
    .resize({ width: targetWidth, height: targetHeight, fit: "fill" })
    .jpeg({ quality: Math.min(95, Math.max(30, quality)), chromaSubsampling: "4:2:0", mozjpeg: false })
    .toBuffer();
  return { jpeg, width: targetWidth, height: targetHeight, sourceRect, source };
}

/**
 * Fallback for windows whose raw capture is black (common for GPU-composited
 * browsers/Electron and some DWM surfaces). It captures the primary monitor's
 * composited desktop and crops exactly to the target window rectangle, clamped
 * to that monitor. Capturing is refused unless the target window is visible and
 * foreground, so pixels from a window underneath another app are not exposed.
 * This is not Windows Graphics Capture and still shows whatever DWM composites
 * inside the target rectangle (including child popups of the same app).
 */
async function captureWindowFromCompositedDesktop(
  target: Extract<CaptureTarget, { kind: "window" }>,
): Promise<{ image: Image; sourceRect: CaptureResult["sourceRect"] } | null> {
  try {
    const window = target.window;
    if (window.isMinimized()) return null;
    if (!isWindowVisible(target.hwnd)) return null;
    if (!isWindowFocused(target.hwnd) && !window.isFocused()) return null;

    // The fallback must crop from the monitor the window actually lives on.
    // Choosing the primary monitor would return black for a window on a
    // secondary display (and quietly leak the wrong screen in a mixed setup).
    const monitor = window.currentMonitor() ?? primaryMonitor();
    if (!monitor) return null;
    const left = Math.max(monitor.x(), window.x());
    const top = Math.max(monitor.y(), window.y());
    const right = Math.min(monitor.x() + monitor.width(), window.x() + window.width());
    const bottom = Math.min(monitor.y() + monitor.height(), window.y() + window.height());
    if (right - left < 2 || bottom - top < 2) return null;

    const desktop = await monitor.captureImage();
    if (desktop.width < 2 || desktop.height < 2) return null;

    // Monitor bounds and captured pixels can differ under DPI scaling. Map
    // screen coordinates into the actual captured bitmap before cropping.
    const scaleX = desktop.width / Math.max(1, monitor.width());
    const scaleY = desktop.height / Math.max(1, monitor.height());
    let cropX = Math.round((left - monitor.x()) * scaleX);
    let cropY = Math.round((top - monitor.y()) * scaleY);
    let cropWidth = Math.round((right - left) * scaleX);
    let cropHeight = Math.round((bottom - top) * scaleY);
    if (cropX < 0) {
      cropWidth += cropX;
      cropX = 0;
    }
    if (cropY < 0) {
      cropHeight += cropY;
      cropY = 0;
    }
    cropWidth = Math.min(cropWidth, desktop.width - cropX);
    cropHeight = Math.min(cropHeight, desktop.height - cropY);
    if (cropX >= desktop.width || cropY >= desktop.height || cropWidth < 2 || cropHeight < 2) return null;

    const cropped = await desktop.crop(cropX, cropY, cropWidth, cropHeight);
    return {
      image: cropped,
      // Report the exact screen area represented by the cropped pixels so the
      // cursor overlay and diagnostics stay aligned with what was sent.
      sourceRect: {
        x: left + cropX / scaleX,
        y: top + cropY / scaleY,
        width: cropWidth / scaleX,
        height: cropHeight / scaleY,
      },
    };
  } catch {
    return null;
  }
}

export async function capture(target: CaptureTarget, quality: number, scale: number): Promise<CaptureResult | null> {
  let image: Image;
  let sourceRect: CaptureResult["sourceRect"];
  let source: CaptureSource;
  let raw: Buffer | null = null;
  if (target.kind === "window") {
    if (target.window.isMinimized()) return null;
    const width = target.window.width();
    const height = target.window.height();
    if (width < 2 || height < 2) return null;
    sourceRect = { x: target.window.x(), y: target.window.y(), width, height };
    image = await target.window.captureImage();
    source = "window";

    raw = await image.toRaw();
    if (analyzeFrameBlackness(raw, image.width, image.height).isNearlyBlack) {
      const fallback = await captureWindowFromCompositedDesktop(target);
      if (fallback) {
        image = fallback.image;
        sourceRect = fallback.sourceRect;
        source = "composited-screen";
        raw = null;
      }
    }
  } else {
    sourceRect = { x: target.monitor.x(), y: target.monitor.y(), width: target.monitor.width(), height: target.monitor.height() };
    image = await target.monitor.captureImage();
    source = "desktop";
  }
  return encodeFrame(image, quality, scale, sourceRect, source, raw ?? undefined);
}
