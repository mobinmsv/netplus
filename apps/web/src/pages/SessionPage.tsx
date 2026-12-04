import * as React from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Clipboard,
  Expand,
  Files,
  Gauge,
  Keyboard,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  MonitorSmartphone,
  Power,
  RefreshCw,
  Signal,
  WifiOff,
  X,
} from "lucide-react";
import { Badge, Button, Dialog, Select, Separator, cn, useToast } from "@netplus/ui";
import {
  CLIPBOARD_FILES_MAX,
  decodeAgentFrame,
  isAllowedFileExtension,
  type ClientToServer,
  type ClipboardFileInfo,
  type CursorShape,
  type MonitorInfo,
  type ServerToClient,
} from "@netplus/shared";
import {
  ApiError,
  del,
  formatBytes,
  getSessionDisplay,
  getSessionFiles,
  post,
  requestSessionDownload,
  uploadSessionFile,
  wsUrl,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import { SessionFilesDialog } from "../components/SessionFilesDialog";

type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "disconnected" | "ended" | "error";

interface QualityPreset {
  label: string;
  maxFps: number;
  quality: number;
  scale: number;
}

const QUALITY_PRESETS: Record<string, QualityPreset> = {
  low: { label: "کم‌مصرف", maxFps: 15, quality: 52, scale: 0.6 },
  balanced: { label: "متعادل", maxFps: 30, quality: 70, scale: 0.85 },
  high: { label: "کیفیت بالا", maxFps: 60, quality: 84, scale: 1 },
};

function statusLabel(status: ConnectionStatus): string {
  switch (status) {
    case "connecting":
      return "در حال اتصال…";
    case "connected":
      return "متصل";
    case "reconnecting":
      return "اتصال دوباره…";
    case "disconnected":
      return "قطع‌شده";
    case "ended":
      return "پایان‌یافته";
    default:
      return "خطا";
  }
}

const CURSOR_STROKE = {
  stroke: "white",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  paintOrder: "stroke",
} as const;

/** Small, self-contained glyphs. They are decorative; the local cursor stays visible. */
function RemoteCursorGlyph({ shape }: { shape: CursorShape }) {
  const dark = "#0b0f18";
  let glyph: React.ReactNode;
  switch (shape) {
    case "ibeam":
      glyph = <path d="M9 4h6M12 4v16M9 20h6" fill="none" {...CURSOR_STROKE} />;
      break;
    case "hand":
      glyph = (
        <path
          d="M9 11V6.5a1.5 1.5 0 0 1 3 0V11m0-.5V5a1.5 1.5 0 0 1 3 0v6m0 0V7a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6.5 7S6 18 6 14.5V11a1.5 1.5 0 0 1 3 0v2"
          fill="none"
          {...CURSOR_STROKE}
        />
      );
      break;
    case "sizeall":
      glyph = <path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3" fill="none" {...CURSOR_STROKE} />;
      break;
    case "sizenesw":
      glyph = <path d="M4 20 20 4M4 20v-5M4 20h5M20 4v5M20 4h-5" fill="none" {...CURSOR_STROKE} />;
      break;
    case "sizens":
      glyph = <path d="M12 3v18M9 6l3-3 3 3M9 18l3 3 3-3" fill="none" {...CURSOR_STROKE} />;
      break;
    case "sizewe":
      glyph = <path d="M3 12h18M6 9l-3 3 3 3M18 9l3 3-3 3" fill="none" {...CURSOR_STROKE} />;
      break;
    case "wait":
      glyph = <path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9" fill="none" {...CURSOR_STROKE} />;
      break;
    case "cross":
      glyph = <path d="M12 2v4M12 18v4M2 12h4M18 12h4" fill="none" {...CURSOR_STROKE} />;
      break;
    case "help":
      glyph = (
        <>
          <circle cx="12" cy="12" r="9" fill={dark} {...CURSOR_STROKE} />
          <path d="M9.5 9.2a2.6 2.6 0 1 1 3.9 2.3c-.9.5-1.4 1.1-1.4 2.2" fill="none" {...CURSOR_STROKE} />
          <circle cx="12" cy="17" r="0.9" fill="white" />
        </>
      );
      break;
    case "no":
      glyph = (
        <>
          <circle cx="12" cy="12" r="9" fill="none" {...CURSOR_STROKE} />
          <path d="M5.6 5.6 18.4 18.4" fill="none" {...CURSOR_STROKE} />
        </>
      );
      break;
    case "arrow":
    default:
      glyph = <path d="M5 2.5 5 20.5l4.8-4.9 3.4 6.9 3-1.5-3.3-6.7h6.6Z" fill={dark} {...CURSOR_STROKE} />;
      break;
  }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" className="drop-shadow-[0_0_1px_rgba(255,255,255,0.9)] drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]">
      {glyph}
    </svg>
  );
}

