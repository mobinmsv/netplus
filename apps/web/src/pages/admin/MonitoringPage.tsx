import * as React from "react";
import { Activity, Clock3, Database, Download, HardDrive, RefreshCw, Server, ShieldCheck, Wifi } from "lucide-react";
import { Badge, Button, Card, useToast } from "@netplus/ui";
import { api, downloadFile } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import type { Overview } from "../../lib/types";
import { ErrorPanel, LoadingPanel, PageHeader, StatCard, StatusBadge } from "../../components/common";

interface Health {
  status: string;
  version: string;
  uptimeSeconds: number;
  database: string;
  agentsOnline: number;
}

const CAPABILITY_LABELS: Record<string, string> = {
  websocketFrameTransport: "نمایش صفحه در مرورگر",
  webrtcTransport: "تماس تصویری WebRTC",
  rdpCompatibilityTransport: "سازگاری با RDP",
  remotePrinting: "چاپ از راه دور",
  sessionRecording: "ضبط نشست",
  sessionShadowing: "مشاهده‌ی زنده‌ی نشست",
  nativeApplicationIsolation: "جداسازی کامل برنامه‌ها",
  multiHostBroker: "توزیع بین چند میزبان",
  loadBalancing: "توازن بار",
  passkeys: "ورود با پاسکی",
  saml: "ورود سازمانی SAML",
  oidc: "ورود یکپارچه OIDC",
  ldap: "ورود با LDAP",
  activeDirectory: "Active Directory",
  virtualPrinter: "چاپگر مجازی",
  multiMonitor: "چند نمایشگر",
  microphoneRedirection: "میکروفون از راه دور",
  audioRedirection: "صدای از راه دور",
};

function formatUptime(seconds: number, digits: (value: number) => string): string {
  const totalMinutes = Math.max(0, Math.floor(seconds / 60));
  if (totalMinutes < 60) return `${digits(totalMinutes)} دقیقه`;
  const hours = Math.floor(totalMinutes / 60);
  if (hours < 24) return `${digits(hours)} ساعت`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest > 0 ? `${digits(days)} روز و ${digits(rest)} ساعت` : `${digits(days)} روز`;
}

