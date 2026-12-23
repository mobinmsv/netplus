import * as React from "react";
import { Loader2, Laptop, RefreshCw, Save, Trash2 } from "lucide-react";
import { Badge, Button, Field, Input, Select, useToast } from "@netplus/ui";
import { del, get, put } from "../lib/api";
import { formatDate } from "../lib/format";
import { useI18n } from "../lib/i18n";

interface TrustedDevicePolicy {
  mode: "off" | "optional";
  trustDays: number;
}

interface AdminDevice {
  id: string;
  label: string;
  status: "active" | "revoked";
  createdAt: string;
  lastUsedAt: string | null;
  userUsername: string;
  userName: string;
}

export function TrustedDevicesPanel({ canWrite }: { canWrite: boolean }): React.ReactElement {
  const { locale } = useI18n();
  const { toast } = useToast();
  const [policy, setPolicy] = React.useState<TrustedDevicePolicy | null>(null);
  const [available, setAvailable] = React.useState(true);
  const [mode, setMode] = React.useState<"off" | "optional">("off");
  const [trustDays, setTrustDays] = React.useState(30);
  const [devices, setDevices] = React.useState<AdminDevice[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [policyResult, deviceResult] = await Promise.all([
        get<{ policy: TrustedDevicePolicy; available: boolean }>("/admin/security/trusted-devices/policy"),
        get<{ devices: AdminDevice[]; meta: { total: number } }>("/admin/security/trusted-devices?page=1&pageSize=100"),
      ]);
      setPolicy(policyResult.policy);
      setMode(policyResult.policy.mode);
      setTrustDays(policyResult.policy.trustDays);
      setAvailable(policyResult.available);
      setDevices(deviceResult.devices);
      setTotal(deviceResult.meta.total);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "خواندن سیاست ناموفق بود");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await put<{ policy: TrustedDevicePolicy }>("/admin/security/trusted-devices/policy", {
        mode,
        trustDays,
      });
      setPolicy(result.policy);
      toast({ title: "سیاست مرورگر مورد اعتماد ذخیره شد", variant: "success" });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "ذخیره ناموفق بود");
    } finally {
      setSaving(false);
    }
  };

  const revoke = async (device: AdminDevice) => {
    if (!window.confirm(`مرورگر «${device.label || "بدون برچسب"}» برای ${device.userUsername} لغو شود؟`)) return;
    setSaving(true);
    setError(null);
    try {
      const result = await del<{ ok: boolean; revokedSessions: number }>(
        `/admin/security/trusted-devices/${device.id}`,
      );
      toast({ title: `لغو شد؛ ${result.revokedSessions} نشست بسته شد`, variant: "success" });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "لغو ناموفق بود");
    } finally {
      setSaving(false);
    }
  };

  const activeDevices = devices.filter((device) => device.status === "active");

  return (
    <section className="mt-4 overflow-hidden rounded-surface border-line border-border bg-card" aria-labelledby="trusted-devices-heading">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card/50 px-4 py-3">
        <h2 id="trusted-devices-heading" className="flex items-center gap-2 text-sm font-semibold">
          <Laptop className="size-4 text-brand" aria-hidden="true" /> مرورگرهای مورد اعتماد
          <Badge variant={policy?.mode === "optional" ? "warning" : "outline"}>
            {policy?.mode === "optional" ? "فعال" : "غیرفعال"}
          </Badge>
          <Badge variant="outline">{activeDevices.length} فعال از {total}</Badge>
        </h2>
        <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading || saving}>
          <RefreshCw className={loading ? "animate-spin" : undefined} /> به‌روزرسانی
        </Button>
      </div>

      {error && <p role="alert" className="border-b border-border p-4 text-sm text-destructive">{error}</p>}

      {loading && !policy ? (
        <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> در حال خواندن…
        </div>
      ) : (
        <div className="space-y-5 p-4">
          {!available && (
            <p className="rounded-surface border-line border-warning/40 bg-warning/10 p-3 text-xs text-warning">
              روی نصب HTTP بدون کوکی امن، این قابلیت قابل فعال‌سازی نیست. کلید مرورگر بدون Secure cookie محافظت نمی‌شود.
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field label="حالت" htmlFor="trusted-device-mode" hint="پیش‌فرض غیرفعال است. ورود دومرحله‌ای کاربر همچنان لازم است.">
              <Select
                id="trusted-device-mode"
                value={mode}
                disabled={!canWrite || saving || !available}
                onChange={(event) => setMode(event.target.value as "off" | "optional")}
                options={[
                  { value: "off", label: "غیرفعال" },
                  { value: "optional", label: "اختیاری (کاربر می‌تواند ثبت کند)" },
                ]}
              />
            </Field>
            <Field label="مدت اعتماد (روز)" htmlFor="trusted-device-days" hint="بین ۱ تا ۳۶۵؛ کاهش آن روی دستگاه‌های موجود هم فوراً اعمال می‌شود.">
              <Input
                id="trusted-device-days"
                type="number"
                dir="ltr"
                min={1}
                max={365}
                value={trustDays}
                disabled={!canWrite || saving || !available}
                onChange={(event) => setTrustDays(Number(event.target.value))}
              />
            </Field>
            <Button onClick={() => void save()} disabled={!canWrite || saving || !available || mode === policy?.mode && trustDays === policy?.trustDays}>
              {saving ? <Loader2 className="animate-spin" /> : <Save />} ذخیره
            </Button>
          </div>

          {activeDevices.length === 0 ? (
            <p className="rounded-surface border-line border-border bg-background/60 p-3 text-xs text-muted-foreground">
              مرورگر فعالی ثبت نشده است.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-surface border-line border-border">
              {activeDevices.map((device) => (
                <li key={device.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <div>
                    <p className="font-medium">@{device.userUsername} · {device.label || "بدون برچسب"}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      افزوده‌شده: {formatDate(device.createdAt, locale)}
                      {device.lastUsedAt ? ` · آخرین استفاده: ${formatDate(device.lastUsedAt, locale)}` : ""}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => void revoke(device)} disabled={!canWrite || saving}>
                    <Trash2 className="size-4 text-destructive" /> لغو
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <p className="text-xs leading-5 text-muted-foreground">
            کلید خصوصی روی مرورگر و غیرقابل‌استخراج است؛ سرور فقط کلید عمومی و هش شناسه را نگه می‌دارد. این کنترل جایگزین رمز نیست، attestation سخت‌افزاری ندارد و کلون پروفایل مرورگر را تشخیص نمی‌دهد.
          </p>
        </div>
      )}
    </section>
  );
}
