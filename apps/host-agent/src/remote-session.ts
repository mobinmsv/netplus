import { encodeAgentFrame, type CaptureSource, type CursorShape, type InputEvent, type QualitySettings } from "@netplus/shared";
import type { WorkerSessionInfo } from "./session-supervisor.js";

/**
 * A full-desktop NetPlus session hosted by the per-session supervisor worker.
 * The agent process never captures another Windows session itself: it asks the
 * bridge for the worker bound to the linked SID and relays frames/input.
 */

export interface RemoteWorkerBridge {
  waitForWorkerBySid(userSid: string, timeoutMs?: number): Promise<{ worker: WorkerSessionInfo }>;
  requestWorker(
    windowsSessionId: number,
    workerOp: string,
    args?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<unknown>;
}

export interface RemoteSessionSink {
  send(message: Record<string, unknown>): void;
  sendFrame(frame: Uint8Array): void;
}

export interface RemoteSessionOptions {
  sessionId: string;
  windowsSid: string;
  limits: { maxSessionSeconds: number; idleSeconds: number };
  bridge: RemoteWorkerBridge;
  sink: RemoteSessionSink;
  onLimit: (reason: string) => void;
  now?: () => number;
  waitTimeoutMs?: number;
  maxFps?: number;
}

interface WorkerFrameResult {
  windowsSessionId: number;
  width: number;
  height: number;
  sourceWidth?: number;
  sourceHeight?: number;
  source?: string;
  jpegBase64: string;
  cursor?: unknown;
}

interface WorkerCursor {
  visible: boolean;
  x: number;
  y: number;
  shape: CursorShape;
}

const CURSOR_SHAPES: readonly CursorShape[] = [
  "arrow",
  "ibeam",
  "hand",
  "sizeall",
  "sizenesw",
  "sizens",
  "sizewe",
  "wait",
  "cross",
  "help",
  "no",
];

function parseWorkerCursor(value: unknown): WorkerCursor | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.visible !== "boolean" ||
    typeof record.x !== "number" ||
    !Number.isFinite(record.x) ||
    typeof record.y !== "number" ||
    !Number.isFinite(record.y) ||
    typeof record.shape !== "string" ||
    !CURSOR_SHAPES.includes(record.shape as CursorShape)
  ) {
    return null;
  }
  return {
    visible: record.visible,
    x: clamp(record.x, 0, 1),
    y: clamp(record.y, 0, 1),
    shape: record.shape as CursorShape,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Pure translation of browser input to the worker's absolute input schema. */
export function mapRemoteInput(
  event: InputEvent,
  source: { width: number; height: number },
): Record<string, unknown> | null {
  if (!event || typeof event !== "object") return null;
  const point = () => {
    if (event.x === undefined || event.y === undefined) return null;
    if (source.width < 1 || source.height < 1) return null;
    return {
      x: Math.round(clamp(event.x, 0, 1) * (source.width - 1)),
      y: Math.round(clamp(event.y, 0, 1) * (source.height - 1)),
    };
  };
  if (event.kind === "mouse") {
    const action = event.action ?? "move";
    if (!["move", "down", "up", "click"].includes(action)) return null;
    const position = point();
    if (!position) return null;
    return {
      kind: "mouse",
      action,
      x: position.x,
      y: position.y,
      ...(action === "down" || action === "up" || action === "click" ? { button: event.button ?? 0 } : {}),
    };
  }
  if (event.kind === "wheel") {
    return {
      kind: "mouse",
      action: "wheel",
      deltaX: Math.max(-10_000, Math.min(10_000, Math.round(event.deltaX ?? 0))),
      deltaY: Math.max(-10_000, Math.min(10_000, Math.round(event.deltaY ?? 0))),
    };
  }
  if (event.kind === "key") {
    if (event.action !== "down" && event.action !== "up") return null;
    const modifiers = event.modifiers ?? {};
    const text = event.text;
    if (event.action === "down" && text && !modifiers.ctrl && !modifiers.alt && !modifiers.meta) {
      const bounded = text.slice(0, 256);
      if (bounded.length > 0) return { kind: "text", text: bounded };
    }
    if (!event.code || event.code === "Unidentified") return null;
    return { kind: "key", action: event.action, code: event.code };
  }
  return null;
}

function isWorkerFrame(value: unknown): value is WorkerFrameResult {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.jpegBase64 === "string" &&
    record.jpegBase64.length > 0 &&
    typeof record.width === "number" &&
    record.width > 0 &&
    typeof record.height === "number" &&
    record.height > 0 &&
    Number.isInteger(record.windowsSessionId)
  );
}

