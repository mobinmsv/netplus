import * as React from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  AppWindow,
  ArrowLeft,
  BarChart3,
  BookOpen,
  CircleUserRound,
  ClipboardList,
  DoorOpen,
  Gauge,
  Globe2,
  KeyRound,
  KeySquare,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  UsersRound,
} from "lucide-react";
import {
  Badge,
  Button,
  DropdownMenu,
  Sidebar,
  SidebarGroup,
  SidebarItem,
  Sheet,
  cn,
} from "@netplus/ui";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { useTheme } from "../lib/theme";
import { BrandMark, SkipLink, StatusBadge } from "./common";

function Controls({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale, t } = useI18n();
  const { theme, toggle } = useTheme();
  return (
    <div className="flex items-center gap-1.5">
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setLocale(locale === "fa" ? "en" : "fa")}
        aria-label={t("settings.language")}
        title={locale === "fa" ? "English" : "فارسی"}
      >
        <Globe2 className="size-4" />
        {!compact && <span className="ms-0.5 text-[10px] font-semibold uppercase">{locale === "fa" ? "EN" : "FA"}</span>}
      </Button>
      <Button variant="ghost" size="icon" onClick={toggle} aria-label={t("settings.theme")} title={t("settings.theme")}>
        {theme === "lapis" ? <Sun className="size-4" /> : <Moon className="size-4" />}
      </Button>
    </div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const canAdmin = Boolean(user?.permissions.length);
  if (!user) return null;
  const initials = user.displayName.trim().slice(0, 1) || user.email.slice(0, 1);
  return (
    <DropdownMenu
      align="end"
      menuLabel={t("nav.profile")}
      trigger={
        <Button variant="ghost" className="gap-2 px-2">
          <span aria-hidden="true" className="grid size-7 place-items-center rounded-full border border-border bg-secondary text-xs font-semibold">{initials}</span>
          <span className="hidden max-w-32 truncate text-xs sm:block">{user.displayName}</span>
          <span className="sr-only">{t("nav.profile")}</span>
        </Button>
      }
      items={[
        { type: "label", label: <span className="mono text-[10px] text-muted-foreground">{user.email}</span> },
        { label: t("nav.profile"), icon: CircleUserRound, onSelect: () => navigate("/profile") },
        { label: t("nav.portal"), icon: AppWindow, onSelect: () => navigate("/") },
        ...(canAdmin ? [{ label: t("nav.admin"), icon: ShieldCheck, onSelect: () => navigate("/admin") }] : []),
        { type: "separator" },
        {
          label: t("nav.logout"),
          icon: LogOut,
          danger: true,
          onSelect: () => {
            void logout().then(() => navigate("/login", { replace: true }));
          },
        },
      ]}
    />
  );
}

function MustChangePasswordBanner() {
  const { user } = useAuth();
  const { t } = useI18n();
  if (!user?.mustChangePassword) return null;
  return (
    <div className="border-b border-warning/40 bg-warning/10 px-4 py-2 text-center text-xs text-warning">
      {t("profile.mustChange")}{" "}
      <Link to="/profile" className="font-semibold underline underline-offset-4">
        {t("profile.changePassword")}
      </Link>
    </div>
  );
}

const PORTAL_NAV = [
  { to: "/", labelKey: "nav.portal", icon: AppWindow, end: true },
  { to: "/sessions", labelKey: "nav.sessions", icon: Monitor },
  { to: "/profile", labelKey: "nav.profile", icon: CircleUserRound },
];

export function PortalLayout() {
  const { user } = useAuth();
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const canAdmin = Boolean(user?.permissions.length);
  return (
    <div className="min-h-screen bg-background">
      <SkipLink />
      <header className="sticky top-0 z-40 border-b border-border bg-background/92 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4">
          <div className="lg:hidden">
            <Button variant="ghost" size="icon" onClick={() => setMenuOpen(true)} aria-label="منو">
              <Menu className="size-5" />
            </Button>
          </div>
          <BrandMark />
          <nav className="ms-4 hidden items-center gap-1 lg:flex" aria-label="ناوبری اصلی">
            {PORTAL_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-1.5 rounded-control px-3 py-2 text-sm transition-colors",
                    isActive ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )
                }
              >
                <item.icon className="size-4" />
                {t(item.labelKey)}
              </NavLink>
            ))}
          </nav>
          <div className="ms-auto flex items-center gap-1">
            {canAdmin && (
              <Button variant="outline" size="sm" asChild={false} onClick={() => (window.location.href = "/admin")} className="hidden sm:inline-flex">
                <ShieldCheck className="size-4" /> {t("nav.admin")}
              </Button>
            )}
            <Controls compact />
            <UserMenu />
          </div>
        </div>
      </header>
      <MustChangePasswordBanner />
      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-7xl px-4 py-6">
        <Outlet />
      </main>
      <Sheet open={menuOpen} onOpenChange={setMenuOpen} title={t("nav.portal")} side="start">
        <nav aria-label={t("nav.portal")} className="flex flex-col gap-1">
          {PORTAL_NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMenuOpen(false)}
              className="flex items-center gap-2 rounded-control px-3 py-2.5 text-sm hover:bg-accent"
            >
              <item.icon className="size-4 text-muted-foreground" />
              {t(item.labelKey)}
            </Link>
          ))}
          {canAdmin && (
            <Link to="/admin" onClick={() => setMenuOpen(false)} className="flex items-center gap-2 rounded-control px-3 py-2.5 text-sm hover:bg-accent">
              <ShieldCheck className="size-4 text-brand" />
              {t("nav.admin")}
            </Link>
          )}
        </nav>
      </Sheet>
      <footer className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-5 text-[11px] text-muted-foreground">
        <span>NetPlus RemoteAccess Enterprise · نسخه ۰٫۱٫۰</span>
        <span className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-success" /> سرویس کنترل فعال
        </span>
      </footer>
    </div>
  );
}

