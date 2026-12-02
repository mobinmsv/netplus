import * as React from "react";
import { Link } from "react-router-dom";
import { Activity, AlertTriangle, AppWindow, ArrowLeft, Monitor, RefreshCw, Server, ShieldCheck, Users } from "lucide-react";
import { Badge, Button, Card, Separator } from "@netplus/ui";
import { useApi } from "../../lib/useApi";
import { useI18n } from "../../lib/i18n";
import { formatDate, formatNumber } from "../../lib/format";
import type { Overview } from "../../lib/types";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, StatCard, StatusBadge } from "../../components/common";

export function OverviewPage() {
  const { t, locale, digits } = useI18n();
  const { data, loading, error, reload } = useApi<Overview>("/admin/overview");

  return (
    <div className="np-enter">
      <PageHeader
        eyebrow={`CONTROL PLANE / ${new Date().toISOString().slice(0, 10)}`}
        title={t("admin.overview")}
        description="وضعیت لحظه‌ای کاربران، برنامه‌ها، میزبان‌ها و نشست‌ها. همه‌ی اعداد از سرویس کنترل و پایگاه‌داده خوانده می‌شوند."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={reload}>
              <RefreshCw /> به‌روزرسانی
            </Button>
            <Button size="sm" onClick={() => (window.location.href = "/admin/applications/new")}>
              <AppWindow /> {t("admin.newApp")}
            </Button>
          </>
        }
      />
      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : data ? (
        <>
          <div className="dashboard-grid">
            <StatCard label="نشست فعال" value={digits(data.counts.activeSessions)} hint="شامل در حال راه‌اندازی و قطع‌شده" tone="success" />
            <StatCard label="کاربران فعال" value={digits(data.counts.users)} hint={`${digits(data.counts.groups)} گروه سازمانی`} />
            <StatCard label="برنامه‌های منتشرشده" value={digits(data.counts.applications)} hint="فعال و قابل تخصیص" />
            <StatCard label="میزبان آنلاین" value={`${digits(data.counts.hostsOnline)} / ${digits(data.counts.hosts)}`} hint={`${digits(data.counts.hostsMaintenance)} میزبان در تعمیرات`} tone={data.counts.hostsOnline === 0 ? "warning" : "success"} />
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-[1.25fr_0.75fr]">
            <Card className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Monitor className="size-4 text-primary" /> نشست‌های اخیر
                </h2>
                <Link to="/admin/sessions" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                  همه‌ی نشست‌ها <ArrowLeft className="size-3" />
                </Link>
              </div>
              {data.recentSessions.length === 0 ? (
                <EmptyPanel title="هنوز نشستی ایجاد نشده است" description="پس از اجرای یک برنامه توسط کاربر، نشست‌ها اینجا نمایش داده می‌شوند." />
              ) : (
                <div className="np-table-wrap" role="region" aria-label="نشست‌های اخیر" tabIndex={0}>
                  <table className="w-full text-xs">
                    <caption className="sr-only">نشست‌های اخیر</caption>
                    <thead>
                      <tr className="border-b border-border text-start text-muted-foreground">
                        <th scope="col" className="py-2 text-start font-medium">کاربر</th>
                        <th scope="col" className="py-2 text-start font-medium">برنامه</th>
                        <th scope="col" className="py-2 text-start font-medium">میزبان</th>
                        <th scope="col" className="py-2 text-start font-medium">وضعیت</th>
                        <th scope="col" className="py-2 text-start font-medium">زمان</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentSessions.map((session) => (
                        <tr key={session.id} className="border-b border-border/60 last:border-0">
                          <td className="py-2.5">{session.user_name}</td>
                          <td className="py-2.5">{session.application_name}</td>
                          <td className="py-2.5 text-muted-foreground">{session.host_name}</td>
                          <td className="py-2.5"><StatusBadge status={session.status} /></td>
                          <td className="py-2.5 text-muted-foreground">{formatDate(session.created_at, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Server className="size-4 text-primary" /> میزبان‌ها
                </h2>
                <Link to="/admin/hosts" className="text-xs text-muted-foreground hover:text-foreground">
                  مدیریت
                </Link>
              </div>
              {data.hosts.length === 0 ? (
                <EmptyPanel title="میزبانی ثبت نشده" description="برای اجرای واقعی برنامه‌ها، عامل ویندوز را روی یک میزبان نصب و ثبت کنید." action={<Button size="sm" onClick={() => (window.location.href = "/admin/hosts")}>افزودن میزبان</Button>} />
              ) : (
                <div className="space-y-2">
                  {data.hosts.slice(0, 6).map((host) => (
                    <div key={host.id} className="flex items-center justify-between gap-2 rounded-control border-line border-border px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium">{host.name}</p>
                        <p className="mono text-[10px] text-muted-foreground">{host.id.slice(0, 8)}</p>
                      </div>
                      <StatusBadge status={host.maintenance ? "maintenance" : host.online ? "online" : "offline"} />
                    </div>
                  ))}
                </div>
              )}
              <Separator className="my-3" />
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-muted-foreground"><AlertTriangle className="size-3.5 text-warning" /> ورودهای ناموفق ۲۴ ساعت</span>
                <span className="font-semibold text-warning">{digits(data.counts.failedLogins24h)}</span>
              </div>
              <div className="mt-2 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-muted-foreground"><ShieldCheck className="size-3.5 text-destructive" /> رویدادهای بحرانی ۲۴ ساعت</span>
                <span className="font-semibold text-destructive">{digits(data.counts.criticalEvents24h)}</span>
              </div>
            </Card>
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Card className="p-4">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                <Activity className="size-4 text-brand" /> پرکاربردترین برنامه‌ها (۷ روز)
              </h2>
              {data.topApplications.length === 0 ? (
                <p className="text-xs text-muted-foreground">داده‌ای برای نمایش نیست.</p>
              ) : (
                <div className="space-y-2">
                  {data.topApplications.map((app) => {
                    const max = Math.max(...data.topApplications.map((item) => item.launches), 1);
                    return (
                      <div key={app.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                        <div>
                          <p className="truncate text-xs">{app.name}</p>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-secondary">
                            <div className="h-full bg-brand/70" style={{ width: `${(app.launches / max) * 100}%` }} />
                          </div>
                        </div>
                        <span className="text-xs tabular-nums text-muted-foreground">{digits(app.launches)}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
            <Card className="p-4">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                <Users className="size-4 text-primary" /> آخرین رویدادهای ممیزی
              </h2>
              {data.recentAudit.length === 0 ? (
                <p className="text-xs text-muted-foreground">رویدادی ثبت نشده است.</p>
              ) : (
                <div className="space-y-2">
                  {data.recentAudit.slice(0, 7).map((event) => (
                    <div key={event.id} className="flex items-start justify-between gap-2 border-b border-border/60 pb-2 last:border-0">
                      <div className="min-w-0">
                        <p className="mono truncate text-[11px]" dir="ltr">{event.action}</p>
                        <p className="truncate text-[10px] text-muted-foreground">{event.actor_label || "سیستم"}</p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <StatusBadge status={event.severity} />
                        <span className="text-[10px] text-muted-foreground">{formatDate(event.created_at, locale)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <Link to="/admin/audit" className="mt-3 inline-flex items-center gap-1 text-xs text-primary hover:underline">
                گزارش کامل <ArrowLeft className="size-3" />
              </Link>
            </Card>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-surface border-line border-warning/30 bg-warning/5 p-3 text-[11px] leading-6 text-muted-foreground">
            <span>
              انتقال فعال: WebSocket frame · RDP compatibility / WebRTC / printing در این محیط فعال نیستند و در پایش سامانه صریح اعلام می‌شوند.
            </span>
            <Link to="/admin/monitoring" className="text-warning hover:underline">
              مشاهده‌ی وضعیت قابلیت‌ها
            </Link>
          </div>
          <p className="mt-3 text-[10px] text-muted-foreground">
            نسخه‌ی سرویس {data.version} · زمان سرور {formatDate(data.serverTime, locale)} · تعداد کاربران در جدول: {formatNumber(data.counts.users, locale)}
          </p>
        </>
      ) : null}
    </div>
  );
}
