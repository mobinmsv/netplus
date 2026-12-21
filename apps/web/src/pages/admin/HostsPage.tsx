import * as React from "react";
import { Copy, Download, HardDrive, Loader2, Plus, RefreshCw, Server, ShieldCheck, Trash2, Wrench } from "lucide-react";
import { Badge, Button, Dialog, Field, Input, Select, useToast } from "@netplus/ui";
import { del, get, patch, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useStepUp, withStepUp } from "../../lib/step-up";
import { useI18n } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import type { HostIsolationHealth, HostRow } from "../../lib/types";
import { CopyButton, EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, StatusBadge } from "../../components/common";

interface InventoryApp {
  name: string;
  executablePath: string;
  version: string;
  publisher: string;
}

export function HostsPage() {
  const { t, locale, digits } = useI18n();
  const { can } = useAuth();
  const { stepUp } = useStepUp();
  const { toast } = useToast();
  const { data, loading, error, reload } = useApi<{ hosts: HostRow[] }>("/admin/hosts?pageSize=100");
  const [tokenDialog, setTokenDialog] = React.useState<{ token: string; expiresAt: string } | null>(null);
  const [tokenBusy, setTokenBusy] = React.useState(false);
  const [scanBusy, setScanBusy] = React.useState<string | null>(null);
  const [inventoryHost, setInventoryHost] = React.useState<HostRow | null>(null);
  const [inventory, setInventory] = React.useState<InventoryApp[] | null>(null);
  const [inventoryBusy, setInventoryBusy] = React.useState(false);
  const [deleteHost, setDeleteHost] = React.useState<HostRow | null>(null);
  const [refreshBusy, setRefreshBusy] = React.useState<string | null>(null);

  const refreshRdpReadiness = async (host: HostRow) => {
    setRefreshBusy(host.id);
    try {
      await post(`/admin/hosts/${host.id}/rdp-readiness/refresh`);
      toast({ title: "وضعیت RDP میزبان به‌روزرسانی شد", variant: "success" });
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "به‌روزرسانی وضعیت RDP ناموفق بود", variant: "error" });
    } finally {
      setRefreshBusy(null);
    }
  };

  const createToken = async () => {
    setTokenBusy(true);
    try {
      const result = await withStepUp(stepUp, () => post<{ token: string; expiresAt: string }>("/admin/hosts/enrollment-tokens", { expiresMinutes: 15 }));
      setTokenDialog(result);
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ساخت نشانه‌ی ثبت ناموفق بود", variant: "error" });
    } finally {
      setTokenBusy(false);
    }
  };

  const scan = async (host: HostRow) => {
    setScanBusy(host.id);
    try {
      const result = await post<{ apps: InventoryApp[]; scannedAt: string }>(`/admin/hosts/${host.id}/inventory/scan`);
      toast({ title: `فهرست ${result.apps.length} برنامه دریافت شد`, variant: "success" });
      setInventoryHost(host);
      setInventory(result.apps);
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "اسکن ناموفق بود", variant: "error" });
    } finally {
      setScanBusy(null);
    }
  };

  const openInventory = async (host: HostRow) => {
    setInventoryHost(host);
    setInventory(null);
    setInventoryBusy(true);
    try {
      const result = await get<{ inventory: { apps: InventoryApp[] } }>(`/admin/hosts/${host.id}/inventory`);
      setInventory(result.inventory?.apps ?? []);
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "دریافت فهرست ناموفق بود", variant: "error" });
    } finally {
      setInventoryBusy(false);
    }
  };

  const toggleMaintenance = async (host: HostRow) => {
    try {
      await patch(`/admin/hosts/${host.id}`, { maintenance: !host.maintenance });
      toast({ title: host.maintenance ? "میزبان از حالت تعمیرات خارج شد" : "میزبان در حالت تعمیرات قرار گرفت", variant: "success" });
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "تغییر وضعیت ناموفق بود", variant: "error" });
    }
  };

  const remove = async () => {
    if (!deleteHost) return;
    try {
      await del(`/admin/hosts/${deleteHost.id}`);
      toast({ title: "میزبان حذف شد", variant: "success" });
      setDeleteHost(null);
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "حذف ناموفق بود", variant: "error" });
    }
  };

  const baseUrl = window.location.origin;

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.hosts")}
        description="میزبان‌های ویندوزی که عامل اجرا روی آن‌ها نصب و با کلید Ed25519 ثبت شده است. اجرای واقعی برنامه فقط روی میزبان آنلاین انجام می‌شود."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={reload}>
              <RefreshCw /> به‌روزرسانی
            </Button>
            {can("hosts.enroll") && (
              <Button size="sm" onClick={() => void createToken()} disabled={tokenBusy}>
                {tokenBusy ? <Loader2 className="animate-spin" /> : <Plus />} {t("admin.enrollHost")}
              </Button>
            )}
          </>
        }
      />
      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : !data?.hosts.length ? (
        <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <EmptyPanel
            title="هنوز میزبانی ثبت نشده است"
            description="یک نشانه‌ی ثبت بسازید و عامل نت پلاس را روی ویندوز مقصد با آن اجرا کنید. پس از اتصال، وضعیت آنلاین و فهرست برنامه‌ها اینجا نمایش داده می‌شود."
            action={can("hosts.enroll") ? <Button size="sm" onClick={() => void createToken()}><Plus /> ساخت نشانه‌ی ثبت</Button> : undefined}
          />
          <div className="rounded-surface border-line border-border bg-card p-4 text-xs leading-7 text-muted-foreground">
            <p className="mb-2 flex items-center gap-2 font-semibold text-foreground"><ShieldCheck className="size-4 text-brand" /> الزامات میزبان</p>
            <ul className="list-inside list-disc space-y-1">
              <li>Windows 10/11 یا Windows Server 2019/2022/2025 با دسترسی کاربر تعاملی</li>
              <li>Node.js 22 و نصب وابستگی‌های عامل، یا بسته‌ی نصب‌شده</li>
              <li>دسترسی خروجی به سرویس کنترل روی HTTPS/WSS</li>
              <li>برای چند کاربر مستقل، RDS یا جداسازی VM با مجوز مایکروسافت لازم است</li>
            </ul>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {data.hosts.map((host) => (
            <div key={host.id} className="rounded-surface border-line border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-3">
                  <span className="grid size-10 place-items-center rounded-control bg-secondary text-primary">
                    <Server className="size-5" />
                  </span>
                  <div>
                    <h2 className="font-semibold">{host.name}</h2>
                    <p className="mono text-[10px] text-muted-foreground">{host.hostname} · {host.os} · v{host.version}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {host.maintenance && <Badge variant="warning">تعمیرات</Badge>}
                  <StatusBadge status={host.online ? "online" : "offline"} />
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="rounded-control border-line border-border p-2">
                  <p className="text-muted-foreground">نشست فعال</p>
                  <p className="mt-0.5 text-sm font-semibold">{digits(host.active_sessions)}</p>
                </div>
                <div className="rounded-control border-line border-border p-2">
                  <p className="text-muted-foreground">برنامه‌های کشف‌شده</p>
                  <p className="mt-0.5 text-sm font-semibold">{digits(host.inventoryCount)}</p>
                </div>
                <div className="rounded-control border-line border-border p-2">
                  <p className="text-muted-foreground">وزن</p>
                  <p className="mt-0.5 text-sm font-semibold">{digits(host.weight)}</p>
                </div>
              </div>
              <p className="mt-2 text-[10px] text-muted-foreground">
                آخرین اتصال: {formatDate(host.connected_at, locale)} · آخرین سیگنال: {formatDate(host.last_seen_at, locale)}
              </p>
              <RdpReadinessBadges readiness={host.rdpReadiness ?? null} digits={digits} />
              {host.isolation?.health && <IsolationBadges health={host.isolation.health} digits={digits} />}
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Button variant="outline" size="sm" onClick={() => void scan(host)} disabled={!host.online || scanBusy === host.id}>
                  {scanBusy === host.id ? <Loader2 className="animate-spin" /> : <Download />} اسکن برنامه‌ها
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void openInventory(host)}>
                  <HardDrive /> فهرست
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void refreshRdpReadiness(host)} disabled={!host.online || refreshBusy === host.id || !can("hosts.discover")}>
                  {refreshBusy === host.id ? <Loader2 className="animate-spin" /> : <ShieldCheck />} وضعیت RDP
                </Button>
                {can("hosts.enroll") && (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => void toggleMaintenance(host)}>
                      <Wrench /> {host.maintenance ? "پایان تعمیرات" : "تعمیرات"}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setDeleteHost(host)} aria-label="حذف میزبان">
                      <Trash2 className="size-4 text-destructive" />
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={Boolean(tokenDialog)}
        onOpenChange={(open) => !open && setTokenDialog(null)}
        title="ثبت میزبان جدید"
        description="نشانه فقط یک‌بار نمایش داده می‌شود و ۱۵ دقیقه اعتبار دارد. کلید خصوصی عامل هرگز به سرور فرستاده نمی‌شود."
        className="max-w-2xl"
        footer={<Button onClick={() => setTokenDialog(null)}>بستن</Button>}
      >
        {tokenDialog && (
          <div className="space-y-3">
            <div>
              <p className="mb-1 text-xs text-muted-foreground">نشانه‌ی ثبت</p>
              <div className="flex items-center gap-2">
                <code className="mono min-w-0 flex-1 break-all rounded-control border border-border bg-background p-2 text-xs">{tokenDialog.token}</code>
                <CopyButton value={tokenDialog.token} />
              </div>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">فعال‌سازی روی ویندوز (یک‌بار)</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const script = `# NetPlus Host Agent activation
$ErrorActionPreference = 'Stop'
$server = '${baseUrl}'
$token = '${tokenDialog.token}'
$agent = 'C:\Program Files\NetPlus\scripts\start-host-agent.ps1'
if (-not (Test-Path -LiteralPath $agent)) { throw 'NetPlus Host Agent is not installed on this machine. Install the beta setup or the Host Agent MSI first.' }
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $agent -ServerUrl $server -Token $token -Name $env:COMPUTERNAME -AllowHttp -IsolationOff
`;
                    const url = URL.createObjectURL(new Blob([script], { type: 'text/plain;charset=utf-8' }));
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = 'activate-netplus-agent.ps1';
                    document.body.appendChild(link);
                    link.click();
                    link.remove();
                    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  <Download /> دانلود فایل فعال‌سازی
                </Button>
              </div>
              <pre dir="ltr" className="mono whitespace-pre-wrap break-all rounded-control border border-border bg-background p-3 text-[11px] leading-6">{`powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Program Files\NetPlus\scripts\start-host-agent.ps1" -ServerUrl "${baseUrl}" -Token "${tokenDialog.token}" -Name "HOST-01" -AllowHttp -IsolationOff`}</pre>
              <p className="mt-2 text-[10px] leading-5 text-muted-foreground">
                پس از یک‌بار فعال‌سازی، عامل در ورود بعدی به‌صورت خودکار اجرا می‌شود. برای میزبان جداگانه، ابتدا بسته‌ی Host Agent را نصب کنید.
              </p>
            </div>
            <p className="text-[11px] leading-6 text-muted-foreground">
              پس از اتصال، وضعیت میزبان به «آنلاین» تغییر می‌کند. اگر از HTTPS استفاده می‌کنید، گواهی معتبر نصب کنید؛ عامل تأیید گواهی را رد نمی‌کند.
            </p>
          </div>
        )}
      </Dialog>

      <Dialog
        open={Boolean(inventoryHost)}
        onOpenChange={(open) => !open && setInventoryHost(null)}
        title={`فهرست برنامه‌های ${inventoryHost?.name ?? ""}`}
        description="این فهرست از رجیستری Uninstall ویندوز خوانده شده و صرفاً پیشنهاد است؛ انتشار نهایی نیازمند بازبینی مدیر است."
        className="max-w-2xl"
        footer={<Button variant="ghost" onClick={() => setInventoryHost(null)}>بستن</Button>}
      >
        {inventoryBusy ? (
          <LoadingPanel />
        ) : !inventory || inventory.length === 0 ? (
          <EmptyPanel title="برنامه‌ای کشف نشد" description="روی میزبان آنلاین اسکن اجرا کنید یا مسیر را دستی وارد کنید." />
        ) : (
          <div className="scrollbar-thin max-h-96 divide-y divide-border overflow-y-auto">
            {inventory.map((app) => (
              <div key={`${app.executablePath}-${app.name}`} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm">{app.name}</p>
                  <p className="mono truncate text-[10px] text-muted-foreground" dir="ltr">{app.executablePath}</p>
                </div>
                <Badge variant="outline">{app.version || "—"}</Badge>
              </div>
            ))}
          </div>
        )}
      </Dialog>

      <Dialog
        open={Boolean(deleteHost)}
        onOpenChange={(open) => !open && setDeleteHost(null)}
        title="حذف میزبان"
        description="میزبانی که نشست فعال دارد قابل حذف نیست."
        role="alertdialog"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteHost(null)}>انصراف</Button>
            <Button variant="destructive" onClick={() => void remove()}>حذف</Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">میزبان «{deleteHost?.name}» از فهرست حذف می‌شود. عامل نصب‌شده دیگر نمی‌تواند متصل شود.</p>
      </Dialog>
    </div>
  );
}