export class RemoteWorkerSession {
  readonly sessionId: string;
  private readonly windowsSid: string;
  private readonly limits: { maxSessionSeconds: number; idleSeconds: number };
  private readonly bridge: RemoteWorkerBridge;
  private readonly sink: RemoteSessionSink;
  private readonly onLimit: (reason: string) => void;
  private readonly now: () => number;
  private readonly waitTimeoutMs: number;
  private readonly maxFps: number;
  private worker: WorkerSessionInfo | null = null;
  private stopped = false;
  private seq = 0;
  private lastInputAt: number;
  private startedAt: number;
  private sourceWidth = 0;
  private sourceHeight = 0;
  private maxFpsSetting = 15;
  private quality = 70;
  private scale = 1;
  private frameTimer: NodeJS.Timeout | null = null;
  private watchdog: NodeJS.Timeout | null = null;
  private frameInFlight = false;
  private frameFailures = 0;
  private frames = 0;
  private bytes = 0;
  private lastSentJpeg: Buffer | null = null;
  private lastCursorSignature = "";
  private lastCaptureSource: CaptureSource = "wgc-monitor";
  private metricsAt: number;
  private textCodes = new Set<string>();

  constructor(options: RemoteSessionOptions) {
    this.sessionId = options.sessionId;
    this.windowsSid = options.windowsSid;
    this.limits = options.limits;
    this.bridge = options.bridge;
    this.sink = options.sink;
    this.onLimit = options.onLimit;
    this.now = options.now ?? Date.now;
    this.waitTimeoutMs = options.waitTimeoutMs ?? 20_000;
    this.maxFps = clamp(options.maxFps ?? 20, 1, 30);
    this.maxFpsSetting = this.maxFps;
    const started = this.now();
    this.startedAt = started;
    this.lastInputAt = started;
    this.metricsAt = started;
  }

  get workerPid(): number | null {
    return this.worker?.pid ?? null;
  }

  get windowsSessionId(): number | null {
    return this.worker?.windowsSessionId ?? null;
  }

