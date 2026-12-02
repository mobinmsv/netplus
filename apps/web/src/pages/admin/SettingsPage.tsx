import * as React from "react";
import { Loader2, Palette, RefreshCw, Save, ShieldCheck } from "lucide-react";
import { Badge, Button, Card, Field, Input, Select, Switch, Textarea, useToast } from "@netplus/ui";
import { get, patch } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { ErrorPanel, LoadingPanel, PageHeader } from "../../components/common";
import type { Branding } from "../../lib/types";

interface SettingsResponse {
  settings: Branding;
}

export function SettingsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const { data, loading, error, reload } = useApi<SettingsResponse>("/admin/settings");
  const capabilities = useApi<{ capabilities: Record<string, boolean>; notes: Record<string, string> }>("/admin/capabilities");
  const [form, setForm] = React.useState<Branding | null>(null);
  const [saving, setSaving] = React.useState(false);
  const canWrite = can("settings.write");

  React.useEffect(() => {
    if (data?.settings) setForm(data.settings);
  }, [data]);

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
      });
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
            <Card className="p-5 text-xs leading-6 text-muted-foreground">
              <p className="mb-2 font-semibold text-foreground">یادداشت عملیاتی</p>
              حالت تعمیرات فعلاً فقط اعلان نمایش می‌دهد؛ برای توقف کامل اجرا باید پرچم در سرویس بروکر اعمال شود. این شکاف در KNOWN_LIMITATIONS ثبت شده است.
            </Card>
          </div>
        </div>
      ) : null}
    </div>
  );
}
