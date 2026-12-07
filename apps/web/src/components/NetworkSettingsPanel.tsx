import * as React from "react";
import { Network, RefreshCw, Save, ShieldAlert } from "lucide-react";
import { Badge, Button, Field, Input, Select, useToast } from "@netplus/ui";
import type {
  NetworkSettingsInput,
  NetworkSettingsView,
} from "@netplus/shared";
import { ApiError, post, put } from "../lib/api";
import { useApi } from "../lib/useApi";

interface NetworkSettingsResponse {
  settings: NetworkSettingsView;
  configured: boolean;
  apply: { available: boolean; target: { kind: string; path: string } | null };
  firewall: { managedByApi: boolean; note: string };
}

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return `${error.message} (${error.code})`;
  if (error instanceof Error) return error.message;
  return fallback;
}

/**
 * Admin network plan: bind mode, HTTP/TLS ports, public origin and the
 * firewall opt-in flag. Saving persists only; "apply" is a separate explicit
 * action that fails closed unless the server has a config-file adapter. This
 * panel never opens a port and never changes Windows Firewall.
 */
export function NetworkSettingsPanel({
  canWrite,
}: {
  canWrite: boolean;
}): React.JSX.Element {
  const { toast } = useToast();
  const result = useApi<NetworkSettingsResponse>("/admin/network-settings");
  const [form, setForm] = React.useState<NetworkSettingsInput | null>(null);
  const [tlsPortText, setTlsPortText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!result.data) return;
    setForm(result.data.settings);
    setTlsPortText(
      result.data.settings.tlsPort === null
        ? ""
        : String(result.data.settings.tlsPort),
    );
  }, [result.data]);

  const applyAvailable = Boolean(result.data?.apply.available);
  const update = (patch: Partial<NetworkSettingsInput>) =>
    setForm((current) => (current ? { ...current, ...patch } : current));

  const save = async () => {
    if (!form) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload: NetworkSettingsInput = {
        ...form,
        httpPort: Number(form.httpPort),
        tlsPort: tlsPortText.trim() === "" ? null : Number(tlsPortText),
      };
      const saved = await put<{ settings: NetworkSettingsView }>(
        "/admin/network-settings",
        payload,
      );
      setForm(saved.settings);
      setTlsPortText(
        saved.settings.tlsPort === null ? "" : String(saved.settings.tlsPort),
      );
      result.reload();
      toast({
        title: "تنظیمات شبکه ذخیره شد؛ برای اعمال، دکمه‌ی اعمال را بزنید",
        variant: "success",
      });
    } catch (caught) {
      setError(messageOf(caught, "ذخیره‌ی تنظیمات شبکه ناموفق بود"));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const applied = await post<{
        restartRequired: boolean;
        target: { path: string };
      }>("/admin/network-settings/apply", {});
      setNotice(
        applied.restartRequired
          ? `فایل پیکربندی نوشته شد (${applied.target.path}). سرویس باید توسط مدیر سرویس دوباره راه‌اندازی شود.`
          : `پیکربندی اعمال شد (${applied.target.path}).`,
      );
      result.reload();
      toast({ title: "فایل پیکربندی نوشته شد", variant: "success" });
    } catch (caught) {
      setError(messageOf(caught, "اعمال پیکربندی ناموفق بود"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="mt-4 overflow-hidden rounded-surface border-line border-border bg-card"
      aria-labelledby="network-settings-heading"
    >
      <div className="flex items-center justify-between border-b border-border bg-card/50 px-4 py-3">
        <h2
          id="network-settings-heading"
          className="flex items-center gap-2 text-sm font-semibold"
        >
          <Network className="size-4 text-brand" aria-hidden="true" /> شبکه و
          اتصال سرویس
        </h2>
        <Badge variant={result.data?.configured ? "success" : "outline"}>
          {result.data?.configured ? "ذخیره‌شده" : "مقادیر محیط اجرا"}
        </Badge>
      </div>
      <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
        ذخیره فقط برنامه را ثبت می‌کند. اعمال، فایل پیکربندی محدود را می‌نویسد و
        راه‌اندازی مجدد سرویس را لازم دارد. هیچ پورتی از این صفحه باز نمی‌شود و
        فایروال/Defender تغییر نمی‌کند.
      </p>

      {result.loading && !form ? (
        <p className="p-4 text-sm text-muted-foreground">
          در حال خواندن تنظیمات…
        </p>
      ) : null}
      {result.error ? (
        <p className="border-b border-border p-4 text-sm text-destructive">
          {messageOf(result.error, "خواندن تنظیمات ناموفق بود")}
        </p>
      ) : null}

      {form ? (
        <div className="space-y-4 p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="حالت اتصال" htmlFor="network-bind-mode">
              <Select
                id="network-bind-mode"
                value={form.bindMode}
                disabled={!canWrite || busy}
                options={[
                  { value: "loopback", label: "فقط همین رایانه (Loopback)" },
                  { value: "lan", label: "شبکه‌ی محلی (LAN)" },
                ]}
                onChange={(event) =>
                  update({
                    bindMode: event.target
                      .value as NetworkSettingsInput["bindMode"],
                  })
                }
              />
            </Field>
            <Field label="درگاه HTTP" htmlFor="network-http-port">
              <Input
                id="network-http-port"
                type="number"
                min={1}
                max={65535}
                dir="ltr"
                value={form.httpPort}
                disabled={!canWrite || busy}
                onChange={(event) =>
                  update({ httpPort: Number(event.target.value) })
                }
              />
            </Field>
            <Field
              label="درگاه TLS (برنامه‌ریزی‌شده)"
              htmlFor="network-tls-port"
              hint="خالی یعنی بدون TLS؛ ترمینیشن TLS باید در استقرار/پروکسی انجام شود."
            >
              <Input
                id="network-tls-port"
                type="number"
                min={1}
                max={65535}
                dir="ltr"
                value={tlsPortText}
                disabled={!canWrite || busy}
                onChange={(event) => setTlsPortText(event.target.value)}
              />
            </Field>
            <Field
              label="نشانی عمومی"
              htmlFor="network-public-origin"
              hint="فقط origin؛ مثال: https://remote.example.com"
            >
              <Input
                id="network-public-origin"
                dir="ltr"
                value={form.publicOrigin}
                disabled={!canWrite || busy}
                onChange={(event) =>
                  update({ publicOrigin: event.target.value })
                }
              />
            </Field>
          </div>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-brand"
              checked={form.firewallOptIn}
              disabled={!canWrite || busy}
              onChange={(event) =>
                update({ firewallOptIn: event.target.checked })
              }
            />
            <span>
              اجازه‌ی باز کردن پورت در فایروال ویندوز پس از تأیید مدیر
              <span className="block text-xs text-muted-foreground">
                فقط یک پرچم ثبت می‌شود؛ قاعده‌ی فایروال را اسکریپت نصب/آزمایشگاه
                با دسترسی بالا ایجاد می‌کند. فایروال هرگز غیرفعال نمی‌شود.
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <Button onClick={save} disabled={!canWrite || busy}>
              <Save aria-hidden="true" /> ذخیره
            </Button>
            <Button
              variant="outline"
              onClick={apply}
              disabled={!canWrite || busy || !applyAvailable}
            >
              <RefreshCw aria-hidden="true" /> اعمال فایل پیکربندی
            </Button>
            {!applyAvailable ? (
              <span className="flex items-center gap-1 text-xs text-warning">
                <ShieldAlert className="size-4" aria-hidden="true" />
                اعمال خودکار در این نصب فعال نیست (NETPLUS_NETWORK_CONFIG_FILE
                تنظیم نشده است).
              </span>
            ) : (
              <code className="text-xs text-muted-foreground" dir="ltr">
                {result.data?.apply.target?.path}
              </code>
            )}
            {result.data?.settings.updatedAt ? (
              <span className="text-xs text-muted-foreground">
                آخرین تغییر: {result.data.settings.updatedAt}
              </span>
            ) : null}
          </div>

          <p className="text-xs text-muted-foreground">
            {result.data?.firewall.note}
          </p>
          {notice ? <p className="text-sm text-success">{notice}</p> : null}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
