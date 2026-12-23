import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ChevronDown,
  CircleHelp,
  Download,
  Expand,
  FolderOpen,
  Laptop,
  LayoutGrid,
  MonitorSmartphone,
  Pin,
  Play,
  Power,
  RefreshCw,
  Search,
  Star,
  Wifi,
  X,
} from "lucide-react";
import { Badge, Button, Card, Input, Skeleton, useToast } from "@netplus/ui";
import { del, get, put } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatJalali } from "@netplus/ui";
import { useI18n } from "../lib/i18n";
import type { ActiveSession, PortalApplication } from "../lib/types";
import { EmptyPanel, StatusBadge } from "../components/common";
import { AppIcon } from "../components/AppIcon";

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
      <section className="relative mb-5 overflow-hidden rounded-surface border-line border-border bg-card/70 p-5 shadow-surface sm:p-7">
        <div className="pointer-events-none absolute inset-0 opacity-60 [background-image:var(--backdrop)]" aria-hidden="true" />
        <div className="pointer-events-none absolute -top-32 start-1/4 size-80 rounded-full bg-primary/10 blur-3xl" aria-hidden="true" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 max-w-2xl">
            <p className="text-xs font-semibold text-brand">{formatJalali(new Date())}</p>
            <h1 className="mt-2 font-display text-2xl font-semibold leading-tight sm:text-3xl">
              {greeting}، {user?.displayName}
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-7 text-muted-foreground sm:text-base sm:leading-8">
              برنامه‌ها و دسکتاپ‌های مجاز شما آماده‌اند. یک مورد را انتخاب کنید تا در همین مرورگر باز شود.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/computers"
              className="inline-flex h-9 items-center gap-2 rounded-control border border-input bg-transparent px-3.5 text-sm font-semibold shadow-control transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <MonitorSmartphone className="size-4" aria-hidden="true" /> {t("nav.computers")}
            </Link>
            <Button variant="outline" size="sm" onClick={() => navigate("/files")}>
              <FolderOpen className="size-4" aria-hidden="true" /> فایل‌های اشتراکی
            </Button>
            <Badge variant="success" className="gap-1.5 rounded-full border border-success/30 bg-success/10 px-3 py-1">
              <Wifi className="size-3.5" aria-hidden="true" /> {sessions.length ? `${digits(sessions.length)} نشست فعال` : "بدون نشست فعال"}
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
                <Download className="size-4" aria-hidden="true" /> {t("portal.installation")}
              </Button>
            )}
          </div>
        </div>
      </section>

      <QuickHelp />

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-md sm:flex-1">
          <Search className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            aria-label={t("portal.search")}
            placeholder={t("portal.search")}
            className="pe-10 ps-11"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label={t("portal.clearSearch")}
              className="absolute end-2.5 top-1/2 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-control text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="scrollbar-thin flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label={t("portal.categories")}>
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
            <section className="mb-8" aria-labelledby="portal-desktop-heading">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 id="portal-desktop-heading" className="flex items-center gap-2 text-lg font-semibold">
                    <Laptop className="size-5 text-brand" aria-hidden="true" /> {t("portal.desktopSection")}
                  </h2>
                  <p className="mt-1 text-sm leading-7 text-muted-foreground">{t("portal.desktopSectionHint")}</p>
                </div>
                <Badge variant="brand" className="rounded-full border border-brand/25 bg-brand/10 px-2.5">{digits(desktopApps.length)}</Badge>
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
            <section className="mb-8" aria-labelledby="portal-sessions-heading">
              <div className="mb-3 flex items-center justify-between">
                <h2 id="portal-sessions-heading" className="text-lg font-semibold">{t("portal.activeSessions")}</h2>
                <Badge variant="secondary" className="rounded-full border border-border bg-secondary/60 px-2.5">{digits(sessions.length)}</Badge>
              </div>
              <div className="grid gap-2.5 lg:grid-cols-2">
                {sessions.map((session) => (
                  <Card key={session.id} className="flex flex-wrap items-center gap-3 p-4">
                    <AppIcon
                      icon={session.application_icon}
                      name={session.application_name}
                      category={session.application_category ?? ""}
                      kind={session.application_kind}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{session.application_name}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span>{session.host_name}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatJalali(new Date(session.created_at))}</span>
                        <StatusBadge status={session.status} />
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {session.transport === "rdp" && <Badge variant="outline" className="rounded-full border border-border px-2">RDP</Badge>}
                      <Button variant="outline" size="sm" onClick={() => reconnect(session)}>
                        <RefreshCw className="size-4" aria-hidden="true" /> {t("portal.reconnect")}
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => void endSession(session)} aria-label={t("portal.endSession")} title={t("portal.endSession")} className="text-muted-foreground hover:text-destructive">
                        <Power className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          )}

          {favorites.length > 0 && !search && category === "all" && (
            <section className="mb-8" aria-labelledby="portal-favorites-heading">
              <h2 id="portal-favorites-heading" className="mb-3 flex items-center gap-2 text-lg font-semibold">
                <Pin className="size-5 text-warning" aria-hidden="true" /> موردعلاقه‌ها
              </h2>
              <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
                {favorites.map((application) => (
                  <ApplicationTile key={application.id} application={application} onLaunch={() => openApplication(application)} onFavorite={() => void toggleFavorite(application)} />
                ))}
              </div>
            </section>
          )}

          <section aria-labelledby="portal-apps-heading">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="portal-apps-heading" className="text-lg font-semibold">{t("portal.apps")}</h2>
              <span className="text-sm text-muted-foreground">{digits(applicationApps.length)} برنامه</span>
            </div>
            {applicationApps.length === 0 ? (
              <EmptyPanel
                title={filtered.length === 0 ? (apps.length === 0 ? t("portal.noApps") : "برنامه‌ای با این جست‌وجو یافت نشد") : t("portal.noOtherApps")}
                description={
                  apps.length === 0
                    ? "مدیر سامانه می‌تواند برنامه‌ها را به شما تخصیص دهد. می‌توانید رایانه‌ی ویندوزی خود را هم به‌عنوان میزبان ثبت کنید."
                    : filtered.length === 0
                      ? "عبارت جست‌وجو یا دسته‌بندی را تغییر دهید."
                      : "دسکتاپ ویندوز در بالای همین صفحه در دسترس است."
                }
                action={
                  apps.length === 0 ? (
                    <Link
                      to="/computers"
                      className="inline-flex h-8 items-center gap-1.5 rounded-control border border-input px-3 text-sm font-semibold shadow-control transition-colors hover:bg-accent"
                    >
                      <MonitorSmartphone className="size-4" aria-hidden="true" /> {t("computers.add")}
                    </Link>
                  ) : filtered.length === 0 ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setSearch("");
                        setCategory("all");
                      }}
                    >
                      پاک‌کردن فیلترها
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
                {applicationApps.map((application) => (
                  <ApplicationTile key={application.id} application={application} onLaunch={() => openApplication(application)} onFavorite={() => void toggleFavorite(application)} />
                ))}
              </div>
            )}
          </section>
        </>
      )}

    </div>
  );
}

