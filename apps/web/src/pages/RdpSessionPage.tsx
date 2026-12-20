import * as React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, KeyRound, Loader2, Monitor, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge, Button, Field, Input } from "@netplus/ui";
import { post, wsUrl } from "../lib/api";
import type { RdpLaunchResponse } from "../../../../packages/shared/src/rdp";

type Phase = "loading" | "credentials" | "connecting" | "connected" | "ended" | "error";

type IronUserInteraction = import("@devolutions/iron-remote-desktop").UserInteraction;
type IronRemoteDesktopElement = HTMLElement & { module?: unknown };

let ironInit: Promise<typeof import("@devolutions/iron-remote-desktop-rdp")> | null = null;

async function loadIronRdp() {
  const [, rdp] = await Promise.all([
    import("@devolutions/iron-remote-desktop"),
    import("@devolutions/iron-remote-desktop-rdp"),
  ]);
  if (!ironInit) {
    ironInit = rdp
      .init("ERROR")
      .then(() => rdp)
      .catch((error) => {
        ironInit = null;
        throw error;
      });
  }
  const backend = await ironInit;
  return { rdp: backend };
}

function describeError(error: unknown): string {
  let raw = "";
  if (error instanceof Error) raw = error.message;
  else if (typeof error === "string") raw = error;
  else if (error && typeof error === "object") {
    const record = error as {
      message?: unknown;
      kind?: () => unknown;
      backtrace?: () => unknown;
      rdcleanpathDetails?: () => { errorCode?: number; httpStatusCode?: number } | undefined;
      code?: unknown;
    };
    if (typeof record.kind === "function") {
      const kind = Number(record.kind());
      if (kind === 1 || kind === 2) {
        return "ورود ویندوز ناموفق بود. نام کاربری، دامنه و رمز عبور حساب ویندوز را بررسی کنید.";
      }
      if (kind === 3) return "دسترسی به میزبان RDP رد شد.";
      if (kind === 4) {
        const details = record.rdcleanpathDetails?.();
        const errorCode = details?.errorCode;
        if (errorCode === 16384 || errorCode === 16386 || errorCode === 100 || errorCode === 102) {
          return "بلیت اتصال منقضی یا نامعتبر است؛ دوباره تلاش کنید.";
        }
        if (errorCode === 16385) return "مقصد RDP مجاز نیست.";
        if (errorCode === 103 || errorCode === 104) return "میزبان RDP در دسترس نیست.";
        if (errorCode === 105) return "اعتبارسنجی TLS یا گواهی میزبان RDP ناموفق بود.";
        return `دروازهٔ RDP خطا برگرداند${errorCode !== undefined ? ` (کد ${errorCode})` : ""}.`;
      }
      if (kind === 5) return "ارتباط با دروازهٔ RDP برقرار نشد. وضعیت شبکه را بررسی و دوباره تلاش کنید.";
      if (kind === 6) return "مذاکرهٔ پروتکل RDP با میزبان ناموفق بود.";
    }
    if (typeof record.message === "string") raw = record.message;
    else if (typeof record.code === "string") raw = record.code;
    else if (typeof record.backtrace === "function") {
      try {
        raw = String(record.backtrace());
      } catch {
        raw = "";
      }
    }
  }
  if (/logon|credential|password|nla|STATUS_LOGON|401|unauthor/i.test(raw)) {
    return "ورود ویندوز ناموفق بود. نام کاربری، دامنه و رمز عبور حساب ویندوز را بررسی کنید.";
  }
  if (/ticket|rdcleanpath|proxy_auth|expired|revoked/i.test(raw)) {
    return "بلیت اتصال منقضی یا نامعتبر است؛ دوباره تلاش کنید.";
  }
  if (/read frame|not enough bytes|unexpected eof|\beof\b|connection reset|broken pipe|aborted|disconnected|shutdown/i.test(raw)) {
    return "ارتباط نشست RDP قطع شد؛ دوباره تلاش کنید.";
  }
  if (/tls|certificate|fingerprint/i.test(raw)) {
    return "اعتبارسنجی گواهی میزبان RDP ناموفق بود.";
  }
  if (/websocket|network|connect|timeout|closed|fetch/i.test(raw)) {
    return "ارتباط با دروازهٔ RDP برقرار نشد. وضعیت میزبان و دروازه را بررسی و دوباره تلاش کنید.";
  }
  return raw && raw !== "[object Object]" ? raw : "اتصال RDP ناموفق بود.";
}

