import * as React from "react";
import { Activity, Database, Download, HardDrive, RefreshCw, Server, ShieldCheck, Wifi } from "lucide-react";
import { Badge, Button, Card, useToast } from "@netplus/ui";
import { downloadFile, get } from "../../lib/api";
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

export function MonitoringPage() {
  const { t, locale, digits } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const health = useApi<Health>("/health");
  const overview = useApi<Overview>("/admin/overview");
  const capabilities = useApi<{ capabilities: Record<string, boolean>; notes: Record<string, string> }>("/admin/capabilities");
  const [metrics, setMetrics] = React.useState<string>("");
  const [metricsError, setMetricsError] = React.useState<string | null>(null);

  const loadMetrics = React.useCallback(async () => {
    try {
      const response = await fetch("/metrics");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setMetrics(await response.text());
      setMetricsError(null);
    } catch (err) {
      setMetricsError(err instanceof Error ? err.message : "دریافت معیارها ناموفق بود");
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

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.monitoring")}
        description="سلامت سرویس کنترل، پایگاه‌داده، عامل‌های متصل و معیارهای Prometheus. این صفحه فقط داده‌ی واقعی سرویس را نمایش می‌دهد."
        actions={
          <>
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
            <StatCard label="وضعیت سرویس" value={health.data.status === "ok" ? "سالم" : "مختل"} tone={health.data.status === "ok" ? "success" : "danger"} hint={`نسخه ${health.data.version}`} />
            <StatCard label="پایگاه‌داده" value={health.data.database === "ok" ? "متصل" : "قطع"} tone={health.data.database === "ok" ? "success" : "danger"} hint="PostgreSQL" />
            <StatCard label="عامل‌های آنلاین" value={digits(health.data.agentsOnline)} tone={health.data.agentsOnline > 0 ? "success" : "warning"} hint={`از ${digits(overview.data?.counts.hosts ?? 0)} میزبان ثبت‌شده`} />
            <StatCard label="زمان فعالیت" value={`${digits(Math.floor(health.data.uptimeSeconds / 3600))} ساعت`} hint={formatDate(new Date(Date.now() - health.data.uptimeSeconds * 1000), locale)} />
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Card className="p-4">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><Server className="size-4 text-primary" /> میزبان‌ها</h2>
              {overview.data?.hosts.length ? (
                <div className="space-y-2">
                  {overview.data.hosts.map((host) => (
                    <div key={host.id} className="flex items-center justify-between gap-2 rounded-control border-line border-border p-2 text-xs">
                      <span>{host.name}</span>
                      <StatusBadge status={host.maintenance ? "maintenance" : host.online ? "online" : "offline"} />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">میزبانی ثبت نشده است.</p>
              )}
              <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1.5"><Wifi className="size-3.5" /> دروازه: WebSocket</span>
                <span className="flex items-center gap-1.5"><Database className="size-3.5" /> DB: PostgreSQL</span>
                <span className="flex items-center gap-1.5"><HardDrive className="size-3.5" /> ذخیره‌سازی: محلی</span>
                <span className="flex items-center gap-1.5"><ShieldCheck className="size-3.5" /> HTTPS: خارج از سرویس</span>
              </div>
            </Card>

            <Card className="p-4">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><Activity className="size-4 text-brand" /> قابلیت‌های حمل‌ونقل</h2>
              <div className="space-y-2">
                {Object.entries(capabilities.data?.capabilities ?? {}).slice(0, 10).map(([key, enabled]) => (
                  <div key={key} className="flex items-center justify-between gap-2 text-xs">
                    <span className="mono text-[10px]" dir="ltr">{key}</span>
                    <Badge variant={enabled ? "success" : "outline"}>{enabled ? "فعال" : "غیرفعال"}</Badge>
                  </div>
                ))}
              </div>
              <div className="mt-3 rounded-control border-line border-warning/30 bg-warning/5 p-2 text-[10px] leading-5 text-muted-foreground">
                RDP compatibility، WebRTC، چاپ از راه دور و ضبط نشست در این ساخت فعال نیستند. برای جزئیات به KNOWN_LIMITATIONS.md مراجعه کنید.
              </div>
            </Card>
          </div>

          <Card className="mt-4 p-4">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold"><Activity className="size-4 text-primary" /> /metrics (Prometheus)</h2>
              <Badge variant="outline">متن خام</Badge>
            </div>
            {metricsError ? (
              <p className="text-xs text-destructive">{metricsError}</p>
            ) : (
              <pre dir="ltr" className="mono scrollbar-thin max-h-72 overflow-auto rounded-control border-line border-border bg-background p-3 text-[10px] leading-5">{metrics || "در حال دریافت…"}</pre>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}
