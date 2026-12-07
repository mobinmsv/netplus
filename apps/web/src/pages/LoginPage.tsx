import * as React from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Building2, Fingerprint, KeyRound, Loader2, LockKeyhole, Network, ShieldCheck, Terminal, UserRound } from "lucide-react";
import { Badge, Button, Field, Input } from "@netplus/ui";
import { useBranding } from "../components/BrandingFooter";
import { ApiError, get } from "../lib/api";
import { useAuth } from "../lib/auth";
import { readableForeground } from "../lib/format";
import { useI18n } from "../lib/i18n";
import type { OidcStatus } from "../lib/types";
import { passkeyErrorMessage, passkeysSupported } from "../lib/webauthn";

type MfaMode = "totp" | "recovery";

export function LoginPage() {
  const { user, login, loginWithDirectory, loginWithPasskey } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const branding = useBranding();
  const [sso, setSso] = React.useState<OidcStatus | null>(null);
  const [directory, setDirectory] = React.useState<{ enabled: boolean; providerName: string | null } | null>(null);
  const [identifier, setIdentifier] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [totp, setTotp] = React.useState("");
  const [recovery, setRecovery] = React.useState("");
  const [mfaRequired, setMfaRequired] = React.useState(false);
  const [mfaMode, setMfaMode] = React.useState<MfaMode>("totp");
  const [error, setError] = React.useState<string | null>(null);
  const [ssoError, setSsoError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [passkeyBusy, setPasskeyBusy] = React.useState(false);
  const [directoryBusy, setDirectoryBusy] = React.useState(false);
  const [passkeySupported] = React.useState(() => passkeysSupported());

  React.useEffect(() => {
    get<OidcStatus>("/auth/oidc/status")
      .then(setSso)
      .catch(() => undefined);
    get<{ enabled: boolean; providerName: string | null }>("/auth/directory/status")
      .then(setDirectory)
      .catch(() => undefined);
  }, []);

  const oidcErrorCode = searchParams.get("oidc_error");
  React.useEffect(() => {
    if (!oidcErrorCode) {
      setSsoError(null);
      return;
    }
    const known = [
      "OIDC_NOT_CONFIGURED",
      "OIDC_UNAVAILABLE",
      "OIDC_CALLBACK_INVALID",
      "OIDC_TRANSACTION_INVALID",
      "OIDC_EXCHANGE_FAILED",
      "OIDC_EMAIL_UNVERIFIED",
      "OIDC_PROVISIONING_DISABLED",
      "OIDC_ACCOUNT_NOT_LINKED",
      "OIDC_DEFAULT_ROLE_INVALID",
      "ACCOUNT_DISABLED",
      "ACCOUNT_LOCKED",
    ];
    const key = known.includes(oidcErrorCode) ? oidcErrorCode : "GENERIC";
    setSsoError(t(`login.ssoError.${key}`, t("login.ssoError.GENERIC")));
  }, [oidcErrorCode, t]);

  if (user) {
    const target = (location.state as { from?: string } | null)?.from;
    return <Navigate to={target ?? (user.permissions.length ? "/admin" : "/")} replace />;
  }

  const finishLogin = (loggedIn: { mustChangePassword: boolean; permissions: string[] }) => {
    const from = (location.state as { from?: string } | null)?.from;
    navigate(from ?? (loggedIn.permissions.length ? "/admin" : "/"), { replace: true });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const loggedIn = await login({
        identifier,
        password,
        ...(mfaRequired ? (mfaMode === "totp" ? { totp } : { recoveryCode: recovery }) : {}),
      });
      finishLogin(loggedIn);
    } catch (err) {
      if (err instanceof ApiError && err.code === "MFA_REQUIRED") {
        setMfaRequired(true);
        setError(null);
        requestAnimationFrame(() => document.getElementById("mfa-code")?.focus());
      } else {
        setError(err instanceof Error ? err.message : t("login.error"));
      }
    } finally {
      setBusy(false);
    }
  };

  const submitDirectory = async () => {
    setDirectoryBusy(true);
    setError(null);
    try {
      finishLogin(await loginWithDirectory({ identifier: identifier.trim(), password }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("login.error"));
    } finally {
      setDirectoryBusy(false);
    }
  };

  const submitPasskey = async () => {
    setPasskeyBusy(true);
    setError(null);
    try {
      finishLogin(await loginWithPasskey(identifier.trim() || undefined));
    } catch (err) {
      setError(passkeyErrorMessage(err, t("login.error")));
    } finally {
      setPasskeyBusy(false);
    }
  };

  const startSso = () => {
    if (!sso?.startUrl) return;
    const from = (location.state as { from?: string } | null)?.from;
    const target = from ? `${sso.startUrl}?returnTo=${encodeURIComponent(from)}` : sso.startUrl;
    window.location.assign(target);
  };

  return (
    <div
      className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]"
      style={branding ? ({ "--primary": branding.primaryColor, "--primary-foreground": readableForeground(branding.primaryColor) } as React.CSSProperties) : undefined}
    >
      <section className="relative hidden overflow-hidden border-e border-border bg-card/40 p-10 lg:flex lg:flex-col lg:justify-between">
        <div className="absolute inset-0 opacity-70 [background-image:var(--backdrop)]" aria-hidden="true" />
        <div className="relative">
          <div className="flex items-center gap-3">
            {branding?.logoUrl ? (
              <img src={branding.logoUrl} alt="" className="size-11 shrink-0 object-contain" />
            ) : (
              <span className="grid size-11 place-items-center rounded-control border-line border-brand/40 bg-brand/10 text-brand">
                <Terminal className="size-6" />
              </span>
            )}
            <div>
              <p className="font-display text-lg font-semibold">{branding?.organizationName?.trim() || "نت پلاس"}</p>
              <p className="terminal-label">REMOTEACCESS ENTERPRISE / v0.1.0</p>
            </div>
          </div>
          <div className="mt-20 max-w-lg">
            <Badge variant="brand" className="mb-4">دسترسی کنترل‌شده، نه دسترسی باز</Badge>
            <p className="text-3xl font-semibold leading-[1.35]">
              {branding?.bootTitle?.trim() || (
                <>
                  ویندوز سازمان شما،
                  <br />
                  پشت یک مرز امن و قابل‌ممیزی.
                </>
              )}
            </p>
            <p className="mt-4 max-w-md text-sm leading-8 text-muted-foreground">
              {branding?.bootSubtitle?.trim() ||
                "برنامه‌ها بر اساس هویت، گروه و سیاست منتشر می‌شوند. هر اجرا با مجوز کوتاه‌عمر و امضاشده انجام می‌شود و هر نشست قابل ردیابی است."}
            </p>
          </div>
        </div>
        <div className="relative grid gap-3 text-xs text-muted-foreground sm:grid-cols-2">
          <div className="rounded-surface border-line border-border bg-background/60 p-3">
            <ShieldCheck className="mb-2 size-4 text-brand" />
            مجوز در سمت سرور اعمال می‌شود؛ پنهان‌کردن آیکون امنیت نیست.
          </div>
          <div className="rounded-surface border-line border-border bg-background/60 p-3">
            <LockKeyhole className="mb-2 size-4 text-primary" />
            رمزها و رازهای دومرحله‌ای به‌صورت رمزنگاری‌شده نگهداری می‌شوند.
          </div>
        </div>
      </section>

      <main className="flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center justify-between lg:hidden">
            <div className="flex items-center gap-2">
              {branding?.logoUrl ? (
                <img src={branding.logoUrl} alt="" className="size-9 shrink-0 object-contain" />
              ) : (
                <span className="grid size-9 place-items-center rounded-control border-line border-brand/40 bg-brand/10 text-brand">
                  <Terminal className="size-5" />
                </span>
              )}
              <span className="font-semibold">{branding?.organizationName?.trim() || "نت پلاس"}</span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              lang={locale === "fa" ? "en" : "fa"}
              onClick={() => setLocale(locale === "fa" ? "en" : "fa")}
            >
              {locale === "fa" ? "English" : "فارسی"}
            </Button>
          </div>

          {branding?.maintenanceMode && (
            <div className="mb-4 rounded-control border-line border-warning/40 bg-warning/10 p-3 text-xs leading-6 text-warning">
              سامانه در حال تعمیرات برنامه‌ریزی‌شده است. ممکن است اجرای برنامه‌ها موقتاً در دسترس نباشد.
            </div>
          )}
          {branding?.announcement && (
            <div className="mb-4 rounded-control border-line border-border bg-card p-3 text-xs leading-6 text-muted-foreground">{branding.announcement}</div>
          )}

          <div className="mb-6">
            <p className="terminal-label mb-2">{branding?.organizationName ?? "NETPLUS"}</p>
            <h1 className="text-2xl font-semibold">{branding?.loginTitle?.trim() || t("login.title")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{branding?.loginSubtitle?.trim() || t("login.subtitle")}</p>
          </div>

          {sso?.configured && (
            <div className="mb-5 space-y-3">
              <Button type="button" variant="outline" size="lg" className="w-full" onClick={startSso}>
                <Building2 />
                {t("login.sso")}
                {sso.providerName ? <span className="text-muted-foreground">({sso.providerName})</span> : null}
              </Button>
              <p className="text-center text-[11px] leading-5 text-muted-foreground">{t("login.ssoHint")}</p>
              <div className="flex items-center gap-3 text-[11px] text-muted-foreground" aria-hidden="true">
                <span className="h-px flex-1 bg-border" />
                <span>{t("login.orPassword")}</span>
                <span className="h-px flex-1 bg-border" />
              </div>
            </div>
          )}

          {ssoError && (
            <p role="alert" className="mb-4 rounded-control border-line border-destructive/40 bg-destructive/10 px-3 py-2 text-xs leading-6 text-destructive">
              {ssoError}
            </p>
          )}

          <form onSubmit={submit} className="space-y-4" noValidate aria-busy={busy}>
            <Field label={t("login.identifier")} htmlFor="identifier">
              <div className="relative">
                <UserRound className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="identifier"
                  name="identifier"
                  dir="ltr"
                  autoComplete="username"
                  className="ps-9"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  required
                  autoFocus
                  placeholder="name@company.ir"
                />
              </div>
            </Field>
            <Field label={t("login.password")} htmlFor="password">
              <div className="relative">
                <KeyRound className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="password"
                  name="password"
                  type="password"
                  dir="ltr"
                  autoComplete="current-password"
                  className="ps-9"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  placeholder="••••••••••••"
                />
              </div>
            </Field>

            {mfaRequired && mfaMode === "totp" && (
              <Field label={t("login.mfa")} htmlFor="mfa-code" hint="کد ۶ رقمی برنامه‌ی احراز هویت">
                <Input
                  id="mfa-code"
                  name="totp"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  aria-describedby="mfa-code-hint"
                  className="text-center tracking-[0.4em]"
                  value={totp}
                  onChange={(e) => setTotp(e.target.value.replace(/\D/g, ""))}
                  required
                />
              </Field>
            )}
            {mfaRequired && mfaMode === "recovery" && (
              <Field label={t("login.recovery")} htmlFor="recovery-code">
                <Input
                  id="recovery-code"
                  dir="ltr"
                  autoComplete="one-time-code"
                  className="text-center tracking-wider"
                  value={recovery}
                  onChange={(e) => setRecovery(e.target.value.toUpperCase())}
                  required
                />
              </Field>
            )}

            {error && (
              <p role="alert" className="rounded-control border-line border-destructive/40 bg-destructive/10 px-3 py-2 text-xs leading-6 text-destructive">
                {error}
              </p>
            )}

            <Button type="submit" className="w-full" size="lg" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <LockKeyhole />}
              {mfaRequired ? "تأیید و ورود" : t("login.submit")}
            </Button>

            {mfaRequired && (
              <button
                type="button"
                className="w-full text-center text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
                onClick={() => {
                  setMfaMode(mfaMode === "totp" ? "recovery" : "totp");
                  setError(null);
                }}
              >
                {mfaMode === "totp" ? t("login.useRecovery") : t("login.useTotp")}
              </button>
            )}

            {directory?.enabled && (
              <div className="space-y-2 border-t border-border pt-4">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  size="lg"
                  onClick={() => void submitDirectory()}
                  disabled={busy || directoryBusy || !identifier || !password}
                >
                  {directoryBusy ? <Loader2 className="animate-spin" /> : <Network />}
                  ورود با حساب دایرکتوری{directory.providerName ? ` (${directory.providerName})` : ""}
                </Button>
                <p className="text-center text-[11px] leading-5 text-muted-foreground">
                  ورود با حساب LDAP / Active Directory سازمان. حساب‌های دارای تأیید دومرحله‌ای محلی از این مسیر پشتیبانی نمی‌شوند.
                </p>
              </div>
            )}

            {passkeySupported && (
              <div className="space-y-3 border-t border-border pt-4">
                <div className="flex items-center gap-3 text-[11px] text-muted-foreground" aria-hidden="true">
                  <span className="h-px flex-1 bg-border" />
                  <span>{t("login.or")}</span>
                  <span className="h-px flex-1 bg-border" />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  size="lg"
                  onClick={() => void submitPasskey()}
                  disabled={busy || passkeyBusy}
                  aria-describedby="passkey-login-hint"
                >
                  {passkeyBusy ? <Loader2 className="animate-spin" /> : <Fingerprint />}
                  {t("login.passkey")}
                </Button>
                <p id="passkey-login-hint" className="text-center text-[11px] leading-5 text-muted-foreground">
                  {t("login.passkeyHint")}
                </p>
              </div>
            )}
          </form>

          <p className="mt-8 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
            <ShieldCheck className="size-3.5 text-brand" />
            اتصال امن · نشست‌ها در سمت سرور قابل ابطال هستند
          </p>
          <p className="mt-2 text-center text-[11px] text-muted-foreground">
            <a href="/docs/security" className="hover:text-foreground">
              راهنمای امنیت
            </a>
            <span className="mx-2">·</span>
            <a href="/docs/support" className="hover:text-foreground">
              پشتیبانی
            </a>
          </p>
          {branding?.copyrightText && (
            <p className="mt-2 text-center text-[11px] text-muted-foreground">{branding.copyrightText}</p>
          )}
        </div>
      </main>
    </div>
  );
}
