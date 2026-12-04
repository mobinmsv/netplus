import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { Laptop, Loader2, Plus, Power, RefreshCw, Search, Trash2 } from "lucide-react";
import { Badge, Button, Input, useToast } from "@netplus/ui";
import { del, patch, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import type { AdminApplication } from "../../lib/types";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, StatusBadge } from "../../components/common";
import { AppIcon } from "../../components/AppIcon";

interface ApplicationsResponse {
  applications: AdminApplication[];
  meta: { page: number; pageSize: number; total: number };
}

export function ApplicationsPage() {
  const { t, locale, digits } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [search, setSearch] = React.useState("");
  const [query, setQuery] = React.useState("");
  React.useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const path = `/admin/applications?pageSize=100${query ? `&q=${encodeURIComponent(query)}` : ""}`;
  const { data, loading, error, reload } = useApi<ApplicationsResponse>(path);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [creatingDesktop, setCreatingDesktop] = React.useState(false);

  /**
   * One-click publish of a Windows desktop entry point. This intentionally
   * creates the app with no assignments, so deny-by-default still applies until
   * the administrator explicitly grants access. The server records an audit
   * event, and the editor opens so the policy can be reviewed before assigning.
   */
  const createDesktopApp = async () => {
    setCreatingDesktop(true);
    try {
      const result = await post<{ id: string }>("/admin/applications", {
        name: t("admin.desktopDefaultName"),
        description: t("admin.desktopDefaultDescription"),
        kind: "desktop",
        executablePath: "",
        arguments: "",
        workingDirectory: "",
        environment: {},
        icon: "",
        category: t("admin.desktopCategory"),
        hostId: null,
        enabled: true,
        instanceLimit: 1,
        sessionTimeoutSeconds: 28800,
        idleTimeoutSeconds: 1800,
        reuseSessions: false,
        policy: { clipboard: "readwrite", fileTransfer: "both", captureMode: "desktop" },
        schedule: null,
      });
      toast({ title: t("admin.desktopCreated"), variant: "success" });
      navigate(`/admin/applications/${result.id}`);
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ساخت دسکتاپ ناموفق بود", variant: "error" });
    } finally {
      setCreatingDesktop(false);
    }
  };

  const toggle = async (application: AdminApplication) => {
    if (application.enabled && !window.confirm(`برنامه‌ی «${application.name}» غیرفعال شود؟ نشست‌های فعال آن پایان می‌یابند.`)) return;
    setBusyId(application.id);
    try {
      await patch(`/admin/applications/${application.id}`, { enabled: !application.enabled });
      toast({ title: application.enabled ? "برنامه غیرفعال شد" : "برنامه فعال شد", variant: "success" });
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "تغییر وضعیت ناموفق بود", variant: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (application: AdminApplication) => {
    if (!window.confirm(`برنامه‌ی «${application.name}» حذف شود؟ این عمل نرم است و تاریخچه‌ی نشست‌ها حفظ می‌شود.`)) return;
    setBusyId(application.id);
    try {
      await del(`/admin/applications/${application.id}`);
      toast({ title: "برنامه حذف شد", variant: "success" });
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "حذف ناموفق بود", variant: "error" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.apps")}
        description="کاتالوگ مرکزی برنامه‌های ویندوز. تخصیص‌ها و سیاست‌ها در سمت سرور اعمال می‌شوند و صرفاً پنهان‌کردن آیکون امنیت نیست."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={reload}>
              <RefreshCw /> به‌روزرسانی
            </Button>
            {can("applications.write") && (
              <>
                <Button
                  variant="brand"
                  size="sm"
                  onClick={() => void createDesktopApp()}
                  disabled={creatingDesktop}
                  title={t("admin.desktopPublishHint")}
                >
                  {creatingDesktop ? <Loader2 className="animate-spin" /> : <Laptop />} {t("admin.desktopPublish")}
                </Button>
                <Button size="sm" onClick={() => navigate("/admin/applications/new")}>
                  <Plus /> {t("admin.newApp")}
                </Button>
              </>
            )}
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="جست‌وجوی برنامه‌ها" placeholder="جست‌وجوی نام یا دسته…" className="ps-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Badge variant="secondary">{digits(data?.meta.total ?? 0)} برنامه</Badge>
      </div>
      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : !data?.applications.length ? (
        <EmptyPanel
          title="برنامه‌ای منتشر نشده است"
          description="یک دسکتاپ ویندوزی یا برنامه‌ی مشخص اضافه کنید، میزبان را انتخاب کنید و سپس آن را به کاربر یا گروه تخصیص دهید."
          action={
            can("applications.write") ? (
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="brand" size="sm" onClick={() => void createDesktopApp()} disabled={creatingDesktop} title={t("admin.desktopPublishHint")}>
                  {creatingDesktop ? <Loader2 className="animate-spin" /> : <Laptop />} {t("admin.desktopPublish")}
                </Button>
                <Button size="sm" onClick={() => navigate("/admin/applications/new")}>
                  <Plus /> {t("admin.newApp")}
                </Button>
              </div>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-hidden rounded-surface border-line border-border">
          <div className="np-table-wrap" role="region" aria-label="برنامه‌های منتشرشده" tabIndex={0}>
            <table className="w-full text-xs">
              <thead className="bg-card/70">
                <tr className="border-b border-border text-muted-foreground">
                  <th className="px-3 py-2.5 text-start font-medium">برنامه</th>
                  <th className="px-3 py-2.5 text-start font-medium">نوع</th>
                  <th className="px-3 py-2.5 text-start font-medium">دسته</th>
                  <th className="px-3 py-2.5 text-start font-medium">میزبان</th>
                  <th className="px-3 py-2.5 text-start font-medium">تخصیص</th>
                  <th className="px-3 py-2.5 text-start font-medium">نشست</th>
                  <th className="px-3 py-2.5 text-start font-medium">وضعیت</th>
                  <th className="px-3 py-2.5 text-start font-medium">به‌روزرسانی</th>
                  <th className="px-3 py-2.5 text-start font-medium">اقدام</th>
                </tr>
              </thead>
              <tbody>
                {data.applications.map((application) => (
                  <tr key={application.id} className="border-b border-border/60 last:border-0 hover:bg-accent/30">
                    <td className="px-3 py-2.5">
                      <Link to={`/admin/applications/${application.id}`} className="flex items-center gap-2 font-medium hover:text-primary">
                        <AppIcon
                          icon={application.icon}
                          name={application.name}
                          kind={application.kind}
                          category={application.category}
                          size="sm"
                        />
                        <span className="min-w-0">
                          <span className="block truncate">{application.name}</span>
                          <span className="mono block max-w-64 truncate text-[10px] text-muted-foreground" dir="ltr">
                            {application.executable_path || "—"}
                          </span>
                        </span>
                      </Link>
                    </td>
                    <td className="px-3 py-2.5"><StatusBadge status={application.kind} /></td>
                    <td className="px-3 py-2.5 text-muted-foreground">{application.category}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{application.host_name ?? "خودکار"}</td>
                    <td className="px-3 py-2.5">{digits(application.assignment_count)}</td>
                    <td className="px-3 py-2.5">{digits(application.active_sessions)}</td>
                    <td className="px-3 py-2.5"><StatusBadge status={application.enabled ? "active" : "disabled"} /></td>
                    <td className="px-3 py-2.5 text-muted-foreground">{formatDate(application.updated_at, locale)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        <Button variant="ghost" size="sm" onClick={() => navigate(`/admin/applications/${application.id}`)}>مدیریت</Button>
                        {can("applications.write") && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void toggle(application)}
                              disabled={busyId === application.id}
                              aria-label={`${application.enabled ? "غیرفعال‌سازی" : "فعال‌سازی"} ${application.name}`}
                            >
                              {busyId === application.id ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Power aria-hidden="true" className={application.enabled ? "size-4 text-warning" : "size-4 text-success"} />}
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => void remove(application)} disabled={busyId === application.id} aria-label={`حذف ${application.name}`}>
                              <Trash2 className="size-4 text-destructive" aria-hidden="true" />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div className="mt-4 rounded-surface border-line border-border bg-card/40 p-3 text-[11px] leading-6 text-muted-foreground">
        سیاست پیش‌فرض: کلیپ‌بورد و انتقال فایل غیرفعال، چاپ غیرفعال، شبکه مجاز. هر تخصیص فقط می‌تواند سیاست را محدودتر کند، نه بازتر.
        <span className="mt-1 block text-warning">{t("admin.desktopQuickNote")}</span>
      </div>
    </div>
  );
}