function QuickHelp() {
  const { t } = useI18n();
  const steps = [t("portal.quickHelpStep1"), t("portal.quickHelpStep2"), t("portal.quickHelpStep3")];
  return (
    <details className="group mb-5 rounded-surface border-line border-border bg-card/55 shadow-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-surface px-4 py-3 text-sm font-semibold text-foreground outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2">
          <CircleHelp className="size-4 text-brand" aria-hidden="true" />
          {t("portal.quickHelp")}
        </span>
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <ol className="grid gap-3 border-t border-border/70 px-4 py-4 text-sm leading-7 text-muted-foreground sm:grid-cols-3">
        {steps.map((step, index) => (
          <li key={step} className="flex items-start gap-2.5">
            <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-brand/10 text-xs font-semibold text-brand" aria-hidden="true">
              {index + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
    </details>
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
    <Card className="app-tile flex flex-col p-5">
      <div className="flex items-start gap-3.5">
        <AppIcon icon={application.icon} name={application.name} kind={application.kind} category={application.category} size="lg" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold">{application.name}</h3>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{application.category || "برنامه‌ی سازمانی"}</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onFavorite}
          aria-pressed={application.favorite}
          aria-label={application.favorite ? t("portal.unfavorite") : t("portal.favorite")}
          title={application.favorite ? t("portal.unfavorite") : t("portal.favorite")}
          className="shrink-0 text-muted-foreground hover:text-warning"
        >
          <Star className={application.favorite ? "fill-warning text-warning" : ""} aria-hidden="true" />
        </Button>
      </div>
      <p className="mt-3 line-clamp-2 min-h-14 text-sm leading-7 text-muted-foreground">{application.description || "برای اجرا روی دکمه‌ی زیر بزنید."}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {application.policy.clipboard !== "disabled" && <Badge variant="outline" className="rounded-full border border-border/80 bg-secondary/40 px-2.5">کلیپ‌بورد</Badge>}
        {application.policy.fileTransfer !== "disabled" && <Badge variant="outline" className="rounded-full border border-border/80 bg-secondary/40 px-2.5">انتقال فایل</Badge>}
        {application.policy.printing && <Badge variant="outline" className="rounded-full border border-border/80 bg-secondary/40 px-2.5">چاپ</Badge>}
        {application.policy.captureMode === "window" && <Badge variant="outline" className="rounded-full border border-border/80 bg-secondary/40 px-2.5">پنجره‌ی برنامه</Badge>}
      </div>
      <Button className="mt-4 w-full" data-testid="launch-application" onClick={onLaunch}>
        {application.kind === "desktop" ? <Laptop aria-hidden="true" /> : <Play aria-hidden="true" />}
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
    <Card className="relative overflow-hidden border-brand/30 bg-card p-5 shadow-surface sm:p-6">
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-bl from-brand/10 via-transparent to-primary/5" aria-hidden="true" />
      <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <AppIcon icon={application.icon} name={application.name} kind={application.kind} category={application.category} size="xl" className="rounded-surface border-brand/30 bg-brand/10 text-brand" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-semibold sm:text-xl">{application.name}</h3>
              <Badge variant="brand" className="rounded-full border border-brand/25 bg-brand/10 px-2.5">{t("portal.desktopBadge")}</Badge>
            </div>
            <p className="mt-2 line-clamp-2 max-w-2xl text-sm leading-7 text-muted-foreground">{application.description || t("portal.desktopFallback")}</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge variant="outline" className="rounded-full border border-border/80 bg-secondary/40 px-2.5">تمام دسکتاپ</Badge>
              {application.policy.clipboard !== "disabled" && <Badge variant="outline" className="rounded-full border border-border/80 bg-secondary/40 px-2.5">کلیپ‌بورد</Badge>}
              {application.policy.fileTransfer !== "disabled" && <Badge variant="outline" className="rounded-full border border-border/80 bg-secondary/40 px-2.5">انتقال فایل</Badge>}
            </div>
          </div>
        </div>
        <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
          <Button
            variant="ghost"
            size="icon"
            onClick={onFavorite}
            aria-pressed={application.favorite}
            aria-label={application.favorite ? t("portal.unfavorite") : t("portal.favorite")}
            title={application.favorite ? t("portal.unfavorite") : t("portal.favorite")}
            className="shrink-0 text-muted-foreground hover:text-warning"
          >
            <Star className={application.favorite ? "fill-warning text-warning" : ""} aria-hidden="true" />
          </Button>
          <Button className="flex-1 sm:flex-none" data-testid="launch-desktop" onClick={onLaunch}>
            <Expand aria-hidden="true" />
            {t("portal.openDesktop")}
          </Button>
        </div>
      </div>
      <p className="relative mt-4 border-t border-border/70 pt-3 text-xs leading-6 text-muted-foreground" data-testid="portal-desktop-note">
        این دسکتاپ از طریق RDP روی میزبان آماده و حساب ویندوزی شما اجرا می‌شود.
      </p>
    </Card>
  );
}
