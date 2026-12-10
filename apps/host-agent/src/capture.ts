import sharp from "sharp";
import type { MonitorInfo } from "@netplus/shared";
import { Monitor, Window, type Image } from "node-screenshots";
import { analyzeFrameBlackness } from "./frame-analysis.js";
import {
  computeCompositedCrop,
  selectMonitorForWindow,
  type MonitorBounds,
} from "./capture-geometry.js";
import { getProcessDescendants, getProcessIdsByExecutableName, isWindowFocused, isWindowVisible } from "./win32.js";

export { analyzeFrameBlackness } from "./frame-analysis.js";
export type { FrameBlackness, FrameBlacknessOptions } from "./frame-analysis.js";

export type CaptureTarget =
  | { kind: "window"; window: Window; hwnd: number; pid: number; rootPid?: number; executablePath?: string }
  | { kind: "desktop"; monitor: Monitor };

/**
 * How the pixels were obtained. `wgc` is Windows Graphics Capture per-window;
 * `composited-screen` is a DWM desktop crop (not WGC); `window` is XCap's
 * PrintWindow/GDI window capture; `desktop` is XCap's monitor capture.
 */
export type CaptureSource = "wgc" | "wgc-monitor" | "dxgi-monitor" | "window" | "desktop" | "composited-screen";

export interface CaptureResult {
  jpeg: Buffer;
  width: number;
  height: number;
  sourceRect: { x: number; y: number; width: number; height: number };
  source: CaptureSource;
}

export function primaryMonitor(): Monitor {
  const monitors = Monitor.all();
  return monitors.find((monitor) => monitor.isPrimary()) ?? monitors[0]!;
}

/** Bounded monitor geometry reported to the control plane for explicit selection. */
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

/** Resolve an explicit monitor id; never silently fall back to the primary. */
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
      for (const candidateId of getProcessIdsByExecutableName(executablePath)) processIds.add(candidateId);
    }
    const candidates = Window.all()
      .filter((window) => processIds.has(window.pid()))
      .filter((window) => !window.isMinimized())
      .filter((window) => isWindowVisible(window.id()))
      .filter((window) => window.width() > 80 && window.height() > 50)
      .filter((window) => window.title().trim().length > 0)
      // Prefer the app's main window over a splash/alert/dialog that happens to
      // be on top (for example Firefox's "Troubleshoot Mode" prompt). The main
      // window is normally the largest visible window of the process tree.
      .sort((a, b) => b.width() * b.height() - a.width() * a.height() || b.z() - a.z());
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
  let chosen = candidates.find((window) => window.id() === target.hwnd) ?? candidates[0];
  if (!chosen && target.rootPid) {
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
  const raw = rawOverride ?? (await image.toRaw());
  return encodeRawFrame(raw, image.width, image.height, quality, scale, sourceRect, source, 4);
}

/**
 * Encodes an already-captured raw frame to JPEG. WGC helper frames are RGB
 * (3 channels); XCap images are RGBA (4 channels). Exported so the agent can
 * reuse the same sizing/quality policy for Windows Graphics Capture frames.
 */
export async function encodeRawFrame(
  raw: Buffer,
  width: number,
  height: number,
  quality: number,
  scale: number,
  sourceRect: CaptureResult["sourceRect"],
  source: CaptureSource,
  channels: 3 | 4,
  allowSmall = false,
): Promise<CaptureResult | null> {
  if (width < 2 || height < 2) return null;
  const factor = Math.min(1, Math.max(0.25, scale));
  const targetWidth = Math.max(allowSmall ? 1 : 320, Math.round(width * factor));
  const targetHeight = Math.max(allowSmall ? 1 : 200, Math.round(height * factor));
  let pipeline = sharp(raw, { raw: { width, height, channels } });
  if (targetWidth !== width || targetHeight !== height) {
    // Downscaling a raw frame costs more CPU than encoding it at native size.
    // cubic is the cheapest kernel that keeps UI text readable; use lanczos3
    // only if someone reports soft text on a downscaled preset.
    pipeline = pipeline.resize({ width: targetWidth, height: targetHeight, fit: "fill", kernel: "cubic" });
  }
  // optimiseCoding costs CPU on every frame and buys little at the frame
  // sizes this transport uses. Latency wins over a few saved bytes.
  const jpeg = await pipeline
    .jpeg({ quality: Math.min(95, Math.max(30, quality)), chromaSubsampling: "4:2:0", mozjpeg: false, optimiseCoding: false })
    .toBuffer();
  return { jpeg, width: targetWidth, height: targetHeight, sourceRect, source };
}

