import * as React from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowUpLeft,
  Download,
  Expand,
  FolderOpen,
  Laptop,
  LayoutGrid,
  Pin,
  Power,
  RefreshCw,
  Search,
  Star,
  Wifi,
} from "lucide-react";
import { Badge, Button, Card, Input, Skeleton, useToast } from "@netplus/ui";
import { del, get, put } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatJalali } from "@netplus/ui";
import { useI18n } from "../lib/i18n";
import type { ActiveSession, PortalApplication } from "../lib/types";
import { EmptyPanel, StatusBadge } from "../components/common";
import { AppIcon } from "../components/AppIcon";
import { DesktopFileExplorer } from "../components/DesktopFileExplorer";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function PortalPage() {
  const { user } = useAuth();
  const { t, digits, locale } = useI18n();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [apps, setApps] = React.useState<PortalApplication[]>([]);
  const [sessions, setSessions] = React.useState<ActiveSession[]>([]);
  const [categories, setCategories] = React.useState<string[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [category, setCategory] = React.useState("all");
  const [installPrompt, setInstallPrompt] = React.useState<BeforeInstallPromptEvent | null>(null);
  const [sharedFilesOpen, setSharedFilesOpen] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [applicationResult, sessionResult] = await Promise.all([
        get<{ applications: PortalApplication[]; categories: string[] }>("/portal/applications"),
        get<{ sessions: ActiveSession[] }>("/portal/sessions"),
      ]);
      setApps(applicationResult.applications);
      setCategories(applicationResult.categories);
      setSessions(sessionResult.sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : "بارگذاری پرتال ناموفق بود");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const toggleFavorite = async (app: PortalApplication) => {
    const next = apps.map((item) => (item.id === app.id ? { ...item, favorite: !item.favorite } : item));
    setApps(next);
    try {
      await put("/portal/preferences", { favorites: next.filter((item) => item.favorite).map((item) => item.id) });
    } catch (err) {
      setApps(apps);
      toast({ title: err instanceof Error ? err.message : "ذخیره‌ی موردعلاقه ناموفق بود", variant: "error" });
    }
  };

  const openApplication = (application: PortalApplication) => {
    navigate(`/app/${encodeURIComponent(application.id)}`);
  };

  const reconnect = (session: ActiveSession) => {
    if (session.application_id) {
      navigate(`/app/${encodeURIComponent(session.application_id)}`);
    }
  };

  const endSession = async (session: ActiveSession) => {
    try {
      await del(`/portal/sessions/${session.id}`);
      toast({ title: "نشست پایان یافت", variant: "success" });
      void load();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "پایان نشست ناموفق بود", variant: "error" });
    }
  };

  const filtered = apps.filter((app) => {
    const matchesSearch =
      !search ||
      app.name.toLowerCase().includes(search.toLowerCase()) ||
      app.description.toLowerCase().includes(search.toLowerCase()) ||
      app.category.toLowerCase().includes(search.toLowerCase());
    const matchesCategory = category === "all" || app.category === category;
    return matchesSearch && matchesCategory;
  });
  const desktopApps = filtered.filter((app) => app.kind === "desktop");
  const applicationApps = filtered.filter((app) => app.kind !== "desktop");
  const favorites = filtered.filter((app) => app.favorite);

  const greeting = locale === "fa" ? "سلام" : "Hello";

  return (
    <div className="np-enter">
      <section className="relative mb-6 overflow-hidden rounded-surface border-line border-border bg-card/60 p-5 sm:p-6">
        <div className="absolute inset-0 opacity-50 [background-image:var(--backdrop)]" aria-hidden="true" />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="terminal-label mb-1">{new Date().toISOString().slice(0, 10)} / SESSION GATEWAY</p>
            <h1 className="text-2xl font-semibold">
              {greeting}، {user?.displayName}
            </h1>
            <p className="mt-1 max-w-2xl text-sm leading-7 text-muted-foreground">
              برنامه‌های تخصیص‌یافته‌ی شما آماده‌ی اجرا هستند. هر اجرا در سمت سرور بررسی و در گزارش رویدادها ثبت می‌شود.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setSharedFilesOpen(true)}>
              <FolderOpen className="size-4" /> فایل‌های اشتراکی
            </Button>
            <Badge variant="success" className="gap-1">
              <Wifi className="size-3" /> {sessions.length ? `${digits(sessions.length)} نشست فعال` : "بدون نشست فعال"}
            </Badge>
            {installPrompt && (
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  await installPrompt.prompt();
                  const choice = await installPrompt.userChoice;
                  if (choice.outcome === "accepted") setInstallPrompt(null);
                }}
              >
                <Download className="size-4" /> {t("portal.installation")}
              </Button>
            )}
          </div>
        </div>
      </section>

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={t("portal.search")}
            placeholder={t("portal.search")}
            className="ps-9"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div className="scrollbar-thin flex gap-1 overflow-x-auto pb-1" role="group" aria-label={t("portal.categories")}>
          <Button variant={category === "all" ? "default" : "ghost"} size="sm" aria-pressed={category === "all"} onClick={() => setCategory("all")}>
            <LayoutGrid className="size-4" aria-hidden="true" /> {t("common.all")}
          </Button>
          {categories.map((item) => (
            <Button key={item} variant={category === item ? "default" : "ghost"} size="sm" aria-pressed={category === item} onClick={() => setCategory(item)}>
              {item}
            </Button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-busy="true">
          <span className="sr-only">{t("common.loading")}</span>
          {[0, 1, 2, 3, 4, 5].map((item) => (
            <Card key={item} className="p-4">
              <Skeleton className="h-11 w-11 rounded-control" />
              <Skeleton className="mt-3 h-4 w-2/3" />
              <Skeleton className="mt-2 h-3 w-full" />
            </Card>
          ))}
        </div>
      ) : error ? (
        <EmptyPanel
          title="بارگذاری پرتال ناموفق بود"
          description={error}
          action={
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RefreshCw /> {t("common.retry")}
            </Button>
          }
        />
      ) : (
        <>
          {desktopApps.length > 0 && (
            <section className="mb-7" aria-labelledby="portal-desktop-heading">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 id="portal-desktop-heading" className="flex items-center gap-2 text-base font-semibold">
                    <Laptop className="size-4 text-brand" aria-hidden="true" /> {t("portal.desktopSection")}
                  </h2>
                  <p className="mt-1 text-xs leading-6 text-muted-foreground">{t("portal.desktopSectionHint")}</p>
                </div>
                <Badge variant="brand">{digits(desktopApps.length)}</Badge>
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                {desktopApps.map((application) => (
                  <DesktopTile
                    key={application.id}
                    application={application}
                    onLaunch={() => openApplication(application)}
                    onFavorite={() => void toggleFavorite(application)}
                  />
                ))}
              </div>
            </section>
          )}

          {sessions.length > 0 && (
            <section className="mb-7">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold">{t("portal.activeSessions")}</h2>
                <Badge variant="secondary">{digits(sessions.length)}</Badge>
              </div>
              <div className="grid gap-2 lg:grid-cols-2">
                {sessions.map((session) => (
                  <Card key={session.id} className="flex flex-wrap items-center gap-3 p-3">
                    <AppIcon
                      icon={session.application_icon}
                      name={session.application_name}
                      category={session.application_category ?? ""}
                      kind={session.application_kind}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{session.application_name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {session.host_name} · {formatJalali(new Date(session.created_at))} · <StatusBadge status={session.status} />
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {session.transport === "rdp" && <Badge variant="outline">RDP</Badge>}
                      <Button variant="outline" size="sm" onClick={() => reconnect(session)}>
                        <RefreshCw className="size-4" /> {t("portal.reconnect")}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => void endSession(session)} aria-label={t("portal.endSession")}>
                        <Power className="size-4 text-destructive" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          )}

          {favorites.length > 0 && !search && category === "all" && (
            <section className="mb-7">
              <h2 className="mb-3 flex items-center gap-2 text-base font-semibold">
                <Pin className="size-4 text-warning" /> موردعلاقه‌ها
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {favorites.map((application) => (
                  <ApplicationTile key={application.id} application={application} onLaunch={() => openApplication(application)} onFavorite={() => void toggleFavorite(application)} />
                ))}
              </div>
            </section>
          )}

          <section aria-labelledby="portal-apps-heading">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="portal-apps-heading" className="text-base font-semibold">{t("portal.apps")}</h2>
              <span className="text-xs text-muted-foreground">{digits(applicationApps.length)} برنامه</span>
            </div>
            {applicationApps.length === 0 ? (
              <EmptyPanel
                title={filtered.length === 0 ? t("portal.noApps") : t("portal.noOtherApps")}
                description={filtered.length === 0 ? "مدیر سامانه می‌تواند برنامه‌ها را از مرکز مدیریت به شما تخصیص دهد." : "دسکتاپ ویندوز در بالای همین صفحه در دسترس است."}
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {applicationApps.map((application) => (
                  <ApplicationTile key={application.id} application={application} onLaunch={() => openApplication(application)} onFavorite={() => void toggleFavorite(application)} />
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <DesktopFileExplorer fixed open={sharedFilesOpen} onClose={() => setSharedFilesOpen(false)} />
    </div>
  );
}

function ApplicationTile({
  application,
  onLaunch,
  onFavorite,
}: {
  application: PortalApplication;
  onLaunch: () => void;
  onFavorite: () => void;
}) {
  const { t } = useI18n();
  return (
    <Card className="app-tile flex flex-col p-4">
      <div className="flex items-start gap-3">
        <AppIcon icon={application.icon} name={application.name} kind={application.kind} category={application.category} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold">{application.name}</h3>
            {application.kind === "desktop" && <Badge variant="warning">دسکتاپ</Badge>}
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{application.category}</p>
        </div>
        <Button variant="ghost" size="icon" onClick={onFavorite} aria-pressed={application.favorite} aria-label={application.favorite ? t("portal.unfavorite") : t("portal.favorite")} className="shrink-0">
          <Star className={application.favorite ? "fill-warning text-warning" : "text-muted-foreground"} aria-hidden="true" />
        </Button>
      </div>
      <p className="mt-3 line-clamp-2 min-h-10 text-xs leading-6 text-muted-foreground">{application.description || "بدون توضیح"}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {application.policy.clipboard !== "disabled" && <Badge variant="outline">کلیپ‌بورد</Badge>}
        {application.policy.fileTransfer !== "disabled" && <Badge variant="outline">انتقال فایل</Badge>}
        {application.policy.printing && <Badge variant="outline">چاپ</Badge>}
        {application.policy.captureMode === "window" && <Badge variant="outline">پنجره‌ی برنامه</Badge>}
      </div>
      <Button className="mt-4 w-full" data-testid="launch-application" onClick={onLaunch}>
        {application.kind === "desktop" ? <Laptop aria-hidden="true" /> : <ArrowUpLeft aria-hidden="true" />}
        {application.kind === "desktop" ? t("portal.connectDesktop") : t("portal.launch")}
      </Button>
    </Card>
  );
}

/** The desktop entry point is deliberately louder than an app tile: it is the
 *  primary "Windows session" path, not another application icon. */
function DesktopTile({
  application,
  onLaunch,
  onFavorite,
}: {
  application: PortalApplication;
  onLaunch: () => void;
  onFavorite: () => void;
}) {
  const { t } = useI18n();
  return (
    <Card className="relative overflow-hidden border-brand/30 bg-gradient-to-br from-brand/10 via-card to-card p-5">
      <div className="pointer-events-none absolute inset-0 opacity-40 [background-image:var(--backdrop)]" aria-hidden="true" />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center">
        <AppIcon icon={application.icon} name={application.name} kind={application.kind} category={application.category} size="xl" className="rounded-surface border-brand/30 bg-brand/10 text-brand" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold sm:text-lg">{application.name}</h3>
            <Badge variant="brand">{t("portal.desktopBadge")}</Badge>
          </div>
          <p className="mt-1 line-clamp-2 text-xs leading-6 text-muted-foreground">{application.description || t("portal.desktopFallback")}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge variant="outline">تمام دسکتاپ</Badge>
            {application.policy.clipboard !== "disabled" && <Badge variant="outline">کلیپ‌بورد</Badge>}
            {application.policy.fileTransfer !== "disabled" && <Badge variant="outline">انتقال فایل</Badge>}
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <Button variant="ghost" size="icon" onClick={onFavorite} aria-pressed={application.favorite} aria-label={application.favorite ? t("portal.unfavorite") : t("portal.favorite")} className="shrink-0">
            <Star className={application.favorite ? "fill-warning text-warning" : "text-muted-foreground"} aria-hidden="true" />
          </Button>
          <Button className="flex-1 sm:flex-none" data-testid="launch-desktop" onClick={onLaunch}>
            <Expand aria-hidden="true" />
            {t("portal.openDesktop")}
          </Button>
        </div>
      </div>
      <p className="relative mt-3 text-[11px] leading-6 text-muted-foreground" data-testid="portal-desktop-note">
        این دسکتاپ با اتصال مستقیم RDP روی میزبان آماده و حساب ویندوزی خودکار شما اجرا می‌شود.
      </p>
    </Card>
  );
}
