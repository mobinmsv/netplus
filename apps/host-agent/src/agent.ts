import WebSocket from "ws";
import { hostname, tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  isAllowedFileExtension,
  validateTransferFilename,
  type AgentLaunchApp,
  type AgentToServer,
  type HostCapability,
  type InputEvent,
  type QualitySettings,
  type RemoteWindowState,
  type ServerToAgent,
} from "@netplus/shared";
import {
  encodeAgentAudio,
  encodeAgentFrame,
  evaluateForegroundInput,
  isolationHelloCapabilities,
  type IsolationHealth,
} from "@netplus/shared";
import type { AgentConfig } from "./config.js";
import { signHandshake } from "./config.js";
import { frameTraceEnabled, writeFrameTrace, type FrameTrace } from "./frame-trace.js";
import type { FrameTile } from "@netplus/shared";
import { verifyCompactToken } from "./token.js";
import {
  capture,
  encodeRawFrame,
  listMonitors,
  monitorForId,
  primaryMonitor,
  refreshWindow,
  waitForWindow,
  type CaptureResult,
  type CaptureSource,
  type CaptureTarget,
} from "./capture.js";
import {
  AudioCaptureSession,
  AudioRenderSession,
  MediaUnavailableError,
  WebcamSession,
  findMediaHelperPath,
  type AudioChunk,
  type WebcamFrame,
} from "./host-media.js";
import { WgcCaptureSession, WgcUnavailableError } from "./wgc-capture.js";
import { launchProcess, parseArguments } from "./process.js";
import {
  IsolationError,
  launchIsolatedProcess,
  provisionSessionDirectory,
} from "./isolation.js";
import { launchAppContainerProcess, type AppContainerProcess } from "./appcontainer.js";
import {
  focusWindow,
  controlWindow,
  getCursorState,
  getForegroundProcessId,
  getWindowProcessId,
  getWindowState,
  isWindowVisible,
  keyDown,
  keyUp,
  mouseButton,
  resizeWindow,
  setCursor,
  typeUnicode,
  wheel,
  writeClipboardText,
  readClipboardText,
  readClipboardFileList,
  writeClipboardFileList,
} from "./win32.js";
import { scanInstalledApplications } from "./inventory.js";
import { collectWindowsDiscovery } from "./windows-discovery.js";
import { handleWindowsAccountsRequest } from "./windows-accounts.js";
import { collectRdpInfo } from "./rdp-info.js";
import { listHostDirectories } from "./host-folders.js";
import { syncRemoteAppAllowList } from "./remoteapp-sync.js";
import { readWallpaper } from "./wallpaper.js";
import { JtiStore } from "./jti-store.js";
import { clampQuality, parseServerToAgent } from "./control-validation.js";
import { H264Encoder, availableH264Encoders, findFfmpeg, normalizeH264Encoder, type H264EncoderName } from "./h264.js";
import { evaluateAgentIsolationLaunch, evaluateApprovedExecutable } from "./isolation.js";
import type { IsolationPolicyFile } from "./isolation-policy.js";
import {
  FileTransferError,
  fetchUploadContent,
  postDownloadContent,
  readDownloadFile,
  writeUploadFile,
} from "./file-transfer.js";
import {
  filterClipboardFilesForDownload,
  normalizeClipboardFilePaths,
  resolveClipboardPasteFiles,
} from "./clipboard-files.js";
import { currentUserSid } from "./wts-session.js";
import { SupervisorBridgeClient } from "./supervisor-bridge.js";
import { RemoteWorkerSession } from "./remote-session.js";

interface SessionProcess {
  pid: number;
  terminate: () => Promise<void>;
  onExit: (listener: (code: number | null) => void) => void;
}

/**
 * AppContainer profiles are per launch and must be deleted once the process is
 * gone, otherwise the profile SID stays on disk and leaks session names.
 */
export function withProfileCleanup(contained: AppContainerProcess): SessionProcess {
  let cleaned = false;
  const cleanup = async (): Promise<void> => {
    if (cleaned) return;
    cleaned = true;
    await contained.cleanupProfile().catch(() => undefined);
  };
  contained.onExit(() => void cleanup());
  return {
    pid: contained.pid,
    onExit: (listener) => contained.onExit(listener),
    terminate: async () => {
      await contained.terminate();
      await cleanup();
    },
  };
}

interface RunningSession {
  id: string;
  app: AgentLaunchApp;
  target: CaptureTarget;
  process: SessionProcess | null;
  quality: QualitySettings;
  startedAt: number;
  lastInputAt: number;
  stopped: boolean;
  captureTimer: NodeJS.Timeout | null;
  /** The capture loop, kept so an input event can wake it immediately. */
  captureLoop: (() => void) | null;
  captureRunning: boolean;
  /** Fast WGC polling window after input; 0 when idle. */
  captureBurstUntil: number;
  /** After a scale/pixel-budget change, ignore partials until a full frame. */
  awaitFullFrame: boolean;
  partialLogged: boolean;
  watchdog: NodeJS.Timeout | null;
  seq: number;
  frames: number;
  bytes: number;
  encodeMs: number;
  metricsTimer: NodeJS.Timeout | null;
  metricsAt: number;
  lastFrameHash: string | null;
  lastFrameSentAt: number;
  windowTitle: string;
  /** Screen rectangle represented by the most recent captured frame. */
  sourceRect: { x: number; y: number; width: number; height: number } | null;
  cursorTimer: NodeJS.Timeout | null;
  lastCursorSignature: string;
  lastCursorSentAt: number;
  /** Coarse native window state polling (window sessions only). */
  windowStateTimer: NodeJS.Timeout | null;
  /** Last state sent to the control plane; null forces a fresh send. */
  lastWindowState: RemoteWindowState | null;
  fallbackLogged: boolean;
  /** Windows Graphics Capture helper for this session, when available. */
  wgc: WgcCaptureSession | null;
  wgcStarting: boolean;
  captureSource: CaptureSource;
  /** Host webcam preview helper (owner-only, never recorded). */
  webcam: WebcamSession | null;
  /** Host audio loopback helper (owner-only, never recorded). */
  audio: AudioCaptureSession | null;
  /** Browser microphone monitor helper (browser -> host speakers, not an app mic). */
  mic: AudioRenderSession | null;
  /** H.264 encoder for this session; null while the JPEG path is active. */
  h264: H264Encoder | null;
  /** Encoder dimensions; a resize recreates the encoder and forces a new IDR. */
  h264Meta: { width: number; height: number; sourceRect: { x: number; y: number; width: number; height: number } } | null;
  /** Set only when ffmpeg is missing or the encoder failed for good. */
  h264Unavailable: boolean;
  /** After a hardware encoder failure, retry the proven software encoder once. */
  h264EncoderOverride: H264EncoderName | null;
  /** Last JPEG fed to the encoder, kept for static-screen keepalive pushes. */
  h264LastJpeg: Buffer | null;
  lastH264PushAt: number;
  /** Format of the last screen frame actually sent. */
  codec: "jpeg" | "webp" | "h264";
  /** Opt-in frame trace sequence and H.264 output queue. */
  traceSeq: number;
  h264Traces: FrameTrace[];
  lastInputPerf: number;
}

function safeWindowSize(
  window: { width: () => number; height: () => number },
  key: "width" | "height",
  fallback?: number,
): number {
  try {
    return key === "width" ? window.width() : window.height();
  } catch {
    return fallback ?? 0;
  }
}

const DEFAULT_QUALITY: QualitySettings = { maxFps: 30, quality: 65, scale: 1, preferredFormat: "jpeg" };
// Two to three frames of backlog at most: stale frames are worse than dropped frames.
const MAX_BUFFERED = 512 * 1024;

export interface HostAgentOptions {
  /** Durable launch-ticket replay state; defaults to in-memory only for tests. */
  jtiStorePath?: string | null;
  /** Measured isolation health; absent means "not reported" and fails closed for restricted profiles. */
  isolationHealth?: IsolationHealth;
  /** Requested agent isolation policy. Defaults to off so existing tests/legacy dev flows are unchanged. */
  isolationRequirement?: {
    mode: "off" | "restricted" | "restricted-desktop";
    requireFileBoundary: boolean;
  };
  /** Approved executable identities; when present a restricted launch must match. */
  approvedExecutables?: IsolationPolicyFile | null;
  /** Root for per-session directories when isolation is enabled. */
  isolationRoot?: string | null;
  /**
   * Root for session file-transfer directories. When absent, file transfer is
   * refused (fail closed); the real agent passes the isolation root by default.
   */
  fileTransferRoot?: string | null;
  /** LocalSystem session-supervisor loopback bridge metadata file. */
  supervisorBridgeFile?: string | null;
  /** Capability collected before the first hello so the broker is not stale. */
  initialHostCapability?: HostCapability | null;
}

export class HostAgent {
  private ws: WebSocket | null = null;
  private readonly sessions = new Map<string, RunningSession>();
  /** Browser microphone monitor for RDP sessions (no agent-launched process exists). */
  private readonly rdpMic = new Map<string, AudioRenderSession>();
  private readonly remoteSessions = new Map<string, RemoteWorkerSession>();
  private readonly bridge: SupervisorBridgeClient | null;
  private bridgeReady = false;
  private bridgeTimer: NodeJS.Timeout | null = null;
  /** The browser can send quality/resize while the app is still launching. */
  private readonly pendingQuality = new Map<string, QualitySettings>();
  private readonly pendingWindowSize = new Map<string, { width: number; height: number }>();
  private readonly jtiStore: JtiStore;
  private readonly outbox: AgentToServer[] = [];
  private reconnectDelay = 1500;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private rejectedMessages = 0;
  private lastRejectionLogAt = 0;
  private rejectedInputs = 0;
  private lastInputRejectionLogAt = 0;
  private readonly isolationHealth: IsolationHealth | null;
  private readonly isolationRequirement: NonNullable<HostAgentOptions["isolationRequirement"]>;
  private readonly approvedExecutables: IsolationPolicyFile | null;
  private readonly isolationRoot: string | null;
  private readonly fileTransferRoot: string | null;
  /** Last capability report; sent on reconnect so the broker has a summary. */
  private lastHostCapability: HostCapability | null = null;

  constructor(
    private readonly config: AgentConfig,
    options: HostAgentOptions = {},
  ) {
    this.jtiStore = new JtiStore(options.jtiStorePath ?? null);
    this.isolationHealth = options.isolationHealth ?? null;
    this.isolationRequirement = options.isolationRequirement ?? { mode: "off", requireFileBoundary: false };
    this.approvedExecutables = options.approvedExecutables ?? null;
    this.isolationRoot = options.isolationRoot ?? null;
    this.fileTransferRoot = options.fileTransferRoot ?? null;
    this.lastHostCapability = options.initialHostCapability ?? null;
    this.bridge = options.supervisorBridgeFile
      ? new SupervisorBridgeClient(options.supervisorBridgeFile, config.hostId)
      : null;
  }

