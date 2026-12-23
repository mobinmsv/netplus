import * as React from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Building2, CircleAlert, Eye, EyeOff, Fingerprint, KeyRound, Loader2, LockKeyhole, MonitorSmartphone, Network, ShieldCheck, UserRound } from "lucide-react";
import { Badge, Button, Field, Input } from "@netplus/ui";
import { useBranding } from "../components/BrandingFooter";
import { ApiError, get } from "../lib/api";
import { useAuth } from "../lib/auth";
import { readableForeground } from "../lib/format";
import { useI18n } from "../lib/i18n";
import type { OidcStatus } from "../lib/types";
import { passkeyErrorMessage, passkeysSupported } from "../lib/webauthn";
import { BrandGlyph } from "../components/common";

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
  const [showPassword, setShowPassword] = React.useState(false);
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
      "OIDC_USERNAME_REQUIRED",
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

  const heroFeatures = [
    { icon: MonitorSmartphone, text: t("login.feature1") },
    { icon: ShieldCheck, text: t("login.feature2") },
    { icon: LockKeyhole, text: t("login.feature3") },
  ];

  return (
    <div
      className="relative grid min-h-dvh bg-background lg:grid-cols-[1.08fr_0.92fr]"
      style={branding ? ({ "--primary": branding.primaryColor, "--primary-foreground": readableForeground(branding.primaryColor) } as React.CSSProperties) : undefined}
    >
      <section className="relative hidden overflow-hidden border-e border-border bg-card/35 p-10 lg:flex lg:flex-col lg:justify-between xl:p-14">
        <div className="pointer-events-none absolute inset-0 opacity-60 [background-image:var(--backdrop)]" aria-hidden="true" />
        <div className="pointer-events-none absolute -top-40 start-1/3 size-[34rem] rounded-full bg-primary/10 blur-3xl" aria-hidden="true" />
        <div className="relative">
          <div className="flex items-center gap-3">
            {branding?.logoUrl ? (
              <img src={branding.logoUrl} alt="" className="size-12 shrink-0 object-contain" />
            ) : (
              <BrandGlyph size="lg" />
            )}
            <div>
              <p className="font-display text-lg font-semibold">{branding?.organizationName?.trim() || t("brand.name")}</p>
              <p className="mt-0.5 text-xs leading-6 text-muted-foreground">{t("brand.tagline")}</p>
            </div>
          </div>
          <div className="mt-20 max-w-xl">
            <Badge variant="brand" className="mb-5 rounded-full border border-brand/25 bg-brand/10 px-3 py-1">
              {t("login.heroBadge")}
            </Badge>
            <p className="font-display text-3xl font-semibold leading-[1.45] xl:text-4xl">
              {branding?.bootTitle?.trim() || t("login.heroTitle")}
            </p>
            <p className="mt-5 max-w-lg text-base leading-8 text-muted-foreground">
              {branding?.bootSubtitle?.trim() || t("login.heroSubtitle")}
            </p>
            <ul className="mt-8 space-y-3">
              {heroFeatures.map((feature) => (
                <li key={feature.text} className="flex items-center gap-3 text-sm leading-7 text-foreground/90">
                  <span className="grid size-9 shrink-0 place-items-center rounded-control border-line border-border bg-background/70 text-brand">
                    <feature.icon className="size-4" aria-hidden="true" />
                  </span>
                  {feature.text}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="relative flex items-center gap-2 text-xs leading-6 text-muted-foreground">
          <ShieldCheck className="size-4 text-brand" aria-hidden="true" />
          {t("login.securityNote")}
        </div>
      </section>

      <main className="flex items-center justify-center px-5 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center justify-between lg:hidden">
            <div className="flex items-center gap-2.5">
              {branding?.logoUrl ? (
                <img src={branding.logoUrl} alt="" className="size-10 shrink-0 object-contain" />
              ) : (
                <BrandGlyph size="sm" />
              )}
              <span className="font-display text-base font-semibold">{branding?.organizationName?.trim() || t("brand.name")}</span>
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
            <div className="mb-4 flex items-start gap-2.5 rounded-control border-line border-warning/40 bg-warning/10 p-3.5 text-sm leading-7 text-warning">
              <CircleAlert className="mt-1 size-4 shrink-0" aria-hidden="true" />
              <span>سامانه در حال تعمیرات برنامه‌ریزی‌شده است. ممکن است اجرای برنامه‌ها موقتاً در دسترس نباشد.</span>
            </div>
          )}
          {branding?.announcement && (
            <div className="mb-4 rounded-control border-line border-border bg-card p-3.5 text-sm leading-7 text-muted-foreground">{branding.announcement}</div>
          )}

          <div className="mb-7">
            <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-brand">
              <span className="size-1.5 rounded-full bg-brand" aria-hidden="true" />
              {t("brand.name")}
            </p>
            <h1 className="font-display text-3xl font-semibold leading-tight">{branding?.loginTitle?.trim() || t("login.title")}</h1>
            <p className="mt-2 text-sm leading-7 text-muted-foreground">{branding?.loginSubtitle?.trim() || t("login.subtitle")}</p>
          </div>

          {sso?.configured && (
            <div className="mb-5 space-y-3">
              <Button type="button" variant="outline" size="lg" className="w-full" onClick={startSso}>
                <Building2 />
                {t("login.sso")}
                {sso.providerName ? <span className="text-muted-foreground">({sso.providerName})</span> : null}
              </Button>
              <p className="text-center text-xs leading-6 text-muted-foreground">{t("login.ssoHint")}</p>
              <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden="true">
                <span className="h-px flex-1 bg-border" />
                <span>{t("login.orPassword")}</span>
                <span className="h-px flex-1 bg-border" />
              </div>
            </div>
          )}

          {ssoError && (
            <p role="alert" className="mb-4 rounded-control border-line border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm leading-7 text-destructive">
              {ssoError}
            </p>
          )}

          <form onSubmit={submit} className="space-y-5" noValidate aria-busy={busy}>
            <Field label={t("login.identifier")} htmlFor="identifier">
              <div className="relative">
                <UserRound className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  id="identifier"
                  name="identifier"
                  dir="ltr"
                  autoComplete="username"
                  className="ps-11"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  required
                  autoFocus
                  placeholder="username"
                />
              </div>
            </Field>
            <Field label={t("login.password")} htmlFor="password">
              <div className="relative">
                <KeyRound className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  dir="ltr"
                  autoComplete="current-password"
                  className="ps-11 pe-14"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  placeholder="••••••••••••"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? t("login.hidePassword") : t("login.showPassword")}
                  aria-pressed={showPassword}
                  className="absolute end-1 top-1/2 size-9 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </Button>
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
              <div role="alert" className="flex items-start gap-2.5 rounded-control border-line border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm leading-7 text-destructive">
                <CircleAlert className="mt-1 size-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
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
                <p className="text-center text-xs leading-6 text-muted-foreground">
                  ورود با حساب دایرکتوری سازمان (LDAP یا Active Directory). حساب‌های دارای ورود دومرحله‌ای محلی از این مسیر پشتیبانی نمی‌شوند.
                </p>
              </div>
            )}

            {passkeySupported && (
              <div className="space-y-3 border-t border-border pt-4">
                <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden="true">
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
                <p id="passkey-login-hint" className="text-center text-xs leading-6 text-muted-foreground">
                  {t("login.passkeyHint")}
                </p>
              </div>
            )}
          </form>

          <p className="mt-8 flex items-center justify-center gap-2 text-center text-xs leading-6 text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-brand" aria-hidden="true" />
            اتصال امن · نشست‌ها در سمت سرور قابل ابطال هستند
          </p>
          {branding?.copyrightText && (
            <p className="mt-2 text-center text-xs text-muted-foreground">{branding.copyrightText}</p>
          )}
        </div>
      </main>
    </div>
  );
}