function statusLabel(phase: Phase): string {
  switch (phase) {
    case "loading":
      return "در حال دریافت بلیت";
    case "credentials":
      return "نیازمند اعتبارنامهٔ ویندوز";
    case "connecting":
      return "در حال اتصال RDP";
    case "connected":
      return "متصل";
    case "ended":
      return "پایان‌یافته";
    case "error":
      return "خطا";
  }
}

function statusVariant(phase: Phase): "success" | "warning" | "destructive" | "secondary" | "outline" {
  if (phase === "connected") return "success";
  if (phase === "connecting" || phase === "loading" || phase === "credentials") return "warning";
  if (phase === "error") return "destructive";
  return "secondary";
}

export function RdpSessionPage() {
  const { targetId = "" } = useParams<{ targetId: string }>();
  const navigate = useNavigate();
  const [phase, setPhase] = React.useState<Phase>("loading");
  const [launch, setLaunch] = React.useState<RdpLaunchResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [username, setUsername] = React.useState("");
  const [domain, setDomain] = React.useState("");
  const [password, setPassword] = React.useState("");

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const elementRef = React.useRef<IronRemoteDesktopElement | null>(null);
  const interactionRef = React.useRef<IronUserInteraction | null>(null);
  const credentialsRef = React.useRef({ username: "", domain: "", password: "" });
  const attemptRef = React.useRef(0);

  const disposeSession = React.useCallback(() => {
    const interaction = interactionRef.current;
    interactionRef.current = null;
    if (interaction) {
      try {
        interaction.shutdown();
      } catch {
        /* already disconnected */
      }
    }
    const element = elementRef.current;
    elementRef.current = null;
    element?.remove();
    containerRef.current?.replaceChildren();
  }, []);

  const loadLaunch = React.useCallback(async () => {
    if (!targetId) {
      setPhase("error");
      setError("شناسهٔ هدف RDP در نشانی وجود ندارد.");
      return;
    }
    attemptRef.current += 1;
    disposeSession();
    setLaunch(null);
    setError(null);
    setPhase("loading");
    try {
      const response = await post<RdpLaunchResponse>(`/rdp/targets/${encodeURIComponent(targetId)}/launch`);
      setLaunch(response);
      setUsername((current) => current || response.credentialHint?.username || "");
      setDomain((current) => current || response.credentialHint?.domain || "");
      setPassword("");
      setPhase("credentials");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "دریافت بلیت RDP ناموفق بود.");
      setPhase("error");
    }
  }, [disposeSession, targetId]);

  React.useEffect(() => {
    void loadLaunch();
    return () => {
      attemptRef.current += 1;
      disposeSession();
    };
  }, [disposeSession, loadLaunch]);

  const connect = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!launch?.destination || phase === "connecting" || phase === "connected") return;
    if (!username.trim() || !password) {
      setError("نام کاربری و رمز عبور ویندوز لازم است.");
      setPhase("credentials");
      return;
    }
    const attempt = attemptRef.current + 1;
    attemptRef.current = attempt;
    setError(null);
    setPhase("connecting");
    credentialsRef.current = { username: username.trim(), domain: domain.trim(), password };
    try {
      const { rdp } = await loadIronRdp();
      if (attemptRef.current !== attempt) return;
      const element = document.createElement("iron-remote-desktop") as IronRemoteDesktopElement;
      element.setAttribute("scale", "fit");
      element.setAttribute("flexcenter", "true");
      element.setAttribute("verbose", "false");
      element.setAttribute("debugwasm", "ERROR");
      element.style.display = "block";
      element.style.width = "100%";
      element.style.height = "100%";
      element.module = rdp.Backend;
      elementRef.current = element;
      const container = containerRef.current;
      if (!container) throw new Error("محفظهٔ نمایشگر RDP آماده نیست");
      container.replaceChildren(element);
      const interaction = await new Promise<IronUserInteraction>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error("آماده‌سازی نمایشگر RDP طول کشید")), 20_000);
        element.addEventListener(
          "ready",
          (readyEvent) => {
            window.clearTimeout(timer);
            const detail = (readyEvent as CustomEvent<{ irgUserInteraction?: IronUserInteraction }>).detail;
            if (!detail?.irgUserInteraction) {
              reject(new Error("نمایشگر RDP آماده نشد"));
              return;
            }
            resolve(detail.irgUserInteraction);
          },
          { once: true },
        );
      });
      if (attemptRef.current !== attempt) {
        element.remove();
        return;
      }
      interactionRef.current = interaction;
      interaction.setEnableClipboard(true);
      const proxyAddress = `${wsUrl(launch.wsPath)}?ticket=${encodeURIComponent(launch.ticket)}&target=${encodeURIComponent(launch.targetId)}`;
      const config = interaction
        .configBuilder()
        .withDestination(launch.destination)
        .withProxyAddress(proxyAddress)
        .withAuthToken(launch.ticket)
        .withExtension(
          rdp.credentialsCallback(() => {
            const saved = credentialsRef.current;
            return {
              username: saved.username,
              password: saved.password,
              ...(saved.domain ? { domain: saved.domain } : {}),
            };
          }),
        )
        .withExtension(rdp.gfxH264(true))
        .withExtension(rdp.clientName("NetPlus"))
        .build();
      const session = await interaction.connect(config);
      if (attemptRef.current !== attempt) {
        interaction.shutdown();
        return;
      }
      credentialsRef.current.password = "";
      setPassword("");
      interaction.setVisibility(true);
      setPhase("connected");
      void session
        .run()
        .then((termination) => {
          if (attemptRef.current !== attempt) return;
          interactionRef.current = null;
          setError(`نشست RDP پایان یافت (${termination.reason()}).`);
          setPhase("ended");
        })
        .catch((cause: unknown) => {
          if (attemptRef.current !== attempt) return;
          interactionRef.current = null;
          setError(describeError(cause));
          setPhase("error");
        });
    } catch (cause) {
      if (attemptRef.current !== attempt) return;
      credentialsRef.current.password = "";
      disposeSession();
      setError(describeError(cause));
      setPhase("error");
    }
  };

  const disconnect = () => {
    attemptRef.current += 1;
    disposeSession();
    setError("اتصال نشست قطع شد.");
    setPhase("ended");
  };

  const busy = phase === "loading" || phase === "connecting";

  return (
    <div className="flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-[oklch(0.1_0.02_268)] text-foreground" dir="rtl">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card/80 px-3 py-2 backdrop-blur">
        <Button variant="ghost" size="sm" onClick={() => navigate("/admin/rdp")} data-testid="rdp-back">
          <ArrowLeft className="size-4 rtl:rotate-180" /> بازگشت
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-sm font-semibold">{launch?.target.name ?? "نشست RDP"}</h1>
            <Badge variant="outline">{launch?.target.executionMode === "remoteapp" ? "RemoteApp" : "دسکتاپ RDP"}</Badge>
          </div>
          <p className="terminal-label truncate">
            {launch?.destination ? `RDP · ${launch.destination}` : "RDP · IronRDP"}
          </p>
        </div>
        <Badge
          variant={statusVariant(phase)}
          className="gap-1"
          role="status"
          aria-live="polite"
          data-testid="rdp-status"
        >
          {busy ? <Loader2 className="size-3 animate-spin" /> : <ShieldCheck className="size-3" />}
          {statusLabel(phase)}
        </Badge>
        {phase === "connected" && (
          <Button variant="outline" size="sm" onClick={disconnect} data-testid="rdp-disconnect">
            قطع اتصال
          </Button>
        )}
      </header>

      <main className="relative min-h-0 flex-1 overflow-hidden bg-black">
        <div
          ref={containerRef}
          className="absolute inset-0"
          data-testid="rdp-stage"
          aria-label="مرحلهٔ نمایشگر RDP"
        />

        {phase !== "connected" && (
          <div className="absolute inset-0 z-10 grid place-items-center overflow-y-auto bg-background/85 p-4 backdrop-blur-sm">
            <div className="w-full max-w-md rounded-surface border border-border bg-card p-5 text-card-foreground shadow-overlay">
              {phase === "loading" && (
                <div className="flex items-center gap-3 text-sm text-muted-foreground" role="status">
                  <Loader2 className="size-4 animate-spin" /> در حال دریافت بلیت امن RDP…
                </div>
              )}

              {phase === "credentials" && launch && (
                <form onSubmit={(event) => void connect(event)} className="space-y-4" data-testid="rdp-credential-form">
                  <div>
                    <h2 className="flex items-center gap-2 text-base font-semibold">
                      <KeyRound className="size-4 text-brand" /> ورود به ویندوز
                    </h2>
                    <p className="mt-1 text-xs leading-6 text-muted-foreground">
                      رمز فقط در حافظهٔ همین مرورگر به IronRDP داده می‌شود و در NetPlus ذخیره یا ثبت نمی‌شود.
                    </p>
                  </div>
                  <Field label="نام کاربری ویندوز" htmlFor="rdp-username">
                    <Input
                      id="rdp-username"
                      dir="ltr"
                      value={username}
                      onChange={(event) => setUsername(event.target.value)}
                      autoComplete="username"
                      required
                      data-testid="rdp-username"
                    />
                  </Field>
                  <Field label="دامنه (اختیاری)" htmlFor="rdp-domain">
                    <Input
                      id="rdp-domain"
                      dir="ltr"
                      value={domain}
                      onChange={(event) => setDomain(event.target.value)}
                      placeholder="WORKGROUP یا دامنه"
                      data-testid="rdp-domain"
                    />
                  </Field>
                  <Field label="رمز عبور ویندوز" htmlFor="rdp-password">
                    <Input
                      id="rdp-password"
                      type="password"
                      dir="ltr"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      autoComplete="current-password"
                      required
                      data-testid="rdp-password"
                    />
                  </Field>
                  {error && (
                    <p role="alert" className="text-xs leading-6 text-destructive" data-testid="rdp-error">
                      {error}
                    </p>
                  )}
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => void loadLaunch()} data-testid="rdp-retry">
                      <RefreshCw className="size-4" /> دریافت بلیت جدید
                    </Button>
                    <Button type="submit" disabled={!password || !username.trim()} data-testid="rdp-connect">
                      <Monitor className="size-4" /> اتصال به {launch.mode === "remoteapp" ? "برنامه" : "دسکتاپ"}
                    </Button>
                  </div>
                </form>
              )}

              {phase === "connecting" && (
                <div className="space-y-2 text-center" role="status">
                  <Loader2 className="mx-auto size-8 animate-spin text-brand" />
                  <p className="text-sm font-medium">در حال برقراری اتصال RDP (TLS / NLA)…</p>
                  <p className="text-xs text-muted-foreground">طی چند ثانیه پنجرهٔ دسکتاپ یا برنامه نمایش داده می‌شود.</p>
                </div>
              )}

              {(phase === "ended" || phase === "error") && (
                <div className="space-y-3 text-center" data-testid="rdp-error-panel">
                  <Monitor className="mx-auto size-8 text-muted-foreground" />
                  <h2 className="text-base font-semibold">
                    {phase === "ended" ? "نشست RDP پایان یافت" : "اتصال RDP برقرار نشد"}
                  </h2>
                  {error && (
                    <p role="alert" className="text-xs leading-6 text-destructive" data-testid="rdp-error">
                      {error}
                    </p>
                  )}
                  <div className="flex justify-center gap-2">
                    <Button variant="outline" onClick={() => void loadLaunch()} data-testid="rdp-retry">
                      <RefreshCw className="size-4" /> تلاش دوباره
                    </Button>
                    <Button onClick={() => navigate("/admin/rdp")}>بازگشت به اهداف RDP</Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