  start(): void {
    void this.refreshBridge();
    this.bridgeTimer = setInterval(() => void this.refreshBridge(), 5_000);
    this.bridgeTimer.unref();
    this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.bridgeTimer) clearInterval(this.bridgeTimer);
    this.bridgeTimer = null;
    for (const id of [...new Set([...this.sessions.keys(), ...this.remoteSessions.keys()])]) {
      await this.stopSession(id, "agent_shutdown", true);
    }
    try {
      this.ws?.close(1001, "agent_shutdown");
    } catch {
      /* ignore */
    }
  }

  private async refreshBridge(): Promise<void> {
    if (!this.bridge || this.stopped) return;
    const ready = await this.bridge.available();
    if (ready === this.bridgeReady) return;
    this.bridgeReady = ready;
    console.log(`[agent] session worker bridge ${ready ? "available" : "unavailable"}`);
    if (ready && this.ws?.readyState === WebSocket.OPEN) this.sendHello();
  }

  private sendHello(): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const monitors = listMonitors();
    this.send({
      type: "hello",
      hostId: this.config.hostId,
      version: "0.1.0",
      capabilities: [
        "window-capture",
        "desktop-capture",
        "input",
        "clipboard-text",
        "clipboard-files",
        "inventory",
        "file-transfer",
        ...(monitors.length > 0 ? ["multi-monitor"] : []),
        ...(this.bridgeReady ? ["multi-session-worker"] : []),
        ...(this.isolationHealth ? isolationHelloCapabilities(this.isolationHealth) : []),
      ],
      monitors,
      ...(this.isolationHealth ? { isolation: this.isolationHealth } : {}),
      ...(this.lastHostCapability ? { hostCapability: this.lastHostCapability } : {}),
    });
  }

  private get wsBase(): string {
    const url = new URL(this.config.server);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return url.toString().replace(/\/$/, "");
  }

  private connect(): void {
    if (this.stopped) return;
    const { ts, nonce, sig } = signHandshake(this.config.privateKeyPem, this.config.hostId);
    const url = `${this.wsBase}/ws/agent?hostId=${encodeURIComponent(this.config.hostId)}&ts=${ts}&nonce=${nonce}&sig=${encodeURIComponent(sig)}`;
    const ws = new WebSocket(url, { handshakeTimeout: 15_000, perMessageDeflate: false, maxPayload: 4 * 1024 * 1024 });
    this.ws = ws;

    ws.on("open", () => {
      this.reconnectDelay = 1500;
      console.log("[agent] connected to control plane");
      this.sendHello();
      // Processes may have survived a control-plane outage. Tell the server
      // about every session that is still running instead of pretending it
      // disappeared.
      for (const session of this.sessions.values()) {
        if (!session.stopped) {
          this.send({ type: "session.status", sessionId: session.id, status: "running", pid: session.process?.pid, windowTitle: session.windowTitle });
          if (session.target.kind === "window") {
            // A new control-plane connection means a new browser client may
            // attach; force the current native state through even if unchanged.
            session.lastWindowState = null;
            this.sendWindowState(session, getWindowState(session.target.hwnd));
          }
        }
      }
      for (const remote of this.remoteSessions.values()) {
        this.send({ type: "session.status", sessionId: remote.sessionId, status: "running", pid: remote.workerPid ?? undefined });
      }
      this.flushOutbox();
    });

    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      try {
        this.handleMessage(data.toString("utf8"));
      } catch {
        // A malformed control message must never take down the agent process
        // that serves every session on this host.
        this.noteRejectedMessage("dispatch_error");
      }
    });

    ws.on("error", (error) => {
      console.warn("[agent] websocket error:", error.message);
    });

    ws.on("close", (code, reason) => {
      this.ws = null;
      if (this.stopped) return;
      console.warn(`[agent] disconnected (${code} ${reason.toString()}); retrying in ${this.reconnectDelay}ms`);
      this.reconnectTimer = setTimeout(() => {
        this.reconnectDelay = Math.min(30_000, Math.round(this.reconnectDelay * 1.6));
        this.connect();
      }, this.reconnectDelay);
    });
  }

  private flushOutbox(): void {
    if (!this.ws) return;
    while (this.outbox.length > 0) {
      const message = this.outbox.shift()!;
      this.send(message);
    }
  }

  private send(message: AgentToServer): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(message));
      } catch {
        // The socket can close between readyState and send; status messages are
        // best effort and must never crash the process.
      }
    } else if (message.type === "session.status" && this.outbox.length < 200) {
      // Status transitions are durable facts; frames and metrics are not queued.
      this.outbox.push(message);
    }
  }

  private sendBinary(data: Uint8Array): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    if (this.ws.bufferedAmount > MAX_BUFFERED) return false;
    try {
      this.ws.send(Buffer.from(data), { binary: true });
      return true;
    } catch {
      return false;
    }
  }

  private sendFrame(
    session: RunningSession,
    header: Record<string, unknown>,
    payload: Buffer,
    channel: "screen" | "webcam" = "screen",
    format: "jpeg" | "webp" | "h264" = "jpeg",
    key = false,
    trace: FrameTrace | null = null,
    frameMeta?: { partial: boolean; x: number; y: number; fullWidth: number; fullHeight: number; tiles?: FrameTile[]; atlas?: boolean },
  ): void {
    session.captureBurstUntil = 0;
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    if (this.ws.bufferedAmount > MAX_BUFFERED) return;
    const data = encodeAgentFrame(
      {
        type: "frame",
        sessionId: session.id,
        seq: session.seq++,
        width: Number(header.width),
        height: Number(header.height),
        format,
        ...(format === "h264" ? { key } : {}),
        capturedAt: Date.now(),
        sourceRect: header.sourceRect as { x: number; y: number; width: number; height: number } | undefined,
        channel,
        ...(frameMeta
          ? {
              partial: frameMeta.partial,
              x: frameMeta.x,
              y: frameMeta.y,
              fullWidth: frameMeta.fullWidth,
              fullHeight: frameMeta.fullHeight,
              ...(frameMeta.tiles ? { tiles: frameMeta.tiles, atlas: true } : {}),
            }
          : {}),
      },
      payload,
    );
    try {
      this.ws.send(Buffer.from(data), { binary: true });
      if (trace) {
        trace.sendAt = performance.now();
        trace.bytes = payload.length;
        writeFrameTrace(trace);
      }
      if (channel === "screen") {
        session.frames++;
        session.bytes += payload.length;
        session.codec = format;
      }
    } catch {
      // Ignore a close race; the next capture tick will resend if the socket is
      // still connected. Frame loss is preferable to an agent crash.
    }
  }

  private async handlePrint(message: Extract<ServerToAgent, { type: "session.print" }>): Promise<void> {
    const session = this.sessions.get(message.sessionId);
    if (!session || session.stopped) return;
    const fail = (code: string): void => {
      this.send({ type: "session.file.result", transferId: message.transferId, ok: false, error: code.slice(0, 120) });
    };
    if (!session.app.policy.printing) return fail("PRINT_DENIED");
    if (message.expiresAt && Date.parse(message.expiresAt) < Date.now()) return fail("PRINT_TOKEN_EXPIRED");
    const helper = findMediaHelperPath("NetPlusPrintToPdf.exe");
    if (!helper) return fail("PRINT_HELPER_MISSING");
    const image = Buffer.from(message.imageBase64, "base64");
    const jpeg = image.length > 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
    const png = image.length > 8 && image[0] === 0x89 && image[1] === 0x50 && image[2] === 0x4e && image[3] === 0x47;
    if (!jpeg && !png) return fail("PRINT_IMAGE_INVALID");
    const dir = join(this.fileTransferRoot ?? tmpdir(), "print");
    await mkdir(dir, { recursive: true });
    const out = join(dir, `${message.printJobId}.pdf`);
    const child = spawn(helper, ["--out", out, "--kind", "image", "--title", message.title, "--max-pages", String(message.maxPages)], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.end(image);
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
      child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* already gone */ }
      }, 60_000);
      child.on("error", () => { clearTimeout(timer); resolve({ code: -1, stdout, stderr }); });
      child.on("exit", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    });
    if (result.code !== 0) {
      await rm(out, { force: true }).catch(() => undefined);
      return fail(result.code === 3 ? "PRINT_PAGE_LIMIT" : "PRINT_FAILED");
    }
    const pdf = await readFile(out).catch(() => null);
    await rm(out, { force: true }).catch(() => undefined);
    if (!pdf || pdf.length < 5 || pdf.subarray(0, 5).toString("ascii") !== "%PDF-") return fail("PRINT_PDF_INVALID");
    const sha256 = createHash("sha256").update(pdf).digest("hex");
    try {
      await postDownloadContent(this.config.server, message.url, pdf, sha256);
    } catch {
      return fail("PRINT_DELIVERY_FAILED");
    }
    this.send({ type: "session.file.result", transferId: message.transferId, ok: true, sha256, sizeBytes: pdf.length });
  }

  private async handleMedia(message: Extract<ServerToAgent, { type: "session.media" }>): Promise<void> {
    const session = this.sessions.get(message.sessionId);
    if (!session || session.stopped) return;
    const fail = (code: string): void => {
      this.send({ type: "session.media.result", sessionId: message.sessionId, channel: message.channel, state: "failed", code });
    };
    if (message.channel === "webcam") {
      if (message.action === "stop") {
        const current = session.webcam;
        session.webcam = null;
        current?.stop();
        this.send({ type: "session.media.result", sessionId: message.sessionId, channel: "webcam", state: "stopped" });
        return;
      }
      if (!session.app.policy.webcam) return fail("WEBCAM_DENIED");
      const current = session.webcam;
      session.webcam = null;
      current?.stop();
      try {
        const webcam = await WebcamSession.start(
          { maxFps: message.maxFps, device: message.device },
          {
            onFrame: (frame) => this.sendWebcamFrame(session, frame),
            onFatal: (error) => {
              if (session.webcam === webcam) session.webcam = null;
              this.send({ type: "session.media.result", sessionId: message.sessionId, channel: "webcam", state: "failed", code: error.code });
            },
          },
        );
        session.webcam = webcam;
        this.send({ type: "session.media.result", sessionId: message.sessionId, channel: "webcam", state: "active", device: `camera ${message.device ?? 0}`, width: 640, height: 480 });
      } catch (error) {
        fail(error instanceof MediaUnavailableError ? error.code : "WEBCAM_FAILED");
      }
      return;
    }
    if (message.action === "stop") {
      const current = session.audio;
      session.audio = null;
      current?.stop();
      this.send({ type: "session.media.result", sessionId: message.sessionId, channel: "audio", state: "stopped" });
      return;
    }
    if (!session.app.policy.audio) return fail("AUDIO_DENIED");
    const current = session.audio;
    session.audio = null;
    current?.stop();
    try {
      const audio = await AudioCaptureSession.start(
        "loopback",
        {},
        (chunk) => this.sendAudioChunk(session, chunk),
        (error) => {
          if (session.audio === audio) session.audio = null;
          this.send({ type: "session.media.result", sessionId: message.sessionId, channel: "audio", state: "failed", code: error.code });
        },
      );
      session.audio = audio;
      this.send({ type: "session.media.result", sessionId: message.sessionId, channel: "audio", state: "active", sampleRate: 48_000, channels: 2 });
    } catch (error) {
      fail(error instanceof MediaUnavailableError ? error.code : "AUDIO_FAILED");
    }
  }

  private sendWebcamFrame(session: RunningSession, frame: WebcamFrame): void {
    if (session.stopped || session.webcam === null) return;
    this.sendFrame(session, { width: frame.width, height: frame.height }, frame.jpeg, "webcam");
  }

  private sendAudioChunk(session: RunningSession, chunk: AudioChunk): void {
    if (session.stopped || session.audio === null) return;
    const bytesPerSample = chunk.encoding === "f32" ? 4 : 2;
    const frames = Math.floor(chunk.payload.length / (bytesPerSample * chunk.channels));
    const data = encodeAgentAudio(
      {
        type: "audio",
        sessionId: session.id,
        seq: session.seq++,
        capturedAt: Date.now(),
        sampleRate: chunk.sampleRate,
        channels: chunk.channels,
        encoding: chunk.encoding,
        frames,
      },
      chunk.payload,
    );
    this.sendBinary(data);
  }

  private micPcm(message: Extract<ServerToAgent, { type: "session.mic.chunk" }>): Buffer | null {
    if (message.sampleRate !== 48_000 || (message.channels !== 1 && message.channels !== 2)) return null;
    let pcm: Buffer;
    try {
      pcm = Buffer.from(message.data, "base64");
    } catch {
      return null;
    }
    if (pcm.length === 0 || pcm.length > 64 * 1024 || pcm.length % 2 !== 0) return null;
    if (message.channels === 1) {
      const stereo = Buffer.alloc(pcm.length * 2);
      for (let i = 0; i < pcm.length; i += 2) {
        stereo[i * 2] = pcm[i]!;
        stereo[i * 2 + 1] = pcm[i + 1]!;
        stereo[i * 2 + 2] = pcm[i]!;
        stereo[i * 2 + 3] = pcm[i + 1]!;
      }
      pcm = stereo;
    }
    return pcm;
  }

  private async handleMic(message: Extract<ServerToAgent, { type: "session.mic" }>): Promise<void> {
    const session = this.sessions.get(message.sessionId);
    if (!session) {
      // RDP sessions have no RunningSession entry in the agent. The control
      // plane's /ws/session gateway enforces the effective policy before
      // forwarding these messages; the agent only renders PCM to host audio.
      const existing = this.rdpMic.get(message.sessionId);
      if (message.action === "stop") {
        existing?.stop();
        this.rdpMic.delete(message.sessionId);
        this.send({ type: "session.mic.result", sessionId: message.sessionId, state: "stopped" });
        return;
      }
      existing?.stop();
      this.rdpMic.delete(message.sessionId);
      try {
        const mic = await AudioRenderSession.start();
        this.rdpMic.set(message.sessionId, mic);
        this.send({ type: "session.mic.result", sessionId: message.sessionId, state: "active" });
      } catch (error) {
        this.send({
          type: "session.mic.result",
          sessionId: message.sessionId,
          state: "failed",
          code: error instanceof MediaUnavailableError ? error.code : "MIC_FAILED",
        });
      }
      return;
    }
    if (session.stopped) return;
    if (message.action === "stop") {
      const current = session.mic;
      session.mic = null;
      current?.stop();
      this.send({ type: "session.mic.result", sessionId: message.sessionId, state: "stopped" });
      return;
    }
    if (!session.app.policy.microphone) {
      this.send({ type: "session.mic.result", sessionId: message.sessionId, state: "failed", code: "MIC_DENIED" });
      return;
    }
    const current = session.mic;
    session.mic = null;
    current?.stop();
    try {
      const mic = await AudioRenderSession.start();
      session.mic = mic;
      this.send({ type: "session.mic.result", sessionId: message.sessionId, state: "active" });
    } catch (error) {
      this.send({ type: "session.mic.result", sessionId: message.sessionId, state: "failed", code: error instanceof MediaUnavailableError ? error.code : "MIC_FAILED" });
    }
  }

  private handleMicChunk(message: Extract<ServerToAgent, { type: "session.mic.chunk" }>): void {
    const session = this.sessions.get(message.sessionId);
    if (!session) {
      const mic = this.rdpMic.get(message.sessionId);
      if (!mic) return;
      const pcm = this.micPcm(message);
      if (pcm) mic.write(pcm);
      return;
    }
    if (session.stopped || !session.mic) return;
    const pcm = this.micPcm(message);
    if (pcm) session.mic.write(pcm);
  }

  /** Rate-limited, value-free diagnostic for malformed control traffic. */
  private noteRejectedMessage(reason: string): void {
    this.rejectedMessages++;
    const now = Date.now();
    if (now - this.lastRejectionLogAt < 5000) return;
    this.lastRejectionLogAt = now;
    console.warn(`[agent] rejected invalid control message (${reason}); total=${this.rejectedMessages}`);
  }

  /** Rate-limited, value-free diagnostic for input refused by isolation checks. */
  private noteRejectedInput(code: string): void {
    this.rejectedInputs++;
    const now = Date.now();
    if (now - this.lastInputRejectionLogAt < 5000) return;
    this.lastInputRejectionLogAt = now;
    console.warn(`[agent] input refused (${code}); total=${this.rejectedInputs}`);
    this.send({ type: "log", level: "warn", message: `input_refused:${code}` });
  }

  private handleMessage(raw: string): void {
    const parsed = parseServerToAgent(raw);
    if (!parsed.ok) {
      this.noteRejectedMessage(parsed.reason);
      return;
    }
    const message = parsed.message;
    switch (message.type) {
      case "hello": {
        if (message.controlPublicKey.trim() !== this.config.controlPublicKeyPem.trim()) {
          console.error("[agent] control-plane public key changed; refusing to trust the new key. Re-enroll this host explicitly.");
          this.ws?.close(4003, "host_key_pinning_mismatch");
          return;
        }
        console.log(`[agent] host ${this.config.hostId} authenticated; server time ${message.serverTime}`);
        break;
      }
      case "ping":
        this.send({ type: "pong", ts: message.ts });
        break;
      case "launch":
        void this.launchSession(message).catch(() => {
          this.noteRejectedMessage("launch_handler_error");
          this.failSession(message.sessionId, "launch_failed_internal");
        });
        break;
      case "terminate":
        void this.stopSession(message.sessionId, message.reason, true).catch(() => {
          this.noteRejectedMessage("terminate_handler_error");
        });
        break;
      case "inventory.request":
        void this.handleInventory(message.requestId).catch(() => {
          this.noteRejectedMessage("inventory_handler_error");
        });
        break;
      case "host.discovery.request": {
        const requestId = String(message.requestId ?? "");
        if (!requestId || requestId.length > 64) break;
        try {
          const report = collectWindowsDiscovery({ includeUsers: message.includeUsers === true });
          this.lastHostCapability = report.capability;
          this.send({ type: "host.discovery.result", requestId, ok: true, report });
        } catch (error) {
          this.send({
            type: "host.discovery.result",
            requestId,
            ok: false,
            error: (error as Error).message.slice(0, 200),
          });
        }
        break;
      }
      case "host.accounts.request": {
        // Account requests are handled synchronously and never logged: a create
        // payload contains a password that must not reach any log or audit row.
        this.send(handleWindowsAccountsRequest(message));
        break;
      }
      case "host.rdp.request": {
        const requestId = message.requestId;
        void collectRdpInfo()
          .then((report) => {
            this.send(
              report.ok
                ? { type: "host.rdp.result", requestId, ok: true, info: report.info }
                : { type: "host.rdp.result", requestId, ok: false, error: report.error },
            );
          })
          .catch(() => {
            this.send({ type: "host.rdp.result", requestId, ok: false, error: "RDP_INFO_FAILED" });
          });
        break;
      }
      case "host.folders.request": {
        const requestId = message.requestId;
        void listHostDirectories(message.path)
          .then((listing) => {
            this.send({ type: "host.folders.result", requestId, ok: true, listing });
          })
          .catch((error: unknown) => {
            this.send({
              type: "host.folders.result",
              requestId,
              ok: false,
              error: (error instanceof Error ? error.message : "HOST_FOLDERS_FAILED").slice(0, 120),
            });
          });
        break;
      }
      case "host.remoteapp.sync": {
        const requestId = message.requestId;
        void syncRemoteAppAllowList(message.entries)
          .then((result) => {
            this.send({ type: "host.remoteapp.sync.result", requestId, result });
          })
          .catch(() => {
            this.send({
              type: "host.remoteapp.sync.result",
              requestId,
              result: {
                ok: false,
                syncedPaths: [],
                error: { code: "SYNC_FAILED", message: "RemoteApp allow-list sync failed" },
              },
            });
          });
        break;
      }
      case "host.wallpaper.request": {
        const requestId = message.requestId;
        void readWallpaper({ sid: message.sid, username: message.username })
          .then((result) => {
            this.send({ type: "host.wallpaper.result", requestId, result });
          })
          .catch(() => {
            this.send({
              type: "host.wallpaper.result",
              requestId,
              result: { ok: false, error: "WALLPAPER_FAILED" },
            });
          });
        break;
      }
      case "session.input":
        try {
          this.handleInput(message.sessionId, message.event);
        } catch {
          this.noteRejectedMessage("input_handler_error");
        }
        break;
      case "session.quality": {
        const quality = clampQuality(message.quality);
        const remote = this.remoteSessions.get(message.sessionId);
        if (remote) {
          remote.setQuality(quality);
          break;
        }
        const session = this.sessions.get(message.sessionId);
        if (session) {
          const previousScale = session.quality.scale;
          session.quality = quality;
          if (quality.scale !== previousScale) session.awaitFullFrame = true;
          // A partial DXGI helper cannot feed H.264: restart it as full WGC so
          // the encoder receives complete frames, not deltas.
          if (quality.preferredFormat === "h264" && session.wgc?.partialMode) {
            const previous = session.wgc;
            session.wgc = null;
            session.awaitFullFrame = true;
            void previous.stop();
            this.startWgc(session, "wgc");
          }
          session.lastFrameHash = null;
          session.lastFrameSentAt = 0;
          if (quality.preferredFormat !== "h264") {
            session.h264EncoderOverride = null;
            this.stopH264(session);
          }
        } else {
          // The portal sends its quality preset right after `ready`, before the
          // launched process has a window. Keep the latest value for launch.
          this.pendingQuality.set(message.sessionId, quality);
        }
        break;
      }
      case "session.keyframe": {
        const session = this.sessions.get(message.sessionId);
        if (session) this.requestH264Keyframe(session);
        break;
      }
      case "session.window": {
        if (message.action === "focus") {
          const focused = this.sessions.get(message.sessionId);
          if (focused && !focused.stopped && focused.target.kind === "window") {
            focusWindow(focused.target.hwnd);
            this.sendWindowState(focused, getWindowState(focused.target.hwnd), true);
          }
          return;
        }
        if (message.action === "state") {
          // A reconnecting client has no memory of the last state event; resend
          // the current native state instead of assuming `normal`.
          const session = this.sessions.get(message.sessionId);
          if (session && !session.stopped && session.target.kind === "window") {
            this.sendWindowState(session, getWindowState(session.target.hwnd), true);
          }
          return;
        }
        if (message.action === "resize") {
          const session = this.sessions.get(message.sessionId);
          if (!session) {
            // Early ResizeObserver measurements arrive while the process is
            // launching; apply the last one as soon as the window exists.
            this.pendingWindowSize.set(message.sessionId, { width: message.width, height: message.height });
            return;
          }
          if (session.stopped) return;
          // Only the window this session launched may be resized. Desktop
          // sessions are monitor captures and have no single app window.
          if (session.target.kind !== "window") return;
          if (!resizeWindow(session.target.hwnd, message.width, message.height)) {
            console.warn("[agent] window resize refused by Windows");
          }
          return;
        }
        const session = this.sessions.get(message.sessionId);
        if (!session || session.stopped) return;
        // Control actions target the one app window this session owns; a
        // desktop session has no such window and must be ignored.
        if (session.target.kind !== "window") return;
        const hwnd = session.target.hwnd;
        const applied = controlWindow(hwnd, message.action);
        if (!applied) {
          console.warn(`[agent] window ${message.action} refused by Windows`);
        }
        // Record the actual native state after the action (or after a refused
        // action, where the window may already be gone). The periodic poll
        // reports any later transition such as a close confirmation dialog.
        this.sendWindowState(session, getWindowState(hwnd));
        break;
      }
      case "session.clipboard": {
        const session = this.sessions.get(message.sessionId);
        if (!session) return;
        const allowed = session.app.policy.clipboard === "write" || session.app.policy.clipboard === "readwrite";
        if (!allowed) return;
        void writeClipboardText(message.text).catch((error) => {
          console.warn("[agent] clipboard write failed:", (error as Error).message);
        });
        break;
      }
      case "session.clipboard.request": {
        void (async () => {
          try {
            const text = await this.readClipboardFor(message.sessionId);
            if (text !== null) this.send({ type: "session.clipboard", sessionId: message.sessionId, text: text.slice(0, 256 * 1024) });
          } catch (error) {
            console.warn("[agent] clipboard read failed:", (error as Error).message);
          }
        })();
        break;
      }
      case "session.display":
        void this.switchDisplay(message).catch(() => {
          this.send({
            type: "session.display.result",
            sessionId: message.sessionId,
            monitorId: message.monitorId,
            ok: false,
            error: "DISPLAY_SWITCH_FAILED",
          });
        });
        break;
      case "session.print":
        void this.handlePrint(message).catch(() => {
          this.send({ type: "session.file.result", transferId: message.transferId, ok: false, error: "PRINT_FAILED" });
        });
        break;
      case "session.media":
        void this.handleMedia(message).catch(() => {
          this.noteRejectedMessage("media_handler_error");
          this.send({ type: "session.media.result", sessionId: message.sessionId, channel: message.channel, state: "failed", code: "MEDIA_FAILED" });
        });
        break;
      case "session.mic":
        void this.handleMic(message).catch(() => {
          this.noteRejectedMessage("mic_handler_error");
          this.send({ type: "session.mic.result", sessionId: message.sessionId, state: "failed", code: "MIC_FAILED" });
        });
        break;
      case "session.mic.chunk":
        this.handleMicChunk(message);
        break;
      case "session.clipboard.files":
        void this.handleClipboardFilePaste(message).catch(() => {
          this.send({
            type: "session.clipboard.files.result",
            sessionId: message.sessionId,
            requestId: message.requestId,
            ok: false,
            error: "CLIPBOARD_FILES_FAILED",
          });
        });
        break;
      case "session.clipboard.files.request":
        void this.handleClipboardFileRead(message).catch(() => {
          this.send({
            type: "session.clipboard.files.result",
            sessionId: message.sessionId,
            requestId: message.requestId,
            ok: false,
            error: "CLIPBOARD_FILES_FAILED",
          });
        });
        break;
      case "session.file":
        void this.handleFileTransfer(message).catch(() => {
          this.noteRejectedMessage("file_transfer_handler_error");
          this.send({ type: "session.file.result", transferId: message.transferId, ok: false, error: "FILE_TRANSFER_FAILED" });
        });
        break;
      default:
        break;
    }
  }

  private async switchDisplay(
    message: Extract<ServerToAgent, { type: "session.display" }>,
  ): Promise<void> {
    const fail = (code: string): void => {
      this.send({
        type: "session.display.result",
        sessionId: message.sessionId,
        monitorId: message.monitorId,
        ok: false,
        error: code,
      });
    };
    const session = this.sessions.get(message.sessionId);
    if (!session || session.stopped) return fail("DISPLAY_SESSION_UNKNOWN");
    if (session.app.kind !== "desktop" || session.target.kind !== "desktop") return fail("DISPLAY_NOT_DESKTOP");
    if (!Number.isInteger(message.monitorId) || message.monitorId < 0) return fail("DISPLAY_MONITOR_INVALID");
    const monitor = monitorForId(message.monitorId);
    if (!monitor) return fail("DISPLAY_MONITOR_NOT_FOUND");
    session.target = { kind: "desktop", monitor };
    session.sourceRect = { x: monitor.x(), y: monitor.y(), width: monitor.width(), height: monitor.height() };
    // Force the next capture to be sent even if the old monitor frame was
    // identical; the client must not keep showing the previous display.
    session.lastFrameHash = null;
    session.lastFrameSentAt = 0;
    session.fallbackLogged = false;
    if (session.wgc) {
      const previous = session.wgc;
      session.wgc = null;
      void previous.stop();
    }
    if (globalThis.process.env.NETPLUS_DISABLE_WGC !== "1") this.startWgc(session);
    this.send({
      type: "session.display.result",
      sessionId: message.sessionId,
      monitorId: monitor.id(),
      ok: true,
    });
    console.log(`[agent] session ${message.sessionId} switched to monitor ${monitor.id()}`);
  }

  private async handleClipboardFilePaste(
    message: Extract<ServerToAgent, { type: "session.clipboard.files" }>,
  ): Promise<void> {
    const fail = (code: string): void => {
      this.send({
        type: "session.clipboard.files.result",
        sessionId: message.sessionId,
        requestId: message.requestId,
        ok: false,
        error: code.slice(0, 120),
      });
    };
    const session = this.sessions.get(message.sessionId);
    if (!session || session.stopped) return fail("CLIPBOARD_SESSION_UNKNOWN");
    const policy = session.app.policy;
    if (policy.clipboard !== "write" && policy.clipboard !== "readwrite") return fail("CLIPBOARD_DENIED");
    if (policy.fileTransfer !== "upload" && policy.fileTransfer !== "both") return fail("FILE_TRANSFER_DENIED");
    if (!this.fileTransferRoot) return fail("FILE_TRANSFER_ROOT_UNCONFIGURED");
    const maxBytes = Math.max(1, policy.fileSizeLimitMb) * 1024 * 1024;
    try {
      const files = await resolveClipboardPasteFiles({
        root: this.fileTransferRoot,
        sessionId: message.sessionId,
        paths: message.paths,
        allowedExtensions: policy.allowedExtensions,
        maxBytes,
      });
      await writeClipboardFileList(files.map((file) => file.path));
      this.send({
        type: "session.clipboard.files.result",
        sessionId: message.sessionId,
        requestId: message.requestId,
        ok: true,
        count: files.length,
      });
      console.log(`[agent] file clipboard set with ${files.length} file(s)`);
    } catch (error) {
      const code = error instanceof FileTransferError ? error.code : "CLIPBOARD_FILES_FAILED";
      console.warn(`[agent] file clipboard paste failed: ${code}`);
      fail(code);
    }
  }

  private async handleClipboardFileRead(
    message: Extract<ServerToAgent, { type: "session.clipboard.files.request" }>,
  ): Promise<void> {
    const session = this.sessions.get(message.sessionId);
    if (!session || session.stopped) {
      this.send({
        type: "session.clipboard.files.result",
        sessionId: message.sessionId,
        requestId: message.requestId,
        ok: false,
        error: "CLIPBOARD_SESSION_UNKNOWN",
      });
      return;
    }
    const policy = session.app.policy;
    if (policy.clipboard !== "read" && policy.clipboard !== "readwrite") {
      this.send({
        type: "session.clipboard.files.result",
        sessionId: message.sessionId,
        requestId: message.requestId,
        ok: false,
        error: "CLIPBOARD_DENIED",
      });
      return;
    }
    try {
      const rawPaths = await readClipboardFileList();
      const files = await filterClipboardFilesForDownload({
        paths: normalizeClipboardFilePaths(rawPaths),
        allowedDirectories: policy.allowedDirectories,
        sessionDirectory: this.fileTransferRoot ? join(this.fileTransferRoot, message.sessionId) : null,
        allowedExtensions: policy.allowedExtensions,
      });
      this.send({
        type: "session.clipboard.files",
        sessionId: message.sessionId,
        requestId: message.requestId,
        files: files.map((file) => ({ path: file.path, sizeBytes: file.sizeBytes })),
      });
    } catch (error) {
      const code = error instanceof FileTransferError ? error.code : "CLIPBOARD_FILES_FAILED";
      console.warn(`[agent] file clipboard read failed: ${code}`);
      this.send({
        type: "session.clipboard.files.result",
        sessionId: message.sessionId,
        requestId: message.requestId,
        ok: false,
        error: code,
      });
    }
  }

  private async handleFileTransfer(message: Extract<ServerToAgent, { type: "session.file" }>): Promise<void> {
    const fail = (code: string): void => {
      this.send({ type: "session.file.result", transferId: message.transferId, ok: false, error: code.slice(0, 120) });
    };
    const session = this.sessions.get(message.sessionId);
    if (!session || session.stopped) {
      fail("FILE_SESSION_UNKNOWN");
      return;
    }
    const policy = session.app.policy;
    if (policy.fileTransfer !== "both" && policy.fileTransfer !== message.direction) {
      fail("FILE_TRANSFER_DENIED");
      return;
    }
    if (!this.fileTransferRoot) {
      fail("FILE_TRANSFER_ROOT_UNCONFIGURED");
      return;
    }
    if (!message.url) {
      fail("FILE_URL_INVALID");
      return;
    }
    if (message.expiresAt) {
      const expires = Date.parse(message.expiresAt);
      if (!Number.isFinite(expires) || Date.now() >= expires) {
        fail("FILE_TOKEN_EXPIRED");
        return;
      }
    }
    const maxBytes = Math.max(1, policy.fileSizeLimitMb) * 1024 * 1024;
    try {
      if (message.direction === "upload") {
        if (typeof message.sizeBytes !== "number" || !message.sha256) {
          fail("FILE_METADATA_REQUIRED");
          return;
        }
        if (message.sizeBytes > maxBytes) {
          fail("FILE_TOO_LARGE");
          return;
        }
        const name = validateTransferFilename(message.filename ?? message.path);
        if (!name.ok) {
          fail(name.code);
          return;
        }
        if (!isAllowedFileExtension(name.filename, policy.allowedExtensions)) {
          fail("FILE_EXTENSION_DENIED");
          return;
        }
        const fetched = await fetchUploadContent(this.config.server, message.url, maxBytes);
        if (fetched.sizeBytes !== message.sizeBytes) {
          fail("FILE_SIZE_MISMATCH");
          return;
        }
        if (fetched.sha256.toLowerCase() !== message.sha256.toLowerCase()) {
          fail("FILE_HASH_MISMATCH");
          return;
        }
        const written = await writeUploadFile(
          this.fileTransferRoot,
          message.sessionId,
          name.filename,
          fetched.bytes,
          message.overwrite === true,
        );
        this.send({
          type: "session.file.result",
          transferId: message.transferId,
          ok: true,
          path: written.path,
          sha256: written.sha256,
          sizeBytes: written.sizeBytes,
        });
        console.log(`[agent] file upload ${message.transferId} written inside the session directory`);
        return;
      }

      const read = await readDownloadFile({
        requestedPath: message.path,
        allowedDirectories: policy.allowedDirectories,
        sessionDirectory: join(this.fileTransferRoot, message.sessionId),
        allowedExtensions: policy.allowedExtensions,
        maxBytes,
      });
      await postDownloadContent(this.config.server, message.url, read.bytes, read.sha256);
      this.send({
        type: "session.file.result",
        transferId: message.transferId,
        ok: true,
        sha256: read.sha256,
        sizeBytes: read.sizeBytes,
      });
      console.log(`[agent] file download ${message.transferId} delivered to the control plane`);
    } catch (error) {
      const code = error instanceof FileTransferError ? error.code : "FILE_TRANSFER_FAILED";
      console.warn(`[agent] file transfer ${message.transferId} failed: ${code}`);
      fail(code);
    }
  }

  private async handleInventory(requestId: string): Promise<void> {
    try {
      const apps = await scanInstalledApplications();
      this.send({ type: "inventory.result", requestId, apps, scannedAt: new Date().toISOString() });
      console.log(`[agent] inventory scan found ${apps.length} launch-capable applications`);
    } catch (error) {
      console.warn("[agent] inventory scan failed:", (error as Error).message);
      this.send({ type: "inventory.result", requestId, apps: [], scannedAt: new Date().toISOString() });
    }
  }

  private failSession(sessionId: string, reason: string): void {
    this.send({ type: "session.status", sessionId, status: "failed", reason });
  }

  private async launchSession(message: Extract<ServerToAgent, { type: "launch" }>): Promise<void> {
    const { sessionId, app, ticket, limits } = message;
    if (this.sessions.has(sessionId) || this.remoteSessions.has(sessionId)) {
      this.failSession(sessionId, "duplicate_session");
      return;
    }
    const verified = verifyCompactToken(ticket, this.config.controlPublicKeyPem);
    if (!verified.valid) {
      this.failSession(sessionId, `invalid_ticket:${verified.error ?? "unknown"}`);
      return;
    }
    const claims = verified.payload;
    if (
      claims.typ !== "launch" ||
      claims.sid !== sessionId ||
      claims.app !== app.id ||
      claims.host !== this.config.hostId ||
      typeof claims.jti !== "string"
    ) {
      this.failSession(sessionId, "ticket_claim_mismatch");
      return;
    }
    if (this.jtiStore.has(claims.jti)) {
      this.failSession(sessionId, "ticket_replay");
      return;
    }
    if (this.isolationRequirement.mode !== "off") {
      const isolation = this.isolationHealth
        ? evaluateAgentIsolationLaunch(this.isolationHealth, app.kind, {
            requireFileBoundary: this.isolationRequirement.requireFileBoundary,
          })
        : {
            allowed: false,
            code: "ISOLATION_HOST_UNREPORTED",
            message: "The agent has no measured isolation health; refusing a restricted launch.",
          };
      if (!isolation.allowed) {
        console.warn(`[agent] isolated launch refused for ${sessionId}: ${isolation.code}`);
        this.failSession(sessionId, isolation.code);
        return;
      }
      if (app.kind === "application" && (this.approvedExecutables || this.isolationRequirement.requireFileBoundary)) {
        const approval = evaluateApprovedExecutable(this.approvedExecutables, app.executablePath);
        if (!approval.allowed) {
          console.warn(`[agent] executable approval refused for ${sessionId}: ${approval.code}`);
          this.failSession(sessionId, approval.code);
          return;
        }
      }
    }
    try {
      if (!this.jtiStore.consume(claims.jti, claims.exp)) {
        this.failSession(sessionId, "ticket_replay");
        return;
      }
    } catch (error) {
      console.error("[agent] launch-ticket replay store unavailable:", (error as Error).message);
      this.failSession(sessionId, "ticket_store_unavailable");
      return;
    }

    const requestedSid = message.windowsSid?.toUpperCase();
    let selfSid = "";
    try {
      selfSid = currentUserSid()?.toUpperCase() ?? "";
    } catch {
      selfSid = "";
    }
    if (requestedSid && requestedSid !== selfSid) {
      if (!this.bridge) {
        this.failSession(sessionId, "remote_session_worker_unavailable");
        return;
      }
      if (app.kind !== "desktop") {
        this.failSession(sessionId, "remote_session_desktop_only");
        return;
      }
      this.send({ type: "session.status", sessionId, status: "launching" });
      await this.launchRemoteSession(message, requestedSid);
      return;
    }

    this.send({ type: "session.status", sessionId, status: "launching" });
    try {
      let target: CaptureTarget;
      let process: SessionProcess | null = null;
      if (app.kind === "desktop") {
        const monitor = message.monitorId !== undefined ? monitorForId(message.monitorId) : primaryMonitor();
        if (!monitor) {
          this.failSession(sessionId, message.monitorId !== undefined ? "monitor_not_found" : "no_monitor");
          return;
        }
        target = { kind: "desktop", monitor };
      } else if (this.isolationRequirement.mode === "off") {
        process = launchProcess({
          executablePath: app.executablePath,
          arguments: app.arguments,
          workingDirectory: app.workingDirectory,
          environment: app.environment,
        });
        const window = await waitForWindow(process.pid, 45_000, () => this.stopped, app.executablePath);
        if (!window) {
          await process.terminate();
          this.failSession(sessionId, "no_visible_window");
          return;
        }
        target = { kind: "window", window, hwnd: window.id(), pid: window.pid(), rootPid: process.pid, executablePath: app.executablePath };
        focusWindow(window.id());
      } else {
        if (!this.isolationRoot) {
          this.failSession(sessionId, "ISOLATION_ROOT_UNCONFIGURED");
          return;
        }
        const sessionDirectory = provisionSessionDirectory(this.isolationRoot, sessionId);
        // A measured AppContainer boundary is used for the real launch; the
        // ACL-only restricted token stays as the lab fallback when the host
        // cannot measure one and the operator explicitly allowed it.
        if (this.isolationHealth?.fileBoundary === "appcontainer") {
          const contained = launchAppContainerProcess({
            executablePath: app.executablePath,
            arguments: parseArguments(app.arguments),
            // The AppContainer only grants the session directory, so the app
            // cannot run from (or see) its published working directory.
            workingDirectory: sessionDirectory,
            sessionDirectory,
            sessionId,
            environment: { ...app.environment, TEMP: sessionDirectory, TMP: sessionDirectory },
            desktopMode: "none",
          });
          process = withProfileCleanup(contained);
        } else {
          const isolated = launchIsolatedProcess({
            executablePath: app.executablePath,
            arguments: parseArguments(app.arguments),
            workingDirectory: app.workingDirectory || sessionDirectory,
            environment: { ...app.environment, TEMP: sessionDirectory, TMP: sessionDirectory },
            sessionDirectory,
            desktopMode: "none",
          });
          process = isolated;
        }
        const launchedPid = process.pid;
        const window = await waitForWindow(launchedPid, 45_000, () => this.stopped, app.executablePath);
        if (!window) {
          await process.terminate();
          this.failSession(sessionId, "no_visible_window");
          return;
        }
        target = { kind: "window", window, hwnd: window.id(), pid: window.pid(), rootPid: launchedPid, executablePath: app.executablePath };
        focusWindow(window.id());
      }
      const pendingQuality = this.pendingQuality.get(sessionId);
      this.pendingQuality.delete(sessionId);
      const pendingSize = this.pendingWindowSize.get(sessionId);
      this.pendingWindowSize.delete(sessionId);
      if (pendingSize && target.kind === "window") {
        resizeWindow(target.hwnd, pendingSize.width, pendingSize.height);
      }
      const session: RunningSession = {
        id: sessionId,
        app,
        target,
        process,
        quality: pendingQuality ?? { ...DEFAULT_QUALITY },
        startedAt: Date.now(),
        lastInputAt: Date.now(),
        stopped: false,
        captureTimer: null,
        captureLoop: null,
        captureRunning: false,
        captureBurstUntil: 0,
        awaitFullFrame: false,
        partialLogged: false,
        watchdog: null,
        seq: 0,
        frames: 0,
        bytes: 0,
        encodeMs: 0,
        metricsTimer: null,
        metricsAt: Date.now(),
        lastFrameHash: null,
        lastFrameSentAt: 0,
        windowTitle: target.kind === "window" ? target.window.title() : "Desktop",
        sourceRect: target.kind === "window"
          ? { x: target.window.x(), y: target.window.y(), width: target.window.width(), height: target.window.height() }
          : { x: target.monitor.x(), y: target.monitor.y(), width: target.monitor.width(), height: target.monitor.height() },
        cursorTimer: null,
        lastCursorSignature: "",
        lastCursorSentAt: 0,
        windowStateTimer: null,
        lastWindowState: null,
        fallbackLogged: false,
        wgc: null,
        wgcStarting: false,
        captureSource: target.kind === "window" ? "window" : "desktop",
        webcam: null,
        audio: null,
        mic: null,
        h264: null,
        h264Meta: null,
        h264Unavailable: false,
        h264EncoderOverride: null,
        h264LastJpeg: null,
        lastH264PushAt: 0,
        codec: "jpeg",
        traceSeq: 0,
        h264Traces: [],
        lastInputPerf: 0,
      };
      this.sessions.set(sessionId, session);
      process?.onExit((code) => {
        if (session.stopped) return;
        // Browsers and Electron launchers commonly exit 0 after handing the
        // visible window to an already-running instance. Do not end a valid
        // delegated-window session just because the launcher process exited.
        if (session.target.kind === "window" && isWindowVisible(session.target.hwnd)) {
          console.warn("[agent] launcher exited; delegated app window remains active");
          return;
        }
        session.stopped = true;
        this.send({ type: "session.status", sessionId, status: "ended", reason: `process_exit_${code ?? "unknown"}` });
        // The root process is gone but its job may still contain helper
        // processes. There is no window to keep, so end the tree explicitly.
        void process?.terminate().catch(() => undefined);
        this.cleanupSession(session);
      });
      this.send({
        type: "session.status",
        sessionId,
        status: "running",
        pid: process?.pid,
        windowTitle: session.windowTitle,
      });
      console.log(`[agent] session ${sessionId} running (${app.kind}, ${session.windowTitle})`);
      this.startWatchdog(session, limits);
      this.startCapture(session);
      this.startCursor(session);
      this.startWindowState(session);
      if (globalThis.process.env.NETPLUS_DISABLE_WGC !== "1") this.startWgc(session);
    } catch (error) {
      const reason = error instanceof IsolationError ? error.code : (error as Error).message.slice(0, 300);
      this.failSession(sessionId, reason);
      console.warn(`[agent] launch failed for ${sessionId}:`, (error as Error).message);
    }
  }

  private async launchRemoteSession(
    message: Extract<ServerToAgent, { type: "launch" }>,
    windowsSid: string,
  ): Promise<void> {
    const { sessionId, limits } = message;
    const remote = new RemoteWorkerSession({
      sessionId,
      windowsSid,
      limits,
      bridge: this.bridge!,
      sink: {
        send: (payload) => this.send(payload as unknown as AgentToServer),
        sendFrame: (frame) => {
          if (this.ws?.readyState !== WebSocket.OPEN || this.ws.bufferedAmount > MAX_BUFFERED) return;
          try {
            this.ws.send(Buffer.from(frame), { binary: true });
          } catch {
            /* next poll resends */
          }
        },
      },
      onLimit: (reason) => void this.stopSession(sessionId, reason, false),
    });
    this.remoteSessions.set(sessionId, remote);
    try {
      await remote.start();
      console.log(`[agent] remote session ${sessionId} running in Windows session ${remote.windowsSessionId ?? "?"}`);
    } catch (error) {
      this.remoteSessions.delete(sessionId);
      remote.stop();
      const raw = error instanceof Error ? error.message : "remote_session_failed";
      const code =
        raw === "worker_not_available"
          ? "windows_session_not_active"
          : raw === "bridge_unavailable" ||
              raw === "bridge_not_configured" ||
              raw === "bridge_timeout" ||
              raw === "bridge_closed"
            ? "remote_session_worker_unavailable"
            : raw.slice(0, 120);
      this.failSession(sessionId, code);
    }
  }

  private startWatchdog(session: RunningSession, limits: { maxSessionSeconds: number; idleSeconds: number }): void {
    session.watchdog = setInterval(() => {
      if (session.stopped) return;
      const now = Date.now();
      if (limits.maxSessionSeconds > 0 && now - session.startedAt > limits.maxSessionSeconds * 1000) {
        void this.stopSession(session.id, "session_timeout", true);
      } else if (limits.idleSeconds > 0 && now - session.lastInputAt > limits.idleSeconds * 1000) {
        void this.stopSession(session.id, "idle_timeout", true);
      }
    }, 5000);
    session.watchdog.unref();
  }

  private startWgc(session: RunningSession, backendOverride?: "wgc"): void {
    if (session.stopped || session.wgc || session.wgcStarting) return;
    const target = session.target;
    const isWindow = target.kind === "window";
    const hwnd = isWindow ? target.hwnd : 0;
    const pid = isWindow ? target.pid : 0;
    const monitorId = target.kind === "desktop" ? target.monitor.id() : 0;
    const nativeDisabled = globalThis.process.env.NETPLUS_DISABLE_WGC === "1";
    // Full-frame DXGI was measured slower than full-frame WGC on this host.
    // The dirty-rect partial path is the only DXGI mode worth enabling now;
    // full DXGI remains a separate opt-in experiment.
    const dxgiRequested =
      globalThis.process.env.NETPLUS_ENABLE_DXGI === "1" ||
      globalThis.process.env.NETPLUS_DXGI_PARTIAL === "1";
    const partialAllowed =
      !isWindow &&
      globalThis.process.env.NETPLUS_DXGI_PARTIAL === "1" &&
      session.quality.preferredFormat === "jpeg";
    const preferDxgi =
      !isWindow &&
      !backendOverride &&
      !nativeDisabled &&
      globalThis.process.env.NETPLUS_DISABLE_DXGI !== "1" &&
      dxgiRequested &&
      (partialAllowed || globalThis.process.env.NETPLUS_DXGI_PARTIAL !== "1");
    session.wgcStarting = true;
    const start = (backend: "wgc" | "dxgi") =>
      WgcCaptureSession.start(
        isWindow
          ? { hwnd, pid, fps: 60 }
          : {
              monitor: monitorId,
              fps: Math.min(60, Math.max(5, session.quality.maxFps)),
              backend,
              partial: backend === "dxgi" && partialAllowed,
              // Recording receives the full keyframes while the browser can
              // consume the deltas. 2 s keeps an audit recording at ~0.5 fps
              // without adding a 1 s full-frame encode to an already 2-core host.
              fullIntervalMs: 2000,
            },
      );
    void start(preferDxgi ? "dxgi" : "wgc")
      .catch((error: unknown) => {
        if (!preferDxgi) throw error;
        const code = error instanceof WgcUnavailableError ? error.code : "helper_rejected";
        console.info(`[agent] session ${session.id}: DXGI unavailable (${code}); falling back to WGC`);
        return start("wgc");
      })
      .then((wgc) => {
        if (session.stopped || this.sessions.get(session.id) !== session) {
          void wgc.stop();
          return;
        }
        if (isWindow && (session.target.kind !== "window" || session.target.hwnd !== hwnd)) {
          void wgc.stop();
          return;
        }
        if (!isWindow && (session.target.kind !== "desktop" || session.target.monitor.id() !== monitorId)) {
          void wgc.stop();
          return;
        }
        session.wgc = wgc;
        wgc.onEnded(() => {
          if (session.wgc !== wgc) return;
          session.wgc = null;
          if (!session.stopped) {
            console.info(`[agent] session ${session.id}: ${wgc.source.toUpperCase()} capture ended; falling back`);
            if (wgc.source === "dxgi" && globalThis.process.env.NETPLUS_DISABLE_WGC !== "1") {
              this.startWgc(session, "wgc");
            }
          }
        });
        console.info(
          `[agent] session ${session.id}: ${wgc.source.toUpperCase()} capture active (${isWindow ? "window" : "monitor"} ${wgc.frameWidth}x${wgc.frameHeight})`,
        );
      })
      .catch((error: unknown) => {
        if (session.stopped) return;
        const code = error instanceof WgcUnavailableError ? error.code : "helper_rejected";
        console.info(`[agent] session ${session.id}: native capture unavailable (${code}); using composited/window capture`);
      })
      .finally(() => {
        session.wgcStarting = false;
      });
  }

  /** Wakes the capture loop for a short burst after real input. */
  private wakeCapture(session: RunningSession): void {
    if (session.stopped || !session.wgc) return;
    session.captureBurstUntil = performance.now() + 250;
    if (session.captureTimer) {
      clearTimeout(session.captureTimer);
      session.captureTimer = null;
    }
    if (!session.captureRunning && session.captureLoop) void session.captureLoop();
  }

  private startCapture(session: RunningSession): void {
    const loop = async () => {
      if (session.stopped || this.sessions.get(session.id) !== session) return;
      if (session.captureRunning) return;
      session.captureRunning = true;
      const started = performance.now();
      const trace: FrameTrace | null = frameTraceEnabled()
        ? {
            id: `${session.id}:${++session.traceSeq}`,
            sessionId: session.id,
            format: session.quality.preferredFormat,
            source: session.captureSource,
            captureStart: started,
            loopStart: started,
          }
        : null;
      try {
        if (session.target.kind === "window") {
          if (trace) trace.refreshStart = performance.now();
          session.target = refreshWindow(session.target);
          if (trace) {
            trace.refreshEnd = performance.now();
            trace.captureStart = trace.refreshEnd;
            trace.inputToCaptureMs =
              session.lastInputPerf > 0 && trace.captureStart - session.lastInputPerf < 2000
                ? trace.captureStart - session.lastInputPerf
                : undefined;
          }
          if (session.target.kind === "window" && !isWindowVisible(session.target.hwnd)) {
            void this.stopSession(session.id, "window_closed", true);
            return;
          }
          if (session.target.kind === "window" && session.target.window.title()) session.windowTitle = session.target.window.title();
          if (session.target.kind === "window" && session.wgc && session.wgc.hwnd !== session.target.hwnd) {
            const previous = session.wgc;
            session.wgc = null;
            void previous.stop();
            if (globalThis.process.env.NETPLUS_DISABLE_WGC !== "1") this.startWgc(session);
          }
        }
        if (this.ws?.readyState !== WebSocket.OPEN || (this.ws?.bufferedAmount ?? 0) > MAX_BUFFERED) {
          schedule();
          return;
        }

        let result: CaptureResult | null = null;
        let frameMeta: { partial: boolean; x: number; y: number; fullWidth: number; fullHeight: number; tiles?: FrameTile[]; atlas?: boolean } | undefined;
        if (session.wgc) {
          const frame = session.wgc.takeFrame();
          if (!frame) {
            // WGC only emits a frame when the captured content changes. Do not
            // fall back to screen capture just because this tick has no frame:
            // the browser already has the last frame and the cursor updates
            // continue on their own timer. H.264 still needs input to flush
            // the previous access unit.
            if (session.quality.preferredFormat === "h264") this.pushH264Keepalive(session);
            schedule();
            return;
          }
          if (frame.partial) {
            // Deltas cannot be fed to H.264 or a canvas whose scale just
            // changed. Recording uses the full keyframes on the same channel;
            // the gateway records only those full frames.
            if (session.awaitFullFrame || session.quality.preferredFormat !== "jpeg") {
              schedule();
              return;
            }
          }
          if (session.target.kind === "window") {
            const windowRect = {
              x: session.target.window.x(),
              y: session.target.window.y(),
              width: session.target.window.width(),
              height: session.target.window.height(),
            };
            result = await encodeRawFrame(
              frame.pixels,
              frame.width,
              frame.height,
              session.quality.quality,
              session.quality.scale,
              windowRect,
              "wgc",
              3,
            );
            if (result) {
              frameMeta = { partial: false, x: 0, y: 0, fullWidth: result.width, fullHeight: result.height };
            }
          } else {
            const monitor = session.target.monitor;
            const source = session.wgc.source === "dxgi" ? "dxgi-monitor" : "wgc-monitor";
            if (frame.partial) {
              result = await encodeRawFrame(
                frame.pixels,
                frame.width,
                frame.height,
                session.quality.quality,
                session.quality.scale,
                { x: monitor.x(), y: monitor.y(), width: frame.width, height: frame.height },
                source,
                3,
                true,
              );
              if (result) {
                const encodedWidth = result.width;
                const encodedHeight = result.height;
                const scale = session.quality.scale;
                const fullWidth = Math.max(1, Math.round((frame.fullWidth ?? frame.width) * scale));
                const fullHeight = Math.max(1, Math.round((frame.fullHeight ?? frame.height) * scale));
                if (frame.tiles?.length) {
                  const tiles: FrameTile[] = frame.tiles.map((tile) => ({
                    x: Math.max(0, Math.min(fullWidth - 1, Math.round(tile.x * scale))),
                    y: Math.max(0, Math.min(fullHeight - 1, Math.round(tile.y * scale))),
                    w: Math.max(1, Math.min(fullWidth, Math.round(tile.w * scale))),
                    h: Math.max(1, Math.min(fullHeight, Math.round(tile.h * scale))),
                    ax: Math.max(0, Math.min(encodedWidth - 1, Math.round(tile.ax * scale))),
                    ay: Math.max(0, Math.min(encodedHeight - 1, Math.round(tile.ay * scale))),
                  }));
                  frameMeta = { partial: true, x: 0, y: 0, fullWidth, fullHeight, tiles, atlas: true };
                  if (!session.partialLogged) {
                    session.partialLogged = true;
                    console.info(`[agent] session ${session.id}: DXGI tile atlas active (${encodedWidth}x${encodedHeight}, ${tiles.length} tiles)`);
                  }
                } else {
                  const x = Math.max(0, Math.min(Math.round((frame.x ?? 0) * scale), Math.max(0, fullWidth - encodedWidth)));
                  const y = Math.max(0, Math.min(Math.round((frame.y ?? 0) * scale), Math.max(0, fullHeight - encodedHeight)));
                  frameMeta = { partial: true, x, y, fullWidth, fullHeight };
                  if (!session.partialLogged) {
                    session.partialLogged = true;
                    console.info(`[agent] session ${session.id}: DXGI partial frames active (${encodedWidth}x${encodedHeight} at ${x},${y})`);
                  }
                }
              }
            } else {
              result = await encodeRawFrame(
                frame.pixels,
                frame.width,
                frame.height,
                session.quality.quality,
                session.quality.scale,
                { x: monitor.x(), y: monitor.y(), width: frame.width, height: frame.height },
                source,
                3,
              );
              if (result) {
                frameMeta = { partial: false, x: 0, y: 0, fullWidth: result.width, fullHeight: result.height };
              }
            }
          }
        } else {
          result = await capture(session.target, session.quality.quality, session.quality.scale);
          if (result) {
            frameMeta = { partial: false, x: 0, y: 0, fullWidth: result.width, fullHeight: result.height };
          }
        }
        if (result) {
          if (trace) {
            trace.captureEnd = performance.now();
            trace.encodeEnd = trace.captureEnd;
          }
          session.sourceRect = result.sourceRect;
          if (result.source !== session.captureSource) {
            session.captureSource = result.source;
            console.info(`[agent] session ${session.id}: capture source ${result.source}`);
          }
          if (result.source === "composited-screen" && !session.fallbackLogged) {
            session.fallbackLogged = true;
            // Honest naming: this is a DWM screen-crop fallback, not Windows Graphics Capture.
            console.info(`[agent] session ${session.id}: using composited-screen capture (cropped to the foreground window)`);
          }
          const encodeMs = performance.now() - started;
          session.encodeMs = session.encodeMs === 0 ? encodeMs : session.encodeMs * 0.85 + encodeMs * 0.15;
          // Static screens must not spend bandwidth every frame. Send one
          // keyframe every 2s so a late/reconnected client still converges.
          const hash = createHash("sha1").update(result.jpeg).digest("base64");
          const now = Date.now();
          const unchanged = hash === session.lastFrameHash;
          if (unchanged && now - session.lastFrameSentAt < 2000) {
            if (trace) {
              trace.dropped = "unchanged";
              writeFrameTrace(trace);
            }
            schedule();
            return;
          }
          if (session.quality.preferredFormat === "h264") {
            if (frameMeta?.partial) {
              schedule();
              return;
            }
            if (this.pushH264(session, result, trace)) {
              // H.264 frames are counted and sent by the encoder callback.
              schedule();
              return;
            }
          }
          if (!frameMeta?.partial) session.awaitFullFrame = false;
          session.lastFrameHash = hash;
          session.lastFrameSentAt = now;
          this.sendFrame(
            session,
            { width: result.width, height: result.height, sourceRect: result.sourceRect },
            result.jpeg,
            "screen",
            "jpeg",
            false,
            trace,
            frameMeta,
          );
        }
      } catch (error) {
        // A closed/minimized window is expected; the next iteration re-discovers it.
        if (!/closed|invalid/i.test((error as Error).message)) {
          console.warn(`[agent] capture ${session.id} failed:`, (error as Error).message);
        }
      } finally {
        session.captureRunning = false;
      }
      schedule();

      function schedule() {
        if (session.stopped) return;
        // After input, poll WGC four times faster than the 60 Hz helper
        // instead of waiting for the 30 fps tick. This removes most of one
        // frame interval from the input-to-capture path without a busy loop.
        if (performance.now() < session.captureBurstUntil) {
          session.captureTimer = setTimeout(loop, 4);
          return;
        }
        // Keep polling at the full preset while the screen or input is active,
        // then back off to ~10 Hz after 1.5 s of quiet. A static desktop no
        // longer pays a 30/60 Hz capture tick, while a video or a user action
        // immediately restores the full rate.
        const activeAt = Math.max(session.lastInputAt, session.lastFrameSentAt, session.lastH264PushAt);
        const idle = performance.now() - activeAt > 1500;
        const ceiling = Math.max(1, session.quality.maxFps);
        const fps = idle ? Math.max(5, Math.min(10, Math.round(ceiling / 6))) : ceiling;
        const elapsed = performance.now() - started;
        const delay = Math.max(0, 1000 / fps - elapsed);
        session.captureTimer = setTimeout(loop, delay);
      }
    };
    session.captureLoop = loop;
    void loop();
    session.metricsTimer = setInterval(() => {
      if (session.stopped) return;
      const elapsedSeconds = Math.max(1, (Date.now() - session.metricsAt) / 1000);
      const fps = session.frames / elapsedSeconds;
      const width = session.target.kind === "window" ? safeWindowSize(session.target.window, "width", session.sourceRect?.width) : session.target.monitor.width();
      const height = session.target.kind === "window" ? safeWindowSize(session.target.window, "height", session.sourceRect?.height) : session.target.monitor.height();
      this.send({
        type: "session.metrics",
        sessionId: session.id,
        fps: Math.round(fps * 10) / 10,
        encodeMs: Math.round(session.encodeMs),
        width,
        height,
        bytesPerSecond: Math.round(session.bytes / elapsedSeconds),
        captureSource: session.captureSource,
        codec: session.codec,
      });
      session.frames = 0;
      session.bytes = 0;
      session.metricsAt = Date.now();
    }, 5000);
    session.metricsTimer.unref();
  }

  /** Sends a state transition once; unchanged polls are suppressed. */
  private sendWindowState(session: RunningSession, state: RemoteWindowState, force = false): void {
    if (session.stopped) return;
    if (!force && session.lastWindowState === state) return;
    session.lastWindowState = state;
    this.send({ type: "session.windowState", sessionId: session.id, state });
  }

  /**
   * Window sessions report the real native state (normal/maximized/minimized/
   * closed) every 500 ms so the virtual desktop can mirror it. Desktop
   * sessions are monitor captures and deliberately report no window state.
   */
  private startWindowState(session: RunningSession): void {
    if (session.stopped || this.sessions.get(session.id) !== session) return;
    if (session.target.kind !== "window") return;
    const sample = (): void => {
      if (session.stopped || this.sessions.get(session.id) !== session) return;
      if (session.target.kind !== "window") return;
      this.sendWindowState(session, getWindowState(session.target.hwnd));
    };
    // Report once at startup, even when the initial state is `normal`.
    sample();
    session.windowStateTimer = setInterval(sample, 500);
    session.windowStateTimer.unref();
  }

  /**
   * Sends pointer metadata at most 30 Hz. Position is normalized
   * against the rectangle actually captured, so the browser can place the
   * remote cursor on the canvas without knowing screen coordinates. Only
   * changed states are sent (plus a one-second keepalive).
   */
  private startCursor(session: RunningSession): void {
    session.cursorTimer = setInterval(() => {
      if (session.stopped || this.ws?.readyState !== WebSocket.OPEN) return;
      const rect =
        session.sourceRect ??
        (session.target.kind === "window"
          ? { x: session.target.window.x(), y: session.target.window.y(), width: session.target.window.width(), height: session.target.window.height() }
          : { x: session.target.monitor.x(), y: session.target.monitor.y(), width: session.target.monitor.width(), height: session.target.monitor.height() });
      if (rect.width < 1 || rect.height < 1) return;
      const state = getCursorState(rect);
      const signature = state.visible ? `${state.x.toFixed(3)}:${state.y.toFixed(3)}:${state.shape}` : "hidden";
      const now = Date.now();
      if (signature === session.lastCursorSignature && now - session.lastCursorSentAt < 1000) return;
      session.lastCursorSignature = signature;
      session.lastCursorSentAt = now;
      this.send({
        type: "session.cursor",
        sessionId: session.id,
        visible: state.visible,
        x: state.x,
        y: state.y,
        shape: state.shape,
      });
    }, 33);
    session.cursorTimer.unref();
  }

  private handleInput(sessionId: string, event: InputEvent): void {
    if (!event || typeof event !== "object") return;
    const remote = this.remoteSessions.get(sessionId);
    if (remote) {
      remote.handleInput(event);
      return;
    }
    const session = this.sessions.get(sessionId);
    if (!session || session.stopped) return;
    if (this.isolationRequirement.mode !== "off") {
      if (!session.process) {
        this.noteRejectedInput("INPUT_PROCESS_UNKNOWN");
        return;
      }
      const hwnd = session.target.kind === "window" ? session.target.hwnd : 0;
      const targetPid = hwnd ? getWindowProcessId(hwnd) : null;
      const decision = evaluateForegroundInput({
        mode: this.isolationRequirement.mode,
        expectedPid: session.process.pid,
        targetPid,
        foregroundPid: getForegroundProcessId(),
      });
      if (!decision.allowed) {
        // One focus attempt is allowed; if the window still cannot become
        // foreground the input is dropped instead of being delivered to
        // whatever window currently has focus.
        if (hwnd) focusWindow(hwnd);
        const retry = evaluateForegroundInput({
          mode: this.isolationRequirement.mode,
          expectedPid: session.process.pid,
          targetPid: hwnd ? getWindowProcessId(hwnd) : null,
          foregroundPid: getForegroundProcessId(),
          refocused: true,
        });
        if (!retry.allowed) {
          this.noteRejectedInput(retry.code);
          return;
        }
      }
    }
    session.lastInputAt = Date.now();
    session.lastInputPerf = performance.now();
    // A continuous mouse-move stream must not keep the fast poll permanently
    // active; wake only for discrete actions that can change the screen.
    if (!(event.kind === "mouse" && event.action === "move")) this.wakeCapture(session);
    const targetRect =
      session.target.kind === "window"
        ? { x: session.target.window.x(), y: session.target.window.y(), width: session.target.window.width(), height: session.target.window.height(), hwnd: session.target.hwnd }
        : { x: session.target.monitor.x(), y: session.target.monitor.y(), width: session.target.monitor.width(), height: session.target.monitor.height(), hwnd: 0 };
    const point = () => {
      if (event.x === undefined || event.y === undefined) return null;
      return {
        x: targetRect.x + Math.max(0, Math.min(1, event.x)) * targetRect.width,
        y: targetRect.y + Math.max(0, Math.min(1, event.y)) * targetRect.height,
      };
    };
    if (event.kind === "mouse") {
      if (event.action === "down" || event.action === "click") {
        if (targetRect.hwnd) focusWindow(targetRect.hwnd);
      }
      const p = point();
      if (p) setCursor(p.x, p.y);
      if (event.action === "down" || event.action === "up") mouseButton(event.button ?? 0, event.action);
      if (event.action === "click") {
        mouseButton(event.button ?? 0, "down");
        mouseButton(event.button ?? 0, "up");
      }
    } else if (event.kind === "wheel") {
      if (targetRect.hwnd) focusWindow(targetRect.hwnd);
      const p = point();
      if (p) setCursor(p.x, p.y);
      wheel(event.deltaX ?? 0, event.deltaY ?? 0);
    } else if (event.kind === "key") {
      if (targetRect.hwnd) focusWindow(targetRect.hwnd);
      const text = event.text;
      const modifiers = event.modifiers ?? {};
      if (event.action === "down" && text && !modifiers.ctrl && !modifiers.alt && !modifiers.meta) {
        typeUnicode(text);
        return;
      }
      if (event.code === "Unidentified") return;
      if (event.action === "down") keyDown(event.code ?? "");
      else if (event.action === "up") keyUp(event.code ?? "");
    }
  }

  /**
   * Queues a captured JPEG for H.264 encoding. Returns false when this frame
   * must use the JPEG path instead (no encoder, encoder failed, or a resize is
   * still being applied). The first output of a new encoder is an IDR.
   */
  private pushH264(session: RunningSession, result: CaptureResult, trace: FrameTrace | null = null): boolean {
    // libx264 requires even dimensions; the ffmpeg scale filter makes the
    // encoded frame even, so the header must describe those same pixels.
    const width = result.width - (result.width % 2);
    const height = result.height - (result.height % 2);
    if (width < 2 || height < 2) return false;
    if (session.h264 && session.h264Meta) {
      if (session.h264Meta.width !== width || session.h264Meta.height !== height) {
        // x264 needs constant input dimensions; a resized window starts a new
        // encoder, and its first access unit lets the browser reconfigure.
        this.stopH264(session);
      }
    }
    if (!session.h264) {
      if (session.h264Unavailable) return false;
      const ffmpegPath = findFfmpeg();
      if (!ffmpegPath) {
        console.warn("[agent] H.264 requested but ffmpeg was not found; using JPEG (set NETPLUS_FFMPEG_PATH)");
        session.h264Unavailable = true;
        session.quality = { ...session.quality, preferredFormat: "jpeg" };
        return false;
      }
      const available = availableH264Encoders(ffmpegPath);
      const requested = session.h264EncoderOverride ?? process.env.NETPLUS_H264_ENCODER?.trim().toLowerCase();
      let encoderName: H264EncoderName =
        requested === "auto" ? (available[0] ?? "libx264") : normalizeH264Encoder(requested);
      if (available.length > 0 && !available.includes(encoderName)) {
        console.warn(`[agent] H.264 encoder ${encoderName} is not available; using ${available[0]}`);
        encoderName = available[0]!;
      }
      let encoder: H264Encoder | null = null;
      encoder = new H264Encoder({
        ffmpegPath,
        encoder: encoderName,
        onAccessUnit: (unit) => {
          if (session.h264 !== encoder || session.stopped) return;
          const meta = session.h264Meta;
          if (!meta) return;
          const trace = session.h264Traces.shift() ?? null;
          if (trace) trace.outputAt = performance.now();
          this.sendFrame(
            session,
            { width: meta.width, height: meta.height, sourceRect: meta.sourceRect },
            unit.data,
            "screen",
            "h264",
            unit.key,
            trace,
          );
        },
        onFailure: (reason) => {
          if (session.h264 !== encoder) return;
          session.h264 = null;
          session.h264Meta = null;
          if (encoderName !== "libx264") {
            // A compiled-in hardware encoder can still fail at runtime (no
            // device, driver reset, unsupported profile). Retry the proven
            // software encoder once instead of dropping straight to JPEG.
            session.h264EncoderOverride = "libx264";
            session.h264Unavailable = false;
            console.warn(`[agent] session ${session.id}: H.264 encoder ${encoderName} failed (${reason}); retrying libx264`);
            return;
          }
          session.h264Unavailable = true;
          session.h264EncoderOverride = null;
          session.quality = { ...session.quality, preferredFormat: "jpeg" };
          console.warn(`[agent] session ${session.id}: H.264 libx264 failed (${reason}); using JPEG`);
        },
      });
      session.h264 = encoder;
      session.h264Meta = { width, height, sourceRect: result.sourceRect };
      console.info(`[agent] session ${session.id}: H.264 encoder active (${width}x${height}, ${encoderName})`);
    }
    if (!session.h264.usable) return false;
    session.h264Meta = { width, height, sourceRect: result.sourceRect };
    session.h264LastJpeg = result.jpeg;
    session.lastH264PushAt = Date.now();
    if (trace) {
      trace.pushAt = performance.now();
      session.h264Traces.push(trace);
      if (session.h264Traces.length > 60) session.h264Traces.shift();
    }
    // Backpressure drops the frame but keeps the encoder; returning true
    // prevents a JPEG frame from entering the H.264 stream order.
    const accepted = session.h264.push(result.jpeg);
    if (!accepted && trace) {
      session.h264Traces.pop();
      trace.dropped = "encoder_backpressure";
      writeFrameTrace(trace);
    }
    return true;
  }

  /**
   * ffmpeg's image2pipe demuxer needs the next JPEG before it emits the
   * previous packet, and WGC emits nothing while the window is static. Re-feeding
   * the last frame at ~10 Hz keeps that pipeline moving without waiting for a
   * real change; a static screen encodes to tiny P-frames.
   */
  private pushH264Keepalive(session: RunningSession): void {
    if (!session.h264?.usable || !session.h264LastJpeg) return;
    const now = Date.now();
    // Keepalive is at most 10-12.5 Hz, and no faster than the chosen preset.
    const interval = Math.max(80, Math.round(1000 / Math.max(1, Math.min(10, session.quality.maxFps))));
    if (now - session.lastH264PushAt < interval) return;
    session.lastH264PushAt = now;
    session.h264.push(session.h264LastJpeg);
  }

  private stopH264(session: RunningSession): void {
    const encoder = session.h264;
    session.h264 = null;
    session.h264Meta = null;
    session.h264LastJpeg = null;
    if (encoder) encoder.close();
  }

  /**
   * A new/reconnected owner should not wait for the next scheduled IDR. Restart
   * the encoder from the last frame so its first access unit is a keyframe;
   * the static-screen keepalive then flushes it immediately.
   */
  private requestH264Keyframe(session: RunningSession): void {
    if (session.quality.preferredFormat !== "h264" || !session.h264) return;
    const encoder = session.h264;
    const meta = session.h264Meta;
    const last = session.h264LastJpeg;
    session.h264 = null;
    encoder.close();
    if (!meta || !last) return;
    session.h264Meta = meta;
    session.h264LastJpeg = last;
    this.pushH264(session, {
      jpeg: last,
      width: meta.width,
      height: meta.height,
      sourceRect: meta.sourceRect,
      source: session.captureSource,
    });
  }

  private async stopSession(sessionId: string, reason: string, killProcess: boolean): Promise<void> {
    const remote = this.remoteSessions.get(sessionId);
    if (remote) {
      remote.stop();
      this.remoteSessions.delete(sessionId);
      try {
        this.send({ type: "session.status", sessionId, status: "ended", reason });
      } catch {
        /* best effort */
      }
      console.log(`[agent] remote session ${sessionId} detached: ${reason}`);
      return;
    }
    const session = this.sessions.get(sessionId);
    if (!session || session.stopped) return;
    session.stopped = true;
    this.cleanupSession(session);
    try {
      this.send({ type: "session.status", sessionId, status: "ended", reason });
    } catch {
      /* best effort */
    }
    if (killProcess && session.process) await session.process.terminate();
    console.log(`[agent] session ${sessionId} ended: ${reason}`);
  }

  private cleanupSession(session: RunningSession): void {
    if (session.captureTimer) clearTimeout(session.captureTimer);
    if (session.watchdog) clearInterval(session.watchdog);
    if (session.metricsTimer) clearInterval(session.metricsTimer);
    if (session.cursorTimer) clearInterval(session.cursorTimer);
    if (session.windowStateTimer) clearInterval(session.windowStateTimer);
    session.captureTimer = null;
    session.watchdog = null;
    session.metricsTimer = null;
    session.cursorTimer = null;
    session.windowStateTimer = null;
    const wgc = session.wgc;
    session.wgc = null;
    if (wgc) void wgc.stop();
    this.stopH264(session);
    this.sessions.delete(session.id);
    this.pendingQuality.delete(session.id);
    this.pendingWindowSize.delete(session.id);
  }

  /** Optional clipboard read used by a future browser-initiated request. */
  async readClipboardFor(sessionId: string): Promise<string | null> {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    if (!(session.app.policy.clipboard === "read" || session.app.policy.clipboard === "readwrite")) return null;
    return readClipboardText();
  }

  get hostnameLabel(): string {
    return hostname();
  }
}
