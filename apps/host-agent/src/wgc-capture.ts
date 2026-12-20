import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WgcMessageParser, WgcProtocolError } from "./wgc-protocol.js";
import type { FrameTile } from "@netplus/shared";

/**
 * Node-side owner of one Windows Graphics Capture helper process.
 *
 * The helper is only started for a window the agent itself launched. The
 * browser never supplies an HWND, executable or pipe name. A random per-session
 * named pipe carries framed RGB frames from the helper to this process.
 */

export type WgcUnavailableCode =
  | "not_windows"
  | "helper_missing"
  | "helper_spawn_failed"
  | "helper_exited"
  | "helper_timeout"
  | "helper_protocol_error"
  | "helper_rejected";

export class WgcUnavailableError extends Error {
  constructor(
    readonly code: WgcUnavailableCode,
    message: string,
  ) {
    super(message);
    this.name = "WgcUnavailableError";
  }
}

export interface WgcFrame {
  pixels: Buffer;
  width: number;
  height: number;
  seq: number;
  receivedAt: number;
  /** A partial JPEG crop to draw at (x, y) on a fullWidth×fullHeight canvas. */
  partial?: boolean;
  x?: number;
  y?: number;
  fullWidth?: number;
  fullHeight?: number;
  dirty?: number;
  moves?: number;
  /** Tile atlas: the payload is the atlas, draw each source rect at x/y. */
  tiles?: FrameTile[];
  atlas?: boolean;
}

export interface WgcCaptureOptions {
  /** Window capture. Exactly one of window or monitor must be supplied. */
  hwnd?: number;
  pid?: number;
  /** HMONITOR handle for a full-display capture (desktop sessions). */
  monitor?: number;
  /** Native backend for a monitor capture; window captures are always WGC. */
  backend?: "wgc" | "dxgi";
  /** DXGI dirty-rect crop mode; ignored for window/WGC captures. */
  partial?: boolean;
  /** Full-frame resync interval for the partial path (default 2000 ms). */
  fullIntervalMs?: number;
  fps?: number;
  /** Include the OS pointer in captured frames (worker desktop path). */
  cursor?: boolean;
  /** Test-only override; production resolves a fixed candidate list. */
  helperPath?: string | null;
  timeoutMs?: number;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const HELPER_NAME = "NetPlusWgcCapture.exe";

/**
 * The WGC helper is a Windows GUI-subsystem executable (compiled with
 * /target:winexe), so it never shows a console window even though Node does not
 * pass CREATE_NO_WINDOW. Passing windowsHide=true (CREATE_NO_WINDOW) made
 * CreateForWindow block indefinitely on Windows 11 21H2 during acceptance, so
 * the GUI subsystem + windowsHide:false combination is deliberate.
 */
export function findWgcHelperPath(explicitPath?: string | null): string | null {
  const candidates: (string | null | undefined)[] = [
    explicitPath,
    process.env.NETPLUS_WGC_HELPER,
    path.join(here, "native", HELPER_NAME),
    path.join(here, "..", "native", "bin", HELPER_NAME),
    path.join(here, "..", "dist", "native", HELPER_NAME),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const resolved = path.resolve(candidate);
    if (path.basename(resolved).toLowerCase() !== HELPER_NAME.toLowerCase()) continue;
    if (existsSync(resolved)) return resolved;
  }
  return null;
}

export class WgcCaptureSession {
  private socket: Socket | null = null;
  private helper: ChildProcess | null = null;
  private server: Server | null = null;
  private parser = new WgcMessageParser();
  private pendingFull: WgcFrame | null = null;
  private pendingPartials: WgcFrame[] = [];
  private partialOverflow = false;
  private stopped = false;
  private ended = false;
  private frameWidthValue = 0;
  private frameHeightValue = 0;
  private stderrTail = "";
  private readonly endListeners = new Set<() => void>();

  private readyResolve!: (session: WgcCaptureSession) => void;
  private readyReject!: (error: Error) => void;
  private readonly readyPromise: Promise<WgcCaptureSession>;

  private constructor(
    readonly helperPath: string,
    readonly hwnd: number,
    readonly pid: number,
    readonly monitor: number,
    readonly source: "wgc" | "dxgi",
    readonly partialMode: boolean,
  ) {
    this.readyPromise = new Promise<WgcCaptureSession>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    // Avoid an unhandled rejection if the helper fails before the caller awaits.
    void this.readyPromise.catch(() => undefined);
  }

  get frameWidth(): number {
    return this.frameWidthValue;
  }

  get frameHeight(): number {
    return this.frameHeightValue;
  }

