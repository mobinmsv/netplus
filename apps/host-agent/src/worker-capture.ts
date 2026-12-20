import sharp from "sharp";
import type { CursorShape } from "@netplus/shared";
import { capture, primaryMonitor } from "./capture.js";
import { currentWindowsSessionId } from "./wts-session.js";
import { getCursorPosition, getCursorState } from "./win32.js";
import { WgcCaptureSession } from "./wgc-capture.js";

/**
 * Real capture from inside the session worker.
 *
 * Prefers one reusable Windows Graphics Capture helper session per monitor
 * (including the OS cursor) and falls back to the composited/desktop capture
 * when the helper cannot start or produce a frame.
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
  /** Live OS pointer metadata normalized inside the captured monitor. */
  cursor: { visible: boolean; x: number; y: number; shape: CursorShape };
}

const CAPTURE_FPS = 15;
const CAPTURE_IDLE_MS = 20_000;
const FIRST_FRAME_TIMEOUT_MS = 5_000;

interface CaptureFrame {
  seq: number;
  pixels: Buffer;
  width: number;
  height: number;
}

interface LiveCapture {
  monitorId: number;
  session: WgcCaptureSession;
  lastFrame: CaptureFrame | null;
  lastEncoded: { seq: number; scale: number; quality: number; result: Omit<WorkerFrame, "cursor"> } | null;
  idleTimer: NodeJS.Timeout | null;
}

let live: LiveCapture | null = null;
let starting: Promise<LiveCapture | null> | null = null;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function stopSession(session: WgcCaptureSession): void {
  void session.stop().catch(() => undefined);
}

function touchIdle(state: LiveCapture): void {
  if (state.idleTimer) clearTimeout(state.idleTimer);
  state.idleTimer = setTimeout(() => {
    if (live === state) live = null;
    state.idleTimer = null;
    stopSession(state.session);
  }, CAPTURE_IDLE_MS);
  state.idleTimer.unref?.();
}

export async function closeWorkerCapture(): Promise<void> {
  const current = live;
  live = null;
  if (current?.idleTimer) clearTimeout(current.idleTimer);
  if (current) await current.session.stop().catch(() => undefined);
}

async function ensureCapture(monitor: ReturnType<typeof primaryMonitor>): Promise<LiveCapture | null> {
  const monitorId = monitor.id();
  if (live && live.monitorId === monitorId && !live.session.isEnded) return live;
  if (live) {
    const old = live;
    live = null;
    if (old.idleTimer) clearTimeout(old.idleTimer);
    stopSession(old.session);
  }
  if (starting) return starting;
  starting = WgcCaptureSession.start({ monitor: monitorId, fps: CAPTURE_FPS })
    .then((session) => {
      const state: LiveCapture = {
        monitorId,
        session,
        lastFrame: null,
        lastEncoded: null,
        idleTimer: null,
      };
      session.onEnded(() => {
        if (live === state) live = null;
      });
      live = state;
      return state;
    })
    .catch(() => null)
    .finally(() => {
      starting = null;
    });
  return starting;
}

function takeFreshFrame(state: LiveCapture): CaptureFrame | null {
  const frame = state.session.takeFrame();
  if (!frame || frame.partial) return null;
  if (!frame.pixels.length || frame.pixels.length !== frame.width * frame.height * 3) return null;
  const next: CaptureFrame = {
    seq: frame.seq,
    pixels: frame.pixels,
    width: frame.width,
    height: frame.height,
  };
  state.lastFrame = next;
  return next;
}

async function waitForFirstFrame(state: LiveCapture, timeoutMs: number): Promise<CaptureFrame | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (state.session.isEnded) return null;
    const frame = takeFreshFrame(state);
    if (frame) return frame;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return null;
}

async function encodeFrame(
  frame: CaptureFrame,
  scale: number,
  quality: number,
  source: string,
): Promise<Omit<WorkerFrame, "cursor">> {
  const width = Math.max(1, Math.round(frame.width * scale));
  const height = Math.max(1, Math.round(frame.height * scale));
  let pipeline = sharp(frame.pixels, {
    raw: { width: frame.width, height: frame.height, channels: 3 },
  });
  if (width !== frame.width || height !== frame.height) {
    pipeline = pipeline.resize({ width, height, fit: "fill", kernel: "cubic" });
  }
  const jpeg = await pipeline
    .jpeg({ quality, chromaSubsampling: "4:4:4", mozjpeg: false, optimiseCoding: false })
    .toBuffer();
  return {
    windowsSessionId: currentWindowsSessionId(),
    width,
    height,
    sourceWidth: frame.width,
    sourceHeight: frame.height,
    bytes: jpeg.length,
    source,
    format: "jpeg",
    jpegBase64: jpeg.toString("base64"),
  };
}

function readCursor(
  monitor: ReturnType<typeof primaryMonitor>,
  sourceWidth: number,
  sourceHeight: number,
): WorkerFrame["cursor"] {
  const mx = Number(monitor.x());
  const my = Number(monitor.y());
  const rect = {
    x: Number.isFinite(mx) ? mx : 0,
    y: Number.isFinite(my) ? my : 0,
    width: Math.max(1, sourceWidth),
    height: Math.max(1, sourceHeight),
  };
  const state = getCursorState(rect);
  // Inside an RDP session the server-side cursor can report CURSOR_SHOWING
  // false while GetCursorPos still tracks the real pointer. Normalize that
  // position so the browser can draw its cursor overlay.
  const position = getCursorPosition();
  if (!position) return state;
  const nx = (position.x - rect.x) / rect.width;
  const ny = (position.y - rect.y) / rect.height;
  const inside = nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1;
  return {
    visible: inside,
    x: Math.max(0, Math.min(1, nx)),
    y: Math.max(0, Math.min(1, ny)),
    shape: state.shape,
  };
}

export async function captureWorkerFrame(scale = 1, quality = 65): Promise<WorkerFrame> {
  const factor = clamp(Number.isFinite(scale) ? scale : 1, 0.25, 1);
  const q = clamp(Math.round(Number.isFinite(quality) ? quality : 65), 30, 90);
  const monitor = primaryMonitor();
  const state = await ensureCapture(monitor);
  let frame: CaptureFrame | null = null;
  if (state && !state.session.isEnded) {
    frame = takeFreshFrame(state) ?? state.lastFrame;
    if (!frame) frame = await waitForFirstFrame(state, FIRST_FRAME_TIMEOUT_MS);
    if (frame) {
      touchIdle(state);
      const cached = state.lastEncoded;
      if (cached && cached.seq === frame.seq && cached.scale === factor && cached.quality === q) {
        return { ...cached.result, cursor: readCursor(monitor, frame.width, frame.height) };
      }
      const result = await encodeFrame(frame, factor, q, "wgc-monitor");
      state.lastEncoded = { seq: frame.seq, scale: factor, quality: q, result };
      return { ...result, cursor: readCursor(monitor, frame.width, frame.height) };
    }
  }

  const fallback = await capture({ kind: "desktop", monitor }, q, factor).catch(() => null);
  if (!fallback) throw new Error("worker_capture_unavailable");
  const metadata = await sharp(fallback.jpeg).metadata();
  return {
    windowsSessionId: currentWindowsSessionId(),
    width: Number(metadata.width ?? 0),
    height: Number(metadata.height ?? 0),
    sourceWidth: monitor.width(),
    sourceHeight: monitor.height(),
    bytes: fallback.jpeg.length,
    source: fallback.source,
    format: "jpeg",
    jpegBase64: fallback.jpeg.toString("base64"),
    cursor: readCursor(monitor, monitor.width(), monitor.height()),
  };
}
