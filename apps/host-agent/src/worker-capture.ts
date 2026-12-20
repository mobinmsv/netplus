import sharp from "sharp";
import { capture, primaryMonitor } from "./capture.js";
import { currentWindowsSessionId } from "./wts-session.js";
import { WgcCaptureSession } from "./wgc-capture.js";

/**
 * Real capture from inside the session worker.
 *
 * Prefers the Windows Graphics Capture helper (the production path) and
 * downgrades honestly to the monitor capture fallback when the helper cannot
 * start or produce a frame. The JPEG is bounded for the authenticated IPC
 * response; this is a worker capture proof, not the browser streaming path.
 */

export interface WorkerFrame {
  windowsSessionId: number;
  width: number;
  height: number;
  /** Full physical monitor dimensions; normalized input maps onto these. */
  sourceWidth: number;
  sourceHeight: number;
  bytes: number;
  source: string;
  format: "jpeg";
  /** Full JPEG bytes (base64 for the authenticated IPC JSON response). */
  jpegBase64: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

async function waitForWgcFrame(session: WgcCaptureSession, timeoutMs: number): Promise<{
  pixels: Buffer;
  width: number;
  height: number;
} | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const frame = session.takeFrame();
    if (frame && frame.pixels.length === frame.width * frame.height * 3) {
      return { pixels: frame.pixels, width: frame.width, height: frame.height };
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return null;
}

export async function captureWorkerFrame(scale = 0.25, quality = 50): Promise<WorkerFrame> {
  const factor = clamp(Number.isFinite(scale) ? scale : 0.25, 0.1, 0.5);
  const q = clamp(Math.round(Number.isFinite(quality) ? quality : 50), 30, 80);
  const monitor = primaryMonitor();
  let coordinates: { pixels: Buffer; width: number; height: number } | null = null;
  let source = "wgc-monitor";
  const session = await WgcCaptureSession.start({ monitor: monitor.id(), fps: 5 }).catch(() => null);
  if (session) {
    try {
      coordinates = await waitForWgcFrame(session, 5_000);
    } finally {
      await session.stop().catch(() => undefined);
    }
  }
  let jpeg: Buffer | null = null;
  if (coordinates) {
    const width = Math.max(1, Math.round(coordinates.width * factor));
    const height = Math.max(1, Math.round(coordinates.height * factor));
    jpeg = await sharp(coordinates.pixels, {
      raw: { width: coordinates.width, height: coordinates.height, channels: 3 },
    })
      .resize({ width, height, fit: "fill", kernel: "cubic" })
      .jpeg({ quality: q, chromaSubsampling: "4:2:0", mozjpeg: false, optimiseCoding: false })
      .toBuffer();
  } else {
    const fallback = await capture({ kind: "desktop", monitor }, q, factor).catch(() => null);
    if (fallback) {
      jpeg = fallback.jpeg;
      source = fallback.source;
    }
  }
  if (!jpeg) throw new Error("worker_capture_unavailable");
  const metadata = await sharp(jpeg).metadata();
  return {
    windowsSessionId: currentWindowsSessionId(),
    width: Number(metadata.width ?? 0),
    height: Number(metadata.height ?? 0),
    sourceWidth: monitor.width(),
    sourceHeight: monitor.height(),
    bytes: jpeg.length,
    source,
    format: "jpeg",
    jpegBase64: jpeg.toString("base64"),
  };
}