const ADMIN_GROUPS = [
  {
    title: "مدیریت",
    items: [
      { to: "/admin", labelKey: "nav.overview", icon: LayoutDashboard, end: true, permission: "users.read" },
      { to: "/admin/users", labelKey: "nav.users", icon: Users, permission: "users.read" },
      { to: "/admin/groups", labelKey: "nav.groups", icon: UsersRound, permission: "users.read" },
      { to: "/admin/roles", labelKey: "nav.roles", icon: KeySquare, permission: "users.read" },
    ],
  },
  {
    title: "انتشار و اجرا",
    items: [
      { to: "/admin/applications", labelKey: "nav.applications", icon: AppWindow, permission: "applications.read" },
      { to: "/admin/hosts", labelKey: "nav.hosts", icon: Server, permission: "hosts.read" },
      { to: "/admin/sessions", labelKey: "nav.liveSessions", icon: Monitor, permission: "sessions.read" },
    ],
  },
  {
    title: "نظارت و امنیت",
    items: [
      { to: "/admin/audit", labelKey: "nav.audit", icon: ClipboardList, permission: "audit.read" },
      { to: "/admin/security", labelKey: "nav.security", icon: ShieldCheck, permission: "security.read" },
      { to: "/admin/reports", labelKey: "nav.reports", icon: BarChart3, permission: "reports.read" },
    ],
  },
  {
    title: "سامانه",
    items: [
      { to: "/admin/settings", labelKey: "nav.settings", icon: Settings, permission: "settings.read" },
      { to: "/admin/monitoring", labelKey: "nav.monitoring", icon: Activity, permission: "users.read" },
    ],
  },
];

function AdminNav({ onNavigate }: { onNavigate?: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();
  const { can } = useAuth();
  return (
    <>
      {ADMIN_GROUPS.map((group) => ({ ...group, items: group.items.filter((item) => !("permission" in item) || can(item.permission)) }))
        .filter((group) => group.items.length > 0)
        .map((group) => (
        <SidebarGroup key={group.title} title={group.title}>
          {group.items.map((item) => (
            <SidebarItem
              key={item.to}
              icon={item.icon}
              label={<span>{t(item.labelKey)}</span>}
              href={item.to}
              active={item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)}
              onClick={(event: React.MouseEvent<HTMLAnchorElement>) => {
                event.preventDefault();
                navigate(item.to);
                onNavigate?.();
              }}
            />
          ))}
        </SidebarGroup>
      ))}
    </>
  );
}

export function AdminLayout() {
  const { user } = useAuth();
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = React.useState(false);
  if (!user) return null;
  return (
    <div className="page-shell min-h-screen">
      <SkipLink />
      <aside className="sticky top-0 hidden h-screen w-[var(--sidebar-width)] shrink-0 border-e border-border bg-card/30 p-3 lg:flex lg:flex-col">
        <div className="shrink-0 px-2 py-2">
          <BrandMark />
        </div>
        <Sidebar navLabel={t("nav.admin")} className="min-h-0 w-full flex-1 overflow-y-auto border-0 bg-transparent p-0">
          <AdminNav />
        </Sidebar>
        <div className="mt-2 flex shrink-0 items-center justify-between border-t border-border px-2 pt-2">
          <Button variant="ghost" size="sm" onClick={() => (window.location.href = "/")}>
            <ArrowLeft className="size-4" /> {t("nav.returnToPortal")}
          </Button>
          <StatusBadge status="online" />
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-background/92 px-4 backdrop-blur">
          <div className="lg:hidden">
            <Button variant="ghost" size="icon" onClick={() => setMenuOpen(true)} aria-label="منو">
              <Menu className="size-5" />
            </Button>
          </div>
          <div className="lg:hidden">
            <BrandMark compact />
          </div>
          <div className="hidden items-center gap-2 text-xs text-muted-foreground lg:flex">
            <ShieldCheck className="size-4 text-brand" />
            مرکز مدیریت سازمان
            <span className="text-border">/</span>
            <span className="text-foreground">{user.displayName}</span>
          </div>
          <div className="ms-auto flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => (window.location.href = "/")} className="hidden sm:inline-flex">
              <AppWindow className="size-4" /> {t("nav.portal")}
            </Button>
            <Controls compact />
            <UserMenu />
          </div>
        </header>
        <MustChangePasswordBanner />
        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[100rem] px-4 py-5">
          <Outlet />
        </main>
      </div>
      <Sheet open={menuOpen} onOpenChange={setMenuOpen} title={t("nav.admin")} side="start">
        <div className="pb-6">
          <nav aria-label={t("nav.admin")}>
            <AdminNav onNavigate={() => setMenuOpen(false)} />
          </nav>
          <div className="mt-4 border-t border-border pt-3">
            <Button variant="ghost" size="sm" onClick={() => (window.location.href = "/")}>
              <AppWindow className="size-4" /> {t("nav.returnToPortal")}
            </Button>
          </div>
        </div>
      </Sheet>
    </div>
  );
}
