import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Host media helpers (webcam preview and audio monitor).
 *
 * These are preview/monitor paths, not virtual devices: a published
 * application cannot see the webcam stream or the browser microphone. The
 * helpers run as separate processes so a driver/COM crash cannot take down the
 * agent. Framing is length-prefixed binary on stdout; readiness/errors are
 * single JSON lines on stderr.
 */

const here = path.dirname(fileURLToPath(import.meta.url));

export type MediaErrorCode =
  | "helper_missing"
  | "helper_spawn_failed"
  | "helper_timeout"
  | "helper_protocol_error"
  | "camera_connect_failed"
  | "camera_denied"
  | "device_lost"
  | "audio_device_missing"
  | "audio_capture_failed";

export class MediaUnavailableError extends Error {
  readonly code: MediaErrorCode;
  constructor(code: MediaErrorCode, message: string) {
    super(message);
    this.name = "MediaUnavailableError";
    this.code = code;
  }
}

export function findMediaHelperPath(name: string, explicitPath?: string | null): string | null {
  const candidates: (string | null | undefined)[] = [
    explicitPath,
    process.env.NETPLUS_MEDIA_HELPER_DIR ? path.join(process.env.NETPLUS_MEDIA_HELPER_DIR, name) : null,
    path.join(here, "native", name),
    path.join(here, "..", "native", "bin", name),
    path.join(here, "..", "dist", "native", name),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const resolved = path.resolve(candidate);
    if (path.basename(resolved).toLowerCase() !== name.toLowerCase()) continue;
    if (existsSync(resolved)) return resolved;
  }
  return null;
}

function parseReadyLine(line: string, prefix: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith(prefix)) return null;
  const json = trimmed.slice(prefix.length).trim();
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

interface PipeReaderOptions {
  onChunk: (payload: Buffer) => void;
  onError: (error: Error) => void;
}

/** Reads [u32 little-endian length][payload] repeatedly from a stream. */
function readLengthPrefixed(stream: NodeJS.ReadableStream, options: PipeReaderOptions): () => void {
  let pending: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  const onData = (chunk: Buffer): void => {
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      const length = pending.readUInt32LE(0);
      if (length <= 0 || length > 8 * 1024 * 1024) {
        options.onError(new Error(`invalid media frame length ${length}`));
        return;
      }
      if (pending.length < 4 + length) return;
      const payload = pending.subarray(4, 4 + length);
      pending = pending.subarray(4 + length);
      options.onChunk(Buffer.from(payload));
    }
  };
  stream.on("data", onData);
  stream.on("error", (error) => options.onError(error as Error));
  return () => stream.removeListener("data", onData);
}

export interface WebcamFrame {
  jpeg: Buffer;
  width: number;
  height: number;
  seq: number;
}

export interface WebcamSessionCallbacks {
  onFrame: (frame: WebcamFrame) => void;
  onFatal: (error: MediaUnavailableError) => void;
}

export function webcamArgs(options: { maxFps?: number; device?: number } = {}): string[] {
  const fps = Math.max(1, Math.min(15, Math.round(options.maxFps ?? 5)));
  const device = typeof options.device === "number" && Number.isInteger(options.device) && options.device >= 0 && options.device <= 9
    ? options.device
    : 0;
  return ["--fps", String(fps), "--width", "640", "--height", "480", "--device", String(device)];
}

export class WebcamSession {
  private child: ChildProcessWithoutNullStreams | null = null;
  private seq = 0;
  private stopped = false;

  static async start(
    options: { maxFps?: number; device?: number; helperPath?: string | null; timeoutMs?: number },
    callbacks: WebcamSessionCallbacks,
  ): Promise<WebcamSession> {
    const helperPath = findMediaHelperPath("NetPlusWebcamCapture.exe", options.helperPath);
    if (!helperPath) throw new MediaUnavailableError("helper_missing", "webcam helper is not built or not found");
    const session = new WebcamSession();
    await session.spawn(helperPath, options, callbacks);
    return session;
  }