/** Read-only automatic RDP readiness reported by the authenticated host agent. */
function RdpReadinessBadges({
  readiness,
  digits,
}: {
  readiness: HostRow["rdpReadiness"] | null;
  digits: (value: string | number) => string;
}) {
  if (!readiness) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="host-rdp-readiness">
        <Badge variant="outline">RDP: هنوز گزارش نشده</Badge>
        <span className="text-[10px] text-muted-foreground">
          عامل میزبان باید آنلاین و با دسترسی Administrator اجرا شود تا RDP، حساب‌ها و RemoteApp همگام شوند.
        </span>
      </div>
    );
  }
  const address = readiness.address ? `${readiness.address}:${readiness.port}` : "—";
  const guidance = readiness.rdpError
    ? `خطای RDP: ${readiness.rdpError}`
    : !readiness.managementElevated
      ? "عامل میزبان را با دسترسی Administrator اجرا کنید تا ساخت حساب ویندوزی و همگام‌سازی RemoteApp ممکن شود."
      : readiness.remoteAppSyncError
        ? `خطای RemoteApp: ${readiness.remoteAppSyncError}`
        : !readiness.remoteAppSyncOk
          ? "فهرست RemoteApp هنوز با میزبان همگام نشده است."
          : null;
  return (
    <div className="mt-2 space-y-1" data-testid="host-rdp-readiness">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant={readiness.rdpReady ? "success" : "warning"}>
          RDP: {readiness.rdpReady ? "آماده" : "ناآماده"}
        </Badge>
        {readiness.rdpReady && (
          <span className="mono text-[10px] text-muted-foreground" dir="ltr">
            {address}
          </span>
        )}
        <Badge variant={readiness.managementElevated ? "success" : "warning"}>
          عامل: {readiness.managementElevated ? "Elevated" : "غیر Elevated"}
        </Badge>
        <Badge variant={readiness.remoteAppSyncOk ? "success" : "outline"}>
          RemoteApp: {readiness.remoteAppSyncOk ? `همگام (${digits(readiness.remoteAppSyncedPaths.length)})` : "همگام‌نشده"}
        </Badge>
        {readiness.certificateSha256 && (
          <Badge variant="outline" title={readiness.certificateSha256}>
            <span className="mono" dir="ltr">گواهی: {readiness.certificateSha256.slice(0, 12)}…</span>
          </Badge>
        )}
      </div>
      {guidance && <p className="text-[10px] leading-5 text-muted-foreground">{guidance}</p>}
    </div>
  );
}

