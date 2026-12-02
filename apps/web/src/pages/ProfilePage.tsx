import * as React from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, Copy, KeyRound, Loader2, RefreshCw, ShieldCheck, Smartphone } from "lucide-react";
import { Badge, Button, Card, Dialog, Field, Input, Separator, useToast } from "@netplus/ui";
import { post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { useTheme } from "../lib/theme";
import { CopyButton, PageHeader, StatusBadge } from "../components/common";

export function ProfilePage() {
  const { user, refresh, logout } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [passwordBusy, setPasswordBusy] = React.useState(false);
  const [passwordError, setPasswordError] = React.useState<string | null>(null);
  const [mfaSetup, setMfaSetup] = React.useState<{ secret: string; otpauthUri: string } | null>(null);
  const [mfaCode, setMfaCode] = React.useState("");
  const [recoveryCodes, setRecoveryCodes] = React.useState<string[] | null>(null);
  const [disableOpen, setDisableOpen] = React.useState(false);
  const [mfaBusy, setMfaBusy] = React.useState(false);

  if (!user) return null;

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (newPassword !== confirm) {
      setPasswordError("رمز جدید و تکرار آن یکسان نیستند.");
      return;
    }
    setPasswordBusy(true);
    try {
      await post("/auth/change-password", { currentPassword, newPassword });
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

  const startMfa = async () => {
    setMfaBusy(true);
    try {
      const result = await post<{ secret: string; otpauthUri: string }>("/auth/mfa/setup");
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
      const result = await post<{ recoveryCodes: string[] }>("/auth/mfa/enable", { code: mfaCode });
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
    const code = window.prompt("کد ۶ رقمی فعلی را وارد کنید");
    if (!code) return;
    setMfaBusy(true);
    try {
      await post("/auth/mfa/disable", { code });
      await refresh();
      setDisableOpen(false);
      toast({ title: "ورود دومرحله‌ای غیرفعال شد", variant: "default" });
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "غیرفعال‌سازی ناموفق بود", variant: "error" });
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
              <p className="mono text-[11px] text-muted-foreground">{user.email}</p>
            </div>
          </div>
          <Separator className="my-4" />
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-[11px] text-muted-foreground">نقش‌ها</dt>
              <dd className="mt-1 flex flex-wrap gap-1">
                {user.roleKeys.map((role) => (
                  <Badge key={role} variant="secondary">
                    {role}
                  </Badge>
                ))}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">ورود دومرحله‌ای</dt>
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
            {passwordError && <p className="text-xs text-destructive">{passwordError}</p>}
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
              <Button variant="outline" size="sm" onClick={() => setDisableOpen(true)} disabled={mfaBusy}>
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
              <p className="text-xs text-muted-foreground">کلید را در برنامه‌ی احراز هویت خود وارد کنید:</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="mono break-all rounded-control bg-background px-2 py-1 text-xs">{mfaSetup.secret}</code>
                <CopyButton value={mfaSetup.secret} />
              </div>
              <p className="mono mt-2 break-all text-[10px] text-muted-foreground" dir="ltr">
                {mfaSetup.otpauthUri}
              </p>
              <div className="mt-3 flex flex-wrap items-end gap-2">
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
            <Button variant="destructive" onClick={() => void disableMfa()} disabled={mfaBusy}>
              {mfaBusy ? <Loader2 className="animate-spin" /> : null} غیرفعال کن
            </Button>
          </div>
        }
      >
        <p className="text-xs leading-6 text-muted-foreground">با تأیید، کدهای بازیابی فعلی حذف می‌شوند و ورود فقط با رمز عبور انجام خواهد شد.</p>
      </Dialog>
    </div>
  );
}