  private async spawn(
    helperPath: string,
    options: { maxFps?: number; device?: number; timeoutMs?: number },
    callbacks: WebcamSessionCallbacks,
  ): Promise<void> {
    const child = spawn(helperPath, webcamArgs(options), {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    const timeoutMs = options.timeoutMs ?? 8_000;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let width = 640;
      let height = 480;
      const finish = (error?: MediaUnavailableError): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          this.stop();
          reject(error);
        } else {
          resolve();
        }
      };
      const timer = setTimeout(() => finish(new MediaUnavailableError("helper_timeout", "webcam helper did not become ready")), timeoutMs);

      let readyBuffer = "";
      child.stderr.on("data", (chunk: Buffer) => {
        readyBuffer += chunk.toString("utf8");
        let index = readyBuffer.indexOf("\n");
        while (index >= 0) {
          const line = readyBuffer.slice(0, index);
          readyBuffer = readyBuffer.slice(index + 1);
          const ready = parseReadyLine(line, "NETPLUS_WEBCAM_READY");
          if (ready) {
            width = Number(ready.width ?? width);
            height = Number(ready.height ?? height);
            finish();
            return;
          }
          const error = parseReadyLine(line, "NETPLUS_WEBCAM_ERROR");
          if (error) {
            const code = String(error.code ?? "helper_protocol_error") as MediaErrorCode;
            finish(new MediaUnavailableError(code, "webcam helper rejected the request"));
            return;
          }
          index = readyBuffer.indexOf("\n");
        }
      });

      child.stdout.on("error", (error) => finish(new MediaUnavailableError("helper_protocol_error", error.message)));
      child.on("error", (error) => finish(new MediaUnavailableError("helper_spawn_failed", error.message)));
      child.on("exit", (code) => {
        if (this.stopped) return;
        const error = new MediaUnavailableError("device_lost", `webcam helper exited (${code ?? "unknown"})`);
        finish(error);
        if (settled) callbacks.onFatal(error);
      });

      const stopReader = readLengthPrefixed(child.stdout, {
        onChunk: (jpeg) => {
          if (this.stopped) return;
          this.seq++;
          callbacks.onFrame({ jpeg, width, height, seq: this.seq });
        },
        onError: (error) => {
          const mediaError = new MediaUnavailableError("helper_protocol_error", error.message);
          if (!settled) finish(mediaError);
          else if (!this.stopped) callbacks.onFatal(mediaError);
        },
      });
      child.once("exit", () => stopReader());
    });
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const child = this.child;
    this.child = null;
    if (!child) return;
    try {
      child.stdin.write("stop\n");
      child.stdin.end();
    } catch {
      /* already gone */
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }, 1_500);
    timer.unref();
    child.once("exit", () => clearTimeout(timer));
  }
}

export interface AudioChunk {
  payload: Buffer;
  sampleRate: number;
  channels: number;
  encoding: "f32" | "pcm16";
  seq: number;
}

export class AudioCaptureSession {
  private child: ChildProcessWithoutNullStreams | null = null;
  private seq = 0;
  private stopped = false;

  static async start(
    mode: "loopback" | "mic",
    options: { helperPath?: string | null; timeoutMs?: number },
    onChunk: (chunk: AudioChunk) => void,
    onFatal: (error: MediaUnavailableError) => void,
  ): Promise<AudioCaptureSession> {
    const helperPath = findMediaHelperPath("NetPlusAudioClient.exe", options.helperPath);
    if (!helperPath) throw new MediaUnavailableError("helper_missing", "audio helper is not built or not found");
    const session = new AudioCaptureSession();
    await session.spawn(helperPath, mode, options, onChunk, onFatal);
    return session;
  }

