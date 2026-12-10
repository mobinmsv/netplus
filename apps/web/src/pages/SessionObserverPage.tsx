import * as React from "react";
import { useParams } from "react-router-dom";
import { Eye, Loader2, LogOut, ShieldCheck, XCircle } from "lucide-react";
import { Badge, Button } from "@netplus/ui";
import { decodeAgentFrame, type ServerToClient, type FrameTile } from "@netplus/shared";
import { wsUrl } from "../lib/api";

/**
 * P-011 read-only session observer.
 *
 * Route registered by the integrator: `/admin/sessions/:id/observe`.
 * The one-time ticket arrives in the URL fragment so it is never sent to the
 * server in a request line or leaked through a Referer header. The page has no
 * pointer, keyboard, clipboard or file handlers; any attempt to send a control
 * message is rejected and audited by the gateway.
 */

type ObserverStatus = "connecting" | "connected" | "disconnected" | "ended" | "error";

function readTicket(): string {
  const hash = window.location.hash.replace(/^#/, "").trim();
  if (hash) {
    try {
      return decodeURIComponent(hash);
    } catch {
      return hash;
    }
  }
  return new URLSearchParams(window.location.search).get("ticket") ?? "";
}

const STATUS_LABEL: Record<ObserverStatus, string> = {
  connecting: "در حال اتصال…",
  connected: "متصل · فقط مشاهده",
  disconnected: "قطع موقت",
  ended: "پایان‌یافته",
  error: "خطا",
};

const CLOSE_REASON_FA: Record<string, string> = {
  owner_disconnected: "مشاهده با خروج کاربر نشست پایان یافت",
  observer_expired: "مدت مشاهده‌ی خودکار به پایان رسید",
  observer_ended: "مشاهده پایان یافت",
  session_ended: "نشست پایان یافت",
  admin_ended: "مشاهده توسط مدیر پایان یافت",
  session_not_active: "نشست فعال نیست",
  owner_not_connected: "کاربر نشست در این لحظه متصل نیست",
  observer_ticket_used: "این بلیت مشاهده قبلاً استفاده شده است",
  observer_consent_timeout: "درخواست مشاهده در زمان مقرر تأیید نشد",
  observer_denied: "کاربر نشست درخواست مشاهده را رد کرد",
  auth_session_revoked: "نشست مدیریت شما منقضی شده است",
};

export function SessionObserverPage() {
  const { id = "" } = useParams<{ id: string }>();
  const [ticket] = React.useState(readTicket);
  const [status, setStatus] = React.useState<ObserverStatus>("connecting");
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [endedReason, setEndedReason] = React.useState("نشست پایان یافت");
  const [dimensions, setDimensions] = React.useState<{ width: number; height: number } | null>(null);
  const [metrics, setMetrics] = React.useState<{ fps: number; width: number; height: number } | null>(null);
  const [observeUntil, setObserveUntil] = React.useState<string | null>(null);

  const socketRef = React.useRef<WebSocket | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const dimensionsRef = React.useRef<{ width: number; height: number } | null>(null);
  const pendingRef = React.useRef<Uint8Array | null>(null);
  const decodingRef = React.useRef(false);
  const endedRef = React.useRef(false);
  const lastFrameSeqRef = React.useRef(-1);
  const awaitFullFrameRef = React.useRef(false);

  React.useEffect(() => {
    // Drop the fragment (or fallback query ticket) from the address bar after
    // reading it. The grant is short-lived and single-use, but it should not
    // sit in visible history.
    const url = new URL(window.location.href);
    if (url.hash || url.searchParams.has("ticket")) {
      url.hash = "";
      url.searchParams.delete("ticket");
      window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    }
  }, []);

  const finish = React.useCallback((reason: string) => {
    if (endedRef.current) return;
    endedRef.current = true;
    setEndedReason(reason);
    setStatus("ended");
    try {
      socketRef.current?.close();
    } catch {
      /* already closing */
    }
    // Auto-exit only works for a script-opened tab; the button remains for
    // browsers that refuse programmatic close.
    window.setTimeout(() => {
      try {
        window.close();
      } catch {
        /* ignored */
      }
    }, 4000);
  }, []);

  const applyFrame = React.useCallback(async (payload: Uint8Array) => {
    const decoded = decodeAgentFrame(payload);
    if (!decoded) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { header, image } = decoded;
    const partial = header.partial === true;
    const fullWidth = partial ? (header.fullWidth ?? 0) : header.width;
    const fullHeight = partial ? (header.fullHeight ?? 0) : header.height;
    if (!Number.isInteger(fullWidth) || !Number.isInteger(fullHeight) || fullWidth < 2 || fullHeight < 2) return;
    if (partial) {
      if (
        awaitFullFrameRef.current ||
        dimensionsRef.current?.width !== fullWidth ||
        dimensionsRef.current?.height !== fullHeight ||
        canvas.width !== fullWidth ||
        canvas.height !== fullHeight ||
        header.seq !== lastFrameSeqRef.current + 1
      ) {
        awaitFullFrameRef.current = true;
        return;
      }
    } else {
      awaitFullFrameRef.current = false;
      const previous = dimensionsRef.current;
      if (!previous || previous.width !== fullWidth || previous.height !== fullHeight) {
        dimensionsRef.current = { width: fullWidth, height: fullHeight };
        setDimensions({ width: fullWidth, height: fullHeight });
      }
      if (canvas.width !== fullWidth || canvas.height !== fullHeight) {
        canvas.width = fullWidth;
        canvas.height = fullHeight;
      }
    }
    const mime = header.format === "webp" ? "image/webp" : "image/jpeg";
    const bytes =
      image.byteOffset === 0 && image.byteLength === image.buffer.byteLength
        ? image.buffer
        : image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength);
    const bitmap = await createImageBitmap(new Blob([bytes as ArrayBuffer], { type: mime }));
    const context = canvas.getContext("2d", { alpha: false });
    if (context) {
      context.imageSmoothingEnabled = true;
      if (partial && header.tiles?.length) {
        for (const tile of header.tiles as FrameTile[]) {
          const tw = Math.max(1, Math.min(tile.w, fullWidth - tile.x));
          const th = Math.max(1, Math.min(tile.h, fullHeight - tile.y));
          context.drawImage(bitmap, tile.ax, tile.ay, tw, th, tile.x, tile.y, tw, th);
        }
      } else {
        const x = partial ? Math.max(0, Math.min(header.x ?? 0, fullWidth - header.width)) : 0;
        const y = partial ? Math.max(0, Math.min(header.y ?? 0, fullHeight - header.height)) : 0;
        context.drawImage(bitmap, x, y, header.width, header.height);
      }
    }
    bitmap.close();
    if (header.seq !== undefined) lastFrameSeqRef.current = header.seq;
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
          const message = JSON.parse(event.data) as ServerToClient;
          if (message.type === "ready") {
            setStatus("connected");
            setError(null);
            setDimensions({ width: message.width, height: message.height });
            dimensionsRef.current = { width: message.width, height: message.height };
            if (message.expiresAt) setObserveUntil(message.expiresAt);
          } else if (message.type === "status") {
            if (message.status === "ended" || message.status === "failed") {
              finish(message.reason ? `نشست پایان یافت: ${message.reason}` : "نشست پایان یافت");
            } else if (message.status === "disconnected") {
              setStatus("disconnected");
            } else if (message.status === "running") {
              setStatus("connected");
            }
          } else if (message.type === "metrics") {
            setMetrics({ fps: Math.round(message.fps), width: message.width, height: message.height });
          } else if (message.type === "notice") {
            setNotice(message.message);
          } else if (message.type === "error") {
            setError(message.message);
            if (message.code === "SESSION_NOT_ACTIVE") finish(message.message);
          }
        } catch {
          /* ignore malformed control messages */
        }
        return;
      }
      if (event.data instanceof ArrayBuffer) {
        const payload = new Uint8Array(event.data);
        const decoded = decodeAgentFrame(payload);
        if (decoded?.header.partial) {
          if (awaitFullFrameRef.current || pendingRef.current) {
            awaitFullFrameRef.current = true;
            return;
          }
          pendingRef.current = payload;
          void drainFrames().catch(() => undefined);
          return;
        }
        pendingRef.current = payload;
        awaitFullFrameRef.current = false;
        void drainFrames().catch(() => undefined);
      }
    },
    [drainFrames, finish],
  );

  React.useEffect(() => {
    if (!id || !ticket) {
      setStatus("error");
      setError("بلیت مشاهده در نشانی وجود ندارد. از صفحه‌ی نشست‌های زنده دوباره تلاش کنید.");
      return;
    }
    let socket: WebSocket | null = null;
    let pingTimer: number | null = null;
    // Defer one task so React StrictMode's development remount cancels the
    // first attempt before it consumes the single-use observer ticket.
    const connectTimer = window.setTimeout(() => {
      const current = new WebSocket(wsUrl(`/ws/session/${id}`), [`npv1.${ticket}`]);
      socket = current;
      socketRef.current = current;
      current.binaryType = "arraybuffer";
      pingTimer = window.setInterval(() => {
        if (current.readyState === WebSocket.OPEN) current.send(JSON.stringify({ type: "ping", ts: Date.now() }));
      }, 8000);
      current.onmessage = handleMessage;
      current.onclose = (event) => {
        if (pingTimer !== null) window.clearInterval(pingTimer);
        pingTimer = null;
        if (endedRef.current) return;
        if (event.code === 4000 || event.code === 4008) {
          finish(CLOSE_REASON_FA[event.reason] ?? (event.reason || "مشاهده به پایان رسید"));
        } else if (event.code === 4003) {
          setStatus("error");
          setError(CLOSE_REASON_FA[event.reason] ?? "اجازه‌ی مشاهده باطل شده است. دوباره از مدیر نشست درخواست کنید.");
        } else if (event.code === 4004) {
          setStatus("error");
          setError("نشست یافت نشد یا به سازمان دیگری تعلق دارد.");
        } else if (event.code === 4009) {
          setStatus("error");
          setError("میزبان این نشست آفلاین است.");
        } else {
          setStatus("error");
          setError(event.reason || "ارتباط مشاهده قطع شد.");
        }
      };
      current.onerror = () => setError("خطای ارتباط با دروازه‌ی نشست");
    }, 0);
    return () => {
      window.clearTimeout(connectTimer);
      if (pingTimer !== null) window.clearInterval(pingTimer);
      socket?.close();
    };
  }, [finish, handleMessage, id, ticket]);

  const exit = () => {
    try {
      window.close();
    } catch {
      /* ignore */
    }
    // The opener may be gone; fall back to the admin session list.
    window.setTimeout(() => window.location.assign("/admin/sessions"), 150);
  };

  const remainingLabel = observeUntil
    ? new Date(observeUntil).toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="grid size-8 place-items-center rounded-control border-line border-brand/40 bg-brand/10 text-brand">
            <Eye className="size-4" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm font-semibold leading-tight">مشاهده‌ی فقط‌خواندنی نشست</p>
            <p className="text-[10px] text-muted-foreground">
              {dimensions ? `${dimensions.width}×${dimensions.height}` : "در انتظار تصویر"}
              {metrics ? ` · ${metrics.fps} FPS` : ""}
              {remainingLabel ? ` · پایان خودکار ${remainingLabel}` : ""}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={status === "connected" ? "success" : status === "error" || status === "ended" ? "destructive" : "secondary"}>
            {STATUS_LABEL[status]}
          </Badge>
          <Button variant="outline" size="sm" onClick={exit}>
            <LogOut className="size-4" /> خروج
          </Button>
        </div>
      </header>

      <div role="status" className="flex items-start gap-2 border-b border-warning/40 bg-warning/10 px-4 py-2 text-xs text-warning">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          این پنجره فقط تصویر نشست را نمایش می‌دهد. ورودی، کلیپ‌بورد، فایل و کنترل پنجره ارسال نمی‌شود؛ هر تلاش از این نوع
          رد می‌شود و نخستین تلاش در رویدادهای امنیتی ثبت می‌گردد. کاربر نشست پیش از اتصال، پیام آگاه‌سازی دریافت کرده است.
        </p>
      </div>

      {notice && (
        <div role="status" className="border-b border-border bg-card px-4 py-1.5 text-xs text-muted-foreground">
          {notice}
        </div>
      )}

      {error && (
        <div role="alert" className="flex items-center gap-2 border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-xs text-destructive">
          <XCircle className="size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <main className="relative flex flex-1 items-center justify-center overflow-hidden bg-black p-2">
        <canvas
          ref={canvasRef}
          className="max-h-[calc(100vh-9rem)] max-w-full object-contain"
          aria-label="جریان تصویر نشست؛ فقط مشاهده"
        />
        {(status === "connecting" || status === "ended" || status === "error") && (
          <div className="absolute inset-0 grid place-items-center bg-black/70 p-6 text-center text-sm text-slate-100">
            <div className="max-w-md space-y-3">
              {status === "connecting" && (
                <p className="flex items-center justify-center gap-2">
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" /> در حال اتصال به نشست…
                </p>
              )}
              {status === "ended" && (
                <>
                  <p className="font-semibold">{endedReason}</p>
                  <p className="text-xs text-slate-300">مشاهده‌ی فقط‌خواندنی به‌صورت خودکار بسته می‌شود.</p>
                  <Button variant="outline" size="sm" onClick={exit}>بازگشت به نشست‌ها</Button>
                </>
              )}
              {status === "error" && (
                <>
                  <p className="font-semibold">مشاهده برقرار نشد</p>
                  <Button variant="outline" size="sm" onClick={exit}>بازگشت به نشست‌ها</Button>
                </>
              )}
            </div>
          </div>
        )}
        {status === "disconnected" && (
          <div className="absolute inset-x-0 top-0 bg-amber-500/90 px-4 py-1.5 text-center text-xs text-black" role="status">
            ارتباط میزبان قطع شده است؛ تا اتصال دوباره منتظر بمانید.
          </div>
        )}
      </main>
    </div>
  );
}
