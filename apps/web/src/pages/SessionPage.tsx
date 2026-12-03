import * as React from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  Clipboard,
  Expand,
  Files,
  Gauge,
  Keyboard,
  Loader2,
  MonitorSmartphone,
  Power,
  RefreshCw,
  Signal,
  WifiOff,
} from "lucide-react";
import { Badge, Button, Dialog, Select, Separator, cn, useToast } from "@netplus/ui";
import { decodeAgentFrame, type ClientToServer, type CursorShape, type ServerToClient } from "@netplus/shared";
import { ApiError, del, formatBytes, post, wsUrl } from "../lib/api";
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
  const { locale } = useI18n();

  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const wrapRef = React.useRef<HTMLElement>(null);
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

  const [status, setStatus] = React.useState<ConnectionStatus>("connecting");
  const [error, setError] = React.useState<string | null>(null);
  const [dimensions, setDimensions] = React.useState({ width: 1280, height: 720 });
  const [latency, setLatency] = React.useState<number | null>(null);
  const [fps, setFps] = React.useState(0);
  const [bandwidth, setBandwidth] = React.useState(0);
  const [quality, setQuality] = React.useState<string>(() => localStorage.getItem("np.quality") ?? "balanced");
  const [clipboardOpen, setClipboardOpen] = React.useState(false);
  const [clipboardText, setClipboardText] = React.useState("");
  const [notice, setNotice] = React.useState<string | null>(null);
  const [keyboardOpen, setKeyboardOpen] = React.useState(false);
  const [keyboardActive, setKeyboardActive] = React.useState(false);
  const [filesOpen, setFilesOpen] = React.useState(false);
  const [transport, setTransport] = React.useState("websocket-frames");
  const [remoteCursor, setRemoteCursor] = React.useState<{ visible: boolean; x: number; y: number; shape: CursorShape } | null>(null);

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
          } else if (message.type === "notice") {
            setNotice(message.message);
            toast({ title: "پیام از مدیر", description: message.message });
          } else if (message.type === "pong") {
            if (pingSentRef.current) setLatency(Math.max(0, Date.now() - pingSentRef.current));
          } else if (message.type === "error") {
            setError(message.message);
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

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[oklch(0.1_0.02_268)] text-foreground" dir={locale === "fa" ? "rtl" : "ltr"}>
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card/80 px-3 py-2 backdrop-blur">
        <Button variant="ghost" size="sm" onClick={() => navigate("/")} aria-label="بازگشت">
          <ArrowRight className="size-4" /> بازگشت
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-sm font-semibold">{title}</h1>
            {kind === "desktop" ? <Badge variant="warning">دسکتاپ</Badge> : <Badge variant="brand">برنامه</Badge>}
          </div>
          <p className="terminal-label">{transport} · {dimensions.width}×{dimensions.height}</p>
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
        <Button variant="ghost" size="icon" onClick={() => wrapRef.current?.requestFullscreen().catch(() => undefined)} aria-label="تمام‌صفحه">
          <Expand className="size-4" />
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

      <main ref={wrapRef} aria-label="نشست ریموت" className="remote-canvas-wrap relative flex min-h-0 flex-1 items-center justify-center">
        <p id="remote-canvas-help" className="sr-only">
          برای کنترل صفحه‌کلید ریموت، روی این ناحیه کلیک کنید یا با Tab به آن بروید. برای آزادسازی کیبورد و بازگشت به کنترل‌های صفحه، Escape بزنید.
        </p>
        <canvas
          ref={canvasRef}
          className="remote-canvas h-full w-full focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand"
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
        onOpenChange={setClipboardOpen}
        title="کلیپ‌بورد نشست"
        description="این کلیپ‌بورد از سیاست برنامه‌ی منتشرشده پیروی می‌کند."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={readClipboard}>
              <Clipboard /> ارسال از این دستگاه
            </Button>
            <Button variant="outline" onClick={() => send({ type: "clipboard.read" })}>
              دریافت از نشست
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
        <pre dir="auto" className="max-h-56 overflow-auto whitespace-pre-wrap rounded-control border-line border-border bg-background p-3 text-xs">
          {clipboardText || "متنی از نشست دریافت نشده است."}
        </pre>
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
        <span>پیکسل‌های ریموت هرگز برای RTL آینه نمی‌شوند · Frame transport: WebSocket fallback</span>
      </footer>
    </div>
  );
}
