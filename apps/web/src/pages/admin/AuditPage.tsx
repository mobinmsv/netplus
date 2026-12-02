import * as React from "react";
import { RefreshCw, Search } from "lucide-react";
import { Badge, Button, Input, Pagination, Select } from "@netplus/ui";
import { useApi } from "../../lib/useApi";
import { useI18n } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import type { AuditEvent } from "../../lib/types";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, StatusBadge } from "../../components/common";

interface AuditResponse {
  events: AuditEvent[];
  meta: { page: number; pageSize: number; total: number };
}

export function AuditPage() {
  const { t, locale, digits } = useI18n();
  const [page, setPage] = React.useState(1);
  const [category, setCategory] = React.useState("");
  const [severity, setSeverity] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [query, setQuery] = React.useState("");
  React.useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search), 350);
    return () => window.clearTimeout(timer);
  }, [search]);
  const params = new URLSearchParams({ page: String(page), pageSize: "30" });
  if (category) params.set("category", category);
  if (severity) params.set("severity", severity);
  if (query) params.set("q", query);
  const { data, loading, error, reload } = useApi<AuditResponse>(`/admin/audit?${params.toString()}`);

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.audit")}
        description="ژورنال فقط-افزودنی اقدامات مدیریتی، امنیتی و نشست‌ها. هر رکورد شامل کنشگر، IP، کاربرعامل و جزئیات ساختاری است."
        actions={
          <Button variant="outline" size="sm" onClick={reload}>
            <RefreshCw /> به‌روزرسانی
          </Button>
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="جست‌وجوی رویدادها" placeholder="جست‌وجوی کنش، کاربر یا شیء…" className="ps-9" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <Select
          aria-label="دسته"
          value={category}
          onChange={(e) => { setCategory(e.target.value); setPage(1); }}
          options={[
            { value: "", label: "همه‌ی دسته‌ها" },
            { value: "security", label: "امنیت" },
            { value: "session", label: "نشست" },
            { value: "admin", label: "مدیریت" },
            { value: "audit", label: "ممیزی" },
          ]}
          className="w-40"
        />
        <Select
          aria-label="شدت"
          value={severity}
          onChange={(e) => { setSeverity(e.target.value); setPage(1); }}
          options={[
            { value: "", label: "همه‌ی شدت‌ها" },
            { value: "info", label: "اطلاع" },
            { value: "warning", label: "هشدار" },
            { value: "critical", label: "بحرانی" },
          ]}
          className="w-36"
        />
        <Badge variant="secondary">{digits(data?.meta.total ?? 0)} رویداد</Badge>
      </div>
      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : !data?.events.length ? (
        <EmptyPanel title="رویدادی یافت نشد" description="فیلترها را تغییر دهید یا پس از انجام یک اقدام مدیریتی دوباره بررسی کنید." />
      ) : (
        <div className="overflow-hidden rounded-surface border-line border-border">
          <div className="np-table-wrap" role="region" aria-label="رویدادهای ممیزی" tabIndex={0}>
            <table className="w-full text-xs">
              <thead className="bg-card/70">
                <tr className="border-b border-border text-muted-foreground">
                  <th className="px-3 py-2.5 text-start font-medium">زمان</th>
                  <th className="px-3 py-2.5 text-start font-medium">کنش</th>
                  <th className="px-3 py-2.5 text-start font-medium">کنشگر</th>
                  <th className="px-3 py-2.5 text-start font-medium">دسته</th>
                  <th className="px-3 py-2.5 text-start font-medium">شدت</th>
                  <th className="px-3 py-2.5 text-start font-medium">IP</th>
                  <th className="px-3 py-2.5 text-start font-medium">جزئیات</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((event) => (
                  <tr key={event.id} className="border-b border-border/60 align-top last:border-0 hover:bg-accent/30">
                    <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">{formatDate(event.created_at, locale)}</td>
                    <td className="px-3 py-2.5">
                      <span className="mono text-[11px]" dir="ltr">{event.action}</span>
                      {event.object_type && <p className="mt-0.5 text-[10px] text-muted-foreground">{event.object_type} · <span className="mono">{event.object_id?.slice(0, 8)}</span></p>}
                    </td>
                    <td className="px-3 py-2.5">
                      <p>{event.actor_label || "سیستم"}</p>
                      <p className="text-[10px] text-muted-foreground">{event.actor_type}</p>
                    </td>
                    <td className="px-3 py-2.5"><Badge variant="outline">{event.category}</Badge></td>
                    <td className="px-3 py-2.5"><StatusBadge status={event.severity} /></td>
                    <td className="mono px-3 py-2.5 text-[10px] text-muted-foreground" dir="ltr">{event.ip || "—"}</td>
                    <td className="px-3 py-2.5">
                      {event.detail && Object.keys(event.detail).length > 0 ? (
                        <details className="max-w-64">
                          <summary className="cursor-pointer text-[10px] text-muted-foreground hover:text-foreground">نمایش</summary>
                          <pre dir="ltr" className="mono scrollbar-thin mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-control border border-border bg-background p-2 text-[10px]">{JSON.stringify(event.detail, null, 2)}</pre>
                        </details>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-border px-3 py-2">
            <span className="text-[11px] text-muted-foreground">صفحه {digits(data.meta.page)} از {digits(Math.max(1, Math.ceil(data.meta.total / data.meta.pageSize)))}</span>
            <Pagination page={data.meta.page} total={Math.max(1, Math.ceil(data.meta.total / data.meta.pageSize))} onChange={setPage} size="sm" />
          </div>
        </div>
      )}
      <p className="mt-3 text-[10px] leading-6 text-muted-foreground">
        رویدادهای امنیتی هرگز رمز عبور، محتوای کلیپ‌بورد یا فایل را ثبت نمی‌کنند. فقط داده‌های ساختاری و نتیجه‌ی تصمیم‌ها ذخیره می‌شود.
      </p>
    </div>
  );
}
