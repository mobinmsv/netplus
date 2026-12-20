import * as React from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Camera,
  Clipboard,
  Expand,
  Files,
  Gauge,
  Keyboard,
  Loader2,
  Mic,
  MicOff,
  Minimize2,
  MonitorSmartphone,
  Printer,
  Power,
  RefreshCw,
  Settings2,
  Signal,
  Volume2,
  VolumeX,
  WifiOff,
} from "lucide-react";
import { Badge, Button, Dialog, Select, Separator, useToast } from "@netplus/ui";
import {
  CLIPBOARD_FILES_MAX,
  decodeAgentAudio,
  decodeAgentFrame,
  type FrameTile,
  isAllowedFileExtension,
  type ClientToServer,
  type CaptureSource,
  type ClipboardFileInfo,
  type CursorShape,
  type MonitorInfo,
  type RemoteWindowState,
  type ServerToClient,
  type SessionMediaPolicy,
} from "@netplus/shared";
import {
  ApiError,
  del,
  formatBytes,
  getSessionDisplay,
  get,
  getSessionFiles,
  post,
  getSessionPrints,
  requestSessionPrint,
  requestSessionDownload,
  sessionPrintContentPath,
  uploadSessionFile,
  wsUrl,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { fitFrame, mapPointerToRemote } from "../lib/remote-pointer";
import {
  audioDeviceErrorCode,
  listAudioDevices,
  PcmPlayer,
  startMicCapture,
  type AudioDeviceInfo,
  type MicCapture,
} from "../lib/pcm-audio";
import { startWebRtc, type WebRtcClient } from "../lib/webrtc";
import { createH264Renderer, h264Supported, type H264Renderer } from "../lib/h264-decoder";
import { SessionFilesDialog } from "../components/SessionFilesDialog";
import { RemoteAppDesktop } from "../components/RemoteAppDesktop";
import type { PortalApplication } from "../lib/types";

type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "disconnected" | "ended" | "error";

interface QualityPreset {
  label: string;
  maxFps: number;
  quality: number;
  scale: number;
}

const QUALITY_PRESETS: Record<string, QualityPreset> = {
  low: { label: "کم‌مصرف", maxFps: 15, quality: 50, scale: 0.7 },
  balanced: { label: "متعادل", maxFps: 30, quality: 65, scale: 1 },
  high: { label: "کیفیت بالا", maxFps: 60, quality: 80, scale: 1 },
};

const AUDIO_DEVICE_ERROR_LABELS: Record<string, string> = {
  SECURE_CONTEXT_REQUIRED: "میکروفون فقط روی HTTPS در دسترس است",
  PERMISSION_DENIED: "اجازهٔ دسترسی به دستگاه صوتی داده نشد",
  DEVICE_NOT_FOUND: "دستگاه صوتی پیدا نشد",
  DEVICE_BUSY: "دستگاه صوتی در حال استفاده است",
  DEVICE_UNAVAILABLE: "دستگاه صوتی انتخاب‌شده در دسترس نیست",
  DEVICE_FAILED: "دستگاه صوتی خطا داد",
};

const SESSION_FAILURE_MESSAGES: Record<string, string> = {
  windows_session_not_active:
    "نشست ویندوزی این حساب فعال نیست. ابتدا با همین حساب ویندوزی از طریق RDP وارد شوید و پنجرهٔ RDP را باز نگه دارید؛ سپس دسکتاپ را دوباره از پرتال اجرا کنید.",
  remote_session_worker_unavailable:
    "عامل نشست ویندوزی برای این حساب در دسترس نیست. مطمئن شوید با حساب ویندوزی متصل‌شده از طریق RDP وارد شده و پنجرهٔ RDP باز است؛ سپس دوباره تلاش کنید.",
  bridge_unavailable:
    "ارتباط عامل نشست ویندوزی برقرار نیست. مطمئن شوید حساب ویندوزی متصل‌شده یک نشست RDP فعال دارد و دوباره تلاش کنید.",
  bridge_timeout:
    "ارتباط عامل نشست ویندوزی برقرار نیست. مطمئن شوید حساب ویندوزی متصل‌شده یک نشست RDP فعال دارد و دوباره تلاش کنید.",
  bridge_closed:
    "ارتباط عامل نشست ویندوزی برقرار نیست. مطمئن شوید حساب ویندوزی متصل‌شده یک نشست RDP فعال دارد و دوباره تلاش کنید.",
  remote_session_desktop_only: "در نشست اختصاصی هر کاربر فقط دسکتاپ کامل ویندوز پشتیبانی می‌شود.",
  session_not_active:
    "این نشست فعال نیست. ابتدا نشست ویندوزی این حساب را از طریق RDP فعال و باز نگه دارید؛ سپس از پرتال «باز کردن دسکتاپ» را دوباره بزنید.",
  worker_not_available:
    "نشست ویندوزی این حساب فعال نیست. ابتدا با همین حساب از طریق RDP وارد شوید و پنجرهٔ RDP را باز نگه دارید.",
};

function sessionFailureText(reason?: string | null): string | null {
  if (!reason) return null;
  return SESSION_FAILURE_MESSAGES[reason] ?? null;
}

function audioDeviceErrorMessage(error: unknown): string {
  return AUDIO_DEVICE_ERROR_LABELS[audioDeviceErrorCode(error)] ?? AUDIO_DEVICE_ERROR_LABELS.DEVICE_FAILED!;
}

function statusLabel(status: ConnectionStatus, locale: "fa" | "en" = "fa"): string {
  const labels = {
    fa: {
      connecting: "در حال اتصال…",
      connected: "متصل",
      reconnecting: "اتصال دوباره…",
      disconnected: "قطع‌شده",
      ended: "پایان‌یافته",
      error: "خطا",
    },
    en: {
      connecting: "Connecting…",
      connected: "Connected",
      reconnecting: "Reconnecting…",
      disconnected: "Disconnected",
      ended: "Ended",
      error: "Error",
    },
  } as const;
  return labels[locale][status];
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  }
  return btoa(binary);
}

function captureSourceLabel(source: CaptureSource, locale: string): string {
  const fa = locale === "fa";
  switch (source) {
    case "wgc":
      return fa ? "ضبط WGC" : "WGC";
    case "wgc-monitor":
      return fa ? "ضبط WGC نمایشگر" : "WGC monitor";
    case "dxgi-monitor":
      return fa ? "ضبط DXGI نمایشگر" : "DXGI monitor";
    case "composited-screen":
      return fa ? "صفحه ترکیبی" : "Composited screen";
    case "window":
      return fa ? "پنجره" : "Window";
    case "desktop":
      return fa ? "میزکار" : "Desktop";
  }
}

const CURSOR_DARK = "#0b0f18";
const CURSOR_LIGHT = "#ffffff";
const ARROW_PATH = "M5 2.5 5 20.5l4.8-4.9 3.4 6.9 3-1.5-3.3-6.7h6.6Z";

/**
 * A dark halo under a light stroke keeps line cursors legible on both light
 * application windows and dark desktops. The arrow uses the Windows pointer
 * convention instead: a white fill with a dark outline.
 */
function StrokedPath({ d }: { d: string }) {
  return (
    <>
      <path d={d} fill="none" stroke={CURSOR_DARK} strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke={CURSOR_LIGHT} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
}

/** Standard Windows-style remote pointer glyphs. */
function RemoteCursorGlyph({ shape }: { shape: CursorShape }) {
  let glyph: React.ReactNode;
  switch (shape) {
    case "ibeam":
      glyph = <StrokedPath d="M9 4h6M12 4v16M9 20h6" />;
      break;
    case "hand":
      glyph = (
        <StrokedPath d="M9 11V6.5a1.5 1.5 0 0 1 3 0V11m0-.5V5a1.5 1.5 0 0 1 3 0v6m0 0V7a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6.5 7S6 18 6 14.5V11a1.5 1.5 0 0 1 3 0v2" />
      );
      break;
    case "sizeall":
      glyph = <StrokedPath d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3" />;
      break;
    case "sizenesw":
      glyph = <StrokedPath d="M4 20 20 4M4 20v-5M4 20h5M20 4v5M20 4h-5" />;
      break;
    case "sizens":
      glyph = <StrokedPath d="M12 3v18M9 6l3-3 3 3M9 18l3 3 3-3" />;
      break;
    case "sizewe":
      glyph = <StrokedPath d="M3 12h18M6 9l-3 3 3 3M18 9l3 3-3 3" />;
      break;
    case "wait":
      glyph = <StrokedPath d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9" />;
      break;
    case "cross":
      glyph = <StrokedPath d="M12 2v4M12 18v4M2 12h4M18 12h4" />;
      break;
    case "help":
      glyph = (
        <>
          <circle cx="12" cy="12" r="9" fill={CURSOR_LIGHT} stroke={CURSOR_DARK} strokeWidth={1.6} />
          <path
            d="M9.5 9.2a2.6 2.6 0 1 1 3.9 2.3c-.9.5-1.4 1.1-1.4 2.2"
            fill="none"
            stroke={CURSOR_DARK}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="17" r="1" fill={CURSOR_DARK} />
        </>
      );
      break;
    case "no":
      glyph = (
        <>
          <circle cx="12" cy="12" r="9" fill={CURSOR_LIGHT} stroke={CURSOR_DARK} strokeWidth={1.6} />
          <path d="M5.6 5.6 18.4 18.4" fill="none" stroke={CURSOR_DARK} strokeWidth={1.8} strokeLinecap="round" />
        </>
      );
      break;
    case "arrow":
    default:
      glyph = (
        <path
          d={ARROW_PATH}
          fill={CURSOR_LIGHT}
          stroke={CURSOR_DARK}
          strokeWidth={2}
          strokeLinejoin="round"
          paintOrder="stroke"
        />
      );
      break;
  }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]">
      {glyph}
    </svg>
  );
}

const LATENCY_DEBUG = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("npLatencyDebug");
/** Benchmark-only switch to compare the adaptive pixel budget against full size. */
const ADAPTIVE_SCALE = typeof window === "undefined" || !new URLSearchParams(window.location.search).has("npNoAdaptiveScale");