/**
 * Captures the composited desktop of the monitor that contains the target
 * window and crops exactly to that window. This is the default window path;
 * it avoids the black/stale frames that PrintWindow/GDI can return for
 * GPU-composited browsers, Electron apps and video surfaces.
 *
 * Capturing is refused unless the target window is visible and foreground, so
 * pixels from a window underneath another app are not exposed. This is not
 * Windows Graphics Capture and still shows whatever DWM composites inside the
 * target rectangle (including child popups of the same app).
 */
async function captureWindowFromCompositedDesktop(
  target: Extract<CaptureTarget, { kind: "window" }>,
): Promise<{ image: Image; sourceRect: CaptureResult["sourceRect"] } | null> {
  try {
    const window = target.window;
    if (window.isMinimized()) return null;
    if (!isWindowVisible(target.hwnd)) return null;
    if (!isWindowFocused(target.hwnd) && !window.isFocused()) return null;

    const windowRect = { x: window.x(), y: window.y(), width: window.width(), height: window.height() };
    if (windowRect.width < 2 || windowRect.height < 2) return null;
    const monitors: MonitorBounds[] = Monitor.all().map((monitor) => ({
      x: monitor.x(),
      y: monitor.y(),
      width: monitor.width(),
      height: monitor.height(),
      primary: monitor.isPrimary(),
    }));
    const selected = selectMonitorForWindow(windowRect, monitors);
    if (!selected) return null;
    const monitor = Monitor.all().find(
      (candidate) => candidate.x() === selected.x && candidate.y() === selected.y &&
        candidate.width() === selected.width && candidate.height() === selected.height,
    ) ?? primaryMonitor();
    const desktop = await monitor.captureImage();
    if (desktop.width < 2 || desktop.height < 2) return null;

    const crop = computeCompositedCrop(windowRect, selected, desktop.width, desktop.height);
    if (!crop) return null;
    const cropped = await desktop.crop(crop.cropX, crop.cropY, crop.cropWidth, crop.cropHeight);
    return { image: cropped, sourceRect: crop.sourceRect };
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

    // Prefer the composited desktop while this window is foreground: it is the
    // only path that reliably renders GPU-composited browsers/Electron/video
    // without WGC. Fall back to XCap's app-only window capture when another
    // application is in front (never crop a covered window), or when the
    // composited crop itself is black (protected/DRM surfaces).
    const composited = await captureWindowFromCompositedDesktop(target);
    let useComposited = false;
    if (composited) {
      raw = await composited.image.toRaw();
      useComposited = !analyzeFrameBlackness(raw, composited.image.width, composited.image.height).isNearlyBlack;
    }
    if (composited && useComposited) {
      image = composited.image;
      sourceRect = composited.sourceRect;
      source = "composited-screen";
    } else {
      image = await target.window.captureImage();
      source = "window";
    }
    return encodeFrame(image, quality, scale, sourceRect, source, useComposited ? raw ?? undefined : undefined);
  } else {
    sourceRect = { x: target.monitor.x(), y: target.monitor.y(), width: target.monitor.width(), height: target.monitor.height() };
    image = await target.monitor.captureImage();
    source = "desktop";
  }
  return encodeFrame(image, quality, scale, sourceRect, source);
}
