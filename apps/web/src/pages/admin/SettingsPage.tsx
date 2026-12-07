import * as React from "react";
import { Bell, Loader2, Link2, Mail, Palette, RefreshCw, Save, Send, ShieldCheck, Webhook } from "lucide-react";
import { Badge, Button, Card, Field, Input, Select, Switch, Textarea, useToast } from "@netplus/ui";
import { get, patch, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { ErrorPanel, LoadingPanel, PageHeader } from "../../components/common";
import { invalidateBranding } from "../../components/BrandingFooter";
import { NetworkSettingsPanel } from "../../components/NetworkSettingsPanel";
import { HostFoldersPanel } from "../../components/HostFoldersPanel";
import { formatDate } from "../../lib/format";
import type { AdminOidcSettings, Branding } from "../../lib/types";

interface SettingsResponse {
  settings: Branding;
}

interface NotificationSettingsView {
  enabled: boolean;
  emailEnabled: boolean;
  emailRecipients: string[];
  webhookEnabled: boolean;
  webhookUrlConfigured: boolean;
  webhookUrlPreview: string;
  offlineThresholdMinutes: number;
  cooldownMinutes: number;
}

interface NotificationDelivery {
  id: string;
  event_code: string;
  severity: "info" | "warning" | "critical";
  channel: "email" | "webhook";
  recipient: string;
  status: "queued" | "sent" | "failed" | "disabled";
  is_test: boolean;
  error: string;
  created_at: string;
  completed_at: string | null;
}

interface NotificationsResponse {
  settings: NotificationSettingsView;
  channels: {
    email: { enabled: boolean; configured: boolean; recipients: string[] };
    webhook: { enabled: boolean; configured: boolean; urlPreview: string };
  };
  smtp: { configured: boolean };
  deliveries: NotificationDelivery[];
}

interface NotificationForm {
  enabled: boolean;
  emailEnabled: boolean;
  emailRecipients: string;
  webhookEnabled: boolean;
  webhookUrl: string;
  offlineThresholdMinutes: number;
  cooldownMinutes: number;
}

const DELIVERY_STATUS: Record<NotificationDelivery["status"], { label: string; variant: "warning" | "success" | "destructive" | "secondary" }> = {
  queued: { label: "در صف", variant: "warning" },
  sent: { label: "ارسال شد", variant: "success" },
  failed: { label: "ناموفق", variant: "destructive" },
  disabled: { label: "غیرفعال", variant: "secondary" },
};

function splitRecipients(value: string): string[] {
  return [...new Set(value.split(/[\n,;]+/).map((part) => part.trim()).filter(Boolean))];
}

export function SettingsPage() {
  const { t, locale } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const { data, loading, error, reload } = useApi<SettingsResponse>("/admin/settings");
  const capabilities = useApi<{ capabilities: Record<string, boolean>; notes: Record<string, string> }>("/admin/capabilities");
  const oidc = useApi<{ oidc: AdminOidcSettings }>("/admin/identity/oidc");
  const notifications = useApi<NotificationsResponse>("/admin/notifications");
  const [form, setForm] = React.useState<Branding | null>(null);
  const [oidcForm, setOidcForm] = React.useState<AdminOidcSettings | null>(null);
  const [notifyForm, setNotifyForm] = React.useState<NotificationForm | null>(null);
  const [webhookUrlTouched, setWebhookUrlTouched] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [savingOidc, setSavingOidc] = React.useState(false);
  const [savingNotify, setSavingNotify] = React.useState(false);
  const [testing, setTesting] = React.useState<"email" | "webhook" | null>(null);
  const canWrite = can("settings.write");

  React.useEffect(() => {
    if (data?.settings) setForm(data.settings);
  }, [data]);

  React.useEffect(() => {
    if (oidc.data?.oidc) setOidcForm(oidc.data.oidc);
  }, [oidc.data]);

  React.useEffect(() => {
    const settings = notifications.data?.settings;
    if (!settings) return;
    setWebhookUrlTouched(false);
    setNotifyForm({
      enabled: settings.enabled,
      emailEnabled: settings.emailEnabled,
      emailRecipients: settings.emailRecipients.join("\n"),
      webhookEnabled: settings.webhookEnabled,
      webhookUrl: "",
      offlineThresholdMinutes: settings.offlineThresholdMinutes,
      cooldownMinutes: settings.cooldownMinutes,
    });
  }, [notifications.data]);

  const saveNotifications = async () => {
    if (!notifyForm) return;
    setSavingNotify(true);
    try {
      const payload: Record<string, unknown> = {
        enabled: notifyForm.enabled,
        emailEnabled: notifyForm.emailEnabled,
        emailRecipients: splitRecipients(notifyForm.emailRecipients),
        webhookEnabled: notifyForm.webhookEnabled,
        offlineThresholdMinutes: notifyForm.offlineThresholdMinutes,
        cooldownMinutes: notifyForm.cooldownMinutes,
      };
      // An empty field means "keep the stored URL"; the separate clear button
      // sends an explicit empty string so a capability URL is never echoed back
      // into the browser just to preserve it.
      if (webhookUrlTouched) payload.webhookUrl = notifyForm.webhookUrl.trim();
      await patch("/admin/notifications", payload);
      toast({ title: "تنظیمات اعلان‌ها ذخیره شد", variant: "success" });
      setWebhookUrlTouched(false);
      notifications.reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ذخیره‌ی تنظیمات اعلان‌ها ناموفق بود", variant: "error" });
    } finally {
      setSavingNotify(false);
    }
  };

  const testNotification = async (channel: "email" | "webhook") => {
    setTesting(channel);
    try {
      const result = await post<{ ok: boolean; status: string; error?: string }>("/admin/notifications/test", { channel });
      if (result.ok) {
        toast({ title: "پیام آزمایشی با موفقیت ارسال شد", variant: "success" });
      } else {
        toast({
          title: result.status === "disabled" ? "کانال آزمایشی غیرفعال یا پیکربندی‌نشده است" : "ارسال پیام آزمایشی ناموفق بود",
          description: result.error ?? result.status,
          variant: "error",
        });
      }
      notifications.reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ارسال پیام آزمایشی ناموفق بود", variant: "error" });
    } finally {
      setTesting(null);
    }
  };

  const saveOidc = async () => {
    if (!oidcForm) return;
    setSavingOidc(true);
    try {
      await patch("/admin/identity/oidc", {
        autoProvision: oidcForm.autoProvision,
        autoLinkByEmail: oidcForm.autoLinkByEmail,
      });
      toast({ title: "تنظیمات ورود یکپارچه ذخیره شد", variant: "success" });
      oidc.reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ذخیره‌ی تنظیمات ورود یکپارچه ناموفق بود", variant: "error" });
    } finally {
      setSavingOidc(false);
    }
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      await patch("/admin/settings", {
        organizationName: form.organizationName,
        logoUrl: form.logoUrl,
        primaryColor: form.primaryColor,
        theme: form.theme,
        defaultLocale: form.defaultLocale,
        announcement: form.announcement,
        maintenanceMode: form.maintenanceMode,
        footerText: form.footerText,
        footerUrl: form.footerUrl,
        footerLogoUrl: form.footerLogoUrl,
        loginTitle: form.loginTitle,
        loginSubtitle: form.loginSubtitle,
        bootTitle: form.bootTitle,
        bootSubtitle: form.bootSubtitle,
        copyrightText: form.copyrightText,
      });
      invalidateBranding();
      toast({ title: "تنظیمات ذخیره شد", variant: "success" });
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ذخیره‌ی تنظیمات ناموفق بود", variant: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.settings")}
        description="برندینگ پرتال، زبان پیش‌فرض و حالت تعمیرات. این تنظیمات در پایگاه‌داده ذخیره و در ورود بعدی اعمال می‌شوند."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={reload}>
              <RefreshCw /> به‌روزرسانی
            </Button>
            {canWrite && (
              <Button size="sm" type="submit" form="settings-form" disabled={saving || !form}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />} ذخیره
              </Button>
            )}
          </>
        }
      />
      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : form ? (
        <>
          <div className="grid gap-4 xl:grid-cols-[1fr_0.8fr]">
          <Card className="p-5">
            <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><Palette className="size-4 text-primary" /> هویت بصری و پرتال</h2>
            <form id="settings-form" onSubmit={save} className="space-y-4">
              <fieldset disabled={!canWrite} className="space-y-4">
                <Field label="نام سازمان" htmlFor="settings-org">
                  <Input id="settings-org" value={form.organizationName} onChange={(e) => setForm({ ...form, organizationName: e.target.value })} />
                </Field>
                <Field label="نشانی لوگو" htmlFor="settings-logo" hint="https یا data:image/png|jpeg|webp">
                  <Input id="settings-logo" dir="ltr" value={form.logoUrl} onChange={(e) => setForm({ ...form, logoUrl: e.target.value })} />
                </Field>
                <Field
                  label="متن پاورقی"
                  htmlFor="settings-footer-text"
                  hint="نام میزبانِ نشانی پاورقی، اگر در این متن باشد، به لینک تبدیل می‌شود."
                >
                  <Input
                    id="settings-footer-text"
                    maxLength={500}
                    value={form.footerText}
                    onChange={(e) => setForm({ ...form, footerText: e.target.value })}
                  />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="نشانی لینک پاورقی" htmlFor="settings-footer-url" hint="فقط https؛ خالی یعنی بدون لینک.">
                    <Input
                      id="settings-footer-url"
                      dir="ltr"
                      type="url"
                      placeholder="https://network-pulse.ir"
                      value={form.footerUrl}
                      onChange={(e) => setForm({ ...form, footerUrl: e.target.value })}
                    />
                  </Field>
                  <Field label="لوگوی پاورقی" htmlFor="settings-footer-logo" hint="https یا data:image/png|jpeg|webp">
                    <Input
                      id="settings-footer-logo"
                      dir="ltr"
                      value={form.footerLogoUrl}
                      onChange={(e) => setForm({ ...form, footerLogoUrl: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="عنوان ورود" htmlFor="settings-login-title" hint="خالی یعنی متن پیش‌فرض زبان جاری.">
                    <Input
                      id="settings-login-title"
                      maxLength={120}
                      value={form.loginTitle}
                      onChange={(e) => setForm({ ...form, loginTitle: e.target.value })}
                    />
                  </Field>
                  <Field label="زیرعنوان ورود" htmlFor="settings-login-subtitle" hint="زیر عنوان فرم ورود.">
                    <Input
                      id="settings-login-subtitle"
                      maxLength={300}
                      value={form.loginSubtitle}
                      onChange={(e) => setForm({ ...form, loginSubtitle: e.target.value })}
                    />
                  </Field>
                </div>
                <Field label="عنوان صفحه بوت" htmlFor="settings-boot-title" hint="عنوان بزرگ در پنل بصری صفحه ورود؛ خالی یعنی متن پیش‌فرض.">
                  <Input
                    id="settings-boot-title"
                    maxLength={160}
                    value={form.bootTitle}
                    onChange={(e) => setForm({ ...form, bootTitle: e.target.value })}
                  />
                </Field>
                <Field label="زیرعنوان صفحه بوت" htmlFor="settings-boot-subtitle">
                  <Textarea
                    id="settings-boot-subtitle"
                    rows={2}
                    maxLength={500}
                    value={form.bootSubtitle}
                    onChange={(e) => setForm({ ...form, bootSubtitle: e.target.value })}
                  />
                </Field>
                <Field label="متن کپی‌رایت" htmlFor="settings-copyright" hint="در پاورقی پرتال و پایین صفحه ورود نمایش داده می‌شود.">
                  <Input
                    id="settings-copyright"
                    maxLength={200}
                    value={form.copyrightText}
                    onChange={(e) => setForm({ ...form, copyrightText: e.target.value })}
                  />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="رنگ اصلی" htmlFor="settings-color">
                    <div className="flex gap-2">
                      <Input id="settings-color" type="color" className="w-14 p-1" value={form.primaryColor} onChange={(e) => setForm({ ...form, primaryColor: e.target.value })} />
                      <Input dir="ltr" aria-label="کد رنگ اصلی (HEX)" value={form.primaryColor} onChange={(e) => setForm({ ...form, primaryColor: e.target.value })} pattern="^#[0-9a-fA-F]{6}$" />
                    </div>
                  </Field>
                  <Field label="زبان پیش‌فرض" htmlFor="settings-locale">
                    <Select
                      id="settings-locale"
                      value={form.defaultLocale}
                      onChange={(e) => setForm({ ...form, defaultLocale: e.target.value })}
                      options={[
                        { value: "fa", label: "فارسی" },
                        { value: "en", label: "English" },
                      ]}
                    />
                  </Field>
                </div>
                <Field label="پوسته‌ی پیشنهادی" htmlFor="settings-theme">
                  <Select
                    id="settings-theme"
                    value={form.theme}
                    onChange={(e) => setForm({ ...form, theme: e.target.value })}
                    options={[
                      { value: "lapis", label: "لاجورد (تیره)" },
                      { value: "light", label: "روشن" },
                    ]}
                  />
                </Field>
                <Field label="اعلان صفحه‌ی ورود" htmlFor="settings-announcement">
                  <Textarea id="settings-announcement" rows={3} value={form.announcement} onChange={(e) => setForm({ ...form, announcement: e.target.value })} />
                </Field>
                <div className="flex items-center justify-between rounded-control border-line border-border p-3">
                  <div>
                    <p className="text-sm font-medium">حالت تعمیرات</p>
                    <p className="text-[11px] leading-5 text-muted-foreground">اعلان سراسری نمایش داده می‌شود؛ اجرای برنامه‌ها باید در نسخه‌ی بعدی به این پرچم متصل شود.</p>
                  </div>
                  <Switch checked={form.maintenanceMode} onCheckedChange={(checked) => setForm({ ...form, maintenanceMode: checked })} label="حالت تعمیرات" />
                </div>
              </fieldset>
            </form>
          </Card>
          <div className="space-y-4">
            <Card className="p-5">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-brand" /> وضعیت قابلیت‌ها</h2>
              <div className="space-y-2">
                {Object.entries(capabilities.data?.capabilities ?? {}).map(([key, enabled]) => (
                  <div key={key} className="flex items-center justify-between gap-2 text-xs">
                    <span className="mono text-[10px]" dir="ltr">{key}</span>
                    <Badge variant={enabled ? "success" : "outline"}>{enabled ? "فعال" : "غیرفعال"}</Badge>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[10px] leading-5 text-muted-foreground">
                قابلیت‌های غیرفعال عمداً پنهان نمی‌شوند. برای هر مورد، مسیر پیاده‌سازی در اسناد معماری و بلاکرها ثبت شده است.
              </p>
            </Card>
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Link2 className="size-4 text-brand" /> ورود یکپارچه (OIDC)
                </h2>
                <Badge variant={oidc.data?.oidc.configured ? "success" : "outline"}>
                  {oidc.data?.oidc.configured ? "پیکربندی‌شده" : "غیرفعال"}
                </Badge>
              </div>
              {oidc.loading ? (
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
              ) : oidc.error ? (
                <div className="space-y-2">
                  <p className="text-xs leading-6 text-destructive">دریافت وضعیت ورود یکپارچه ناموفق بود.</p>
                  <Button variant="outline" size="sm" onClick={oidc.reload}>
                    <RefreshCw /> تلاش دوباره
                  </Button>
                </div>
              ) : !oidc.data?.oidc.configured ? (
                <p className="text-xs leading-6 text-muted-foreground">
                  برای فعال‌سازی، <code className="mono">OIDC_ISSUER</code>،{" "}
                  <code className="mono">OIDC_CLIENT_ID</code> و <code className="mono">OIDC_REDIRECT_URI</code> را در
                  محیط سرور تنظیم کنید. تا آن زمان دکمه‌ی SSO نمایش داده نمی‌شود و مسیرهای OIDC بسته هستند.
                </p>
              ) : (
                <div className="space-y-3">
                  <dl className="grid gap-2 text-[11px]">
                    <div>
                      <dt className="text-muted-foreground">Issuer</dt>
                      <dd className="mono break-all" dir="ltr">{oidc.data.oidc.issuer}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Client ID</dt>
                      <dd className="mono break-all" dir="ltr">{oidc.data.oidc.clientId}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Redirect URI</dt>
                      <dd className="mono break-all" dir="ltr">{oidc.data.oidc.redirectUri}</dd>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      <span className="text-muted-foreground">نقش پیش‌فرض: <span className="mono text-foreground" dir="ltr">{oidc.data.oidc.defaultRole}</span></span>
                      <span className="text-muted-foreground">هویت‌های متصل: {oidc.data.oidc.linkedIdentities}</span>
                    </div>
                  </dl>
                  {oidcForm && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-3 rounded-control border-line border-border p-3">
                        <div>
                          <p className="text-xs font-medium">ایجاد خودکار حساب</p>
                          <p className="mt-1 text-[10px] leading-5 text-muted-foreground">
                            برای ایمیل تأییدشده‌ای که حساب محلی ندارد، حساب با نقش پیش‌فرض ساخته شود.
                          </p>
                        </div>
                        <Switch
                          checked={oidcForm.autoProvision}
                          onCheckedChange={(checked) => setOidcForm({ ...oidcForm, autoProvision: checked })}
                          label="ایجاد خودکار حساب"
                          disabled={!canWrite}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-3 rounded-control border-line border-border p-3">
                        <div>
                          <p className="text-xs font-medium">اتصال خودکار با ایمیل تأییدشده</p>
                          <p className="mt-1 text-[10px] leading-5 text-muted-foreground">
                            فقط زمانی که IdP صریحاً <code className="mono">email_verified=true</code> بدهد. پیش‌فرض
                            امن: غیرفعال.
                          </p>
                        </div>
                        <Switch
                          checked={oidcForm.autoLinkByEmail}
                          onCheckedChange={(checked) => setOidcForm({ ...oidcForm, autoLinkByEmail: checked })}
                          label="اتصال خودکار با ایمیل تأییدشده"
                          disabled={!canWrite}
                        />
                      </div>
                      {canWrite && (
                        <Button size="sm" onClick={() => void saveOidc()} disabled={savingOidc}>
                          {savingOidc ? <Loader2 className="animate-spin" /> : <Save />} ذخیره‌ی سیاست SSO
                        </Button>
                      )}
                    </div>
                  )}
                  <p className="text-[10px] leading-5 text-muted-foreground">
                    Client secret هرگز از API بازگردانده یا در پایگاه‌داده ذخیره نمی‌شود. توکن‌های IdP نیز ذخیره
                    نمی‌شوند؛ فقط ادعاهای تأییدشده برای ساخت نشست استفاده می‌شوند.
                  </p>
                </div>
              )}
            </Card>
            <Card className="p-5 text-xs leading-6 text-muted-foreground">
              <p className="mb-2 font-semibold text-foreground">یادداشت عملیاتی</p>
              حالت تعمیرات فعلاً فقط اعلان نمایش می‌دهد؛ برای توقف کامل اجرا باید پرچم در سرویس بروکر اعمال شود. این شکاف در KNOWN_LIMITATIONS ثبت شده است.
            </Card>
          </div>
        </div>

        <NetworkSettingsPanel canWrite={canWrite} />
        <HostFoldersPanel />

        <Card className="mt-4 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Bell className="size-4 text-brand" /> اعلان‌ها و سلامت میزبان
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={notifications.data?.settings.enabled ? "success" : "outline"}>
                {notifications.data?.settings.enabled ? "فعال" : "غیرفعال"}
              </Badge>
              {notifications.loading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
            </div>
          </div>
          {notifications.error ? (
            <div className="space-y-2">
              <p className="text-xs leading-6 text-destructive">دریافت تنظیمات اعلان‌ها ناموفق بود.</p>
              <Button variant="outline" size="sm" onClick={notifications.reload}>
                <RefreshCw /> تلاش دوباره
              </Button>
            </div>
          ) : !notifyForm ? (
            <LoadingPanel />
          ) : (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-3">
                <div className="flex items-center justify-between gap-3 rounded-control border-line border-border p-3 md:col-span-1">
                  <div>
                    <p className="text-xs font-medium">اعلان‌های خودکار</p>
                    <p className="mt-1 text-[10px] leading-5 text-muted-foreground">کلید اصلی ارسال برای همه‌ی رخدادها.</p>
                  </div>
                  <Switch
                    checked={notifyForm.enabled}
                    onCheckedChange={(checked) => setNotifyForm({ ...notifyForm, enabled: checked })}
                    label="اعلان‌های خودکار"
                    disabled={!canWrite}
                  />
                </div>
                <Field label="آستانه‌ی آفلاین میزبان (دقیقه)" htmlFor="notify-threshold" hint="بدون ضربان/last_seen در این بازه، هشدار آفلاین ثبت می‌شود.">
                  <Input
                    id="notify-threshold"
                    type="number"
                    min={1}
                    max={1440}
                    dir="ltr"
                    value={notifyForm.offlineThresholdMinutes}
                    onChange={(event) => setNotifyForm({ ...notifyForm, offlineThresholdMinutes: Number(event.target.value) })}
                    disabled={!canWrite}
                  />
                </Field>
                <Field label="فاصله‌ی ضدتکرار (دقیقه)" htmlFor="notify-cooldown" hint="برای میزبان تپنده یا خطای تکرارشونده، ارسال تکراری را محدود می‌کند؛ صفر یعنی بدون محدودیت.">
                  <Input
                    id="notify-cooldown"
                    type="number"
                    min={0}
                    max={1440}
                    dir="ltr"
                    value={notifyForm.cooldownMinutes}
                    onChange={(event) => setNotifyForm({ ...notifyForm, cooldownMinutes: Number(event.target.value) })}
                    disabled={!canWrite}
                  />
                </Field>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-3 rounded-control border-line border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-sm font-medium"><Mail className="size-4 text-brand" /> ایمیل (SMTP)</p>
                    <Badge variant={notifications.data?.smtp.configured ? "success" : "outline"}>
                      {notifications.data?.smtp.configured ? "SMTP پیکربندی‌شده" : "SMTP پیکربندی‌نشده"}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[11px] leading-5 text-muted-foreground">فعال‌سازی کانال ایمیل برای گیرندگان زیر.</p>
                    <Switch
                      checked={notifyForm.emailEnabled}
                      onCheckedChange={(checked) => setNotifyForm({ ...notifyForm, emailEnabled: checked })}
                      label="کانال ایمیل"
                      disabled={!canWrite}
                    />
                  </div>
                  <Field label="گیرندگان" htmlFor="notify-recipients" hint="هر ایمیل در یک خط؛ حداکثر ۲۰ گیرنده. ایمیل‌ها فقط برای مدیران نمایش داده می‌شوند.">
                    <Textarea
                      id="notify-recipients"
                      dir="ltr"
                      rows={3}
                      value={notifyForm.emailRecipients}
                      onChange={(event) => setNotifyForm({ ...notifyForm, emailRecipients: event.target.value })}
                      disabled={!canWrite}
                    />
                  </Field>
                  <p className="text-[10px] leading-5 text-muted-foreground">
                    میزبان، کاربر و رمز SMTP فقط از متغیرهای محیطی سرور خوانده می‌شوند و هرگز از API بازگردانده نمی‌شوند.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void testNotification("email")}
                    disabled={!canWrite || testing !== null}
                  >
                    {testing === "email" ? <Loader2 className="animate-spin" /> : <Send />} ارسال آزمایشی
                  </Button>
                </div>

                <div className="space-y-3 rounded-control border-line border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-sm font-medium"><Webhook className="size-4 text-brand" /> وبهوک JSON</p>
                    <Badge variant={notifications.data?.channels.webhook.configured ? "success" : "outline"}>
                      {notifications.data?.channels.webhook.configured ? "نشانی ثبت شده" : "بدون نشانی"}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[11px] leading-5 text-muted-foreground">ارسال POST با امضای رخداد پایدار به یک نقطه‌ی HTTPS.</p>
                    <Switch
                      checked={notifyForm.webhookEnabled}
                      onCheckedChange={(checked) => setNotifyForm({ ...notifyForm, webhookEnabled: checked })}
                      label="کانال وبهوک"
                      disabled={!canWrite}
                    />
                  </div>
                  <Field
                    label="نشانی وبهوک"
                    htmlFor="notify-webhook"
                    hint={
                      notifications.data?.settings.webhookUrlConfigured
                        ? `نشانی فعلی مخفی است (${notifications.data.settings.webhookUrlPreview}). برای تغییر، نشانی جدید را وارد کنید.`
                        : "فقط https در محیط تولید؛ آدرس‌های خصوصی/loopback به‌طور پیش‌فرض مسدود هستند."
                    }
                  >
                    <Input
                      id="notify-webhook"
                      dir="ltr"
                      type="url"
                      placeholder={notifications.data?.settings.webhookUrlConfigured ? "نشانی جدید (اختیاری)" : "https://hooks.example.com/netplus"}
                      value={notifyForm.webhookUrl}
                      onChange={(event) => {
                        setWebhookUrlTouched(true);
                        setNotifyForm({ ...notifyForm, webhookUrl: event.target.value });
                      }}
                      disabled={!canWrite}
                    />
                  </Field>
                  {notifications.data?.settings.webhookUrlConfigured && canWrite && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setWebhookUrlTouched(true);
                        setNotifyForm({ ...notifyForm, webhookUrl: "", webhookEnabled: false });
                      }}
                    >
                      پاک کردن نشانی ذخیره‌شده
                    </Button>
                  )}
                  <p className="text-[10px] leading-5 text-muted-foreground">
                    نشانی وبهوک می‌تواند توکن دسترسی داشته باشد؛ بنابراین کامل آن در پاسخ API و لاگ‌ها نمایش داده نمی‌شود.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void testNotification("webhook")}
                    disabled={!canWrite || testing !== null}
                  >
                    {testing === "webhook" ? <Loader2 className="animate-spin" /> : <Send />} ارسال آزمایشی
                  </Button>
                </div>
              </div>

              {canWrite && (
                <Button size="sm" onClick={() => void saveNotifications()} disabled={savingNotify}>
                  {savingNotify ? <Loader2 className="animate-spin" /> : <Save />} ذخیره‌ی تنظیمات اعلان‌ها
                </Button>
              )}

              <div>
                <h3 className="mb-2 text-xs font-semibold text-foreground">آخرین تلاش‌های تحویل</h3>
                {notifications.data?.deliveries.length ? (
                  <div className="overflow-x-auto rounded-control border-line border-border">
                    <table className="w-full min-w-[40rem] text-[11px]">
                      <thead className="bg-muted/40 text-muted-foreground">
                        <tr>
                          <th className="px-2 py-1.5 text-start font-medium">رخداد</th>
                          <th className="px-2 py-1.5 text-start font-medium">کانال</th>
                          <th className="px-2 py-1.5 text-start font-medium">گیرنده</th>
                          <th className="px-2 py-1.5 text-start font-medium">وضعیت</th>
                          <th className="px-2 py-1.5 text-start font-medium">زمان</th>
                          <th className="px-2 py-1.5 text-start font-medium">خطا</th>
                        </tr>
                      </thead>
                      <tbody>
                        {notifications.data.deliveries.slice(0, 8).map((delivery) => (
                          <tr key={delivery.id} className="border-t border-line">
                            <td className="mono px-2 py-1.5" dir="ltr">{delivery.event_code}</td>
                            <td className="px-2 py-1.5">{delivery.channel === "email" ? "ایمیل" : "وبهوک"}</td>
                            <td className="mono max-w-[12rem] truncate px-2 py-1.5" dir="ltr" title={delivery.recipient}>{delivery.recipient}</td>
                            <td className="px-2 py-1.5">
                              <Badge variant={DELIVERY_STATUS[delivery.status].variant}>{DELIVERY_STATUS[delivery.status].label}</Badge>
                            </td>
                            <td className="whitespace-nowrap px-2 py-1.5 text-muted-foreground">{formatDate(delivery.created_at, locale)}</td>
                            <td className="max-w-[16rem] truncate px-2 py-1.5 text-destructive" title={delivery.error}>{delivery.error || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-[11px] leading-6 text-muted-foreground">هنوز تلاش تحویلی ثبت نشده است. با دکمه‌ی «ارسال آزمایشی» وضعیت کانال را بررسی کنید.</p>
                )}
                <p className="mt-2 text-[10px] leading-5 text-muted-foreground">
                  وضعیت <span className="mono" dir="ltr">queued</span> یعنی تلاش شروع شده و هنوز نتیجه‌ای ثبت نشده است؛
                  <span className="mono" dir="ltr">sent</span> فقط بعد از پذیرش واقعی انتقال ثبت می‌شود و
                  <span className="mono" dir="ltr">failed</span> هرگز به‌عنوان تحویل موفق نمایش داده نمی‌شود.
                </p>
              </div>
            </div>
          )}
        </Card>
        </>
      ) : null}
    </div>
  );
}
