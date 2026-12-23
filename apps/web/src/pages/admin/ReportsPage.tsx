import * as React from "react";
import { BarChart3, Download, RefreshCw, UsersRound } from "lucide-react";
import { Button, Select, useToast } from "@netplus/ui";
import { downloadFile } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useI18n } from "../../lib/i18n";
import { formatDuration, formatNumber } from "../../lib/format";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, StatCard } from "../../components/common";

interface UsageReport {
  days: number;
  totals: { total_sessions: number; active_sessions: number; avg_duration_seconds: number };
  byApplication: { name: string; sessions: number; duration_seconds: number }[];
  byUser: { display_name: string; username: string; sessions: number }[];
  byDay: { day: string; sessions: number }[];
}

export function ReportsPage() {
  const { t, locale, digits } = useI18n();
  const { toast } = useToast();
  const [days, setDays] = React.useState(7);
  const { data, loading, error, reload } = useApi<UsageReport>(`/admin/reports/usage?days=${days}`);
  const [downloading, setDownloading] = React.useState(false);

  const download = async () => {
    setDownloading(true);
    try {
      await downloadFile(`/admin/reports/sessions.csv?days=${days}`, "netplus-sessions.csv");
      toast({ title: "گزارش دانلود شد", variant: "success" });
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "دانلود ناموفق بود", variant: "error" });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.reports")}
        description="گزارش بهره‌برداری بر پایه‌ی نشست‌های ثبت‌شده. خروجی CSV فقط داده‌های عملیاتی را شامل می‌شود."
        actions={
          <>
            <Select
              aria-label="بازه"
              value={String(days)}
              onChange={(e) => setDays(Number(e.target.value))}
              options={[
                { value: "7", label: "۷ روز اخیر" },
                { value: "30", label: "۳۰ روز اخیر" },
                { value: "90", label: "۹۰ روز اخیر" },
              ]}
              className="w-36"
            />
            <Button variant="outline" size="sm" onClick={reload}>
              <RefreshCw /> به‌روزرسانی
            </Button>
            <Button size="sm" onClick={() => void download()} disabled={downloading}>
              <Download /> {downloading ? "در حال دانلود…" : "CSV"}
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
            <StatCard label="کل نشست‌ها" value={digits(data.totals.total_sessions)} hint={`در ${digits(days)} روز`} />
            <StatCard label="نشست فعال" value={digits(data.totals.active_sessions)} tone="success" />
            <StatCard label="میانگین مدت نشست" value={formatDuration(data.totals.avg_duration_seconds, locale)} />
            <StatCard label="برنامه‌های استفاده‌شده" value={digits(data.byApplication.length)} hint="در بازه‌ی انتخابی" />
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
            <div className="rounded-surface border-line border-border">
              <div className="flex items-center gap-2 border-b border-border bg-card/50 px-4 py-3 text-sm font-semibold">
                <BarChart3 className="size-4 text-primary" /> استفاده‌ی برنامه‌ها
              </div>
              {data.byApplication.length === 0 ? (
                <div className="p-4"><EmptyPanel title="داده‌ای در این بازه نیست" /></div>
              ) : (
                <div className="np-table-wrap" role="region" aria-label="گزارش اجرا بر اساس برنامه" tabIndex={0}>
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border text-muted-foreground">
                        <th className="px-3 py-2 text-start font-medium">برنامه</th>
                        <th className="px-3 py-2 text-start font-medium">نشست</th>
                        <th className="px-3 py-2 text-start font-medium">مجموع مدت</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byApplication.map((app) => (
                        <tr key={app.name} className="border-b border-border/60 last:border-0">
                          <td className="px-3 py-2">{app.name}</td>
                          <td className="px-3 py-2 tabular-nums">{digits(app.sessions)}</td>
                          <td className="px-3 py-2 text-muted-foreground">{formatDuration(app.duration_seconds, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="space-y-4">
              <div className="rounded-surface border-line border-border bg-card p-4">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><UsersRound className="size-4 text-primary" /> پرنشست‌ترین کاربران</h2>
                {data.byUser.length === 0 ? (
                  <p className="text-xs text-muted-foreground">داده‌ای نیست.</p>
                ) : (
                  <div className="space-y-2">
                    {data.byUser.map((user) => (
                      <div key={user.username} className="flex items-center justify-between gap-2 border-b border-border/60 pb-2 last:border-0">
                        <div className="min-w-0">
                          <p className="truncate text-xs">{user.display_name}</p>
                          <p className="mono truncate text-xs text-muted-foreground">@{user.username}</p>
                        </div>
                        <span className="text-xs tabular-nums text-muted-foreground">{digits(user.sessions)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="rounded-surface border-line border-border bg-card p-4">
                <h2 className="mb-3 text-sm font-semibold">نشست‌ها به تفکیک روز</h2>
                {data.byDay.length === 0 ? (
                  <p className="text-xs text-muted-foreground">داده‌ای نیست.</p>
                ) : (
                  <div className="space-y-1.5">
                    {data.byDay.map((day) => {
                      const max = Math.max(...data.byDay.map((d) => d.sessions), 1);
                      return (
                        <div key={day.day} className="flex items-center gap-2 text-xs">
                          <span className="mono w-20 shrink-0 text-muted-foreground">{day.day}</span>
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-secondary">
                            <div className="h-full bg-primary/70" style={{ width: `${(day.sessions / max) * 100}%` }} />
                          </div>
                          <span className="w-6 text-end tabular-nums text-muted-foreground">{formatNumber(day.sessions, locale)}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">گزارش‌ها از جدول sessions ساخته می‌شوند و دوره‌ی نگهداری آن‌ها تابع سیاست پایگاه‌داده است.</p>
        </>
      ) : null}
    </div>
  );
}
