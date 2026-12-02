import * as React from "react";
import { Activity, AlertTriangle, KeyRound, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge, Button } from "@netplus/ui";
import { useApi } from "../../lib/useApi";
import { useI18n } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import type { AuditEvent } from "../../lib/types";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, StatCard, StatusBadge } from "../../components/common";

interface Summary {
  failedLogins24h: number;
  lockedAccounts: number;
  criticalEvents7d: number;
  topSecurityActions: { action: string; count: number }[];
}

export function SecurityPage() {
  const { t, locale, digits } = useI18n();
  const summary = useApi<Summary>("/admin/security/summary");
  const events = useApi<{ events: AuditEvent[]; meta: { total: number } }>("/admin/security/events?pageSize=50");
  const capabilities = useApi<{ capabilities: Record<string, boolean> }>("/admin/capabilities");

  const refresh = () => {
    summary.reload();
    events.reload();
    capabilities.reload();
  };

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.security")}
        description="نمای امنیتی مبتنی بر رویدادهای واقعی: تلاش‌های ورود، قفل حساب‌ها و اقدامات حساس. هیچ کنترل نمایشی جایگزین کنترل واقعی نیست."
        actions={
          <Button variant="outline" size="sm" onClick={refresh}>
            <RefreshCw /> به‌روزرسانی
          </Button>
        }
      />
      <div className="dashboard-grid">
        <StatCard label="ورود ناموفق ۲۴ ساعت" value={digits(summary.data?.failedLogins24h ?? 0)} tone={(summary.data?.failedLogins24h ?? 0) > 0 ? "warning" : "default"} hint="شامل رمز نادرست و کد دومرحله‌ای نادرست" />
        <StatCard label="حساب‌های قفل‌شده" value={digits(summary.data?.lockedAccounts ?? 0)} tone={(summary.data?.lockedAccounts ?? 0) > 0 ? "danger" : "default"} />
        <StatCard label="رویداد بحرانی (۷ روز)" value={digits(summary.data?.criticalEvents7d ?? 0)} tone={(summary.data?.criticalEvents7d ?? 0) > 0 ? "danger" : "success"} />
        <StatCard label="نشست‌های فعال" value={digits(events.data?.meta.total ?? 0)} hint="رویدادهای امنیتی ثبت‌شده" />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.4fr_0.6fr]">
        <div className="overflow-hidden rounded-surface border-line border-border">
          <div className="flex items-center justify-between border-b border-border bg-card/50 px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><ShieldAlert className="size-4 text-warning" /> رویدادهای امنیتی</h2>
            <Badge variant="secondary">{digits(events.data?.meta.total ?? 0)}</Badge>
          </div>
          {events.loading ? (
            <LoadingPanel />
          ) : events.error ? (
            <div className="p-4"><ErrorPanel error={events.error} onRetry={events.reload} /></div>
          ) : !events.data?.events.length ? (
            <div className="p-4"><EmptyPanel title="رویداد امنیتی ثبت نشده" description="پس از ورودهای ناموفق یا اقدامات حساس، رویدادها اینجا نمایش داده می‌شوند." /></div>
          ) : (
            <div className="scrollbar-thin max-h-[34rem] overflow-y-auto" role="region" aria-label="رویدادهای امنیتی" tabIndex={0}>
              <table className="w-full text-xs">
                <caption className="sr-only">رویدادهای امنیتی</caption>
                <thead className="sticky top-0 bg-card/95 backdrop-blur">
                  <tr className="border-b border-border text-muted-foreground">
                    <th scope="col" className="px-3 py-2 text-start font-medium">زمان</th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">کنش</th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">کنشگر</th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">شدت</th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">IP</th>
                  </tr>
                </thead>
                <tbody>
                  {events.data.events.map((event) => (
                    <tr key={event.id} className="border-b border-border/60 last:border-0">
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{formatDate(event.created_at, locale)}</td>
                      <td className="px-3 py-2"><span className="mono text-[11px]" dir="ltr">{event.action}</span></td>
                      <td className="px-3 py-2">{event.actor_label || "—"}</td>
                      <td className="px-3 py-2"><StatusBadge status={event.severity} /></td>
                      <td className="mono px-3 py-2 text-[10px]" dir="ltr">{event.ip || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div className="rounded-surface border-line border-border bg-card p-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><KeyRound className="size-4 text-primary" /> وضعیت ورود</h2>
            <ul className="space-y-2 text-xs text-muted-foreground">
              <li className="flex items-center justify-between"><span>سیاست رمز</span><Badge variant="success">حداقل ۱۲ نویسه</Badge></li>
              <li className="flex items-center justify-between"><span>قفل حساب</span><Badge variant="success">۵ تلاش / ۱۵ دقیقه</Badge></li>
              <li className="flex items-center justify-between"><span>MFA (TOTP)</span><Badge variant="success">فعال</Badge></li>
              <li className="flex items-center justify-between"><span>WebAuthn / Passkey</span><Badge variant={capabilities.data?.capabilities?.passkeys ? "success" : "outline"}>{capabilities.data?.capabilities?.passkeys ? "قابل استفاده" : "غیرفعال"}</Badge></li>
              <li className="flex items-center justify-between"><span>ضبط نشست</span><Badge variant={capabilities.data?.capabilities?.sessionRecording ? "success" : "outline"}>{capabilities.data?.capabilities?.sessionRecording ? "فعال (سیاستی)" : "غیرفعال"}</Badge></li>
              <li className="flex items-center justify-between"><span>محدودیت جغرافیایی</span><Badge variant="outline">غیرفعال</Badge></li>
              <li className="flex items-center justify-between"><span>محدودیت IP</span><Badge variant="outline">غیرفعال</Badge></li>
            </ul>
            <p className="mt-3 text-[10px] leading-5 text-muted-foreground">
              موارد «غیرفعال» در این نسخه پیاده‌سازی نشده‌اند و در گزارش نهایی به‌عنوان شکاف باز باقی می‌مانند.
            </p>
            <p className="mt-1 text-[10px] leading-5 text-muted-foreground">
              پاسکی اختیاری است و به پشتیبانی مرورگر و دامنه‌ی معتبر (HTTPS) وابسته است؛ ورود با رمز و TOTP همچنان فعال می‌ماند.
            </p>
          </div>
          <div className="rounded-surface border-line border-warning/30 bg-warning/5 p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-warning"><AlertTriangle className="size-4" /> مرزهای امنیتی</h2>
            <p className="mt-2 text-[11px] leading-6 text-muted-foreground">
              سیاست‌های دسترسی در کنترل‌پلین و عامل اجرا اعمال می‌شوند. جداسازی سیستم‌عامل‌محور برنامه‌ها نیازمند سرویس ویندوز، توکن محدود و Job Object است و تا تکمیل آن، به‌عنوان کنترل کامل تبلیغ نمی‌شود.
            </p>
          </div>
          <div className="rounded-surface border-line border-border bg-card p-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-brand" /> قابلیت‌های فعال</h2>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(capabilities.data?.capabilities ?? {})
                .filter(([, enabled]) => enabled)
                .map(([key]) => <Badge key={key} variant="success">{key}</Badge>)}
            </div>
            <h2 className="mb-2 mt-4 flex items-center gap-2 text-sm font-semibold"><Activity className="size-4 text-muted-foreground" /> غیرفعال</h2>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(capabilities.data?.capabilities ?? {})
                .filter(([, enabled]) => !enabled)
                .map(([key]) => <Badge key={key} variant="outline">{key}</Badge>)}
            </div>
          </div>
        </div>
      </div>
      <p className="mt-3 text-[10px] text-muted-foreground">تعداد اقدامات امنیتی برتر ۷ روز: {summary.data?.topSecurityActions?.map((item) => `${item.action} (${item.count})`).join(" · ") || "—"}</p>
    </div>
  );
}