const ISOLATION_STATUS_LABEL: Record<string, string> = {
  healthy: "سالم",
  degraded: "کاهش‌یافته",
  unhealthy: "ناسالم",
  disabled: "غیرفعال",
};

const APP_LOCKER_LABEL: Record<string, string> = {
  validated: "اعمال‌شده",
  generated: "فقط تولیدشده",
  "not-configured": "اعمال‌نشده",
  invalid: "نامعتبر",
};

/** Reports only what the agent measured; AppLocker is a report, not an enforcement claim. */
function IsolationBadges({ health, digits }: { health: HostIsolationHealth; digits: (value: string | number) => string }) {
  const variant =
    health.status === "healthy" ? "success" : health.status === "degraded" ? "warning" : health.status === "unhealthy" ? "destructive" : "outline";
  const failed = health.checks.filter((check) => !check.ok).length;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <Badge variant={variant}>جداسازی: {ISOLATION_STATUS_LABEL[health.status] ?? health.status}</Badge>
      <Badge variant="outline" title="کنترل فرایند فرزند AppLocker؛ فقط خوانده‌شده از ماشین">
        AppLocker: {APP_LOCKER_LABEL[health.appLockerPolicy] ?? health.appLockerPolicy}
      </Badge>
      <Badge variant="outline">مرز فایل: {health.fileBoundary}</Badge>
      {failed > 0 && <span className="text-[10px] text-muted-foreground">{digits(failed)} بررسی ناموفق</span>}
    </div>
  );
}