export function MonitoringPage() {
  const { t, locale, digits } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const health = useApi<Health>("/health");
  const overview = useApi<Overview>("/admin/overview");
  const capabilities = useApi<{ capabilities: Record<string, boolean>; notes: Record<string, string> }>("/admin/capabilities");
  const [metrics, setMetrics] = React.useState<string>("");
  const [metricsError, setMetricsError] = React.useState<string | null>(null);
  const [metricsLoading, setMetricsLoading] = React.useState(true);

  const loadMetrics = React.useCallback(async () => {
    setMetricsLoading(true);
    try {
      const text = await api<string>("/admin/monitoring/metrics");
      setMetrics(text);
      setMetricsError(null);
    } catch (err) {
      setMetricsError(err instanceof Error ? err.message : "دریافت معیارها ناموفق بود");
    } finally {
      setMetricsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadMetrics();
    const timer = window.setInterval(loadMetrics, 20000);
    return () => window.clearInterval(timer);
  }, [loadMetrics]);

  const refresh = () => {
    health.reload();
    overview.reload();
    capabilities.reload();
    void loadMetrics();
  };

  const backup = async () => {
    try {
      await downloadFile("/admin/backup/export", "netplus-config.json");
      toast({ title: "نسخه‌ی پشتیبانِ تنظیمات دانلود شد", variant: "success" });
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "خروجی پشتیبان ناموفق بود", variant: "error" });
    }
  };

  const capabilityEntries = Object.entries(capabilities.data?.capabilities ?? {});

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.monitoring")}
        description="وضعیت سرویس، پایگاه‌داده، میزبان‌های متصل و داده‌های فنی سامانه در یک نگاه. همه‌ی داده‌ها از سرویس اصلی خوانده می‌شوند."
        actions={
          <>
            <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
              <RefreshCw className="size-3.5" aria-hidden="true" /> به‌روزرسانی خودکار هر ۲۰ ثانیه
            </span>
            <Button variant="outline" size="sm" onClick={refresh}>
              <RefreshCw /> به‌روزرسانی
            </Button>
            {can("backups.read") && (
              <Button variant="outline" size="sm" onClick={() => void backup()}>
                <Download /> خروجی تنظیمات
              </Button>
            )}
          </>
        }
      />
      {health.loading ? (
        <LoadingPanel />
      ) : health.error ? (
        <ErrorPanel error={health.error} onRetry={health.reload} />
      ) : health.data ? (
        <>
          <div className="dashboard-grid">
            <StatCard
              label="وضعیت سرویس"
              value={health.data.status === "ok" ? "سالم" : "مختل"}
              tone={health.data.status === "ok" ? "success" : "danger"}
              hint={`نسخه ${health.data.version}`}
              icon={Activity}
            />
            <StatCard
              label="پایگاه‌داده"
              value={health.data.database === "ok" ? "متصل" : "قطع"}
              tone={health.data.database === "ok" ? "success" : "danger"}
              hint="PostgreSQL"
              icon={Database}
            />
            <StatCard
              label="میزبان‌های متصل"
              value={digits(health.data.agentsOnline)}
              tone={health.data.agentsOnline > 0 ? "success" : "warning"}
              hint={`از ${digits(overview.data?.counts.hosts ?? 0)} میزبان ثبت‌شده`}
              icon={Server}
            />
            <StatCard
              label="مدت فعالیت سرویس"
              value={formatUptime(health.data.uptimeSeconds, digits)}
              hint={`شروع: ${formatDate(new Date(Date.now() - health.data.uptimeSeconds * 1000), locale)}`}
              icon={Clock3}
            />
          </div>

          <div className="mt-5 grid gap-4 xl:grid-cols-2">
            <Card className="p-5">
              <h2 className="mb-4 flex items-center gap-2 text-base font-semibold">
                <Server className="size-5 text-primary" aria-hidden="true" /> میزبان‌ها
              </h2>
              {overview.data?.hosts.length ? (
                <div className="space-y-2">
                  {overview.data.hosts.map((host) => (
                    <div key={host.id} className="flex items-center justify-between gap-3 rounded-control border-line border-border bg-secondary/20 px-3.5 py-3 text-sm">
                      <span className="truncate font-medium">{host.name}</span>
                      <StatusBadge status={host.maintenance ? "maintenance" : host.online ? "online" : "offline"} />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-control border-line border-dashed border-border bg-card/40 px-4 py-6 text-center text-sm text-muted-foreground">
                  هنوز میزبانی ثبت نشده است. از بخش میزبان‌ها یک رایانه اضافه کنید.
                </p>
              )}
              <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5"><Wifi className="size-4" aria-hidden="true" /> ارتباط زنده: WebSocket</span>
                <span className="flex items-center gap-1.5"><Database className="size-4" aria-hidden="true" /> پایگاه‌داده: PostgreSQL</span>
                <span className="flex items-center gap-1.5"><HardDrive className="size-4" aria-hidden="true" /> ذخیره‌سازی: روی همین سرور</span>
                <span className="flex items-center gap-1.5"><ShieldCheck className="size-4" aria-hidden="true" /> HTTPS: مدیریت خارج از سامانه</span>
              </div>
            </Card>

            <Card className="p-5">
              <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
                <Activity className="size-5 text-brand" aria-hidden="true" /> امکانات سامانه
              </h2>
              <p className="mb-4 text-xs leading-6 text-muted-foreground">
                وضعیت واقعی امکانات این نسخه؛ موارد غیرفعال در این ساخت در دسترس نیستند.
              </p>
              {capabilities.error ? (
                <p className="rounded-control border-line border-destructive/30 bg-destructive/5 px-3.5 py-3 text-sm text-destructive">
                  دریافت فهرست امکانات ناموفق بود.
                </p>
              ) : capabilityEntries.length === 0 ? (
                <p className="text-sm text-muted-foreground">در حال دریافت وضعیت امکانات…</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {capabilityEntries.map(([key, enabled]) => (
                    <div key={key} title={key} className="flex items-center justify-between gap-2 rounded-control border-line border-border bg-secondary/20 px-3 py-2 text-sm">
                      <span className="truncate">{CAPABILITY_LABELS[key] ?? key}</span>
                      <Badge variant={enabled ? "success" : "outline"} className={enabled ? "rounded-full border border-success/30 bg-success/10 px-2.5" : "rounded-full border border-border px-2.5"}>
                        {enabled ? "فعال" : "غیرفعال"}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-4 rounded-control border-line border-warning/30 bg-warning/5 p-3 text-xs leading-6 text-muted-foreground">
                RDP، WebRTC، چاپ از راه دور و ضبط نشست در این ساخت به‌صورت کامل فعال نیستند؛ جزئیات در فهرست محدودیت‌ها آمده است.
              </div>
            </Card>
          </div>

          <Card className="mt-5 p-5">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold">
                  <Activity className="size-5 text-primary" aria-hidden="true" /> داده‌های فنی پایش (Prometheus)
                </h2>
                <p className="mt-1 text-xs leading-6 text-muted-foreground">این خروجی برای ابزارهای پایش فنی و مدیران سامانه است.</p>
              </div>
              <Badge variant="outline" className="rounded-full border border-border px-2.5">متن خام</Badge>
            </div>
            {metricsError ? (
              <div role="alert" className="flex flex-col items-start gap-2 rounded-control border-line border-destructive/30 bg-destructive/5 p-3.5 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between">
                <span>دریافت داده‌های پایش ناموفق بود: {metricsError}</span>
                <Button variant="outline" size="sm" onClick={() => void loadMetrics()}>
                  <RefreshCw /> تلاش دوباره
                </Button>
              </div>
            ) : (
              <pre
                dir="ltr"
                role="region"
                tabIndex={0}
                aria-label="داده‌های فنی پایش"
                className="mono scrollbar-thin max-h-80 overflow-auto rounded-control border-line border-border bg-background/70 p-4 text-xs leading-6 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {metrics || (metricsLoading ? "در حال دریافت…" : "")}
              </pre>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}
