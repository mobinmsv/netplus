import * as React from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Loader2,
  Monitor,
  RefreshCw,
} from "lucide-react";
import { Badge, Button } from "@netplus/ui";
import { post, wsUrl } from "../lib/api";
import type { RdpLaunchResponse } from "../../../../packages/shared/src/rdp";
import {
  loadGuacamole,
  type GuacamoleClient,
  type GuacamoleKeyboard,
  type GuacamoleMouse,
} from "../vendor/guacamole/loader";

/**
 * RDP product page (P-050 / TR-003 M3).
 *
 * The page renders **only** when the server has minted a one-time ticket for
 * an assigned target. It never draws a canned desktop, screenshot, placeholder
 * frame or "sample" pixel: the only canvas shown is
 * `Guacamole.Client.getDisplay().getElement()`, fed by the gateway.
 *
 * The capability snapshot is surfaced verbatim. While `productAvailable` is
 * false the page says the real guacd/RDS acceptance is missing instead of
 * implying a working RDP product.
 */
export function RdpSessionPage() {
  const { targetId } = useParams<{ targetId: string }>();
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [phase, setPhase] = React.useState<"loading" | "active" | "error">(
    "loading",
  );
  const [launch, setLaunch] = React.useState<RdpLaunchResponse | null>(null);
  const [message, setMessage] = React.useState("");
  const [pixelsConnected, setPixelsConnected] = React.useState(false);

  React.useEffect(() => {
    if (!targetId) {
      setPhase("error");
      setMessage("شناسه‌ی هدف RDP در نشانی وجود ندارد");
      return;
    }
    let disposed = false;
    let client: GuacamoleClient | null = null;
    let mouse: GuacamoleMouse | null = null;
    let keyboard: GuacamoleKeyboard | null = null;
    let observer: ResizeObserver | null = null;

    setPhase("loading");
    setMessage("");
    setLaunch(null);
    setPixelsConnected(false);

    void (async () => {
      try {
        const response = await post<RdpLaunchResponse>(
          `/rdp/targets/${encodeURIComponent(targetId)}/launch`,
        );
        if (disposed) return;
        setLaunch(response);

        const Guacamole = await loadGuacamole();
        if (disposed) return;
        const container = containerRef.current;
        if (!container) throw new Error("محفظه‌ی نمایشگر RDP آماده نیست");

        const guac = new Guacamole.Client(
          new Guacamole.WebSocketTunnel(wsUrl(response.wsPath)),
        );
        client = guac;
        const display = guac.getDisplay();
        const displayElement = display.getElement();
        displayElement.setAttribute("aria-label", "نمایشگر نشست RDP");
        container.replaceChildren(displayElement);

        const fit = (): void => {
          const width = display.getWidth();
          if (!width) return;
          display.scale(Math.min(container.clientWidth / width, 1));
        };
        display.scale(1);
        display.onresize = (width, height) => {
          guac.sendSize(width, height);
          fit();
        };
        observer = new ResizeObserver(fit);
        observer.observe(container);

        guac.onstatechange = (state) => {
          if (!disposed)
            setPixelsConnected(state === Guacamole.Client.State.CONNECTED);
        };
        guac.onerror = (status) => {
          if (disposed) return;
          setPixelsConnected(false);
          setMessage(
            status?.message
              ? `دروازه‌ی RDP خطا برگرداند: ${status.message}`
              : "دروازه‌ی RDP اتصال را قطع کرد",
          );
        };

        const pointer = new Guacamole.Mouse(displayElement);
        pointer.onmousedown =
          pointer.onmouseup =
          pointer.onmousemove =
            (state) => {
              guac.sendMouseState(state);
            };
        mouse = pointer;

        const keys = new Guacamole.Keyboard(document);
        keys.onkeydown = (keysym) => {
          guac.sendKeyEvent(1, keysym);
          return false;
        };
        keys.onkeyup = (keysym) => {
          guac.sendKeyEvent(0, keysym);
          return false;
        };
        keyboard = keys;

        // Guacamole.WebSocketTunnel appends "?" + this data to the tunnel URL.
        // The ticket is query data, not a reusable password; it is already
        // bound to this cookie session and consumed by the server.
        guac.connect(
          `ticket=${encodeURIComponent(response.ticket)}&target=${encodeURIComponent(response.targetId)}`,
        );
        setPhase("active");
      } catch (error) {
        if (disposed) return;
        setMessage(
          error instanceof Error
            ? error.message
            : "اتصال به دروازه‌ی RDP ناموفق بود",
        );
        setPhase("error");
      }
    })();

    return () => {
      disposed = true;
      observer?.disconnect();
      if (keyboard) {
        keyboard.onkeydown = undefined;
        keyboard.onkeyup = undefined;
      }
      mouse = null;
      keyboard = null;
      try {
        client?.disconnect();
      } catch {
        /* already disconnected */
      }
      containerRef.current?.replaceChildren();
    };
  }, [attempt, targetId]);

  const labNotice = launch && !launch.capabilities.productAvailable;

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-4 p-4" dir="rtl">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="terminal-label mb-1">RDP / GUACAMOLE · P-050</p>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <Monitor className="size-5 text-brand" aria-hidden="true" />
            {launch?.target.name ?? "نشست RDP"}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {launch
              ? `${launch.target.width}×${launch.target.height} · ${launch.target.executionMode === "desktop" ? "دسکتاپ کامل" : "RemoteApp"}`
              : "در حال دریافت بلیت یک‌بارمصرف از سرور"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {labNotice ? <Badge variant="warning">آزمایشگاه</Badge> : null}
          <Button
            variant="outline"
            size="sm"
            asChild={false}
            onClick={() => setAttempt((value) => value + 1)}
          >
            <RefreshCw aria-hidden="true" /> تلاش دوباره
          </Button>
          <Button
            variant="ghost"
            size="sm"
            asChild={false}
            onClick={() => window.history.back()}
          >
            <ArrowRight aria-hidden="true" /> بازگشت
          </Button>
        </div>
      </header>

      {labNotice ? (
        <div
          className="flex items-start gap-2 rounded-surface border border-warning/40 bg-warning/10 p-3 text-sm"
          role="status"
        >
          <AlertTriangle
            className="mt-0.5 size-4 shrink-0 text-warning"
            aria-hidden="true"
          />
          <div>
            <p className="font-medium">
              این صفحه یک برش سروری آزمایشگاهی است، نه RDP پذیرفته‌شده.
            </p>
            <p className="mt-1 text-xs leading-6 text-muted-foreground">
              guacd واقعی، میزبان Windows RDS و CAL پذیرفته نشده‌اند. هیچ پیکسلی
              توسط نت‌پلاس جعل نمی‌شود؛ تصویر فقط از دروازه‌ی گوآکاموله می‌آید و
              تا زمان دریافت دستور
              <span dir="ltr" className="mx-1 font-mono text-[11px]">
                sync
              </span>
              صفحه خالی می‌ماند. ردیف TR-003 همچنان BLOCKED است.
            </p>
          </div>
        </div>
      ) : null}

      {phase === "error" ? (
        <div
          className="grid gap-3 rounded-surface border-line border-destructive/40 bg-card p-6"
          role="alert"
        >
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle
              className="size-5 text-destructive"
              aria-hidden="true"
            />
            نشست RDP باز نشد
          </div>
          <p className="text-sm leading-7 text-muted-foreground">{message}</p>
          <div className="flex gap-2">
            <Button onClick={() => setAttempt((value) => value + 1)}>
              <RefreshCw aria-hidden="true" /> دریافت بلیت تازه
            </Button>
            <Button
              variant="outline"
              asChild={false}
              onClick={() => window.location.assign("/")}
            >
              بازگشت به پرتال
            </Button>
          </div>
        </div>
      ) : (
        <section
          className="relative grid min-h-[320px] place-items-center overflow-auto rounded-surface border-line bg-black"
          aria-busy={phase === "loading"}
          aria-label="نمایشگر نشست RDP"
        >
          {phase === "loading" ? (
            <p
              className="flex items-center gap-2 text-sm text-white/80"
              role="status"
            >
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              در حال دریافت بلیت و اتصال به دروازه…
            </p>
          ) : null}
          {phase === "active" && !pixelsConnected ? (
            <p
              className="pointer-events-none absolute inset-x-0 top-2 text-center text-xs text-white/60"
              role="status"
            >
              اتصال برقرار است؛ در انتظار نخستین به‌روزرسانی تصویر از دروازه.
            </p>
          ) : null}
          {phase === "active" && message ? (
            <p
              className="absolute inset-x-0 bottom-2 text-center text-xs text-destructive"
              role="alert"
            >
              {message}
            </p>
          ) : null}
          <div
            ref={containerRef}
            className="max-w-full"
            data-testid="rdp-display"
          />
        </section>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <p>
          بلیت یک‌بارمصرف است و به نشست، کاربر، برنامه و هدف سمت سرور گره خورده
          است؛ میزبان، پورت یا گذرواژه‌ای به مرورگر داده نمی‌شود.
        </p>
        <Link className="text-primary underline" to="/">
          پرتال
        </Link>
      </footer>
    </div>
  );
}