  async start(): Promise<void> {
    const found = await this.bridge.waitForWorkerBySid(this.windowsSid, this.waitTimeoutMs);
    if (this.stopped) return;
    const worker = found.worker;
    if (!Number.isInteger(worker.windowsSessionId) || worker.windowsSessionId <= 0) {
      throw new Error("worker_invalid_session");
    }
    const identity = (await this.bridge.requestWorker(worker.windowsSessionId, "identity", {}, 4_000)) as Record<string, unknown>;
    if (
      !identity ||
      Number(identity.windowsSessionId) !== worker.windowsSessionId ||
      String(identity.userSid ?? "").toUpperCase() !== this.windowsSid.toUpperCase()
    ) {
      throw new Error("worker_identity_mismatch");
    }
    if (this.stopped) return;
    this.worker = { ...worker, pid: Number(identity.pid) > 0 ? Number(identity.pid) : worker.pid };
    this.sink.send({
      type: "session.status",
      sessionId: this.sessionId,
      status: "running",
      pid: this.worker.pid,
      windowTitle: `Windows session ${worker.windowsSessionId}`,
    });
    this.watchdog = setInterval(() => this.checkLimits(), 5_000);
    this.watchdog.unref();
    this.scheduleFrame(0);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.frameTimer) clearTimeout(this.frameTimer);
    if (this.watchdog) clearInterval(this.watchdog);
    this.frameTimer = null;
    this.watchdog = null;
  }

  setQuality(quality: QualitySettings): void {
    this.maxFpsSetting = clamp(Math.round(quality.maxFps), 1, this.maxFps);
    this.quality = clamp(Math.round(quality.quality), 30, 90);
    this.scale = clamp(quality.scale, 0.25, 1);
  }

  handleInput(event: InputEvent): void {
    if (this.stopped || !this.worker) return;
    this.lastInputAt = this.now();
    if (event.kind === "key") {
      if (event.action === "down" && event.text && !(event.modifiers?.ctrl || event.modifiers?.alt || event.modifiers?.meta)) {
        const mapped = mapRemoteInput(event, { width: this.sourceWidth, height: this.sourceHeight });
        if (mapped) {
          if (event.code) this.textCodes.add(event.code);
          void this.dispatch("input", mapped);
        }
        return;
      }
      if (event.action === "up" && event.code && this.textCodes.delete(event.code)) return;
    }
    if (event.kind === "wheel" && event.x !== undefined && event.y !== undefined) {
      const move = mapRemoteInput({ ...event, kind: "mouse", action: "move" }, { width: this.sourceWidth, height: this.sourceHeight });
      if (move) void this.dispatch("input", move);
    }
    const mapped = mapRemoteInput(event, { width: this.sourceWidth, height: this.sourceHeight });
    if (mapped) void this.dispatch("input", mapped);
  }

  private dispatch(workerOp: string, args: Record<string, unknown>): Promise<unknown> {
    if (!this.worker) return Promise.resolve();
    return this.bridge.requestWorker(this.worker.windowsSessionId, workerOp, args, 5_000).catch(() => undefined);
  }

  private checkLimits(): void {
    if (this.stopped) return;
    const now = this.now();
    if (this.limits.maxSessionSeconds > 0 && now - this.startedAt > this.limits.maxSessionSeconds * 1000) {
      this.onLimit("session_timeout");
    } else if (this.limits.idleSeconds > 0 && now - this.lastInputAt > this.limits.idleSeconds * 1000) {
      this.onLimit("idle_timeout");
    }
  }

  private intervalMs(): number {
    return Math.max(Math.round(1000 / Math.max(1, this.maxFpsSetting)), 100);
  }

  private scheduleFrame(delayMs: number): void {
    if (this.stopped) return;
    this.frameTimer = setTimeout(() => void this.pollFrame(), delayMs);
    this.frameTimer.unref();
  }

  private async pollFrame(): Promise<void> {
    if (this.stopped || this.frameInFlight || !this.worker) return;
    this.frameInFlight = true;
    const started = Date.now();
    try {
      const result = await this.bridge.requestWorker(
        this.worker.windowsSessionId,
        "frame",
        { scale: this.scale, quality: this.quality },
        7_000,
      );
      this.frameFailures = 0;
      if (!this.stopped && isWorkerFrame(result) && result.windowsSessionId === this.worker.windowsSessionId) {
        const cursor = parseWorkerCursor(result.cursor);
        if (cursor) this.sendCursor(cursor);
        const jpeg = Buffer.from(result.jpegBase64, "base64");
        if (jpeg.length >= 2 && jpeg[0] === 0xff && jpeg[1] === 0xd8) {
          if (typeof result.sourceWidth === "number" && result.sourceWidth > 0) this.sourceWidth = result.sourceWidth;
          if (typeof result.sourceHeight === "number" && result.sourceHeight > 0) this.sourceHeight = result.sourceHeight;
          if (
            result.source === "wgc" ||
            result.source === "wgc-monitor" ||
            result.source === "dxgi-monitor" ||
            result.source === "window" ||
            result.source === "desktop" ||
            result.source === "composited-screen"
          ) {
            this.lastCaptureSource = result.source;
          }
          // Static desktops reuse the cached JPEG; do not repaint/decode
          // identical pixels or count them as new frames.
          if (!this.lastSentJpeg || !this.lastSentJpeg.equals(jpeg)) {
            this.lastSentJpeg = jpeg;
            const frame = encodeAgentFrame(
              {
                type: "frame",
                sessionId: this.sessionId,
                seq: this.seq++,
                width: result.width,
                height: result.height,
                format: "jpeg",
                capturedAt: Date.now(),
                channel: "screen",
              },
              jpeg,
            );
            this.sink.sendFrame(frame);
            this.frames += 1;
            this.bytes += jpeg.length;
            this.sendMetricsIfDue();
          }
        }
      }
    } catch {
      this.frameFailures += 1;
      // A lost Windows session/worker must end the NetPlus session, never
      // leave the browser attached to a stale frame.
      if (this.frameFailures >= 10) {
        this.onLimit("worker_unavailable");
        return;
      }
    } finally {
      this.frameInFlight = false;
      if (!this.stopped) {
        const elapsed = Date.now() - started;
        this.scheduleFrame(Math.max(0, this.intervalMs() - elapsed));
      }
    }
  }

  private sendCursor(cursor: WorkerCursor): void {
    const signature = `${cursor.visible ? 1 : 0}:${cursor.x.toFixed(3)}:${cursor.y.toFixed(3)}:${cursor.shape}`;
    if (signature === this.lastCursorSignature) return;
    this.lastCursorSignature = signature;
    this.sink.send({
      type: "session.cursor",
      sessionId: this.sessionId,
      visible: cursor.visible,
      x: cursor.x,
      y: cursor.y,
      shape: cursor.shape,
    });
  }

  private sendMetricsIfDue(): void {
    const now = Date.now();
    const windowMs = now - this.metricsAt;
    if (windowMs < 5_000) return;
    const fps = this.frames / Math.max(1, windowMs / 1000);
    const bytesPerSecond = Math.round(this.bytes / Math.max(1, windowMs / 1000));
    this.sink.send({
      type: "session.metrics",
      sessionId: this.sessionId,
      fps: Math.round(fps * 10) / 10,
      encodeMs: 0,
      width: Math.round((this.sourceWidth || 1) * this.scale),
      height: Math.round((this.sourceHeight || 1) * this.scale),
      bytesPerSecond,
      captureSource: this.lastCaptureSource,
      codec: "jpeg",
    });
    this.metricsAt = now;
    this.frames = 0;
    this.bytes = 0;
  }
}
