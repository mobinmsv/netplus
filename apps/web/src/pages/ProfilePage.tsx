import * as React from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, Copy, Fingerprint, KeyRound, Link2, Loader2, RefreshCw, ShieldCheck, Smartphone, Trash2, Unlink } from "lucide-react";
import QRCode from "qrcode";
import { Badge, Button, Card, Dialog, Field, Input, Separator, useToast } from "@netplus/ui";
import { ApiError, del, get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useStepUp, withStepUp } from "../lib/step-up";
import { useI18n } from "../lib/i18n";
import { useTheme } from "../lib/theme";
import { clearSessionCredentials } from "../lib/session-credentials";
import { CopyButton, PageHeader, StatusBadge } from "../components/common";
import { TrustedBrowsersCard } from "../components/TrustedBrowsersCard";
import type { OidcIdentity, WebAuthnCredential } from "../lib/types";
import { enrollPasskey, listPasskeys, passkeyErrorMessage, passkeysSupported, removePasskey } from "../lib/webauthn";

export function ProfilePage() {
  const { user, refresh, logout } = useAuth();
  const { stepUp } = useStepUp();
  const { t, locale, setLocale, digits } = useI18n();
  const { theme, setTheme } = useTheme();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [passwordBusy, setPasswordBusy] = React.useState(false);
  const [passwordError, setPasswordError] = React.useState<string | null>(null);
  const [mfaSetup, setMfaSetup] = React.useState<{ secret: string; otpauthUri: string } | null>(null);
  const [mfaQr, setMfaQr] = React.useState<string | null>(null);
  const [mfaQrError, setMfaQrError] = React.useState<string | null>(null);
  const [mfaCode, setMfaCode] = React.useState("");
  const [recoveryCodes, setRecoveryCodes] = React.useState<string[] | null>(null);
  const [disableOpen, setDisableOpen] = React.useState(false);
  const [mfaDisableCode, setMfaDisableCode] = React.useState("");
  const [mfaDisableError, setMfaDisableError] = React.useState<string | null>(null);
  const [mfaBusy, setMfaBusy] = React.useState(false);
  const [passkeys, setPasskeys] = React.useState<WebAuthnCredential[]>([]);
  const [passkeysSupportedHere] = React.useState(() => passkeysSupported());
  const [passkeyLabel, setPasskeyLabel] = React.useState("");
  const [passkeyBusy, setPasskeyBusy] = React.useState(false);
  const [passkeyError, setPasskeyError] = React.useState<string | null>(null);
  const [passkeyToRemove, setPasskeyToRemove] = React.useState<WebAuthnCredential | null>(null);
  const [identities, setIdentities] = React.useState<OidcIdentity[]>([]);
  const [canUnlinkIdentity, setCanUnlinkIdentity] = React.useState(true);
  const [identityError, setIdentityError] = React.useState<string | null>(null);
  const [identityBusy, setIdentityBusy] = React.useState(false);
  const [identityToRemove, setIdentityToRemove] = React.useState<OidcIdentity | null>(null);

  const loadIdentities = React.useCallback(async () => {
    try {
      const result = await get<{ identities: OidcIdentity[]; canUnlink: boolean }>("/auth/oidc/identities");
      setIdentities(result.identities);
      setCanUnlinkIdentity(result.canUnlink);
      setIdentityError(null);
    } catch {
      // An unavailable SSO listing must not block the rest of the account page.
    }
  }, []);

  const unlinkExternalIdentity = async () => {
    if (!identityToRemove) return;
    setIdentityBusy(true);
    setIdentityError(null);
    try {
      await del(`/auth/oidc/identities/${identityToRemove.id}`);
      setIdentityToRemove(null);
      await loadIdentities();
      toast({ title: t("profile.identityUnlinked"), variant: "default" });
    } catch (err) {
      setIdentityError(err instanceof ApiError ? err.message : t("profile.identityUnlinkFailed"));
      setIdentityToRemove(null);
    } finally {
      setIdentityBusy(false);
    }
  };

  const loadPasskeys = React.useCallback(async () => {
    if (!passkeysSupportedHere) return;
    try {
      setPasskeys(await listPasskeys());
    } catch {
      // A failed list must not block the rest of the account page.
    }
  }, [passkeysSupportedHere]);

  React.useEffect(() => {
    void loadPasskeys();
  }, [loadPasskeys]);

  React.useEffect(() => {
    void loadIdentities();
  }, [loadIdentities]);

  if (!user) return null;

  const addPasskey = async () => {
    setPasskeyBusy(true);
    setPasskeyError(null);
    try {
      const credential = await withStepUp(stepUp, () => enrollPasskey(passkeyLabel));
      setPasskeys((current) => [credential, ...current]);
      setPasskeyLabel("");
      toast({ title: t("profile.passkeyAdded"), variant: "success" });
    } catch (err) {
      setPasskeyError(passkeyErrorMessage(err));
    } finally {
      setPasskeyBusy(false);
    }
  };

  const confirmRemovePasskey = async () => {
    if (!passkeyToRemove) return;
    setPasskeyBusy(true);
    try {
      await withStepUp(stepUp, () => removePasskey(passkeyToRemove.id));
      setPasskeys((current) => current.filter((item) => item.id !== passkeyToRemove.id));
      setPasskeyToRemove(null);
      toast({ title: t("profile.passkeyRemoved"), variant: "default" });
    } catch (err) {
      toast({ title: passkeyErrorMessage(err), variant: "error" });
    } finally {
      setPasskeyBusy(false);
    }
  };

  const formatPasskeyDate = (value: string) =>
    new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", { dateStyle: "medium" }).format(new Date(value));

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (newPassword !== confirm) {
      setPasswordError("رمز جدید و تکرار آن یکسان نیستند.");
      return;
    }
    setPasswordBusy(true);
    try {
      await withStepUp(stepUp, () => post("/auth/change-password", { currentPassword, newPassword }));
      clearSessionCredentials();
      toast({ title: "رمز عبور به‌روزرسانی شد", variant: "success" });
      setCurrentPassword("");
      setNewPassword("");
      setConfirm("");
      await refresh();
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : "تغییر رمز ناموفق بود");
    } finally {
      setPasswordBusy(false);
    }
  };

  const mfaQrUri = mfaSetup?.otpauthUri ?? null;
  React.useEffect(() => {
    let cancelled = false;
    setMfaQr(null);
    setMfaQrError(null);
    if (!mfaQrUri) return;
    QRCode.toDataURL(mfaQrUri, {
      width: 232,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#0b1220", light: "#ffffff" },
    })
      .then((dataUrl) => {
        if (!cancelled) setMfaQr(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setMfaQrError("ساخت بارکد QR ممکن نشد؛ کلید را دستی وارد کنید.");
      });
    return () => {
      cancelled = true;
    };
  }, [mfaQrUri]);

  const startMfa = async () => {
    setMfaBusy(true);
    try {
      const result = await withStepUp(stepUp, () => post<{ secret: string; otpauthUri: string }>("/auth/mfa/setup"));
      setMfaSetup(result);
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "راه‌اندازی دومرحله‌ای ناموفق بود", variant: "error" });
    } finally {
      setMfaBusy(false);
    }
  };

  const enableMfa = async () => {
    setMfaBusy(true);
    try {
      const result = await withStepUp(stepUp, () => post<{ recoveryCodes: string[] }>("/auth/mfa/enable", { code: mfaCode }));
      setRecoveryCodes(result.recoveryCodes);
      setMfaSetup(null);
      setMfaCode("");
      await refresh();
      toast({ title: "ورود دومرحله‌ای فعال شد", variant: "success" });
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "فعال‌سازی ناموفق بود", variant: "error" });
    } finally {
      setMfaBusy(false);
    }
  };

  const disableMfa = async () => {
    const code = mfaDisableCode.trim();
    if (!/^\d{6}$/.test(code)) {
      setMfaDisableError("کد ۶ رقمی برنامه‌ی احراز هویت را کامل وارد کنید.");
      return;
    }
    setMfaDisableError(null);
    setMfaBusy(true);
    try {
      await withStepUp(stepUp, () => post("/auth/mfa/disable", { code }));
      await refresh();
      setDisableOpen(false);
      setMfaDisableCode("");
      toast({ title: "ورود دومرحله‌ای غیرفعال شد", variant: "default" });
    } catch (err) {
      const message = err instanceof Error ? err.message : "غیرفعال‌سازی ناموفق بود";
      setMfaDisableError(message);
      toast({ title: message, variant: "error" });
    } finally {
      setMfaBusy(false);
    }
  };

  return (
    <div className="np-enter mx-auto max-w-4xl">
      <PageHeader
        title={t("profile.title")}
        description="اطلاعات حساب، امنیت ورود و ترجیحات نمایش را مدیریت کنید."
        actions={<StatusBadge status={user.status} />}
      />

      <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
        <Card className="p-5">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-full bg-secondary text-lg font-semibold">{user.displayName.trim().slice(0, 1)}</span>
            <div className="min-w-0">
              <p className="truncate font-semibold">{user.displayName}</p>
              <p className="mono text-xs text-muted-foreground" dir="ltr">@{user.username}</p>
            </div>
          </div>
          <Separator className="my-4" />
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">نقش‌ها</dt>
              <dd className="mt-1 flex flex-wrap gap-1">
                {user.roleKeys.map((role) => (
                  <Badge key={role} variant="secondary">
                    {role}
                  </Badge>
                ))}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">ورود دومرحله‌ای</dt>
              <dd className="mt-1">{user.totpEnabled ? <Badge variant="success">فعال</Badge> : <Badge variant="warning">غیرفعال</Badge>}</dd>
            </div>
          </dl>
          <Separator className="my-4" />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setTheme(theme === "lapis" ? "light" : "lapis")}>
              {theme === "lapis" ? t("settings.theme.light") : t("settings.theme.lapis")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setLocale(locale === "fa" ? "en" : "fa")}>
              {locale === "fa" ? "English" : "فارسی"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void logout().then(() => navigate("/login", { replace: true }));
              }}
            >
              خروج از حساب
            </Button>
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="size-4 text-primary" /> {t("profile.changePassword")}
          </h2>
          <form className="mt-4 space-y-3" onSubmit={changePassword}>
            <Field label={t("profile.currentPassword")} htmlFor="current-password">
              <Input id="current-password" type="password" dir="ltr" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
            </Field>
            <Field label={t("profile.newPassword")} htmlFor="new-password" hint="حداقل ۱۲ نویسه، شامل حروف بزرگ، کوچک و رقم">
              <Input id="new-password" type="password" dir="ltr" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={12} />
            </Field>
            <Field label="تکرار رمز جدید" htmlFor="confirm-password">
              <Input id="confirm-password" type="password" dir="ltr" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            </Field>
            {passwordError && (
              <p role="alert" className="text-sm leading-6 text-destructive">
                {passwordError}
              </p>
            )}
            <Button type="submit" disabled={passwordBusy} className="w-full">
              {passwordBusy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} {t("common.save")}
            </Button>
          </form>
        </Card>

        <Card className="p-5 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Smartphone className="size-4 text-brand" /> {t("profile.mfa")}
              </h2>
              <p className="mt-1 text-xs leading-6 text-muted-foreground">
                با فعال‌سازی TOTP، ورود به حساب علاوه بر رمز عبور به کد ۳۰ ثانیه‌ای نیاز دارد. کدهای بازیابی فقط یک بار نمایش داده می‌شوند.
              </p>
            </div>
            {user.totpEnabled ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setMfaDisableCode("");
                  setMfaDisableError(null);
                  setDisableOpen(true);
                }}
                disabled={mfaBusy}
              >
                {t("profile.disableMfa")}
              </Button>
            ) : (
              <Button size="sm" onClick={() => void startMfa()} disabled={mfaBusy || Boolean(mfaSetup)}>
                {mfaBusy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} {t("profile.enableMfa")}
              </Button>
            )}
          </div>

          {mfaSetup && (
            <div className="mt-4 rounded-surface border-line border-primary/30 bg-primary/5 p-4">
              <p className="text-xs leading-6 text-muted-foreground">
                برنامه‌ی احراز هویت (Google Authenticator، Microsoft Authenticator یا برنامه‌ی سازگار با TOTP) را باز کنید،
                بارکد زیر را اسکن کنید و کد ۶ رقمی را وارد کنید.
              </p>
              <div className="mt-3 grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-start">
                <div className="mx-auto flex min-h-56 min-w-56 flex-col items-center justify-center gap-2 rounded-control border border-border bg-white p-3 text-center">
                  {mfaQr ? (
                    <img
                      src={mfaQr}
                      alt="بارکد QR برای اسکن در برنامه‌ی احراز هویت"
                      className="size-52 max-w-full"
                      data-testid="mfa-qr"
                    />
                  ) : mfaQrError ? (
                    <p role="alert" className="px-2 text-xs leading-6 text-destructive">
                      {mfaQrError}
                    </p>
                  ) : (
                    <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="در حال ساخت بارکد" />
                  )}
                </div>
                <div className="min-w-0 space-y-3">
                  <div>
                    <p className="text-xs text-muted-foreground">یا کلید را دستی وارد کنید:</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <code className="mono break-all rounded-control bg-background px-2 py-1 text-xs" data-testid="mfa-secret">
                        {mfaSetup.secret}
                      </code>
                      <CopyButton value={mfaSetup.secret} />
                    </div>
                  </div>
                  <details className="rounded-control border border-border bg-background/50 px-3 py-2 text-xs text-muted-foreground">
                    <summary className="cursor-pointer font-medium text-foreground">پیوند otpauth://</summary>
                    <p className="mono mt-2 break-all" dir="ltr" data-testid="mfa-otpauth-uri">
                      {mfaSetup.otpauthUri}
                    </p>
                  </details>
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="کد ۶ رقمی" htmlFor="mfa-enable-code">
                      <Input
                        id="mfa-enable-code"
                        dir="ltr"
                        inputMode="numeric"
                        maxLength={6}
                        value={mfaCode}
                        onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
                        className="w-40 text-center tracking-[0.3em]"
                      />
                    </Field>
                    <Button onClick={() => void enableMfa()} disabled={mfaBusy || mfaCode.length !== 6}>
                      {mfaBusy ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} تأیید و فعال‌سازی
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </Card>

        {user.totpEnabled && <TrustedBrowsersCard />}

        <Card className="p-5 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-2xl">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Fingerprint className="size-4 text-brand" /> {t("profile.passkeys")}
              </h2>
              <p className="mt-1 text-xs leading-6 text-muted-foreground">{t("profile.passkeysDescription")}</p>
            </div>
            {passkeysSupportedHere && <Badge variant="secondary">{digits(passkeys.length)}</Badge>}
          </div>

          {!passkeysSupportedHere ? (
            <p className="mt-4 rounded-surface border-line border-border bg-background/60 p-3 text-xs leading-6 text-muted-foreground">
              {t("profile.passkeyUnsupported")}
            </p>
          ) : (
            <>
              <div className="mt-4 rounded-surface border-line border-border bg-background/60 p-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <Field
                      label={t("profile.passkeyLabel")}
                      htmlFor="passkey-label"
                      hint={t("profile.passkeyLabelHint")}
                    >
                      <Input
                        id="passkey-label"
                        value={passkeyLabel}
                        onChange={(event) => setPasskeyLabel(event.target.value)}
                        maxLength={60}
                        placeholder="لپ‌تاپ کار"
                        autoComplete="off"
                      />
                    </Field>
                  </div>
                  <Button onClick={() => void addPasskey()} disabled={passkeyBusy}>
                    {passkeyBusy ? <Loader2 className="animate-spin" /> : <Fingerprint />} {t("profile.addPasskey")}
                  </Button>
                </div>
                {passkeyError && (
                  <p role="alert" className="mt-2 text-xs leading-6 text-destructive">
                    {passkeyError}
                  </p>
                )}
              </div>

              {passkeys.length === 0 ? (
                <p className="mt-4 text-xs text-muted-foreground">{t("profile.noPasskeys")}</p>
              ) : (
                <ul className="mt-4 grid gap-2" aria-label={t("profile.passkeys")}>
                  {passkeys.map((passkey) => (
                    <li
                      key={passkey.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-surface border border-border bg-background/60 p-3"
                    >
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm font-medium">
                          <Fingerprint className="size-4 text-muted-foreground" /> {passkey.label}
                        </p>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">
                          {passkey.deviceType === "multiDevice"
                            ? t("profile.passkeyDeviceMulti")
                            : t("profile.passkeyDeviceSingle")}
                          {passkey.backedUp ? ` · ${t("profile.passkeyBackedUp")}` : ""}
                          {" · "}
                          {passkey.lastUsedAt
                            ? `${t("profile.passkeyLastUsed")}: ${formatPasskeyDate(passkey.lastUsedAt)}`
                            : t("profile.passkeyNeverUsed")}
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPasskeyToRemove(passkey)}
                        disabled={passkeyBusy}
                        aria-label={`${t("profile.removePasskey")}: ${passkey.label}`}
                      >
                        <Trash2 /> {t("profile.removePasskey")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </Card>

        <Card className="p-5 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-2xl">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Link2 className="size-4 text-brand" /> {t("profile.externalIdentities")}
              </h2>
              <p className="mt-1 text-xs leading-6 text-muted-foreground">{t("profile.externalIdentitiesDescription")}</p>
            </div>
            <Badge variant="secondary">{digits(identities.length)}</Badge>
          </div>

          {identities.length === 0 ? (
            <p className="mt-4 rounded-surface border-line border-border bg-background/60 p-3 text-xs leading-6 text-muted-foreground">
              {t("profile.noExternalIdentities")}
            </p>
          ) : (
            <ul className="mt-4 grid gap-2" aria-label={t("profile.externalIdentities")}>
              {identities.map((identity) => (
                <li
                  key={identity.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-surface border border-border bg-background/60 p-3"
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      <Link2 className="size-4 text-muted-foreground" /> {identity.providerName}
                    </p>
                    <p className="mono mt-1 break-all text-xs text-muted-foreground" dir="ltr">
                      {identity.issuer}
                    </p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      {t("profile.linkedAt")}: {formatPasskeyDate(identity.linkedAt)}
                      {identity.lastLoginAt
                        ? ` · ${t("profile.lastExternalLogin")}: ${formatPasskeyDate(identity.lastLoginAt)}`
                        : ""}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setIdentityToRemove(identity)}
                    disabled={identityBusy || !canUnlinkIdentity}
                    aria-label={`${t("profile.unlinkIdentity")}: ${identity.providerName}`}
                  >
                    <Unlink /> {t("profile.unlinkIdentity")}
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {!canUnlinkIdentity && identities.length > 0 && (
            <p className="mt-3 rounded-control border-line border-warning/40 bg-warning/10 p-3 text-xs leading-6 text-warning">
              {t("profile.identityLastMethod")}
            </p>
          )}
          {identityError && (
            <p role="alert" className="mt-3 text-xs leading-6 text-destructive">
              {identityError}
            </p>
          )}
        </Card>
      </div>

      <Dialog
        open={Boolean(recoveryCodes)}
        onOpenChange={(open) => !open && setRecoveryCodes(null)}
        title={t("profile.recoveryCodes")}
        description="این کدها فقط یک بار نمایش داده می‌شوند. هر کد یک‌بار مصرف است."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRecoveryCodes(null)}>
              بستن
            </Button>
            <Button
              onClick={() => {
                const blob = new Blob([recoveryCodes?.join("\n") ?? ""], { type: "text/plain" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "netplus-recovery-codes.txt";
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              دریافت فایل
            </Button>
          </div>
        }
      >
        <div className="grid gap-2 font-mono text-sm" dir="ltr">
          {recoveryCodes?.map((code) => (
            <code key={code} className="rounded-control border border-border bg-background px-3 py-2 text-center">
              {code}
            </code>
          ))}
        </div>
      </Dialog>

      <Dialog
        open={disableOpen}
        onOpenChange={setDisableOpen}
        title="غیرفعال‌سازی ورود دومرحله‌ای"
        description="برای کاهش سطح امنیت حساب، کد فعلی برنامه‌ی احراز هویت لازم است."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDisableOpen(false)}>
              انصراف
            </Button>
            <Button variant="destructive" onClick={() => void disableMfa()} disabled={mfaBusy || mfaDisableCode.length !== 6}>
              {mfaBusy ? <Loader2 className="animate-spin" /> : null} غیرفعال کن
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label="کد ۶ رقمی برنامه‌ی احراز هویت" htmlFor="mfa-disable-code" hint="کد فعلی برنامه‌ی احراز هویت را وارد کنید.">
            <Input
              id="mfa-disable-code"
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={mfaDisableCode}
              onChange={(event) => setMfaDisableCode(event.target.value.replace(/\D/g, ""))}
              className="text-center tracking-[0.3em]"
              aria-invalid={mfaDisableError ? true : undefined}
            />
          </Field>
          {mfaDisableError && (
            <p role="alert" className="text-sm leading-6 text-destructive">
              {mfaDisableError}
            </p>
          )}
          <p className="text-sm leading-7 text-muted-foreground">
            با تأیید، کدهای بازیابی فعلی حذف می‌شوند و ورود فقط با رمز عبور انجام خواهد شد.
          </p>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(passkeyToRemove)}
        onOpenChange={(open) => !open && setPasskeyToRemove(null)}
        title={t("profile.removePasskeyTitle")}
        description={t("profile.removePasskeyDescription")}
        role="alertdialog"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setPasskeyToRemove(null)} disabled={passkeyBusy}>
              انصراف
            </Button>
            <Button variant="destructive" onClick={() => void confirmRemovePasskey()} disabled={passkeyBusy}>
              {passkeyBusy ? <Loader2 className="animate-spin" /> : <Trash2 />} {t("profile.removePasskey")}
            </Button>
          </div>
        }
      >
        <p className="text-sm font-medium">{passkeyToRemove?.label}</p>
      </Dialog>

      <Dialog
        open={Boolean(identityToRemove)}
        onOpenChange={(open) => !open && setIdentityToRemove(null)}
        title={t("profile.unlinkIdentityTitle")}
        description={t("profile.unlinkIdentityDescription")}
        role="alertdialog"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setIdentityToRemove(null)} disabled={identityBusy}>
              انصراف
            </Button>
            <Button variant="destructive" onClick={() => void unlinkExternalIdentity()} disabled={identityBusy}>
              {identityBusy ? <Loader2 className="animate-spin" /> : <Unlink />} {t("profile.unlinkIdentity")}
            </Button>
          </div>
        }
      >
        <p className="text-sm font-medium">{identityToRemove?.providerName}</p>
      </Dialog>
    </div>
  );
}