export function SessionPage() {
  const { id = "" } = useParams();
  const [searchParams] = useSearchParams();
  const title = searchParams.get("title") ?? "نشست ریموت";
  const kind = searchParams.get("kind") === "desktop" ? "desktop" : "application";
  const appId = searchParams.get("app") ?? "";
  const navigate = useNavigate();
  const { toast } = useToast();
  const { locale, t } = useI18n();

  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const surfaceRef = React.useRef<HTMLDivElement>(null);
  const wrapRef = React.useRef<HTMLElement>(null);
  const pageRef = React.useRef<HTMLDivElement>(null);
  const socketRef = React.useRef<WebSocket | null>(null);
  const stoppedRef = React.useRef(false);
  const endedRef = React.useRef(false);
  const decodingRef = React.useRef(false);
  // One ordered queue for screen/partial/audio/H.264 binary frames. A full
  // frame resets the canvas; partials received after it must not be discarded.
  const pendingFramesRef = React.useRef<Uint8Array[]>([]);
  const latencyMetaRef = React.useRef<{ format: string; seq: number; capturedAt: number; receivedAt: number } | null>(null);
  const dimensionsRef = React.useRef({ width: 0, height: 0 });
  // Native capture size reported by `ready`; the frame size may be scaled.
  const sourceSizeRef = React.useRef({ width: 0, height: 0 });
  /** Last scale sent to the agent, used to suppress churn. */
  const lastScaleSentRef = React.useRef(0);
  const reconnectAttempts = React.useRef(0);
  const pingSentRef = React.useRef<number | null>(null);
  const bytesWindowRef = React.useRef<{ at: number; bytes: number }>({ at: Date.now(), bytes: 0 });
  const frameWindowRef = React.useRef({ at: Date.now(), frames: 0 });
  const lastFrameSeqRef = React.useRef(-1);
  const awaitFullFrameRef = React.useRef(false);
  const h264RendererRef = React.useRef<H264Renderer | null>(null);
  const preferH264Ref = React.useRef(false);
  const pendingPointer = React.useRef<{ x: number; y: number } | null>(null);
  const pointerFrame = React.useRef<number | null>(null);
  const pasteWaiterRef = React.useRef<{
    resolve: (result: { ok: boolean; count?: number; error?: string }) => void;
    timer: number;
  } | null>(null);
  const pasteFilesRef = React.useRef<(files: File[]) => Promise<void>>(async () => undefined);
  const pasteInFlightRef = React.useRef(false);

  const [status, setStatus] = React.useState<ConnectionStatus>("connecting");
  const [error, setError] = React.useState<string | null>(null);
  const [dimensions, setDimensions] = React.useState({ width: 0, height: 0 });
  const [latency, setLatency] = React.useState<number | null>(null);
  const [fps, setFps] = React.useState(0);
  const [autoQuality, setAutoQuality] = React.useState(false);
  const [bandwidth, setBandwidth] = React.useState(0);
  const [captureSource, setCaptureSource] = React.useState<CaptureSource | null>(null);
  const [codec, setCodec] = React.useState<"jpeg" | "webp" | "h264" | null>(null);
  const [quality, setQuality] = React.useState<string>(() => localStorage.getItem("np.quality") ?? "balanced");
  const [clipboardOpen, setClipboardOpen] = React.useState(false);
  const [clipboardText, setClipboardText] = React.useState("");
  const [clipboardFiles, setClipboardFiles] = React.useState<ClipboardFileInfo[]>([]);
  const [clipboardFilesCanDownload, setClipboardFilesCanDownload] = React.useState(false);
  const [clipboardFilesLoading, setClipboardFilesLoading] = React.useState(false);
  const [clipboardDownloadPath, setClipboardDownloadPath] = React.useState<string | null>(null);
  const [filePasteBusy, setFilePasteBusy] = React.useState<string | null>(null);
  const [dragActive, setDragActive] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [watcher, setWatcher] = React.useState<string | null>(null);
  const [shadowRequests, setShadowRequests] = React.useState<{ observerId: string; observerLabel: string; expiresAt: string }[]>([]);
  const [stopObserverBusy, setStopObserverBusy] = React.useState(false);
  const [keyboardOpen, setKeyboardOpen] = React.useState(false);
  const [keyboardActive, setKeyboardActive] = React.useState(false);
  const [filesOpen, setFilesOpen] = React.useState(false);
  const [printOpen, setPrintOpen] = React.useState(false);
  const [printBusy, setPrintBusy] = React.useState(false);
  const [printError, setPrintError] = React.useState<string | null>(null);
  const [printReadyUrl, setPrintReadyUrl] = React.useState<string | null>(null);
  const [monitors, setMonitors] = React.useState<MonitorInfo[]>([]);
  const [monitorId, setMonitorId] = React.useState<number | null>(null);
  const [monitorBusy, setMonitorBusy] = React.useState(false);
  const [transport, setTransport] = React.useState("websocket-frames");
  const [mediaPolicy, setMediaPolicy] = React.useState<SessionMediaPolicy | null>(null);
  const [webrtcState, setWebrtcState] = React.useState<"idle" | "connecting" | "connected" | "failed" | "closed">("idle");
  const [webrtcActive, setWebrtcActive] = React.useState(false);
  const webrtcVideoRef = React.useRef<HTMLVideoElement>(null);
  const webrtcClientRef = React.useRef<WebRtcClient | null>(null);
  const [webcamOpen, setWebcamOpen] = React.useState(false);
  const [webcamState, setWebcamState] = React.useState<"idle" | "starting" | "active" | "stopped" | "failed">("idle");
  const [webcamError, setWebcamError] = React.useState<string | null>(null);
  const [webcamFps, setWebcamFps] = React.useState(0);
  const [webcamDevice, setWebcamDevice] = React.useState(0);
  const webcamCanvasRef = React.useRef<HTMLCanvasElement>(null);
  const webcamWindowRef = React.useRef({ at: Date.now(), frames: 0 });
  const [audioState, setAudioState] = React.useState<"idle" | "starting" | "active" | "stopped" | "failed">("idle");
  const [audioError, setAudioError] = React.useState<string | null>(null);
  const [audioMuted, setAudioMuted] = React.useState(false);
  const audioPlayerRef = React.useRef<PcmPlayer | null>(null);
  const audioRequestRef = React.useRef(0);
  const [micState, setMicState] = React.useState<"idle" | "starting" | "active" | "stopped" | "failed">("idle");
  const [micError, setMicError] = React.useState<string | null>(null);
  const micCaptureRef = React.useRef<MicCapture | null>(null);
  const micSeqRef = React.useRef(0);
  const micRequestRef = React.useRef(0);
  const [mediaSettingsOpen, setMediaSettingsOpen] = React.useState(false);
  const [audioDevices, setAudioDevices] = React.useState<{ inputs: AudioDeviceInfo[]; outputs: AudioDeviceInfo[] }>({
    inputs: [],
    outputs: [],
  });
  const [audioDevicesError, setAudioDevicesError] = React.useState<string | null>(null);
  const [audioPermissionPending, setAudioPermissionPending] = React.useState(false);
  const [selectedMicId, setSelectedMicId] = React.useState("default");
  const [selectedSpeakerId, setSelectedSpeakerId] = React.useState("default");
  // The cursor moves at up to 30 Hz; keep its position out of React state so
  // frames are not competing with a full page re-render. Only visibility and
  // shape (rare changes) re-render.
  const [cursorVisible, setCursorVisible] = React.useState(false);
  const [cursorShape, setCursorShape] = React.useState<CursorShape>("arrow");
  const cursorElRef = React.useRef<HTMLDivElement | null>(null);
  const cursorPosRef = React.useRef({ x: 0, y: 0 });
  const [remoteWindowState, setRemoteWindowState] = React.useState<RemoteWindowState | null>(null);
  const [firstFrameReady, setFirstFrameReady] = React.useState(false);
  const [desktopApps, setDesktopApps] = React.useState<PortalApplication[]>([]);
  const firstFrameRef = React.useRef(false);
  const firstFrameTimerRef = React.useRef<number | null>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [fit, setFit] = React.useState<{ width: number; height: number } | null>(null);
  const [appMeta, setAppMeta] = React.useState<{ icon: string; category: string } | null>(() => {
    if (!appId) return null;
    try {
      const raw = sessionStorage.getItem(`np.appmeta.${appId}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { icon?: unknown; category?: unknown };
      return {
        icon: typeof parsed.icon === "string" ? parsed.icon : "",
        category: typeof parsed.category === "string" ? parsed.category : "",
      };
    } catch {
      return null;
    }
  });
  const isDesktop = kind === "desktop";

  const send = React.useCallback((message: ClientToServer) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }, []);

  const presentCanvasFrame = React.useCallback((
    source: CanvasImageSource,
    width: number,
    height: number,
    header?: { partial?: boolean; x?: number; y?: number; fullWidth?: number; fullHeight?: number; seq?: number; tiles?: FrameTile[] },
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const partial = header?.partial === true;
    const fullWidth = partial ? (header?.fullWidth ?? 0) : width;
    const fullHeight = partial ? (header?.fullHeight ?? 0) : height;
    if (
      !Number.isInteger(fullWidth) || !Number.isInteger(fullHeight) ||
      fullWidth < 2 || fullHeight < 2 || width < 1 || height < 1
    ) return;
    if (partial) {
      const seq = header?.seq;
      if (
        awaitFullFrameRef.current ||
        dimensionsRef.current.width !== fullWidth ||
        dimensionsRef.current.height !== fullHeight ||
        canvas.width !== fullWidth ||
        canvas.height !== fullHeight ||
        seq !== lastFrameSeqRef.current + 1
      ) {
        awaitFullFrameRef.current = true;
        return;
      }
    } else {
      awaitFullFrameRef.current = false;
      if (dimensionsRef.current.width !== fullWidth || dimensionsRef.current.height !== fullHeight) {
        dimensionsRef.current = { width: fullWidth, height: fullHeight };
        setDimensions({ width: fullWidth, height: fullHeight });
      }
      if (canvas.width !== fullWidth || canvas.height !== fullHeight) {
        canvas.width = fullWidth;
        canvas.height = fullHeight;
      }
    }
    const drawX = partial ? Math.max(0, Math.min(header?.x ?? 0, fullWidth - width)) : 0;
    const drawY = partial ? Math.max(0, Math.min(header?.y ?? 0, fullHeight - height)) : 0;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      if (partial && header?.tiles?.length) {
        for (const tile of header.tiles) {
          const tw = Math.max(1, Math.min(tile.w, fullWidth - tile.x));
          const th = Math.max(1, Math.min(tile.h, fullHeight - tile.y));
          ctx.drawImage(source, tile.ax, tile.ay, tw, th, tile.x, tile.y, tw, th);
        }
      } else {
        ctx.drawImage(source, drawX, drawY, width, height);
      }
      if (LATENCY_DEBUG && latencyMetaRef.current) {
        const meta = latencyMetaRef.current;
        const timing = {
          ...meta,
          displayedAt: Date.now(),
          transportAndDecodeMs: Date.now() - meta.capturedAt,
          receiveToDisplayMs: Date.now() - meta.receivedAt,
        };
        const debugWindow = window as unknown as {
          __npFrameTiming?: unknown;
          __npFrameTimingHistory?: unknown[];
        };
        debugWindow.__npFrameTiming = timing;
        // Benchmark-only history: a single last-frame object cannot produce
        // P50/P95 frame age. Bounded so a long session cannot grow memory.
        const history = (debugWindow.__npFrameTimingHistory ??= []);
        history.push(timing);
        if (history.length > 2000) history.shift();
      }
      if (!partial && !firstFrameRef.current) {
        // Do not reveal a black boot frame. Sample a tiny downscaled probe and
        // wait until the app has painted something visible (bounded by the
        // timer set on the `ready` message).
        try {
          const probe = document.createElement("canvas");
          probe.width = 24;
          probe.height = 14;
          const probeCtx = probe.getContext("2d", { alpha: false });
          if (probeCtx) {
            probeCtx.drawImage(canvas, 0, 0, 24, 14);
            const data = probeCtx.getImageData(0, 0, 24, 14).data;
            let lit = false;
            for (let i = 0; i < data.length; i += 4) {
              if (data[i]! + data[i + 1]! + data[i + 2]! > 30) {
                lit = true;
                break;
              }
            }
            if (lit) {
              firstFrameRef.current = true;
              setFirstFrameReady(true);
              if (firstFrameTimerRef.current !== null) {
                window.clearTimeout(firstFrameTimerRef.current);
                firstFrameTimerRef.current = null;
              }
            }
          }
        } catch {
          /* pixel probing is best-effort; the timeout still reveals the window */
        }
      }
    }
    if (header?.seq !== undefined) lastFrameSeqRef.current = header.seq;
    frameWindowRef.current.frames += 1;
  }, []);

  const fallBackFromH264 = React.useCallback(() => {
    preferH264Ref.current = false;
    h264RendererRef.current?.close();
    h264RendererRef.current = null;
    const preset = QUALITY_PRESETS[localStorage.getItem("np.quality") ?? ""] ?? QUALITY_PRESETS.balanced!;
    send({ type: "quality", quality: { maxFps: preset.maxFps, quality: preset.quality, scale: preset.scale, preferredFormat: "jpeg" } });
  }, [send]);

  const applyFrame = React.useCallback(async (payload: Uint8Array) => {
    const decoded = decodeAgentFrame(payload);
    if (!decoded) {
      const audio = decodeAgentAudio(payload);
      if (!audio) return;
      audioPlayerRef.current?.push(audio.payload, audio.header.sampleRate, audio.header.channels, audio.header.encoding);
      return;
    }
    const { header, image } = decoded;
    if (LATENCY_DEBUG) {
      latencyMetaRef.current = {
        format: header.format,
        seq: header.seq,
        capturedAt: header.capturedAt,
        receivedAt: Date.now(),
      };
    }
    if (header.channel !== "webcam") {
      setCodec((current) => (current === header.format ? current : header.format));
    }
    if (header.channel === "webcam") {
      if (header.format === "h264") return;
      const canvas = webcamCanvasRef.current;
      if (!canvas) return;
      if (canvas.width !== header.width || canvas.height !== header.height) {
        canvas.width = header.width;
        canvas.height = header.height;
      }
      const mime = header.format === "webp" ? "image/webp" : "image/jpeg";
      const bytes = image.byteOffset === 0 && image.byteLength === image.buffer.byteLength ? image.buffer : image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength);
      const bitmap = await createImageBitmap(new Blob([bytes as ArrayBuffer], { type: mime }));
      const ctx = canvas.getContext("2d", { alpha: false });
      if (ctx) ctx.drawImage(bitmap, 0, 0, header.width, header.height);
      bitmap.close();
      webcamWindowRef.current.frames += 1;
      const now = Date.now();
      if (now - webcamWindowRef.current.at >= 1000) {
        setWebcamFps(Math.round((webcamWindowRef.current.frames * 1000) / (now - webcamWindowRef.current.at)));
        webcamWindowRef.current = { at: now, frames: 0 };
      }
      return;
    }
    if (header.format === "h264") {
      if (!h264Supported()) {
        fallBackFromH264();
        return;
      }
      if (!h264RendererRef.current) {
        h264RendererRef.current = createH264Renderer(
          (frame) => {
            presentCanvasFrame(frame, frame.displayWidth || frame.codedWidth, frame.displayHeight || frame.codedHeight);
            frame.close();
          },
          (reason) => {
            if (reason) console.warn("[session] H.264 decoder failed:", reason);
            fallBackFromH264();
          },
        );
      }
      // Bytes count on arrival; frames count when a decoded VideoFrame is
      // actually painted (presentCanvasFrame), not when a packet arrives.
      bytesWindowRef.current.bytes += image.byteLength;
      h264RendererRef.current.decode({
        data: image,
        key: Boolean(header.key),
        seq: header.seq,
        width: header.width,
        height: header.height,
      });
      return;
    }
    const mime = header.format === "webp" ? "image/webp" : "image/jpeg";
    const bytes = image.byteOffset === 0 && image.byteLength === image.buffer.byteLength ? image.buffer : image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength);
    const bitmap = await createImageBitmap(new Blob([bytes as ArrayBuffer], { type: mime }));
    presentCanvasFrame(bitmap, header.width, header.height, header);
    bitmap.close();
    bytesWindowRef.current.bytes += image.byteLength;
  }, [presentCanvasFrame, fallBackFromH264]);

  const drainFrames = React.useCallback(async () => {
    if (decodingRef.current) return;
    decodingRef.current = true;
    try {
      while (pendingFramesRef.current.length > 0) {
        const next = pendingFramesRef.current.shift();
        if (next) await applyFrame(next);
      }
    } finally {
      decodingRef.current = false;
    }
  }, [applyFrame]);

  const handleMessage = React.useCallback(
    (event: MessageEvent) => {
      if (typeof event.data === "string") {
        try {
          const message = JSON.parse(event.data) as ServerToClient;
          if (message.type === "ready") {
            endedRef.current = false;
            sourceSizeRef.current = { width: message.width, height: message.height };
            setTransport(message.transport);
            setMediaPolicy(message.policy ?? null);
            h264RendererRef.current?.close();
            h264RendererRef.current = null;
            // Recording stores JPEG stills, so it keeps the JPEG path. The
            // decoder is proven by the first keyframe, with JPEG fallback.
            preferH264Ref.current = h264Supported() && message.policy?.recording !== true;
            webrtcClientRef.current?.stop();
            webrtcClientRef.current = null;
            setWebrtcActive(false);
            setWebrtcState(message.webrtc?.available ? "connecting" : "idle");
            if (message.webrtc?.available && !preferH264Ref.current && webrtcVideoRef.current && socketRef.current) {
              void startWebRtc({
                socket: socketRef.current,
                availability: message.webrtc,
                video: webrtcVideoRef.current,
                onState: (state) => {
                  setWebrtcState(state);
                  if (state === "connected") {
                    setWebrtcActive(true);
                    setTransport("webrtc");
                  } else if (state === "failed" || state === "closed") {
                    setWebrtcActive(false);
                    setTransport("websocket-frames");
                  }
                },
              }).then((client) => {
                if (client) webrtcClientRef.current = client;
                else setWebrtcState("failed");
              }).catch(() => setWebrtcState("failed"));
            }
            setStatus("connected");
            setError(null);
            setCursorVisible(false);
            setRemoteWindowState(null);
            firstFrameRef.current = false;
            lastFrameSeqRef.current = -1;
            awaitFullFrameRef.current = false;
            setFirstFrameReady(false);
            if (firstFrameTimerRef.current !== null) window.clearTimeout(firstFrameTimerRef.current);
            firstFrameTimerRef.current = window.setTimeout(() => setFirstFrameReady(true), 5000);
            reconnectAttempts.current = 0;
            const preset = QUALITY_PRESETS[quality] ?? QUALITY_PRESETS.balanced!;
            send({
              type: "quality",
              quality: {
                maxFps: preset.maxFps,
                quality: preset.quality,
                scale: preset.scale,
                preferredFormat: preferH264Ref.current ? "h264" : "jpeg",
              },
            });
          } else if (message.type === "status") {
            if (message.status === "ended") {
              endedRef.current = true;
              audioRequestRef.current += 1;
              micRequestRef.current += 1;
              const player = audioPlayerRef.current;
              audioPlayerRef.current = null;
              void player?.close();
              micCaptureRef.current?.stop();
              micCaptureRef.current = null;
              setAudioState("idle");
              setMicState("idle");
              const failure = sessionFailureText(message.reason);
              if (failure) setError(failure);
              setStatus("ended");
              setCursorVisible(false);
            } else if (message.status === "disconnected") setStatus("disconnected");
            else if (message.status === "running") {
              endedRef.current = false;
              setStatus("connected");
            }
          } else if (message.type === "media.state") {
            if (message.channel === "webcam") {
              setWebcamState(message.state);
              if (message.state === "failed") setWebcamError(message.code ?? "WEBCAM_FAILED");
              if (message.state === "active") setWebcamError(null);
            } else {
              if (message.state === "failed" || message.state === "stopped") {
                audioRequestRef.current += 1;
                const player = audioPlayerRef.current;
                audioPlayerRef.current = null;
                void player?.close();
              }
              setAudioState(message.state);
              if (message.state === "failed") setAudioError(message.code ?? "AUDIO_FAILED");
              if (message.state === "active") setAudioError(null);
            }
          } else if (message.type === "mic.state") {
            if (message.state === "failed" || message.state === "stopped") {
              micRequestRef.current += 1;
              micCaptureRef.current?.stop();
              micCaptureRef.current = null;
            }
            setMicState(message.state);
            if (message.state === "failed") setMicError(message.code ?? "MIC_FAILED");
            if (message.state === "active") setMicError(null);
          } else if (message.type === "webrtc.answer") {
            webrtcClientRef.current?.handleAnswer(message.sdp);
          } else if (message.type === "webrtc.ice") {
            webrtcClientRef.current?.handleIce(message.candidate);
          } else if (message.type === "webrtc.state") {
            setWebrtcState(message.state);
            if (message.state === "connected") {
              setWebrtcActive(true);
              setTransport("webrtc");
            } else if (message.state === "failed" || message.state === "closed") {
              setWebrtcActive(false);
              setTransport("websocket-frames");
            }
          } else if (message.type === "metrics") {
            setFps(Math.round(message.fps));
            setBandwidth(message.bandwidthBps);
            setAutoQuality(message.auto === true);
            if (message.captureSource) setCaptureSource(message.captureSource);
            setCodec(message.codec ?? null);
          } else if (message.type === "clipboard") {
            setClipboardText(message.text);
            setClipboardOpen(true);
          } else if (message.type === "cursor") {
            cursorPosRef.current = { x: message.x, y: message.y };
            const el = cursorElRef.current;
            if (el) {
              el.style.left = `${message.x * 100}%`;
              el.style.top = `${message.y * 100}%`;
            }
            setCursorShape((current) => (current === message.shape ? current : message.shape));
            setCursorVisible((current) => (current === message.visible ? current : message.visible));
          } else if (message.type === "windowState") {
            setRemoteWindowState(message.state);
          } else if (message.type === "clipboard.files") {
            setClipboardFiles(message.files);
            setClipboardFilesCanDownload(message.canDownload);
            setClipboardFilesLoading(false);
            setClipboardOpen(true);
          } else if (message.type === "clipboard.files.result") {
            setClipboardFilesLoading(false);
            const waiter = pasteWaiterRef.current;
            if (waiter) {
              pasteWaiterRef.current = null;
              window.clearTimeout(waiter.timer);
              waiter.resolve({ ok: message.ok, count: message.count, error: message.error });
            }
            if (!message.ok) {
              setError(message.error ? `چسباندن فایل در میزبان ناموفق بود: ${message.error}` : "چسباندن فایل در میزبان ناموفق بود");
            }
          } else if (message.type === "display") {
            setMonitors(message.monitors);
            setMonitorId(message.monitorId);
            setMonitorBusy(false);
          } else if (message.type === "shadow.request") {
            setShadowRequests((current) =>
              current.some((request) => request.observerId === message.observerId)
                ? current
                : [...current, {
                    observerId: message.observerId,
                    observerLabel: message.observerLabel,
                    expiresAt: message.expiresAt,
                  }],
            );
          } else if (message.type === "notice") {
            if (message.kind === "observer") {
              setWatcher(message.observing ? message.message : null);
              setStopObserverBusy(false);
              if (!message.observing) {
                setNotice(null);
                setShadowRequests([]);
              }
            } else {
              setNotice(message.message);
              toast({ title: "پیام از مدیر", description: message.message });
            }
          } else if (message.type === "pong") {
            if (pingSentRef.current) setLatency(Math.max(0, Date.now() - pingSentRef.current));
          } else if (message.type === "error") {
            setClipboardFilesLoading(false);
            setError(sessionFailureText(message.message) ?? message.message);
            const waiter = pasteWaiterRef.current;
            if (waiter) {
              pasteWaiterRef.current = null;
              window.clearTimeout(waiter.timer);
              waiter.resolve({ ok: false, error: message.code || message.message });
            }
          }
        } catch {
          /* ignore malformed control messages */
        }
        return;
      }
      if (event.data instanceof ArrayBuffer) {
        const payload = new Uint8Array(event.data);
        const queue = pendingFramesRef.current;
        queue.push(payload);
        // Bound the queue without dropping newer deltas: preserve order and
        // let the present path request a full keyframe after a gap.
        if (queue.length > 64) {
          queue.splice(0, queue.length - 64);
          awaitFullFrameRef.current = true;
        }
        void drainFrames();
      }
    },
    [drainFrames, quality, send, toast],
  );

  const connect = React.useCallback(async () => {
    if (stoppedRef.current) return;
    setStatus((current) => (current === "connected" ? current : reconnectAttempts.current > 0 ? "reconnecting" : "connecting"));
    let token = sessionStorage.getItem(`np.ws.${id}`);
    if (!token) {
      try {
        const result = await post<{ wsToken: string }>(`/portal/sessions/${id}/reconnect`);
        token = result.wsToken;
        sessionStorage.setItem(`np.ws.${id}`, token);
      } catch (err) {
        setStatus("error");
        if (err instanceof ApiError && err.code === "SESSION_NOT_ACTIVE") {
          setError(sessionFailureText("session_not_active"));
        } else {
          setError(err instanceof Error ? err.message : "اتصال به نشست ممکن نشد");
        }
        return;
      }
    }
    const socket = new WebSocket(wsUrl(`/ws/session/${id}`), [`npv1.${token}`]);
    socket.binaryType = "arraybuffer";
    socketRef.current = socket;
    const pingTimer = window.setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) {
        pingSentRef.current = Date.now();
        send({ type: "ping", ts: Date.now() });
      }
    }, 8000);
    socket.onopen = () => {
      setStatus("connected");
      setError(null);
    };
    socket.onmessage = handleMessage;
    socket.onerror = () => {
      setError("خطای ارتباط با دروازه‌ی نشست");
    };
    socket.onclose = (event) => {
      window.clearInterval(pingTimer);
      webrtcClientRef.current?.stop();
      webrtcClientRef.current = null;
      setWebrtcActive(false);
      setWebrtcState("closed");
      if (stoppedRef.current || endedRef.current) return;
      if (event.code === 4008) {
        endedRef.current = true;
        setStatus("ended");
        setError((current) => current ?? sessionFailureText("session_not_active"));
        return;
      }
      const attempts = reconnectAttempts.current + 1;
      reconnectAttempts.current = attempts;
      if (attempts > 6) {
        setStatus("disconnected");
        setError("اتصال نشست پس از چند تلاش برقرار نشد.");
        return;
      }
      setStatus("reconnecting");
      window.setTimeout(() => {
        sessionStorage.removeItem(`np.ws.${id}`);
        void connect();
      }, Math.min(6000, 700 * attempts));
    };
  }, [handleMessage, id, send]);

  React.useEffect(() => {
    stoppedRef.current = false;
    void connect();
    return () => {
      stoppedRef.current = true;
      webrtcClientRef.current?.stop();
      webrtcClientRef.current = null;
      h264RendererRef.current?.close();
      h264RendererRef.current = null;
      socketRef.current?.close(1000, "page_unmounted");
      const waiter = pasteWaiterRef.current;
      if (waiter) {
        window.clearTimeout(waiter.timer);
        waiter.resolve({ ok: false, error: "SESSION_CLOSED" });
        pasteWaiterRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  React.useEffect(() => {
    const stats = window.setInterval(() => {
      const now = Date.now();
      const frameElapsed = (now - frameWindowRef.current.at) / 1000;
      if (frameElapsed >= 1) {
        setFps(Math.round(frameWindowRef.current.frames / frameElapsed));
        frameWindowRef.current = { at: now, frames: 0 };
      }
      const bytesElapsed = (now - bytesWindowRef.current.at) / 1000;
      if (bytesElapsed >= 1) {
        setBandwidth(Math.round(bytesWindowRef.current.bytes / bytesElapsed));
        bytesWindowRef.current = { at: now, bytes: 0 };
      }
    }, 1000);
    return () => window.clearInterval(stats);
  }, []);

  // Size the canvas to the largest box with the remote frame's exact aspect
  // ratio. The DOM canvas box is then identical to the visible remote content,
  // so pointer mapping never has to compensate for letterboxing.
  React.useLayoutEffect(() => {
    const element = surfaceRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      const { width, height } = dimensionsRef.current;
      const next = fitFrame(rect.width, rect.height, width, height);
      if (!next) {
        setFit(null);
        return;
      }
      setFit((previous) =>
        previous && Math.abs(previous.width - next.width) < 0.5 && Math.abs(previous.height - next.height) < 0.5 ? previous : next,
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => observer.disconnect();
  }, [dimensions, isDesktop]);

  // Desktop sessions should not pay to encode 1600x900 when the canvas only
  // shows ~929x523. The client owns the display box and reports the needed
  // pixel budget through the existing quality message. Hysteresis prevents a
  // resize from becoming a per-frame message storm.
  React.useEffect(() => {
    if (!isDesktop) return;
    const timer = window.setTimeout(() => {
      const source = sourceSizeRef.current;
      if (!fit || source.width < 2 || source.height < 2) return;
      const preset = QUALITY_PRESETS[quality] ?? QUALITY_PRESETS.balanced!;
      const dpr = window.devicePixelRatio || 1;
      const needed = Math.min(
        1,
        (fit.width * dpr) / source.width,
        (fit.height * dpr) / source.height,
      );
      const target = ADAPTIVE_SCALE ? Math.min(preset.scale, Math.max(0.35, needed)) : preset.scale;
      if (Math.abs(target - lastScaleSentRef.current) < 0.03) return;
      lastScaleSentRef.current = target;
      send({
        type: "quality",
        quality: {
          maxFps: preset.maxFps,
          quality: preset.quality,
          scale: target,
          preferredFormat: preferH264Ref.current ? "h264" : "jpeg",
        },
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [fit, isDesktop, quality, send]);

  // Published-app icons are administrator-provided URLs. Portal navigation
  // seeds the cache, and this lookup covers a page refresh or a reconnect from
  // "My sessions", where no launch payload is available.
  React.useEffect(() => {
    if (!appId) return;
    let cancelled = false;
    void get<{ application: { icon: string; category: string } }>(`/portal/applications/${encodeURIComponent(appId)}`)
      .then((result) => {
        if (cancelled) return;
        const next = { icon: result.application.icon ?? "", category: result.application.category ?? "" };
        setAppMeta(next);
        try {
          sessionStorage.setItem(`np.appmeta.${appId}`, JSON.stringify(next));
        } catch {
          /* cache is optional */
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [appId]);

  // The Windows 10 desktop shows every assigned app, even though the session
  // itself launches only one. Switching apps tears down the current session
  // first, preserving the single-window/no-multi-window rule.
  React.useEffect(() => {
    let cancelled = false;
    void get<{ applications: PortalApplication[] }>("/portal/applications")
      .then((result) => {
        if (!cancelled) setDesktopApps(result.applications);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(
    () => () => {
      if (firstFrameTimerRef.current !== null) window.clearTimeout(firstFrameTimerRef.current);
    },
    [],
  );

  React.useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === pageRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Keyboard input is captured only while the remote canvas owns focus. A global
  // listener would swallow Tab/Enter/Space and make the surrounding controls
  // unreachable for keyboard and screen-reader users. Escape releases focus.
  const handleCanvasKeyDown = (event: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.currentTarget.blur();
      setKeyboardActive(false);
      return;
    }
    // Only Ctrl belongs to the browser (reload/close/devtools). The Windows key
    // combinations are remote-desktop input and must reach the session.
    const browserShortcut =
      event.key === "F5" ||
      event.key === "F12" ||
      (event.ctrlKey && ["r", "R", "l", "L", "t", "T", "w", "W"].includes(event.key)) ||
      (event.ctrlKey && event.shiftKey && ["i", "I", "j", "J", "c", "C"].includes(event.key));
    if (browserShortcut) return;
    event.preventDefault();
    send({
      type: "input",
      event: {
        kind: "key",
        action: "down",
        code: event.code,
        key: event.key,
        text: event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey ? event.key : undefined,
        modifiers: { ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey },
      },
    });
  };

  const handleCanvasKeyUp = (event: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (event.key === "Escape") return;
    send({
      type: "input",
      event: {
        kind: "key",
        action: "up",
        code: event.code,
        key: event.key,
        modifiers: { ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey },
      },
    });
  };

  const mapPoint = (event: React.PointerEvent | React.MouseEvent): { x: number; y: number } => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return mapPointerToRemote(
      event.clientX,
      event.clientY,
      { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      canvas.width,
      canvas.height,
    );
  };

  const flushPointer = React.useCallback(() => {
    pointerFrame.current = null;
    const point = pendingPointer.current;
    pendingPointer.current = null;
    if (!point) return;
    send({ type: "input", event: { kind: "mouse", action: "move", x: point.x, y: point.y } });
  }, [send]);

  const cancelPendingPointer = React.useCallback(() => {
    pendingPointer.current = null;
    if (pointerFrame.current !== null) {
      window.cancelAnimationFrame(pointerFrame.current);
      pointerFrame.current = null;
    }
  }, []);

  React.useEffect(() => () => cancelPendingPointer(), [cancelPendingPointer]);

  // Coalesce bursts into one input per animation frame, but always forward the
  // latest position. The previous fixed 16 ms trailing throttle dropped the
  // final event of a fast move, leaving the remote pointer at a stale point.
  const onPointerMove = (event: React.PointerEvent) => {
    pendingPointer.current = mapPoint(event);
    if (pointerFrame.current === null) {
      pointerFrame.current = window.requestAnimationFrame(flushPointer);
    }
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    canvasRef.current?.focus({ preventScroll: true });
    cancelPendingPointer();
    const point = mapPoint(event);
    send({ type: "input", event: { kind: "mouse", action: "down", button: event.button, x: point.x, y: point.y } });
  };

  const onPointerUp = (event: React.PointerEvent) => {
    cancelPendingPointer();
    const point = mapPoint(event);
    send({ type: "input", event: { kind: "mouse", action: "up", button: event.button, x: point.x, y: point.y } });
  };

  const onWheel = (event: React.WheelEvent) => {
    event.preventDefault();
    cancelPendingPointer();
    const point = mapPoint(event);
    send({ type: "input", event: { kind: "wheel", x: point.x, y: point.y, deltaX: event.deltaX, deltaY: event.deltaY } });
  };

  const changeQuality = (next: string) => {
    setQuality(next);
    localStorage.setItem("np.quality", next);
    const preset = QUALITY_PRESETS[next] ?? QUALITY_PRESETS.balanced!;
    const source = sourceSizeRef.current;
    let scale = preset.scale;
    if (ADAPTIVE_SCALE && isDesktop && fit && source.width > 0 && source.height > 0) {
      const dpr = window.devicePixelRatio || 1;
      const needed = Math.min(1, (fit.width * dpr) / source.width, (fit.height * dpr) / source.height);
      scale = Math.min(preset.scale, Math.max(0.35, needed));
    }
    lastScaleSentRef.current = scale;
    send({
      type: "quality",
      quality: {
        maxFps: preset.maxFps,
        quality: preset.quality,
        scale,
        preferredFormat: preferH264Ref.current ? "h264" : "jpeg",
      },
    });
  };

  /**
   * Ending a session must feel immediate. The server-side DELETE is sent in
   * the background (keepalive so it can outlive a popup close); the UI never
   * waits for it. A window opened by `window.open` closes itself, because
   * navigating it to the portal would leave an orphaned child window.
   */
  const switchApp = async (targetId: string) => {
    const target = desktopApps.find((entry) => entry.id === targetId);
    if (!target || targetId === (appId || id)) return;
    try {
      stoppedRef.current = true;
      socketRef.current?.close(1000, "switch_app");
      sessionStorage.removeItem(`np.ws.${id}`);
      await del(`/portal/sessions/${id}`, { keepalive: true }).catch(() => undefined);
      const result = await post<{ sessionId: string; wsToken: string }>(`/portal/applications/${targetId}/launch`);
      sessionStorage.setItem(`np.ws.${result.sessionId}`, result.wsToken);
      navigate(
        `/session/${result.sessionId}?title=${encodeURIComponent(target.name)}&kind=${target.kind}&app=${encodeURIComponent(target.id)}`,
      );
    } catch (switchError) {
      stoppedRef.current = false;
      toast({
        title: "اجرای برنامه ناموفق بود",
        description: switchError instanceof Error ? switchError.message : "خطای نامشخص",
        variant: "error",
      });
      navigate("/", { replace: true });
    }
  };

  const sendWindowAction = (action: "minimize" | "maximize" | "restore" | "close") => {
    send({ type: "window", action });
  };

  const endSession = () => {
    stoppedRef.current = true;
    socketRef.current?.close(1000, "user_ended");
    sessionStorage.removeItem(`np.ws.${id}`);
    void del(`/portal/sessions/${id}`, { keepalive: true }).catch(() => undefined);

    let openedAsPopup = false;
    try {
      openedAsPopup = Boolean(window.opener && !window.opener.closed);
    } catch {
      openedAsPopup = false;
    }
    if (openedAsPopup) {
      // If the browser refuses to close a script-opened window, fall back to
      // the portal after a short delay. Do not wait for the DELETE request.
      window.setTimeout(() => navigate("/", { replace: true }), 300);
      window.close();
      return;
    }
    navigate("/", { replace: true });
  };

  const reconnectNow = () => {
    endedRef.current = false;
    reconnectAttempts.current = 0;
    sessionStorage.removeItem(`np.ws.${id}`);
    socketRef.current?.close(1000, "manual_reconnect");
    window.setTimeout(() => void connect(), 250);
  };

  /**
   * Browser fullscreen is only allowed from a user gesture. The session page
   * never requests it automatically; the desktop-mode button is the gesture.
   * Fullscreen targets the whole session shell so the toolbar stays visible.
   */
  const toggleFullscreen = async () => {
    const element = pageRef.current;
    if (!element) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (typeof element.requestFullscreen === "function") {
        await element.requestFullscreen();
      } else {
        toast({ title: t("session.fullscreenUnsupported"), variant: "error" });
      }
    } catch {
      toast({ title: t("session.fullscreenUnsupported"), variant: "error" });
    }
  };

  const refreshDisplays = React.useCallback(async () => {
    if (!isDesktop || !id) return;
    setMonitorBusy(true);
    try {
      const result = await getSessionDisplay(id);
      setMonitors(result.monitors);
      setMonitorId(result.monitorId);
    } catch (cause) {
      toast({
        title: "تازه‌سازی نمایشگرها ناموفق بود",
        description: cause instanceof Error ? cause.message : "خطای نامشخص",
        variant: "error",
      });
    } finally {
      setMonitorBusy(false);
    }
  }, [id, isDesktop, toast]);

  React.useEffect(() => {
    if (!isDesktop || status !== "connected" || !id) return;
    let cancelled = false;
    void getSessionDisplay(id)
      .then((result) => {
        if (cancelled) return;
        setMonitors(result.monitors);
        setMonitorId(result.monitorId);
        setMonitorBusy(false);
      })
      .catch(() => {
        if (!cancelled) setMonitors([]);
      });
    return () => {
      cancelled = true;
    };
  }, [id, isDesktop, status]);

  const changeMonitor = (value: string) => {
    const next = Number(value);
    if (!Number.isInteger(next) || next < 0 || next === monitorId) return;
    if (status !== "connected") {
      toast({ title: "برای تغییر نمایشگر، نشست باید متصل باشد", variant: "error" });
      return;
    }
    setMonitorBusy(true);
    send({ type: "display.set", monitorId: next });
    window.setTimeout(() => setMonitorBusy(false), 10_000);
  };

  const readClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        toast({ title: "کلیپ‌بورد خالی است", variant: "default" });
        return;
      }
      send({ type: "clipboard.set", text: text.slice(0, 256 * 1024) });
      toast({ title: "متن به نشست ارسال شد", variant: "success" });
    } catch {
      toast({ title: "مرورگر اجازه‌ی خواندن کلیپ‌بورد نداد", variant: "error" });
    }
  };

  const readClipboardFiles = () => {
    if (status !== "connected") {
      toast({ title: "برای خواندن کلیپ‌بورد، نشست باید متصل باشد", variant: "error" });
      return;
    }
    setClipboardFiles([]);
    setClipboardFilesLoading(true);
    send({ type: "clipboard.files.read" });
    window.setTimeout(() => setClipboardFilesLoading(false), 15_000);
  };

  const pasteFilesToSession = (transferIds: string[]): Promise<{ ok: boolean; count?: number; error?: string }> =>
    new Promise((resolve) => {
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        resolve({ ok: false, error: "SESSION_DISCONNECTED" });
        return;
      }
      const previous = pasteWaiterRef.current;
      if (previous) {
        window.clearTimeout(previous.timer);
        previous.resolve({ ok: false, error: "CLIPBOARD_BUSY" });
      }
      const timer = window.setTimeout(() => {
        if (pasteWaiterRef.current?.timer === timer) pasteWaiterRef.current = null;
        resolve({ ok: false, error: "CLIPBOARD_TIMEOUT" });
      }, 15_000);
      pasteWaiterRef.current = { resolve, timer };
      send({ type: "clipboard.files.paste", transferIds });
    });

  const uploadAndPasteFiles = async (input: File[]) => {
    if (pasteInFlightRef.current) return;
    const files = input.slice(0, 10);
    if (files.length === 0) return;
    if (input.length > files.length) {
      toast({ title: `حداکثر ${files.length} فایل در هر چسباندن پذیرفته می‌شود`, variant: "error" });
    }
    if (!id || status !== "connected") {
      toast({ title: "برای چسباندن فایل، نشست باید متصل باشد", variant: "error" });
      return;
    }
    pasteInFlightRef.current = true;
    setFilePasteBusy("در حال بررسی سیاست انتقال فایل…");
    try {
      const sessionFiles = await getSessionFiles(id);
      if (sessionFiles.accessRevoked) throw new Error("دسترسی شما به این برنامه لغو شده است");
      if (sessionFiles.session.status !== "running" || !sessionFiles.session.hostOnline) {
        throw new Error("نشست یا میزبان برای انتقال فایل آماده نیست");
      }
      const mode = sessionFiles.policy.fileTransfer;
      if (mode !== "upload" && mode !== "both") throw new Error("ارسال فایل برای این برنامه مجاز نیست");
      if (files.length > CLIPBOARD_FILES_MAX) throw new Error("تعداد فایل‌ها بیش از حد مجاز است");
      const maxBytes = sessionFiles.limits.maxFileSizeMb * 1024 * 1024;
      for (const file of files) {
        if (maxBytes > 0 && file.size > maxBytes) {
          throw new Error(`حجم «${file.name}» بیش از ${sessionFiles.limits.maxFileSizeMb} مگابایت است`);
        }
        if (!isAllowedFileExtension(file.name, sessionFiles.policy.allowedExtensions)) {
          throw new Error(`پسوند «${file.name}» برای انتقال مجاز نیست`);
        }
      }

      const transferIds: string[] = [];
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]!;
        setFilePasteBusy(`ارسال ${index + 1} از ${files.length}: ${file.name}`);
        const uploaded = await uploadSessionFile(id, file, false);
        transferIds.push(uploaded.transfer.id);
      }

      setFilePasteBusy("در انتظار نوشتن فایل‌ها در میزبان…");
      const deadline = Date.now() + 90_000;
      for (;;) {
        const current = await getSessionFiles(id);
        const byId = new Map(current.transfers.map((transfer) => [transfer.id, transfer]));
        const failed = transferIds.map((transferId) => byId.get(transferId)).find((transfer) => transfer?.status === "failed");
        if (failed) throw new Error(`انتقال «${failed.filename}» ناموفق بود: ${failed.error ?? "خطای میزبان"}`);
        if (transferIds.every((transferId) => byId.get(transferId)?.status === "completed")) break;
        if (Date.now() > deadline) throw new Error("انتقال فایل‌ها به میزبان بیش از حد طول کشید");
        await new Promise((resolve) => window.setTimeout(resolve, 700));
      }

      setFilePasteBusy("در حال قرار دادن فایل‌ها در کلیپ‌بورد میزبان…");
      const result = await pasteFilesToSession(transferIds);
      if (!result.ok) throw new Error(result.error ?? "میزبان کلیپ‌بورد را نپذیرفت");
      toast({
        title: `${result.count ?? transferIds.length} فایل در کلیپ‌بورد نشست قرار گرفت`,
        description: "اکنون در Explorer یا برنامه‌ی میزبان Ctrl+V بزنید.",
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "چسباندن فایل ناموفق بود",
        description: error instanceof ApiError || error instanceof Error ? error.message : "خطای نامشخص",
        variant: "error",
      });
    } finally {
      pasteInFlightRef.current = false;
      setFilePasteBusy(null);
    }
  };

  pasteFilesRef.current = uploadAndPasteFiles;

  // A non-editable canvas does not reliably receive Ctrl+V in every browser, so
  // listen at the window level and ignore editable controls (dialogs, notes).
  React.useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest("input, textarea, [contenteditable='true']")) return;
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      void pasteFilesRef.current(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
    if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragActive(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLElement>) => {
    const related = event.relatedTarget;
    if (related instanceof Node && event.currentTarget.contains(related)) return;
    setDragActive(false);
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragActive(false);
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length > 0) void uploadAndPasteFiles(files);
  };

  /**
   * The remote agent resizes the window it launched, in physical pixels. The
   * desktop shell measures its client area in CSS pixels, so scale by the
   * device pixel ratio to keep text crisp on HiDPI screens. Waiting for the
   * actual frame dimensions is handled by the shell (it may have to fit itself
   * to a fixed-size dialog that refuses the resize).
   */
  const requestRemoteResize = (width: number, height: number) => {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    send({ type: "resize", width, height });
  };

  const qualityOptions = Object.entries(QUALITY_PRESETS).map(([value, preset]) => ({ value, label: preset.label }));
  const statusTone = status === "connected" ? "ok" : status === "reconnecting" ? "warn" : "danger";
  const captureScale = (QUALITY_PRESETS[quality] ?? QUALITY_PRESETS.balanced!).scale;

  const keyboardPanel = (
    <>
      <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
        <span>ورودی متنی برای صفحه‌های لمسی و صفحه‌کلید مجازی</span>
        <button
          type="button"
          onClick={() => {
            setKeyboardOpen(false);
            requestAnimationFrame(() => document.getElementById("session-keyboard-toggle")?.focus());
          }}
          className="min-h-8 px-2 underline"
        >
          بستن
        </button>
      </div>
      <textarea
        id="session-keyboard-input"
        autoFocus
        aria-label="ورودی متنی ریموت"
        className="h-16 w-full resize-none rounded-control border-line border-border bg-background p-2 text-sm"
        dir="auto"
        placeholder="متن را اینجا تایپ کنید و Enter بزنید؛ مستقیم به نشست ارسال می‌شود."
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") {
            event.preventDefault();
            send({ type: "input", event: { kind: "key", action: "down", code: "Enter", key: "Enter" } });
            send({ type: "input", event: { kind: "key", action: "up", code: "Enter", key: "Enter" } });
          }
        }}
        onInput={(event) => {
          const text = (event.target as HTMLTextAreaElement).value;
          if (text) {
            send({ type: "input", event: { kind: "key", action: "down", code: "Unidentified", key: text, text } });
            (event.target as HTMLTextAreaElement).value = "";
          }
        }}
      />
    </>
  );

  const requestClipboardDownload = async (file: ClipboardFileInfo) => {
    setClipboardDownloadPath(file.path);
    try {
      await requestSessionDownload(id, file.path);
      toast({ title: "درخواست دریافت ثبت شد", description: file.name, variant: "success" });
      setClipboardOpen(false);
      setFilesOpen(true);
    } catch (error) {
      toast({
        title: "درخواست دریافت ناموفق بود",
        description: error instanceof ApiError || error instanceof Error ? error.message : "خطای نامشخص",
        variant: "error",
      });
    } finally {
      setClipboardDownloadPath(null);
    }
  };

  const refreshAudioDevices = React.useCallback(async () => {
    try {
      const inventory = await listAudioDevices();
      setAudioDevices(inventory);
      setAudioDevicesError(null);
    } catch (cause) {
      setAudioDevicesError(audioDeviceErrorMessage(cause));
    }
  }, []);

  const requestAudioPermission = React.useCallback(async () => {
    setAudioPermissionPending(true);
    setAudioDevicesError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw Object.assign(new Error("Microphone requires HTTPS"), { name: "SecureContextError" });
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      await refreshAudioDevices();
    } catch (cause) {
      setAudioDevicesError(audioDeviceErrorMessage(cause));
    } finally {
      setAudioPermissionPending(false);
    }
  }, [refreshAudioDevices]);

  React.useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.addEventListener) return;
    const onChange = () => { void refreshAudioDevices(); };
    media.addEventListener("devicechange", onChange);
    return () => media.removeEventListener("devicechange", onChange);
  }, [refreshAudioDevices]);

  const stopMic = React.useCallback(() => {
    micRequestRef.current += 1;
    micCaptureRef.current?.stop();
    micCaptureRef.current = null;
    send({ type: "mic.stop" });
    setMicState("idle");
  }, [send]);

  const startMic = React.useCallback(async (deviceId: string) => {
    if (!mediaPolicy?.microphone) return;
    const requestId = ++micRequestRef.current;
    const hadCapture = micCaptureRef.current !== null;
    micCaptureRef.current?.stop();
    micCaptureRef.current = null;
    if (hadCapture) send({ type: "mic.stop" });
    try {
      const capture = await startMicCapture((pcm) => {
        send({
          type: "mic.chunk",
          seq: micSeqRef.current++,
          sampleRate: 48_000,
          channels: 1,
          data: toBase64(pcm),
        });
      }, {
        deviceId,
        onEnded: () => {
          if (requestId !== micRequestRef.current) return;
          micCaptureRef.current = null;
          setMicState("failed");
          setMicError("MIC_DEVICE_LOST");
          send({ type: "mic.stop" });
        },
      });
      if (requestId !== micRequestRef.current) {
        capture.stop();
        return;
      }
      micCaptureRef.current = capture;
      setMicError(null);
      setMicState("starting");
      send({ type: "mic.start" });
    } catch (cause) {
      if (requestId !== micRequestRef.current) return;
      setMicState("failed");
      setMicError(audioDeviceErrorMessage(cause));
    }
  }, [mediaPolicy?.microphone, send]);

  const stopAudio = React.useCallback(async () => {
    audioRequestRef.current += 1;
    const player = audioPlayerRef.current;
    audioPlayerRef.current = null;
    await player?.close();
    setAudioState("idle");
    setAudioMuted(false);
  }, []);

  const toggleAudio = React.useCallback(async () => {
    if (audioState === "starting" || audioState === "active") {
      send({ type: "media.stop", channel: "audio" });
      await stopAudio();
      return;
    }
    if (!mediaPolicy?.audio) return;
    const requestId = ++audioRequestRef.current;
    let player: PcmPlayer | null = null;
    try {
      player = await PcmPlayer.create();
      if (requestId !== audioRequestRef.current) {
        await player.close();
        return;
      }
      const outputSelected = await player.setSinkId(selectedSpeakerId);
      if (requestId !== audioRequestRef.current) {
        await player.close();
        return;
      }
      audioPlayerRef.current = player;
      setAudioError(null);
      setAudioState("starting");
      send({ type: "media.start", channel: "audio" });
      if (!outputSelected) {
        toast({
          title: "انتخاب خروجی صدا پشتیبانی نمی‌شود",
          description: "صدا از خروجی پیش‌فرض سیستم پخش می‌شود.",
          variant: "error",
        });
      }
    } catch (cause) {
      await player?.close();
      if (requestId !== audioRequestRef.current) return;
      setAudioState("failed");
      setAudioError(cause instanceof Error ? cause.message : "AUDIO_PLAYER_FAILED");
    }
  }, [audioState, mediaPolicy?.audio, selectedSpeakerId, send, stopAudio, toast]);

  const toggleMic = React.useCallback(async () => {
    if (micState === "starting" || micState === "active") {
      stopMic();
      return;
    }
    await startMic(selectedMicId);
  }, [micState, selectedMicId, startMic, stopMic]);

  const changeSpeaker = React.useCallback(async (deviceId: string) => {
    const previous = selectedSpeakerId;
    setSelectedSpeakerId(deviceId);
    const player = audioPlayerRef.current;
    if (!player || (audioState !== "starting" && audioState !== "active")) return;
    const applied = await player.setSinkId(deviceId);
    if (!applied) {
      setSelectedSpeakerId(previous);
      toast({
        title: "تغییر خروجی صدا ناموفق بود",
        description: "این مرورگر از انتخاب خروجی صدا پشتیبانی نمی‌کند.",
        variant: "error",
      });
    }
  }, [audioState, selectedSpeakerId, toast]);

  const changeMic = React.useCallback((deviceId: string) => {
    setSelectedMicId(deviceId);
    if (micState === "starting" || micState === "active") void startMic(deviceId);
  }, [micState, startMic]);

  React.useEffect(() => {
    if (audioDevices.inputs.length === 0 || selectedMicId === "default") return;
    if (audioDevices.inputs.some((device) => device.deviceId === selectedMicId)) return;
    setSelectedMicId("default");
    if (micState === "starting" || micState === "active") {
      micRequestRef.current += 1;
      micCaptureRef.current?.stop();
      micCaptureRef.current = null;
      send({ type: "mic.stop" });
      setMicState("failed");
      setMicError("MIC_DEVICE_LOST");
    }
  }, [audioDevices.inputs, micState, selectedMicId, send]);

  React.useEffect(() => {
    if (audioDevices.outputs.length === 0 || selectedSpeakerId === "default") return;
    if (audioDevices.outputs.some((device) => device.deviceId === selectedSpeakerId)) return;
    setSelectedSpeakerId("default");
    if (audioState === "starting" || audioState === "active") {
      void audioPlayerRef.current?.setSinkId("default");
      setAudioError("AUDIO_DEVICE_LOST");
    }
  }, [audioDevices.outputs, audioState, selectedSpeakerId]);

  React.useEffect(() => {
    if (!webcamOpen) return;
    if (!mediaPolicy?.webcam) {
      setWebcamOpen(false);
      return;
    }
    setWebcamError(null);
    setWebcamState("starting");
    send({ type: "media.start", channel: "webcam", maxFps: 5, device: webcamDevice });
    return () => {
      send({ type: "media.stop", channel: "webcam" });
    };
  }, [mediaPolicy?.webcam, send, webcamDevice, webcamOpen]);

  React.useEffect(() => {
    return () => {
      audioRequestRef.current += 1;
      micRequestRef.current += 1;
      micCaptureRef.current?.stop();
      micCaptureRef.current = null;
      const player = audioPlayerRef.current;
      audioPlayerRef.current = null;
      void player?.close();
    };
  }, []);

  const printCurrentView = React.useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || !mediaPolicy?.printing) return;
    setPrintBusy(true);
    setPrintError(null);
    setPrintReadyUrl(null);
    try {
      const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
      const imageBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
      const job = await requestSessionPrint(id, imageBase64, title);
      let completed = false;
      for (let attempt = 0; attempt < 40 && !completed; attempt++) {
        await new Promise((resolve) => window.setTimeout(resolve, 750));
        const result = await getSessionPrints(id);
        const found = result.jobs.find((entry) => entry.id === job.printJobId);
        if (found?.status === "completed" && found.transferId) {
          const url = sessionPrintContentPath(id, found.transferId);
          setPrintReadyUrl(url);
          window.open(url, "_blank", "noopener");
          completed = true;
        } else if (found?.status === "failed" || found?.status === "cancelled") {
          throw new Error(found.status);
        }
      }
      if (!completed) throw new Error("PRINT_TIMEOUT");
    } catch (cause) {
      setPrintError(cause instanceof Error ? cause.message : "PRINT_FAILED");
    } finally {
      setPrintBusy(false);
    }
  }, [id, mediaPolicy?.printing, title]);

  const micOptions = React.useMemo(() => {
    const options = audioDevices.inputs.map((device) => ({ value: device.deviceId, label: device.label }));
    if (!options.some((option) => option.value === "default")) {
      options.unshift({ value: "default", label: "پیش‌فرض سیستم" });
    }
    return options;
  }, [audioDevices.inputs]);

  const speakerOptions = React.useMemo(() => {
    const options = audioDevices.outputs.map((device) => ({ value: device.deviceId, label: device.label }));
    if (!options.some((option) => option.value === "default")) {
      options.unshift({ value: "default", label: "پیش‌فرض سیستم" });
    }
    return options;
  }, [audioDevices.outputs]);

  const answerShadowRequest = React.useCallback((observerId: string, approve: boolean) => {
    send({ type: "shadow.consent", observerId, approve });
    setShadowRequests((current) => current.filter((request) => request.observerId !== observerId));
  }, [send]);

  const shadowConsentBanner = shadowRequests[0] ? (
    <div
      role="alertdialog"
      aria-labelledby="shadow-consent-title"
      aria-describedby="shadow-consent-description"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/50 bg-warning/15 px-3 py-2 text-xs text-warning"
    >
      <div className="min-w-0">
        <p id="shadow-consent-title" className="font-semibold">درخواست مشاهدهٔ نشست</p>
        <p id="shadow-consent-description" className="mt-0.5 leading-5">
          {shadowRequests[0].observerLabel || "یک مدیر"} می‌خواهد این نشست را فقط‌خواندنی مشاهده کند. تا تأیید شما هیچ تصویری دریافت نمی‌شود.
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button size="sm" onClick={() => answerShadowRequest(shadowRequests[0]!.observerId, true)}>
          اجازه
        </Button>
        <Button size="sm" variant="destructive" onClick={() => answerShadowRequest(shadowRequests[0]!.observerId, false)}>
          رد
        </Button>
      </div>
    </div>
  ) : null;

  const remoteSurface = (
    <div
      ref={surfaceRef}
      className="relative flex h-full w-full items-center justify-center overflow-hidden"
      data-testid="remote-surface"
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onWheel={onWheel}
      onContextMenu={(event) => event.preventDefault()}
    >      <div
        className="relative max-h-full max-w-full"
        style={fit ? { width: `${fit.width}px`, height: `${fit.height}px` } : { width: "100%", height: "100%" }}
      >
        <video
          ref={webrtcVideoRef}
          muted
          playsInline
          autoPlay
          data-testid="webrtc-video"
          className={`pointer-events-none absolute inset-0 z-10 h-full w-full object-contain transition-opacity ${webrtcActive ? "opacity-100" : "opacity-0"}`}
        />
        <canvas
          ref={canvasRef}
          data-testid="remote-canvas"
          className={`remote-canvas h-full w-full focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand${
            status === "connected" && remoteWindowState !== "minimized" ? " remote-canvas--connected" : ""
          }${webrtcActive ? " opacity-0" : ""}`}
          tabIndex={0}
          aria-label="سطح دسکتاپ یا برنامه‌ی ریموت"
          aria-describedby="remote-canvas-help"
          aria-keyshortcuts="Escape"
          onKeyDown={handleCanvasKeyDown}
          onKeyUp={handleCanvasKeyUp}
          onFocus={() => setKeyboardActive(true)}
          onBlur={() => setKeyboardActive(false)}
        />
        {status === "connected" && cursorVisible && (
          <div
            ref={(el) => {
              cursorElRef.current = el;
              if (el) {
                el.style.left = `${cursorPosRef.current.x * 100}%`;
                el.style.top = `${cursorPosRef.current.y * 100}%`;
              }
            }}
            aria-hidden="true"
            data-testid="remote-cursor"
            className="pointer-events-none absolute z-20"
            style={{
              transform: cursorShape === "arrow" ? "translate(-5px, -2px)" : "translate(-50%, -50%)",
            }}
          >
            <RemoteCursorGlyph shape={cursorShape} />
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div ref={pageRef} className="flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-[oklch(0.1_0.02_268)] text-foreground" dir={locale === "fa" ? "rtl" : "ltr"}>
      {isDesktop && (
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card/80 px-3 py-2 backdrop-blur">
          <Button variant="ghost" size="sm" onClick={() => navigate("/")} aria-label={t("session.backToPortal")}>
            <ArrowLeft className="size-4 rtl:rotate-180" />
            {t("session.backToPortal")}
          </Button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-semibold">{title}</h1>
              <Badge variant="warning">{t("session.desktop")}</Badge>
            </div>
            <p className="terminal-label">
              windows-desktop · {transport} · {dimensions.width ? `${dimensions.width}×${dimensions.height}` : "—"}
            </p>
          </div>
          <Badge
            variant={status === "connected" ? "success" : status === "reconnecting" ? "warning" : "destructive"}
            className="gap-1"
            role="status"
            aria-live="polite"
          >
            <Signal className="size-3" /> {statusLabel(status, locale)}
          </Badge>
          <div className="hidden items-center gap-3 text-[11px] text-muted-foreground sm:flex">
            <span className="mono">{fps} FPS</span>
            {codec && (
              <span className="mono" title={locale === "fa" ? "کدک جریان تصویر" : "Video stream codec"}>
                {codec === "h264" ? "H.264" : codec.toUpperCase()}
              </span>
            )}
            {autoQuality && (
              <span className="mono" title={locale === "fa" ? "کیفیت خودکار تطبیقی" : "Adaptive quality"}>
                {locale === "fa" ? "خودکار" : "auto"}
              </span>
            )}
            <span className="mono">{latency === null ? "—" : `${latency} ms`}</span>
            <span className="mono">{formatBytes(bandwidth)}/s</span>
          </div>
          {captureSource && (
            <Badge variant="outline" className="text-[10px]">
              {captureSourceLabel(captureSource, locale)}
            </Badge>
          )}
          {monitors.length > 1 && (
            <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <MonitorSmartphone className="size-3.5" aria-hidden="true" />
              <span className="hidden md:inline">نمایشگر</span>
              <Select
                aria-label="نمایشگر نشست دسکتاپ"
                value={monitorId === null ? "" : String(monitorId)}
                onChange={(event) => changeMonitor(event.target.value)}
                disabled={monitorBusy || status !== "connected"}
                options={monitors.map((monitor, index) => ({
                  value: String(monitor.id),
                  label: `نمایشگر ${index + 1}${monitor.primary ? " (اصلی)" : ""} · ${monitor.width}×${monitor.height}`,
                }))}
                className="h-7 w-40 text-xs"
              />
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                onClick={() => void refreshDisplays()}
                aria-label="تازه‌سازی نمایشگرها"
                disabled={monitorBusy || status !== "connected"}
              >
                <RefreshCw className="size-3.5" />
              </Button>
            </label>
          )}
          <Separator orientation="vertical" className="hidden h-5 sm:block" />
          <Button variant="ghost" size="icon" onClick={reconnectNow} aria-label="اتصال دوباره">
            <RefreshCw className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setClipboardOpen(true)} aria-label="کلیپ‌بورد">
            <Clipboard className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setFilesOpen(true)} aria-label="انتقال فایل">
            <Files className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setPrintOpen(true)}
            aria-label="چاپ نمای نشست"
            title={mediaPolicy?.printing ? "چاپ نمای نشست به PDF" : "چاپ برای این برنامه مجاز نیست"}
            disabled={!mediaPolicy?.printing}
          >
            <Printer className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setWebcamOpen(true)}
            aria-label="دوربین میزبان"
            title={mediaPolicy?.webcam ? "دوربین میزبان" : "دوربین میزبان برای این برنامه مجاز نیست"}
            disabled={!mediaPolicy?.webcam}
          >
            <Camera className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void toggleAudio()}
            aria-label={audioState === "active" || audioState === "starting" ? "قطع صدای میزبان" : "شنیدن صدای میزبان"}
            title={mediaPolicy?.audio ? "صدای میزبان" : "صدای میزبان برای این برنامه مجاز نیست"}
            disabled={!mediaPolicy?.audio}
            data-testid="session-audio"
            data-state={audioState}
          >
            {audioState === "active" || audioState === "starting" ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void toggleMic()}
            aria-label={micState === "active" || micState === "starting" ? "قطع میکروفون" : "ارسال میکروفون"}
            title={mediaPolicy?.microphone ? "میکروفون (پایش میزبان)" : "میکروفون برای این برنامه مجاز نیست"}
            disabled={!mediaPolicy?.microphone}
            data-testid="session-mic"
            data-state={micState}
          >
            {micState === "active" || micState === "starting" ? <Mic className="size-4" /> : <MicOff className="size-4" />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMediaSettingsOpen(true)}
            aria-label="تنظیمات دستگاه‌های صوتی"
            title="انتخاب میکروفون و خروجی صدا"
            disabled={!mediaPolicy?.audio && !mediaPolicy?.microphone}
          >
            <Settings2 className="size-4" />
          </Button>
          {isDesktop && (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const modifiers = { ctrl: false, alt: false, shift: false, meta: false };
                  send({ type: "input", event: { kind: "key", action: "down", code: "MetaLeft", key: "Meta", modifiers } });
                  send({ type: "input", event: { kind: "key", action: "up", code: "MetaLeft", key: "Meta", modifiers } });
                  requestAnimationFrame(() => canvasRef.current?.focus());
                }}
                data-testid="session-win-key"
                aria-label="کلید ویندوز روی نشست"
                title="کلید ویندوز (Start) روی نشست"
              >
                Win
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const base = { ctrl: false, alt: false, shift: false, meta: false };
                  send({ type: "input", event: { kind: "key", action: "down", code: "AltLeft", key: "Alt", modifiers: base } });
                  send({ type: "input", event: { kind: "key", action: "down", code: "Tab", key: "Tab", modifiers: { ...base, alt: true } } });
                  send({ type: "input", event: { kind: "key", action: "up", code: "Tab", key: "Tab", modifiers: { ...base, alt: true } } });
                  send({ type: "input", event: { kind: "key", action: "up", code: "AltLeft", key: "Alt", modifiers: base } });
                  requestAnimationFrame(() => canvasRef.current?.focus());
                }}
                data-testid="session-alt-tab"
                aria-label="تعویض پنجره (Alt+Tab) روی نشست"
                title="تعویض پنجره روی نشست (Alt+Tab)"
              >
                Alt+Tab
              </Button>
            </>
          )}
          <Button
            id="session-keyboard-toggle"
            variant="ghost"
            size="icon"
            onClick={() => {
              if (keyboardOpen) {
                setKeyboardOpen(false);
                requestAnimationFrame(() => document.getElementById("session-keyboard-toggle")?.focus());
              } else {
                setKeyboardOpen(true);
              }
            }}
            aria-label="صفحه‌کلید"
            aria-expanded={keyboardOpen}
          >
            <Keyboard className="size-4" aria-hidden="true" />
          </Button>
          <Button
            variant={isFullscreen ? "outline" : "default"}
            size="sm"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? t("session.exitFullscreen") : t("session.fullscreen")}
            aria-pressed={isFullscreen}
            title={isFullscreen ? t("session.exitFullscreen") : t("session.fullscreen")}
          >
            {isFullscreen ? <Minimize2 className="size-4" aria-hidden="true" /> : <Expand className="size-4" aria-hidden="true" />}
            <span>{isFullscreen ? t("session.exitFullscreen") : t("session.fullscreen")}</span>
          </Button>
          <Button variant="destructive" size="sm" onClick={() => void endSession()}>
            <Power className="size-4" /> پایان
          </Button>
        </header>
      )}
      {(audioError || micError) && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {audioError && <span>صدا: {audioError}</span>}
          {micError && <span>میکروفون: {micError}</span>}
        </div>
      )}

      {isDesktop ? (
        <>
          {status === "reconnecting" && (
            <div className="flex items-center justify-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-1.5 text-xs text-warning">
              <Loader2 className="size-3.5 animate-spin" /> تلاش برای اتصال دوباره به میزبان…
            </div>
          )}
          {keyboardActive && (
            <div role="status" className="flex items-center justify-center gap-2 border-b border-primary/30 bg-primary/10 px-3 py-1.5 text-xs text-primary">
              <Keyboard className="size-3.5" aria-hidden="true" /> کیبورد به نشست متصل است؛ برای بازگشت به کنترل‌های صفحه <kbd className="rounded border border-primary/40 px-1">Esc</kbd> بزنید.
            </div>
          )}
          {error && status !== "connected" && (
            <div role="alert" className="flex items-center justify-center gap-2 border-b border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
              <WifiOff className="size-3.5" /> {error}
            </div>
          )}
          {shadowConsentBanner}
          {watcher && (
            <div role="status" className="flex items-center justify-between gap-2 border-b border-warning/40 bg-warning/10 px-3 py-1.5 text-xs text-warning">
              <span>{watcher}</span>
              <Button
                variant="outline"
                size="sm"
                disabled={stopObserverBusy}
                onClick={() => {
                  setStopObserverBusy(true);
                  send({ type: "shadow.stop" });
                }}
              >
                پایان مشاهده
              </Button>
            </div>
          )}
          {notice && (
            <div role="status" className="flex items-center justify-between gap-2 border-b border-primary/30 bg-primary/10 px-3 py-1 text-xs text-primary">
              <span>{notice}</span>
              <button type="button" className="min-h-8 px-2 underline" onClick={() => setNotice(null)}>
                بستن
              </button>
            </div>
          )}

          <main
            ref={wrapRef}
            aria-label="نشست ریموت"
            className="remote-canvas-wrap relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <p id="remote-canvas-help" className="sr-only">
              برای کنترل صفحه‌کلید ریموت، روی این ناحیه کلیک کنید یا با Tab به آن بروید. برای آزادی کیبورد و بازگشت به کنترل‌های صفحه، Escape بزنید.
            </p>
            {remoteSurface}
            {dragActive && (
              <div className="pointer-events-none absolute inset-3 z-10 grid place-items-center rounded-control border-2 border-dashed border-primary/70 bg-background/80 p-6 text-center backdrop-blur-sm">
                <div>
                  <Files className="mx-auto size-8 text-primary" />
                  <p className="mt-2 text-sm font-semibold">فایل‌ها را برای چسباندن در کلیپ‌بورد نشست رها کنید</p>
                  <p className="mt-1 text-xs text-muted-foreground">فایل‌ها ابتدا با سیاست انتقال بررسی و سپس در پوشه‌ی نشست قرار می‌گیرند.</p>
                </div>
              </div>
            )}
            {filePasteBusy && (
              <div
                role="status"
                aria-live="polite"
                className="absolute bottom-3 start-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-control border-line border-border bg-card/95 px-3 py-2 text-xs shadow-lg"
              >
                <Loader2 className="size-3.5 animate-spin" /> {filePasteBusy}
              </div>
            )}
            {status !== "connected" && status !== "reconnecting" && (
              <div className="absolute inset-0 grid place-items-center bg-background/85 p-6 text-center backdrop-blur-sm">
                <div className="max-w-md">
                  <MonitorSmartphone className="mx-auto size-10 text-muted-foreground" />
                  <h2 className="mt-3 text-lg font-semibold">
                    {status === "ended" ? "نشست پایان یافت" : status === "disconnected" ? "اتصال نشست قطع شد" : "اتصال برقرار نشد"}
                  </h2>
                  <p className="mt-1 text-sm leading-7 text-muted-foreground">{error ?? "ممکن است میزبان آفلاین شده باشد یا دسترسی شما تغییر کرده باشد."}</p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    {status === "ended" ? (
                      <Button onClick={() => navigate("/")}>
                        <RefreshCw /> اجرای دوباره از پرتال
                      </Button>
                    ) : (
                      <>
                        <Button variant="outline" onClick={reconnectNow}>
                          <RefreshCw /> تلاش دوباره
                        </Button>
                        <Button onClick={() => navigate("/")}>بازگشت به پرتال</Button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </main>

          {keyboardOpen && <div className="border-t border-border bg-card/95 p-2">{keyboardPanel}</div>}
        </>
      ) : (
        <main
          ref={wrapRef}
          aria-label="نشست ریموت"
          className="relative min-h-0 flex-1 overflow-hidden"
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <p id="remote-canvas-help" className="sr-only">
            برای کنترل صفحه‌کلید ریموت، روی ناحیه‌ی برنامه کلیک کنید یا با Tab به آن بروید. برای آزادسازی کیبورد و بازگشت به کنترل‌های نشست، Escape بزنید.
          </p>
          <RemoteAppDesktop
            appId={appId || id}
            appName={title}
            appIcon={appMeta?.icon}
            appCategory={appMeta?.category}
            connected={status === "connected"}
            statusLabel={statusLabel(status, locale)}
            statusTone={statusTone}
            metrics={{ fps, latency, bandwidth, codec }}
            quality={quality}
            qualityOptions={qualityOptions}
            onQualityChange={changeQuality}
            isFullscreen={isFullscreen}
            onToggleFullscreen={() => void toggleFullscreen()}
            onBackToPortal={() => navigate("/")}
            onOpenClipboard={() => setClipboardOpen(true)}
            onOpenFiles={() => setFilesOpen(true)}
            keyboardOpen={keyboardOpen}
            onToggleKeyboard={() => setKeyboardOpen((open) => !open)}
            onExit={() => void endSession()}
            frame={dimensions}
            captureScale={captureScale}
            onRemoteResize={requestRemoteResize}
            nativeWindowControls={kind === "application"}
            desktopApps={desktopApps.map((entry) => ({
              id: entry.id,
              name: entry.name,
              icon: entry.icon,
              category: entry.category,
              kind: entry.kind,
            }))}
            onLaunchApp={(targetId) => void switchApp(targetId)}
            remoteWindowState={remoteWindowState}
            onWindowAction={sendWindowAction}
            firstFrameReady={firstFrameReady}
          >
            {remoteSurface}
          </RemoteAppDesktop>

          <div className="pointer-events-none absolute inset-x-3 top-3 z-40 flex flex-col items-center gap-2">
            {status === "reconnecting" && (
              <div role="status" className="pointer-events-auto flex items-center gap-2 rounded-control border border-warning/40 bg-card/95 px-3 py-1.5 text-xs text-warning shadow-lg backdrop-blur">
                <Loader2 className="size-3.5 animate-spin" /> تلاش برای اتصال دوباره به میزبان…
              </div>
            )}
            {keyboardActive && (
              <div role="status" className="pointer-events-auto flex items-center gap-2 rounded-control border border-primary/40 bg-card/95 px-3 py-1.5 text-xs text-primary shadow-lg backdrop-blur">
                <Keyboard className="size-3.5" aria-hidden="true" /> کیبورد به نشست متصل است؛ برای بازگشت به کنترل‌ها <kbd className="rounded border border-primary/40 px-1">Esc</kbd> بزنید.
              </div>
            )}
            {shadowConsentBanner}
            {watcher && (
              <div role="status" className="pointer-events-auto flex max-w-xl items-center justify-between gap-3 rounded-control border border-warning/40 bg-card/95 px-3 py-1.5 text-xs text-warning shadow-lg backdrop-blur">
                <span>{watcher}</span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={stopObserverBusy}
                  onClick={() => {
                    setStopObserverBusy(true);
                    send({ type: "shadow.stop" });
                  }}
                >
                  پایان مشاهده
                </Button>
              </div>
            )}
            {notice && (
              <div role="status" className="pointer-events-auto flex max-w-xl items-center justify-between gap-3 rounded-control border border-primary/40 bg-card/95 px-3 py-1.5 text-xs text-primary shadow-lg backdrop-blur">
                <span>{notice}</span>
                <button type="button" className="min-h-8 px-2 underline" onClick={() => setNotice(null)}>
                  بستن
                </button>
              </div>
            )}
          </div>

          {dragActive && (
            <div className="pointer-events-none absolute inset-x-2 top-2 bottom-14 z-30 grid place-items-center rounded-control border-2 border-dashed border-primary/70 bg-background/80 p-6 text-center backdrop-blur-sm">
              <div>
                <Files className="mx-auto size-8 text-primary" />
                <p className="mt-2 text-sm font-semibold">فایل‌ها را برای چسباندن در کلیپ‌بورد نشست رها کنید</p>
                <p className="mt-1 text-xs text-muted-foreground">فایل‌ها ابتدا با سیاست انتقال بررسی و سپس در پوشه‌ی نشست قرار می‌گیرند.</p>
              </div>
            </div>
          )}
          {filePasteBusy && (
            <div
              role="status"
              aria-live="polite"
              className="absolute bottom-14 start-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-control border-line border-border bg-card/95 px-3 py-2 text-xs shadow-lg"
            >
              <Loader2 className="size-3.5 animate-spin" /> {filePasteBusy}
            </div>
          )}
          {keyboardOpen && (
            <div className="absolute inset-x-3 bottom-14 z-40 rounded-surface border-line border-border bg-card/95 p-2 shadow-2xl backdrop-blur">
              {keyboardPanel}
            </div>
          )}
          {status !== "connected" && status !== "reconnecting" && (
            <div className="absolute inset-x-0 top-0 bottom-12 z-40 grid place-items-center bg-background/85 p-6 text-center backdrop-blur-sm">
              <div className="max-w-md rounded-surface border-line border-border bg-card/95 p-6 shadow-2xl">
                <MonitorSmartphone className="mx-auto size-10 text-muted-foreground" />
                <h2 className="mt-3 text-lg font-semibold">
                  {status === "ended" ? "نشست پایان یافت" : status === "disconnected" ? "اتصال نشست قطع شد" : "اتصال برقرار نشد"}
                </h2>
                <p className="mt-1 text-sm leading-7 text-muted-foreground">{error ?? "ممکن است میزبان آفلاین شده باشد یا دسترسی شما تغییر کرده باشد."}</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {status === "ended" ? (
                    <Button onClick={() => navigate("/")}>
                      <RefreshCw /> اجرای دوباره از پرتال
                    </Button>
                  ) : (
                    <>
                      <Button variant="outline" onClick={reconnectNow}>
                        <RefreshCw /> تلاش دوباره
                      </Button>
                      <Button onClick={() => navigate("/")}>بازگشت به پرتال</Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      )}

      <Dialog
        open={clipboardOpen}
        onOpenChange={(open) => {
          setClipboardOpen(open);
          if (!open) {
            setClipboardFiles([]);
            setClipboardFilesCanDownload(false);
            setClipboardFilesLoading(false);
          }
        }}
        title="کلیپ‌بورد نشست"
        description="این کلیپ‌بورد از سیاست برنامه‌ی منتشرشده پیروی می‌کند. متن و فایل‌ها جداگانه مجاز یا مسدود می‌شوند."
        className="max-w-2xl"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" data-testid="clipboard-send" onClick={readClipboard}>
              <Clipboard /> ارسال متن از این دستگاه
            </Button>
            <Button variant="outline" data-testid="clipboard-receive" onClick={() => send({ type: "clipboard.read" })}>
              دریافت متن از نشست
            </Button>
            <Button variant="outline" onClick={readClipboardFiles} disabled={clipboardFilesLoading}>
              {clipboardFilesLoading ? <Loader2 className="animate-spin" /> : <Files />}
              خواندن فایل‌های کلیپ‌بورد نشست
            </Button>
            <Button
              onClick={async () => {
                if (!clipboardText) return;
                try {
                  await navigator.clipboard.writeText(clipboardText);
                  toast({ title: "کپی شد", variant: "success" });
                } catch {
                  toast({ title: "کپی ممکن نشد", variant: "error" });
                }
              }}
              disabled={!clipboardText}
            >
              کپی متن دریافتی
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <section aria-labelledby="clipboard-text-title" className="space-y-1.5">
            <h3 id="clipboard-text-title" className="text-xs font-semibold text-muted-foreground">
              متن کلیپ‌بورد
            </h3>
            <pre data-testid="clipboard-text" dir="auto" className="max-h-40 overflow-auto whitespace-pre-wrap rounded-control border-line border-border bg-background p-3 text-xs">
              {clipboardText || "متنی از نشست دریافت نشده است."}
            </pre>
          </section>

          <section aria-labelledby="clipboard-files-title" className="space-y-2">
            <h3 id="clipboard-files-title" className="text-xs font-semibold text-muted-foreground">
              فایل‌های کلیپ‌بورد نشست (CF_HDROP)
            </h3>
            {clipboardFilesLoading ? (
              <p className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> در حال خواندن فایل‌های کلیپ‌بورد میزبان…
              </p>
            ) : clipboardFiles.length === 0 ? (
              <p className="rounded-control border-line border-border bg-background/60 p-3 text-xs leading-6 text-muted-foreground">
                فایلی از کلیپ‌بورد نشست دریافت نشده است. فایل‌های خارج از پوشه‌های مجاز یا با پسوند غیرمجاز نمایش داده نمی‌شوند.
              </p>
            ) : (
              <ul className="max-h-48 space-y-1.5 overflow-auto pe-1">
                {clipboardFiles.map((file) => (
                  <li
                    key={file.path}
                    className="flex flex-wrap items-center gap-2 rounded-control border-line border-border bg-card/60 p-2"
                  >
                    <span dir="auto" className="min-w-0 flex-1 truncate text-xs font-medium" title={file.path}>
                      {file.name}
                    </span>
                    <span className="text-[10px] text-muted-foreground">{formatBytes(file.sizeBytes)}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!clipboardFilesCanDownload || clipboardDownloadPath !== null}
                      onClick={() => void requestClipboardDownload(file)}
                    >
                      {clipboardDownloadPath === file.path ? <Loader2 className="animate-spin" /> : <Files />}
                      درخواست دریافت
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {!clipboardFilesCanDownload && clipboardFiles.length > 0 && (
              <p className="text-[11px] leading-5 text-warning">
                دریافت فایل برای این برنامه مجاز نیست؛ فهرست فقط خوانده شده است.
              </p>
            )}
            <p className="text-[11px] leading-5 text-muted-foreground">
              برای فرستادن فایل به نشست، فایل‌ها را روی ناحیه‌ی ریموت رها کنید یا پس از فوکوس روی آن، Ctrl+V بزنید. فایل‌ها با
              همان سیاست انتقال فایل بارگذاری و سپس در کلیپ‌بورد ویندوز قرار می‌گیرند.
            </p>
          </section>
        </div>
      </Dialog>

      <SessionFilesDialog open={filesOpen} onOpenChange={setFilesOpen} sessionId={id} />
      <Dialog
        open={webcamOpen}
        onOpenChange={setWebcamOpen}
        title="دوربین میزبان"
        description="این تصویر از دوربین متصل به میزبان می‌آید، نه از دوربین این دستگاه. برای استفاده، سیاست برنامه باید دوربین را مجاز کند."
        className="max-w-3xl"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground" aria-live="polite">
              {webcamState === "starting" ? "در حال روشن‌کردن دوربین…" : webcamState === "active" ? `${webcamFps} فریم بر ثانیه` : webcamState === "failed" ? "دوربین در دسترس نیست" : "خاموش"}
              {webcamError ? ` · ${webcamError}` : ""}
            </span>
            <Button variant="outline" onClick={() => setWebcamOpen(false)}>بستن</Button>
          </div>
        }
      >
        <div className="space-y-3">
          <label className="flex flex-wrap items-center gap-2 text-xs">
            <span>دستگاه دوربین</span>
            <Select
              aria-label="دستگاه دوربین"
              value={String(webcamDevice)}
              onChange={(event) => setWebcamDevice(Number(event.target.value))}
              options={[0, 1, 2, 3, 4].map((index) => ({
                value: String(index),
                label: index === 0 ? "دوربین ۰ (پیش‌فرض)" : `دوربین ${index}`,
              }))}
              className="h-7 w-40 text-xs"
            />
            <span className="text-muted-foreground">شمارهٔ دستگاه DirectShow؛ تغییر آن هنگام باز بودن، جریان را دوباره آغاز می‌کند.</span>
          </label>
          <div className="flex min-h-48 items-center justify-center overflow-hidden rounded-control border border-line bg-black/40">
            <canvas ref={webcamCanvasRef} className="max-h-[60vh] w-full object-contain" aria-label="پیش‌نمایش دوربین میزبان" />
          </div>
          <p className="text-xs text-muted-foreground">
            پیش‌نمایش فقط برای این نشست است و ضبط نمی‌شود. برای دیدن تصویر در برنامه‌های میزبان به درایور دوربین مجازی امضاشده نیاز است که در این نسخه ارائه نمی‌شود.
          </p>
        </div>
      </Dialog>
      <Dialog
        open={mediaSettingsOpen}
        onOpenChange={(open) => {
          setMediaSettingsOpen(open);
          if (open) void refreshAudioDevices();
        }}
        title="دستگاه‌های صوتی"
        description="میکروفون این دستگاه را به میزبان می‌فرستد و صدای میزبان را از خروجی انتخاب‌شده پخش می‌کند."
        footer={<Button variant="outline" onClick={() => setMediaSettingsOpen(false)}>بستن</Button>}
      >
        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium">میکروفون ارسالی</span>
            <Select
              aria-label="انتخاب میکروفون"
              value={selectedMicId}
              onChange={(event) => changeMic(event.target.value)}
              options={micOptions}
              disabled={!mediaPolicy?.microphone}
              className="w-full"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium">خروجی صدای میزبان</span>
            <Select
              aria-label="انتخاب خروجی صدا"
              value={selectedSpeakerId}
              onChange={(event) => void changeSpeaker(event.target.value)}
              options={speakerOptions}
              disabled={!mediaPolicy?.audio}
              className="w-full"
            />
          </label>
          {mediaPolicy?.microphone && audioDevices.inputs.some((device) => !device.hasLabel) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-background/60 p-3">
              <p className="text-[11px] leading-5 text-muted-foreground">
                برای نمایش نام دستگاه‌ها، یک‌بار اجازهٔ دسترسی به میکروفون لازم است.
              </p>
              <Button variant="outline" size="sm" onClick={() => void requestAudioPermission()} disabled={audioPermissionPending}>
                {audioPermissionPending ? <Loader2 className="size-4 animate-spin" /> : null}
                درخواست دسترسی
              </Button>
            </div>
          )}
          {audioDevicesError && (
            <p role="alert" className="rounded-control border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
              {audioDevicesError}
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] leading-5 text-muted-foreground">
              تغییر دستگاه هنگام فعال بودن جلسه، ضبط را با دستگاه جدید ادامه می‌دهد. اگر دستگاه قطع شود، وضعیت خطا نمایش داده می‌شود.
            </p>
            <Button variant="outline" size="sm" onClick={() => void refreshAudioDevices()}>
              <RefreshCw className="size-4" /> تازه‌سازی
            </Button>
          </div>
        </div>
      </Dialog>
      <Dialog
        open={printOpen}
        onOpenChange={setPrintOpen}
        title="چاپ نمای نشست به PDF"
        description="یک تصویر از نمای فعلی نشست از طریق چاپگر واقعی Microsoft Print to PDF به PDF تبدیل و با همان مسیر انتقال یک‌بارمصرف تحویل می‌شود."
        className="max-w-xl"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground" aria-live="polite">
              {printBusy ? "در حال چاپ…" : printError ? `خطا: ${printError}` : printReadyUrl ? "PDF آماده است" : "آماده"}
            </span>
            <div className="flex gap-2">
              {printReadyUrl && (
                <Button variant="outline" onClick={() => window.open(printReadyUrl, "_blank", "noopener")}>
                  باز کردن PDF
                </Button>
              )}
              <Button onClick={() => void printCurrentView()} disabled={printBusy || !mediaPolicy?.printing}>
                {printBusy ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />} چاپ
              </Button>
            </div>
          </div>
        }
      >
        <p className="text-sm text-muted-foreground">
          این مسیر یک کار چاپ واقعی روی میزبان ایجاد می‌کند، اما چاپ از دیالوگ چاپ یک برنامهٔ دلخواه نیست: تصویر نمای نشست چاپ می‌شود و درایور چاپگر مجازی امضاشده برای برنامه‌ها ارائه نمی‌شود.
        </p>
      </Dialog>

      {isDesktop && (
        <footer className="hidden shrink-0 items-center justify-between border-t border-border bg-card/70 px-4 py-1.5 text-[10px] text-muted-foreground sm:flex">
          <span className="flex items-center gap-2">
            <Gauge className="size-3" /> کیفیت
            <Select
              aria-label="کیفیت نشست"
              value={quality}
              onChange={(event) => changeQuality(event.target.value)}
              options={qualityOptions}
              className="h-7 w-32 text-xs"
            />
          </span>
          <span>{t("session.desktopSharedNote")}</span>
        </footer>
      )}
    </div>
  );
}
