import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";

/**
 * Low-latency H.264 encoder, one ffmpeg process per session.
 *
 * Frames arrive as the JPEGs the capture path already produces; ffmpeg decodes
 * MJPEG, encodes H.264 with x264's zero-latency tune and emits Annex B access
 * units. The browser decodes those units with WebCodecs.
 *
 * ffmpeg is not bundled: it is an operator-installed binary (see
 * docs/PERFORMANCE_METHOD.md for licensing and the `NETPLUS_FFMPEG_PATH`
 * setting). Without it the agent keeps the JPEG path.
 */

export interface H264AccessUnit {
  data: Buffer;
  key: boolean;
}

export interface H264EncoderOptions {
  ffmpegPath: string;
  onAccessUnit: (unit: H264AccessUnit) => void;
  onFailure: (reason: string) => void;
}

const STARTUP_TIMEOUT_MS = 10_000;
const MAX_BUFFER_BYTES = 8 * 1024 * 1024;

/** Finds a usable ffmpeg binary, honoring NETPLUS_FFMPEG_PATH first. */
export function findFfmpeg(): string | null {
  const candidates = [process.env.NETPLUS_FFMPEG_PATH?.trim(), "ffmpeg"].filter(
    (candidate): candidate is string => Boolean(candidate),
  );
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ["-version"], { windowsHide: true, timeout: 5_000 });
    if (probe.status === 0) return candidate;
  }
  return null;
}

/**
 * Splits an Annex B byte stream into access units at access-unit delimiters.
 * The encoder is started with x264 `aud=1`, so every picture begins with an
 * AUD regardless of how many slices frame threading produces. Bytes before
 * the first AUD are kept with the first unit.
 */
export function splitAccessUnits(buffer: Buffer): { units: H264AccessUnit[]; rest: Buffer } {
  const audStarts: number[] = [];
  for (let i = 0; i + 3 < buffer.length; i++) {
    if (buffer[i] !== 0 || buffer[i + 1] !== 0) continue;
    const threeByte = buffer[i + 2] === 1;
    const fourByte = buffer[i + 2] === 0 && buffer[i + 3] === 1;
    if (!threeByte && !fourByte) continue;
    const header = i + (threeByte ? 3 : 4);
    if (header >= buffer.length) break;
    if ((buffer[header]! & 0x1f) === 9) {
      audStarts.push(i);
      i = header;
    }
  }
  if (audStarts.length === 0) return { units: [], rest: buffer };
  const units: H264AccessUnit[] = [];
  for (let i = 0; i + 1 < audStarts.length; i++) {
    const start = i === 0 ? 0 : audStarts[i]!;
    const end = audStarts[i + 1]!;
    const data = Buffer.from(buffer.subarray(start, end));
    units.push({ data, key: containsIdr(data) });
  }
  return { units, rest: buffer.subarray(audStarts[audStarts.length - 1]!) };
}

function containsIdr(annexB: Buffer): boolean {
  for (let i = 0; i + 3 < annexB.length; i++) {
    if (annexB[i] !== 0 || annexB[i + 1] !== 0) continue;
    const threeByte = annexB[i + 2] === 1;
    const fourByte = annexB[i + 2] === 0 && annexB[i + 3] === 1;
    if (!threeByte && !fourByte) continue;
    const header = i + (threeByte ? 3 : 4);
    if (header < annexB.length && (annexB[header]! & 0x1f) === 5) return true;
  }
  return false;
}

export class H264Encoder {
  private readonly child: ChildProcessWithoutNullStreams;
  private buffer: Buffer = Buffer.alloc(0);
  private stderr = "";
  private failed = false;
  private closed = false;
  private backpressured = false;
  private startupTimer: NodeJS.Timeout;
  private receivedFirstUnit = false;

  constructor(private readonly options: H264EncoderOptions) {
    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-flags",
      "low_delay",
      "-probesize",
      "32",
      "-analyzeduration",
      "0",
      "-f",
      "mjpeg",
      "-framerate",
      "30",
      "-i",
      "pipe:0",
      "-an",
      "-vf",
      "scale=trunc(iw/2)*2:trunc(ih/2)*2",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-tune",
      "zerolatency",
      "-profile:v",
      "baseline",
      "-level:v",
      "4.0",
      "-pix_fmt",
      "yuv420p",
      "-g",
      "30",
      "-keyint_min",
      "30",
      "-sc_threshold",
      "0",
      "-bf",
      "0",
      "-x264-params",
      "aud=1",
      "-fps_mode",
      "passthrough",
      "-flush_packets",
      "1",
      "-f",
      "h264",
      "pipe:1",
    ];
    this.child = spawn(options.ffmpegPath, args, { windowsHide: true });
    this.child.stdout.on("data", (chunk: Buffer) => this.consume(chunk));
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.stderr = `${this.stderr}${chunk.toString("utf8")}`.slice(-2_048);
    });
    this.child.stdin.on("drain", () => {
      this.backpressured = false;
    });
    this.child.on("error", (error) => this.fail(error.message));
    this.child.on("exit", (code) => {
      if (!this.closed && !this.failed) this.fail(`encoder exited with code ${code ?? "unknown"}`);
    });
    this.startupTimer = setTimeout(() => {
      if (!this.receivedFirstUnit) this.fail("encoder produced no access unit");
    }, STARTUP_TIMEOUT_MS);
    this.startupTimer.unref();
  }

  get usable(): boolean {
    return !this.failed && !this.closed && !this.backpressured;
  }

  /** Queues one captured JPEG. Returns false when the encoder is behind. */
  push(jpeg: Buffer): boolean {
    if (!this.usable || !this.child.stdin.writable) return false;
    const accepted = this.child.stdin.write(jpeg);
    if (!accepted) {
      // The pipe is full: drop new frames until ffmpeg drains, instead of
      // growing an unbounded latency queue.
      this.backpressured = true;
    }
    return true;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.startupTimer);
    try {
      this.child.stdin.end();
    } catch {
      /* already closed */
    }
    const timer = setTimeout(() => {
      try {
        this.child.kill();
      } catch {
        /* already gone */
      }
    }, 500);
    timer.unref();
  }

  private consume(chunk: Buffer): void {
    if (this.failed || this.closed) return;
    this.buffer = this.buffer.length > 0 ? Buffer.concat([this.buffer, chunk]) : chunk;
    const { units, rest } = splitAccessUnits(this.buffer);
    this.buffer = rest;
    if (this.buffer.length > MAX_BUFFER_BYTES) {
      this.fail("access unit buffer overflow");
      return;
    }
    for (const unit of units) {
      if (!this.receivedFirstUnit) {
        this.receivedFirstUnit = true;
        clearTimeout(this.startupTimer);
      }
      this.options.onAccessUnit(unit);
    }
  }

  private fail(reason: string): void {
    if (this.failed || this.closed) return;
    this.failed = true;
    clearTimeout(this.startupTimer);
    const detail = this.stderr ? `${reason}: ${this.stderr.replace(/\s+/g, " ").trim()}` : reason;
    this.options.onFailure(detail.slice(0, 300));
    try {
      this.child.kill();
    } catch {
      /* already gone */
    }
  }
}