  static async start(options: WgcCaptureOptions): Promise<WgcCaptureSession> {
    if (process.platform !== "win32") {
      throw new WgcUnavailableError("not_windows", "Windows Graphics Capture requires Windows");
    }
    const helperPath = findWgcHelperPath(options.helperPath);
    if (!helperPath) {
      throw new WgcUnavailableError("helper_missing", "WGC helper is not built or not found");
    }

    const monitor = options.monitor ?? 0;
    const hwnd = options.hwnd ?? 0;
    const pid = options.pid ?? 0;
    const hasMonitor = Number.isInteger(monitor) && monitor > 0;
    const hasWindow = Number.isInteger(hwnd) && hwnd > 0 && Number.isInteger(pid) && pid > 0;
    if (hasMonitor === hasWindow) {
      throw new WgcUnavailableError("helper_rejected", "WGC requires exactly one of a window or a monitor");
    }
    const backend = options.backend ?? "wgc";
    if (backend === "dxgi" && (!hasMonitor || hasWindow)) {
      throw new WgcUnavailableError("helper_rejected", "DXGI requires a monitor and rejects a window target");
    }
    const session = new WgcCaptureSession(helperPath, hwnd, pid, monitor, backend, backend === "dxgi" && options.partial === true);
    const pipeName = `netplus-wgc-${process.pid}-${randomBytes(12).toString("hex")}`;
    const pipePath = `\\\\.\\pipe\\${pipeName}`;

    session.server = createServer((socket) => {
      if (session.socket || session.ended) {
        socket.destroy();
        return;
      }
      session.socket = socket;
      socket.setNoDelay(true);
      socket.on("data", (chunk) => {
        try {
          for (const message of session.parser.push(chunk)) {
            session.handleMessage(message.header, message.payload);
          }
        } catch (error) {
          session.fail("helper_protocol_error", (error as Error).message);
        }
      });
      socket.on("error", () => session.fail("helper_protocol_error", "capture pipe failed"));
      socket.on("close", () => session.finish("helper_exited"));
    });

    try {
      await new Promise<void>((resolve, reject) => {
        session.server!.once("error", reject);
        session.server!.listen(pipePath, () => resolve());
      });
    } catch (error) {
      await session.stop();
      throw new WgcUnavailableError("helper_spawn_failed", `cannot create capture pipe: ${(error as Error).message}`);
    }

    const fps = Math.max(5, Math.min(60, Math.round(options.fps ?? 30)));
    const targetArgs = backend === "dxgi"
      ? ["--dxgi", "1", "--monitor", monitor.toString(16), ...(options.partial ? ["--partial", "1", "--full-interval", String(options.fullIntervalMs ?? 2000)] : [])]
      : hasMonitor
        ? ["--monitor", monitor.toString(16)]
        : ["--hwnd", hwnd.toString(16), "--pid", String(pid)];
    const child = spawn(helperPath, [
      ...targetArgs,
      "--pipe", pipeName,
      "--fps", String(fps),
      ...(options.cursor ? ["--cursor", "1"] : []),
    ], {
      windowsHide: false,
      stdio: ["ignore", "ignore", "pipe"],
    });
    session.helper = child;
    child.on("error", (error) => session.fail("helper_spawn_failed", error.message));
    child.stderr?.on("data", (chunk: Buffer) => {
      session.stderrTail = (session.stderrTail + chunk.toString("utf8")).slice(-4096);
    });
    child.on("exit", (code) => {
      const detail = session.stderrTail.trim().split(/\r?\n/).slice(-2).join(" | ");
      session.fail("helper_exited", `WGC helper exited (${code ?? "unknown"})${detail ? `: ${detail}` : ""}`);
    });

    const timeoutMs = options.timeoutMs ?? 10_000;
    let timer: NodeJS.Timeout | null = null;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new WgcUnavailableError("helper_timeout", "WGC helper did not become ready")), timeoutMs);
      });
      return await Promise.race([session.readyPromise, timeout]);
    } catch (error) {
      await session.stop();
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private handleMessage(header: Record<string, unknown>, payload: Buffer): void {
    if (this.ended) return;
    const type = header.type;
    if (type === "ready") {
      const width = Number(header.width);
      const height = Number(header.height);
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || header.format !== "rgb") {
        this.fail("helper_rejected", "WGC helper returned an invalid ready message");
        return;
      }
      if (header.source !== this.source) {
        this.fail("helper_rejected", "capture helper returned the wrong source");
        return;
      }
      if (this.monitor > 0) {
        const monitor = typeof header.monitor === "string" ? Number.parseInt(header.monitor, 16) : NaN;
        if (monitor !== this.monitor) {
          this.fail("helper_rejected", "capture helper returned the wrong monitor");
          return;
        }
      } else {
        const pid = Number(header.pid);
        const hwnd = typeof header.hwnd === "string" ? Number.parseInt(header.hwnd, 16) : NaN;
        if (pid !== this.pid || hwnd !== this.hwnd) {
          this.fail("helper_rejected", "WGC helper returned the wrong window");
          return;
        }
      }
      this.frameWidthValue = width;
      this.frameHeightValue = height;
      this.readyResolve(this);
      return;
    }
    if (type === "frame") {
      if (this.frameWidthValue < 2) return;
      const width = Number(header.width);
      const height = Number(header.height);
      const expected = width * height * 3;
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || payload.length !== expected) {
        this.fail("helper_protocol_error", "WGC helper sent an invalid frame");
        return;
      }
      const seq = Number(header.seq) || 0;
      const partial = header.partial === true || header.full === false;
      if (partial) {
        const fullWidth = Number(header.fullWidth);
        const fullHeight = Number(header.fullHeight);
        const rawTiles = Array.isArray(header.tiles) ? header.tiles : null;
        const tiles: FrameTile[] | undefined = rawTiles
          ? rawTiles.slice(0, 128).map((value) => {
              const tile = value as Record<string, unknown>;
              return {
                x: Number(tile.x), y: Number(tile.y), w: Number(tile.w), h: Number(tile.h),
                ax: Number(tile.ax), ay: Number(tile.ay),
              };
            })
          : undefined;
        if (
          !Number.isInteger(fullWidth) || !Number.isInteger(fullHeight) ||
          fullWidth < 2 || fullHeight < 2
        ) {
          this.fail("helper_protocol_error", "DXGI helper sent an invalid partial frame");
          return;
        }
        if (tiles) {
          for (const tile of tiles) {
            if (
              !Number.isInteger(tile.x) || !Number.isInteger(tile.y) ||
              !Number.isInteger(tile.w) || !Number.isInteger(tile.h) ||
              !Number.isInteger(tile.ax) || !Number.isInteger(tile.ay) ||
              tile.x < 0 || tile.y < 0 || tile.w < 1 || tile.h < 1 ||
              tile.ax < 0 || tile.ay < 0 ||
              tile.x + tile.w > fullWidth || tile.y + tile.h > fullHeight ||
              tile.ax + tile.w > width || tile.ay + tile.h > height
            ) {
              this.fail("helper_protocol_error", "DXGI helper sent an invalid tile");
              return;
            }
          }
        } else {
          const x = Number(header.x);
          const y = Number(header.y);
          if (
            !Number.isInteger(x) || !Number.isInteger(y) ||
            x < 0 || y < 0 ||
            x + width > fullWidth || y + height > fullHeight
          ) {
            this.fail("helper_protocol_error", "DXGI helper sent an invalid partial frame");
            return;
          }
        }
        if (this.partialOverflow) return;
        this.pendingPartials.push({
          pixels: payload, width, height, seq, receivedAt: Date.now(),
          partial: true,
          x: tiles ? undefined : Number(header.x),
          y: tiles ? undefined : Number(header.y),
          fullWidth, fullHeight,
          tiles,
          atlas: tiles ? true : undefined,
          dirty: Number(header.dirty) || 0, moves: Number(header.move) || 0,
        });
        // Bounded delta queue. A dropped delta is not silently stitched:
        // ignore further partials until the helper's next full frame.
        if (this.pendingPartials.length > 8) {
          this.pendingPartials = [];
          this.partialOverflow = true;
        }
        return;
      }
      this.partialOverflow = false;
      this.pendingPartials = [];
      this.pendingFull = {
        pixels: payload, width, height, seq, receivedAt: Date.now(),
        fullWidth: width, fullHeight: height,
        dirty: Number(header.dirty) || 0, moves: Number(header.move) || 0,
      };
      return;
    }
    if (type === "error") {
      this.fail("helper_rejected", String(header.code ?? "wgc_error"));
      return;
    }
    if (type === "closed") {
      this.finish("helper_exited");
      return;
    }
    // status messages (minimized/running) are informational; the agent falls
    // back to its normal capture path while no fresh frame arrives.
  }

  private fail(code: WgcUnavailableCode, message: string): void {
    if (this.ended) return;
    this.ended = true;
    this.readyReject(new WgcUnavailableError(code, message));
    this.pendingFull = null;
    this.pendingPartials = [];
    for (const listener of this.endListeners) listener();
    void this.stop();
  }

  private finish(_code: WgcUnavailableCode): void {
    if (this.ended) return;
    this.ended = true;
    this.pendingFull = null;
    this.pendingPartials = [];
    for (const listener of this.endListeners) listener();
    void this.stop();
  }

  onEnded(listener: () => void): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  get isEnded(): boolean {
    return this.ended;
  }

  /**
   * Full frames are latest-only; partial frames are ordered deltas. A full
   * frame supersedes older partials because it is a complete snapshot.
   */
  takeFrame(): WgcFrame | null {
    if (this.pendingFull) {
      const frame = this.pendingFull;
      this.pendingFull = null;
      return frame;
    }
    if (this.partialOverflow) return null;
    return this.pendingPartials.shift() ?? null;
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.pendingFull = null;
    this.pendingPartials = [];
    const socket = this.socket;
    this.socket = null;
    if (socket) socket.destroy();
    const server = this.server;
    this.server = null;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    const helper = this.helper;
    this.helper = null;
    if (helper && helper.exitCode === null && !helper.killed) {
      helper.kill();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try { helper.kill("SIGKILL"); } catch { /* ignore */ }
          resolve();
        }, 1500);
        helper.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
}