export function SessionPage() {
  const { id = "" } = useParams();
  const [searchParams] = useSearchParams();
  const title = searchParams.get("title") ?? "نشست ریموت";
  const kind = searchParams.get("kind") === "desktop" ? "desktop" : "application";
  const navigate = useNavigate();
  const { toast } = useToast();
  const { locale, t } = useI18n();

  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const wrapRef = React.useRef<HTMLElement>(null);
  const pageRef = React.useRef<HTMLDivElement>(null);
  const socketRef = React.useRef<WebSocket | null>(null);
  const stoppedRef = React.useRef(false);
  const endedRef = React.useRef(false);
  const decodingRef = React.useRef(false);
  const pendingRef = React.useRef<Uint8Array | null>(null);
  const dimensionsRef = React.useRef({ width: 1280, height: 720 });
  const reconnectAttempts = React.useRef(0);
  const pingSentRef = React.useRef<number | null>(null);
  const bytesWindowRef = React.useRef<{ at: number; bytes: number }>({ at: Date.now(), bytes: 0 });
  const frameWindowRef = React.useRef({ at: Date.now(), frames: 0 });
  const lastPointer = React.useRef<{ x: number; y: number; at: number } | null>(null);
  const pasteWaiterRef = React.useRef<{
    resolve: (result: { ok: boolean; count?: number; error?: string }) => void;
    timer: number;
  } | null>(null);
  const pasteFilesRef = React.useRef<(files: File[]) => Promise<void>>(async () => undefined);
  const pasteInFlightRef = React.useRef(false);

  const [status, setStatus] = React.useState<ConnectionStatus>("connecting");
  const [error, setError] = React.useState<string | null>(null);
  const [dimensions, setDimensions] = React.useState({ width: 1280, height: 720 });
  const [latency, setLatency] = React.useState<number | null>(null);
  const [fps, setFps] = React.useState(0);
  const [bandwidth, setBandwidth] = React.useState(0);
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
  const [keyboardOpen, setKeyboardOpen] = React.useState(false);
  const [keyboardActive, setKeyboardActive] = React.useState(false);
  const [filesOpen, setFilesOpen] = React.useState(false);
  const [monitors, setMonitors] = React.useState<MonitorInfo[]>([]);
  const [monitorId, setMonitorId] = React.useState<number | null>(null);
  const [monitorBusy, setMonitorBusy] = React.useState(false);
  const [transport, setTransport] = React.useState("websocket-frames");
  const [remoteCursor, setRemoteCursor] = React.useState<{ visible: boolean; x: number; y: number; shape: CursorShape } | null>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [fit, setFit] = React.useState<{ width: number; height: number } | null>(null);
  const [windowSize, setWindowSize] = React.useState({ width: 1040, height: 680 });
  const [windowMaximized, setWindowMaximized] = React.useState(false);
  const [windowMinimized, setWindowMinimized] = React.useState(false);
  const [resizingWindow, setResizingWindow] = React.useState(false);
  const canvasWrapRef = React.useRef<HTMLDivElement>(null);
  const restoreSizeRef = React.useRef({ width: 1040, height: 680 });
  const resizeStartRef = React.useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const initialResizeSentRef = React.useRef(false);
  const userResizedRef = React.useRef(false);
  const frameFitRef = React.useRef("");
  const isDesktop = kind === "desktop";

  const send = React.useCallback((message: ClientToServer) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }, []);

  const applyFrame = React.useCallback(async (payload: Uint8Array) => {
    const decoded = decodeAgentFrame(payload);
    if (!decoded) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { header, image } = decoded;
    if (dimensionsRef.current.width !== header.width || dimensionsRef.current.height !== header.height) {
      dimensionsRef.current = { width: header.width, height: header.height };
      setDimensions({ width: header.width, height: header.height });
    }
    if (canvas.width !== header.width || canvas.height !== header.height) {
      canvas.width = header.width;
      canvas.height = header.height;
    }
    const mime = header.format === "webp" ? "image/webp" : "image/jpeg";
    const bytes = image.byteOffset === 0 && image.byteLength === image.buffer.byteLength ? image.buffer : image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength);
    const bitmap = await createImageBitmap(new Blob([bytes as ArrayBuffer], { type: mime }));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(bitmap, 0, 0);
    }
    bitmap.close();
    frameWindowRef.current.frames += 1;
    bytesWindowRef.current.bytes += image.byteLength;
  }, []);

  const drainFrames = React.useCallback(async () => {
    if (decodingRef.current) return;
    decodingRef.current = true;
    try {
      while (pendingRef.current) {
        const next = pendingRef.current;
        pendingRef.current = null;
        await applyFrame(next);
      }
    } finally {
      decodingRef.current = false;
    }
  }, [applyFrame]);

  const handleMessage = React.useCallback(
    (event: MessageEvent) => {
      if (typeof event.data === "string") {
        try {
          const message = JSON.parse(event.data) as ServerToClient | { type: "notice"; message: string };
          if (message.type === "ready") {
            endedRef.current = false;
            setTransport(message.transport);
            setStatus("connected");
            setError(null);
            setRemoteCursor(null);
            reconnectAttempts.current = 0;
            const preset = QUALITY_PRESETS[quality] ?? QUALITY_PRESETS.balanced!;
            send({ type: "quality", quality: { maxFps: preset.maxFps, quality: preset.quality, scale: preset.scale, preferredFormat: "jpeg" } });
          } else if (message.type === "status") {
            if (message.status === "ended") {
              endedRef.current = true;
              setStatus("ended");
              setRemoteCursor(null);
            } else if (message.status === "disconnected") setStatus("disconnected");
            else if (message.status === "running") {
              endedRef.current = false;
              setStatus("connected");
            }
          } else if (message.type === "metrics") {
            setFps(Math.round(message.fps));
            setBandwidth(message.bandwidthBps);
          } else if (message.type === "clipboard") {
            setClipboardText(message.text);
            setClipboardOpen(true);
          } else if (message.type === "cursor") {
            setRemoteCursor({ visible: message.visible, x: message.x, y: message.y, shape: message.shape });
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
          } else if (message.type === "notice") {
            setNotice(message.message);
            toast({ title: "پیام از مدیر", description: message.message });
          } else if (message.type === "pong") {
            if (pingSentRef.current) setLatency(Math.max(0, Date.now() - pingSentRef.current));
          } else if (message.type === "error") {
            setClipboardFilesLoading(false);
            setError(message.message);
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
        pendingRef.current = new Uint8Array(event.data);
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
        setError(err instanceof Error ? err.message : "اتصال به نشست ممکن نشد");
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
    socket.onclose = () => {
      window.clearInterval(pingTimer);
      if (stoppedRef.current || endedRef.current) return;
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

  // Size the canvas element to the exact aspect ratio of the remote frame.
  // object-fit: contain already prevents distortion, but an exact box also
  // keeps pointer mapping and the focus ring aligned with the visible pixels.
  React.useEffect(() => {
    const element = canvasWrapRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      const { width, height } = dimensionsRef.current;
      if (!rect.width || !rect.height || !width || !height) return;
      const scale = Math.min(rect.width / width, rect.height / height);
      setFit({ width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) });
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => observer.disconnect();
  }, [dimensions, windowSize, windowMinimized, isDesktop]);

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
    const browserShortcut =
      event.key === "F5" ||
      event.key === "F12" ||
      ((event.ctrlKey || event.metaKey) && ["r", "R", "l", "L", "t", "T", "w", "W"].includes(event.key)) ||
      ((event.ctrlKey || event.metaKey) && event.shiftKey && ["i", "I", "j", "J", "c", "C"].includes(event.key));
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
    const { width, height } = dimensionsRef.current;
    const scale = Math.min(rect.width / width, rect.height / height);
    const contentWidth = width * scale;
    const contentHeight = height * scale;
    const offsetX = (rect.width - contentWidth) / 2;
    const offsetY = (rect.height - contentHeight) / 2;
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left - offsetX) / contentWidth));
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top - offsetY) / contentHeight));
    return { x, y };
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const now = performance.now();
    if (lastPointer.current && now - lastPointer.current.at < 16) return;
    const point = mapPoint(event);
    lastPointer.current = { ...point, at: now };
    send({ type: "input", event: { kind: "mouse", action: "move", x: point.x, y: point.y } });
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    const point = mapPoint(event);
    send({ type: "input", event: { kind: "mouse", action: "down", button: event.button, x: point.x, y: point.y } });
  };

  const onPointerUp = (event: React.PointerEvent) => {
    const point = mapPoint(event);
    send({ type: "input", event: { kind: "mouse", action: "up", button: event.button, x: point.x, y: point.y } });
  };

  const onWheel = (event: React.WheelEvent) => {
    event.preventDefault();
    const point = mapPoint(event);
    send({ type: "input", event: { kind: "wheel", x: point.x, y: point.y, deltaX: event.deltaX, deltaY: event.deltaY } });
  };

  const changeQuality = (next: string) => {
    setQuality(next);
    localStorage.setItem("np.quality", next);
    const preset = QUALITY_PRESETS[next] ?? QUALITY_PRESETS.balanced!;
    send({ type: "quality", quality: { maxFps: preset.maxFps, quality: preset.quality, scale: preset.scale, preferredFormat: "jpeg" } });
  };

  const endSession = async () => {
    stoppedRef.current = true;
    socketRef.current?.close(1000, "user_ended");
    try {
      await del(`/portal/sessions/${id}`);
    } catch {
      /* already ended */
    }
    sessionStorage.removeItem(`np.ws.${id}`);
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

  const clampWindowSize = (width: number, height: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    const maxWidth = rect ? Math.max(480, rect.width - 40) : 1280;
    const maxHeight = rect ? Math.max(320, rect.height - 90) : 900;
    return {
      width: Math.min(maxWidth, Math.max(480, Math.round(width))),
      height: Math.min(maxHeight, Math.max(320, Math.round(height))),
    };
  };

  const sendWindowResize = (size: { width: number; height: number }) => {
    send({ type: "resize", width: size.width, height: size.height });
  };

  const startWindowResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    userResizedRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeStartRef.current = { x: event.clientX, y: event.clientY, width: windowSize.width, height: windowSize.height };
    setResizingWindow(true);
  };

  const moveWindowResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = resizeStartRef.current;
    if (!start) return;
    setWindowSize(clampWindowSize(start.width + event.clientX - start.x, start.height + event.clientY - start.y));
  };

  const endWindowResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeStartRef.current) return;
    resizeStartRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    setResizingWindow(false);
    sendWindowResize(windowSize);
  };

  const maximizeWindow = () => {
    userResizedRef.current = true;
    if (windowMaximized) {
      setWindowMaximized(false);
      const restore = clampWindowSize(restoreSizeRef.current.width, restoreSizeRef.current.height);
      setWindowSize(restore);
      sendWindowResize(restore);
      return;
    }
    restoreSizeRef.current = windowSize;
    const rect = wrapRef.current?.getBoundingClientRect();
    const size = clampWindowSize((rect?.width ?? 1200) - 40, (rect?.height ?? 800) - 90);
    setWindowMaximized(true);
    setWindowMinimized(false);
    setWindowSize(size);
    sendWindowResize(size);
  };

  React.useEffect(() => {
    if (isDesktop) return;
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const size = clampWindowSize(Math.min(1120, rect.width - 64), Math.min(760, rect.height - 96));
    setWindowSize(size);
    restoreSizeRef.current = size;
    // Only size once when the application desktop mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDesktop]);

  React.useEffect(() => {
    if (isDesktop || status !== "connected" || initialResizeSentRef.current) return;
    initialResizeSentRef.current = true;
    sendWindowResize(windowSize);
    // Resize the remote app to the shell window on first connection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDesktop, status]);

  React.useEffect(() => {
    if (isDesktop || status !== "connected" || userResizedRef.current) return;
    const { width, height } = dimensions;
    if (!width || !height) return;
    const key = `${width}x${height}`;
    if (frameFitRef.current === key) return;
    frameFitRef.current = key;
    // Fixed-size dialogs often ignore the initial resize request. Fit the
    // browser window to the actual captured frame so there is no dead space.
    setWindowSize(clampWindowSize(width, height + 36));
  }, [dimensions, isDesktop, status]);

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

  const remoteSurface = (
    <div
      ref={canvasWrapRef}
      className="relative flex h-full w-full items-center justify-center overflow-hidden"
      style={fit ? { width: `${fit.width}px`, height: `${fit.height}px` } : undefined}
    >
      <canvas
        ref={canvasRef}
        className="remote-canvas h-full w-full max-h-full max-w-full focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand"
        tabIndex={0}
        aria-label="سطح دسکتاپ یا برنامه‌ی ریموت"
        aria-describedby="remote-canvas-help"
        aria-keyshortcuts="Escape"
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onWheel={onWheel}
        onKeyDown={handleCanvasKeyDown}
        onKeyUp={handleCanvasKeyUp}
        onFocus={() => setKeyboardActive(true)}
        onBlur={() => setKeyboardActive(false)}
        onContextMenu={(event) => event.preventDefault()}
      />
      {status === "connected" && remoteCursor?.visible && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-20"
          style={{
            left: `${remoteCursor.x * 100}%`,
            top: `${remoteCursor.y * 100}%`,
            transform: remoteCursor.shape === "arrow" ? "translate(-3px, -2px)" : "translate(-50%, -50%)",
          }}
        >
          <RemoteCursorGlyph shape={remoteCursor.shape} />
        </div>
      )}
    </div>
  );

  return (
    <div ref={pageRef} className="flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-[oklch(0.1_0.02_268)] text-foreground" dir={locale === "fa" ? "rtl" : "ltr"}>
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card/80 px-3 py-2 backdrop-blur">
        <Button variant="ghost" size="sm" onClick={() => navigate("/")} aria-label={isDesktop ? t("session.backToPortal") : "بازگشت"}>
          <ArrowLeft className="size-4 rtl:rotate-180" />
          {isDesktop ? t("session.backToPortal") : "بازگشت"}
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-sm font-semibold">{title}</h1>
            {isDesktop ? <Badge variant="warning">{t("session.desktop")}</Badge> : <Badge variant="brand">برنامه</Badge>}
          </div>
          <p className="terminal-label">{isDesktop ? `windows-desktop · ${transport}` : transport} · {dimensions.width}×{dimensions.height}</p>
        </div>
        <Badge
          variant={status === "connected" ? "success" : status === "reconnecting" ? "warning" : "destructive"}
          className="gap-1"
          role="status"
          aria-live="polite"
        >
          <Signal className="size-3" /> {statusLabel(status)}
        </Badge>
        <div className="hidden items-center gap-3 text-[11px] text-muted-foreground sm:flex">
          <span className="mono">{fps} FPS</span>
          <span className="mono">{latency === null ? "—" : `${latency} ms`}</span>
          <span className="mono">{formatBytes(bandwidth)}/s</span>
        </div>
        {isDesktop && monitors.length > 1 && (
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
          variant={isDesktop ? (isFullscreen ? "outline" : "default") : "ghost"}
          size={isDesktop ? "sm" : "icon"}
          onClick={() => void toggleFullscreen()}
          aria-label={isFullscreen ? t("session.exitFullscreen") : t("session.fullscreen")}
          aria-pressed={isFullscreen}
          title={isFullscreen ? t("session.exitFullscreen") : t("session.fullscreen")}
        >
          {isFullscreen ? <Minimize2 className="size-4" aria-hidden="true" /> : <Expand className="size-4" aria-hidden="true" />}
          {isDesktop && <span>{isFullscreen ? t("session.exitFullscreen") : t("session.fullscreen")}</span>}
        </Button>
        <Button variant="destructive" size="sm" onClick={() => void endSession()}>
          <Power className="size-4" /> پایان
        </Button>
      </header>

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
          برای کنترل صفحه‌کلید ریموت، روی این ناحیه کلیک کنید یا با Tab به آن بروید. برای آزادسازی کیبورد و بازگشت به کنترل‌های صفحه، Escape بزنید.
        </p>
        {isDesktop ? (
          remoteSurface
        ) : (
          <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_30%_20%,oklch(0.3_0.07_250),oklch(0.13_0.03_265)_52%,oklch(0.08_0.02_270))] p-4 pb-16">
            <div className="pointer-events-none absolute inset-0 opacity-[0.06] [background-image:linear-gradient(oklch(1_0_0/0.5)_1px,transparent_1px),linear-gradient(90deg,oklch(1_0_0/0.5)_1px,transparent_1px)] [background-size:48px_48px]" />
            <div
              className={cn(
                "relative flex max-h-full max-w-full flex-col overflow-hidden rounded-lg border border-white/15 bg-[#0d1320] shadow-2xl shadow-black/50",
                resizingWindow && "select-none",
              )}
              style={{ width: windowSize.width, height: windowSize.height, display: windowMinimized ? "none" : undefined }}
              role="dialog"
              aria-label={`پنجره‌ی ${title}`}
            >
              <div className="flex h-9 shrink-0 items-center gap-2 border-b border-white/10 bg-[#1a2333] px-3">
                <span className="size-2.5 rounded-full bg-[#ff5f57]" aria-hidden="true" />
                <span className="size-2.5 rounded-full bg-[#febc2e]" aria-hidden="true" />
                <span className="size-2.5 rounded-full bg-[#28c840]" aria-hidden="true" />
                <span className="ms-2 min-w-0 flex-1 truncate text-xs font-medium text-white/85">{title}</span>
                <button type="button" className="grid size-6 place-items-center rounded text-white/65 hover:bg-white/10 hover:text-white" onClick={() => setWindowMinimized(true)} aria-label="کوچک کردن پنجره">
                  <Minus className="size-3.5" />
                </button>
                <button type="button" className="grid size-6 place-items-center rounded text-white/65 hover:bg-white/10 hover:text-white" onClick={maximizeWindow} aria-label={windowMaximized ? "بازگردانی اندازه‌ی پنجره" : "بزرگ کردن پنجره"}>
                  {windowMaximized ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
                </button>
                <button type="button" className="grid size-6 place-items-center rounded text-white/65 hover:bg-red-500/80 hover:text-white" onClick={() => void endSession()} aria-label="بستن نشست">
                  <X className="size-3.5" />
                </button>
              </div>
              <div className="relative min-h-0 flex-1 bg-black">{remoteSurface}</div>
              <div
                role="separator"
                aria-label="تغییر اندازه‌ی پنجره"
                className="absolute bottom-0 end-0 z-10 size-4 cursor-nwse-resize touch-none bg-[linear-gradient(135deg,transparent_45%,rgba(255,255,255,0.45)_45%,rgba(255,255,255,0.45)_55%,transparent_55%)]"
                onPointerDown={startWindowResize}
                onPointerMove={moveWindowResize}
                onPointerUp={endWindowResize}
              />
            </div>
            <div className="absolute inset-x-0 bottom-0 z-30 flex h-11 items-center gap-2 border-t border-white/10 bg-[#0b111d]/95 px-3 text-xs text-white/80 shadow-[0_-8px_24px_rgba(0,0,0,0.25)] backdrop-blur">
              <button type="button" className="flex h-7 items-center gap-2 rounded px-2 hover:bg-white/10" onClick={() => navigate("/")}>
                <span className="grid size-4 place-items-center rounded-sm bg-primary text-[9px] font-bold text-primary-foreground">N</span>
                برنامه‌ها
              </button>
              <Separator orientation="vertical" className="h-5 bg-white/15" />
              <button
                type="button"
                className={cn("flex h-7 min-w-0 items-center gap-2 rounded px-2 text-start hover:bg-white/10", !windowMinimized && "bg-white/10")}
                onClick={() => setWindowMinimized(false)}
              >
                <span className="grid size-4 place-items-center rounded-sm bg-primary/20 text-[9px] text-primary">{(title || "A").slice(0, 1)}</span>
                <span className="max-w-48 truncate">{title}</span>
              </button>
              <span className="ms-auto font-mono text-[11px] text-white/55">
                {new Date().toLocaleTimeString(locale === "fa" ? "fa-IR" : "en-US", { hour: "2-digit", minute: "2-digit" })}
              </span>
            </div>
          </div>
        )}
        {dragActive && (
          <div className="pointer-events-none absolute inset-3 z-10 grid place-items-center rounded-control border-2 border-dashed border-primary/70 bg-background/80 p-6 text-center backdrop-blur-sm">
            <div>
              <Files className="mx-auto size-8 text-primary" />
              <p className="mt-2 text-sm font-semibold">فایل‌ها را برای چسباندن در کلیپ‌بورد نشست رها کنید</p>
              <p className="mt-1 text-xs text-muted-foreground">
                فایل‌ها ابتدا با سیاست انتقال بررسی و سپس در پوشه‌ی نشست قرار می‌گیرند.
              </p>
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
              <div className="mt-4 flex justify-center gap-2">
                <Button variant="outline" onClick={reconnectNow}>
                  <RefreshCw /> تلاش دوباره
                </Button>
                <Button onClick={() => navigate("/")}>بازگشت به پرتال</Button>
              </div>
            </div>
          </div>
        )}
      </main>

      {keyboardOpen && (
        <div className="border-t border-border bg-card/95 p-2">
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
        </div>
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
            <Button variant="outline" onClick={readClipboard}>
              <Clipboard /> ارسال متن از این دستگاه
            </Button>
            <Button variant="outline" onClick={() => send({ type: "clipboard.read" })}>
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
            <pre dir="auto" className="max-h-40 overflow-auto whitespace-pre-wrap rounded-control border-line border-border bg-background p-3 text-xs">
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

      <footer className="hidden shrink-0 items-center justify-between border-t border-border bg-card/70 px-4 py-1.5 text-[10px] text-muted-foreground sm:flex">
        <span className="flex items-center gap-2">
          <Gauge className="size-3" /> کیفیت
          <Select
            aria-label="کیفیت نشست"
            value={quality}
            onChange={(event) => changeQuality(event.target.value)}
            options={Object.entries(QUALITY_PRESETS).map(([value, preset]) => ({ value, label: preset.label }))}
            className="h-7 w-32 text-xs"
          />
        </span>
        <span>{isDesktop ? t("session.desktopSharedNote") : "پیکسل‌های ریموت هرگز برای RTL آینه نمی‌شوند · Frame transport: WebSocket fallback"}</span>
      </footer>
    </div>
  );
}
