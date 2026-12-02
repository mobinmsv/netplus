import sharp from "sharp";
import { Monitor, Window } from "node-screenshots";

export type CaptureTarget =
  | { kind: "window"; window: Window; hwnd: number; pid: number }
  | { kind: "desktop"; monitor: Monitor };

export interface CaptureResult {
  jpeg: Buffer;
  width: number;
  height: number;
  sourceRect: { x: number; y: number; width: number; height: number };
}

export function primaryMonitor(): Monitor {
  const monitors = Monitor.all();
  return monitors.find((monitor) => monitor.isPrimary()) ?? monitors[0]!;
}

export async function waitForWindow(pid: number, timeoutMs = 20_000, shouldStop: () => boolean = () => false): Promise<Window | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !shouldStop()) {
    const candidates = Window.all()
      .filter((window) => window.pid() === pid)
      .filter((window) => !window.isMinimized())
      .filter((window) => window.width() > 80 && window.height() > 50)
      .filter((window) => window.title().trim().length > 0)
      .sort((a, b) => b.z() - a.z());
    if (candidates[0]) return candidates[0];
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  return null;
}

export function refreshWindow(target: CaptureTarget): CaptureTarget {
  if (target.kind === "desktop") return target;
  const candidates = Window.all()
    .filter((window) => window.pid() === target.pid)
    .filter((window) => !window.isMinimized())
    .filter((window) => window.width() > 80 && window.height() > 50)
    .sort((a, b) => b.z() - a.z());
  // Prefer the same HWND while it is still alive; otherwise take the top window
  // that belongs to the launched process. Windows of other processes are never
  // captured in application-only mode.
  const same = candidates.find((window) => window.id() === target.hwnd);
  const chosen = same ?? candidates[0];
  return chosen ? { kind: "window", window: chosen, hwnd: chosen.id(), pid: target.pid } : target;
}

export async function capture(target: CaptureTarget, quality: number, scale: number): Promise<CaptureResult | null> {
  let image;
  let sourceRect;
  if (target.kind === "window") {
    if (target.window.isMinimized()) return null;
    const width = target.window.width();
    const height = target.window.height();
    if (width < 2 || height < 2) return null;
    sourceRect = { x: target.window.x(), y: target.window.y(), width, height };
    image = await target.window.captureImage();
  } else {
    sourceRect = { x: target.monitor.x(), y: target.monitor.y(), width: target.monitor.width(), height: target.monitor.height() };
    image = await target.monitor.captureImage();
  }
  if (image.width < 2 || image.height < 2) return null;
  const targetWidth = Math.max(320, Math.round(image.width * Math.min(1, Math.max(0.25, scale))));
  const targetHeight = Math.max(200, Math.round(image.height * Math.min(1, Math.max(0.25, scale))));
  const raw = await image.toRaw();
  const jpeg = await sharp(raw, { raw: { width: image.width, height: image.height, channels: 4 } })
    .resize({ width: targetWidth, height: targetHeight, fit: "fill" })
    .jpeg({ quality: Math.min(95, Math.max(30, quality)), chromaSubsampling: "4:2:0", mozjpeg: false })
    .toBuffer();
  return { jpeg, width: targetWidth, height: targetHeight, sourceRect };
}