  private async spawn(
    helperPath: string,
    mode: "loopback" | "mic",
    options: { timeoutMs?: number },
    onChunk: (chunk: AudioChunk) => void,
    onFatal: (error: MediaUnavailableError) => void,
  ): Promise<void> {
    const child = spawn(helperPath, ["--mode", mode], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    const timeoutMs = options.timeoutMs ?? 8_000;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let sampleRate = 48_000;
      let channels = 2;
      let encoding: "f32" | "pcm16" = "f32";
      const finish = (error?: MediaUnavailableError): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          this.stop();
          reject(error);
        } else resolve();
      };
      const timer = setTimeout(() => finish(new MediaUnavailableError("helper_timeout", "audio helper did not become ready")), timeoutMs);
      let readyBuffer = "";
      child.stderr.on("data", (chunk: Buffer) => {
        readyBuffer += chunk.toString("utf8");
        let index = readyBuffer.indexOf("\n");
        while (index >= 0) {
          const line = readyBuffer.slice(0, index);
          readyBuffer = readyBuffer.slice(index + 1);
          const ready = parseReadyLine(line, "NETPLUS_AUDIO_READY");
          if (ready) {
            sampleRate = Number(ready.sampleRate ?? sampleRate);
            channels = Number(ready.channels ?? channels);
            encoding = ready.encoding === "pcm16" ? "pcm16" : "f32";
            finish();
            return;
          }
          const error = parseReadyLine(line, "NETPLUS_AUDIO_ERROR");
          if (error) {
            finish(new MediaUnavailableError("audio_capture_failed", String(error.code ?? "audio_capture_failed")));
            return;
          }
          index = readyBuffer.indexOf("\n");
        }
      });
      child.on("error", (error) => finish(new MediaUnavailableError("helper_spawn_failed", error.message)));
      child.on("exit", (code) => {
        if (this.stopped) return;
        const error = new MediaUnavailableError("audio_capture_failed", `audio helper exited (${code ?? "unknown"})`);
        if (!settled) finish(error);
        else onFatal(error);
      });
      const stopReader = readLengthPrefixed(child.stdout, {
        onChunk: (payload) => {
          if (this.stopped) return;
          this.seq++;
          onChunk({ payload, sampleRate, channels, encoding, seq: this.seq });
        },
        onError: (error) => {
          const mediaError = new MediaUnavailableError("helper_protocol_error", error.message);
          if (!settled) finish(mediaError);
          else if (!this.stopped) onFatal(mediaError);
        },
      });
      child.once("exit", () => stopReader());
    });
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const child = this.child;
    this.child = null;
    if (!child) return;
    try {
      child.stdin.write("stop\n");
      child.stdin.end();
    } catch {
      /* already gone */
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }, 1_500);
    timer.unref();
    child.once("exit", () => clearTimeout(timer));
  }
}

export class AudioRenderSession {
  private child: ChildProcessWithoutNullStreams | null = null;
  private stopped = false;

  static async start(helperPath?: string | null, timeoutMs = 8_000): Promise<AudioRenderSession> {
    const resolved = findMediaHelperPath("NetPlusAudioClient.exe", helperPath);
    if (!resolved) throw new MediaUnavailableError("helper_missing", "audio helper is not built or not found");
    const session = new AudioRenderSession();
    await session.spawn(resolved, timeoutMs);
    return session;
  }

  private async spawn(helperPath: string, timeoutMs: number): Promise<void> {
    const child = spawn(helperPath, ["--mode", "render"], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.stop();
          reject(new MediaUnavailableError("helper_timeout", "audio render helper did not become ready"));
        }
      }, timeoutMs);
      let buffer = "";
      child.stderr.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        let index = buffer.indexOf("\n");
        while (index >= 0) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          if (parseReadyLine(line, "NETPLUS_AUDIO_READY")) {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve();
            }
            return;
          }
          const error = parseReadyLine(line, "NETPLUS_AUDIO_ERROR");
          if (error && !settled) {
            settled = true;
            clearTimeout(timer);
            this.stop();
            reject(new MediaUnavailableError("audio_capture_failed", String(error.code ?? "audio_capture_failed")));
            return;
          }
          index = buffer.indexOf("\n");
        }
      });
      child.on("error", (error) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new MediaUnavailableError("helper_spawn_failed", error.message));
        }
      });
    });
  }

  write(pcm16: Buffer): boolean {
    const child = this.child;
    if (!child || this.stopped) return false;
    try {
      const header = Buffer.alloc(4);
      header.writeUInt32LE(pcm16.length, 0);
      child.stdin.write(header);
      child.stdin.write(pcm16);
      return true;
    } catch {
      return false;
    }
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const child = this.child;
    this.child = null;
    if (!child) return;
    try {
      child.stdin.end();
    } catch {
      /* already gone */
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }, 1_500);
    timer.unref();
    child.once("exit", () => clearTimeout(timer));
  }
}
