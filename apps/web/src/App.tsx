import * as React from "react";
import { Link, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { Button } from "@netplus/ui";
import { RequireAuth, RequirePermission, useAuth } from "./lib/auth";
import { useI18n } from "./lib/i18n";
import { BrandingTheme } from "./components/BrandingFooter";
import { AdminLayout, PortalLayout } from "./components/layouts";
import { LoginPage } from "./pages/LoginPage";
import { PortalPage } from "./pages/PortalPage";
import { ComputersPage } from "./pages/ComputersPage";
import { PairingApprovalPage } from "./pages/PairingApprovalPage";
import { SessionObserverPage } from "./pages/SessionObserverPage";
import { RdpSessionPage } from "./pages/RdpSessionPage";
import { ProfilePage } from "./pages/ProfilePage";
import { OverviewPage } from "./pages/admin/OverviewPage";
import { UsersPage } from "./pages/admin/UsersPage";
import { GroupsPage } from "./pages/admin/GroupsPage";
import { RolesPage } from "./pages/admin/RolesPage";
import { ApplicationsPage } from "./pages/admin/ApplicationsPage";
import { ApplicationEditorPage } from "./pages/admin/ApplicationEditorPage";
import { HostsPage } from "./pages/admin/HostsPage";
import { AdminSessionsPage } from "./pages/admin/AdminSessionsPage";
import { AdminWindowsAccountsPage } from "./pages/admin/AdminWindowsAccountsPage";
import { AuditPage } from "./pages/admin/AuditPage";
import { SecurityPage } from "./pages/admin/SecurityPage";
import { ReportsPage } from "./pages/admin/ReportsPage";
import { SettingsPage } from "./pages/admin/SettingsPage";
import { IdentityProvidersPage } from "./pages/admin/IdentityProvidersPage";
import { MonitoringPage } from "./pages/admin/MonitoringPage";
import { SharedFilesPage } from "./pages/admin/SharedFilesPage";
import { SharedFilesPage as PortalSharedFilesPage } from "./pages/SharedFilesPage";

/** WCAG 2.4.2: every view gets a title that describes its topic, not just the product name. */
function DocumentTitle() {
  const location = useLocation();
  const { t } = useI18n();
  React.useEffect(() => {
    const path = location.pathname;
    const routes: [string, string][] = [
      ["/admin/applications/new", t("admin.newApp")],
      ["/admin/applications/", t("nav.applications")],
      ["/admin/applications", t("nav.applications")],
      ["/admin/shared-files", t("nav.sharedFiles")],
      ["/admin/monitoring", t("nav.monitoring")],
      ["/admin/settings", t("nav.settings")],
      ["/admin/identity", t("nav.identity")],
      ["/admin/security", t("nav.security")],
      ["/admin/reports", t("nav.reports")],
      ["/admin/sessions", t("nav.liveSessions")],
      ["/admin/hosts", t("nav.hosts")],
      ["/admin/audit", t("nav.audit")],
      ["/admin/groups", t("nav.groups")],
      ["/admin/roles", t("nav.roles")],
      ["/admin/users", t("nav.users")],
      ["/admin", t("nav.overview")],
      ["/app/", "نشست RDP"],
      ["/pair/", t("pair.title")],
      ["/computers", t("nav.computers")],
      ["/files", t("nav.sharedFiles")],
      ["/profile", t("nav.profile")],
      ["/login", t("login.title")],
      ["/", t("nav.portal")],
    ];
    const label = routes.find(([prefix]) => (prefix === "/" ? path === "/" : path === prefix || path.startsWith(prefix)))?.[1] ?? t("nav.portal");
    document.title = `${label} · نت پلاس`;
  }, [location.pathname, t]);
  return null;
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return null;
  if (!user) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (user.permissions.length === 0) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Legacy admin pairing links land on the unified approval page. */
function LegacyPairingRedirect() {
  const { id } = useParams();
  return <Navigate to={`/pair/${id ?? ""}`} replace />;
}

function NotFoundPage() {
  return (
    <div className="grid min-h-dvh place-items-center px-6 py-12">
      <div className="w-full max-w-lg rounded-surface border-line border-border bg-card/75 p-8 text-center shadow-surface">
        <span className="mx-auto grid size-16 place-items-center rounded-full bg-brand/10 text-brand">
          <ShieldAlert className="size-8" aria-hidden="true" />
        </span>
        <p className="mt-5 text-xs font-semibold text-brand">صفحه پیدا نشد</p>
        <h1 className="mt-2 font-display text-3xl font-semibold">این صفحه وجود ندارد</h1>
        <p className="mt-3 text-sm leading-7 text-muted-foreground">
          نشانی واردشده معتبر نیست یا صفحه جابه‌جا شده است. می‌توانید به صفحه‌ی اصلی برگردید.
        </p>
        <Button asChild={false} className="mt-6" onClick={() => window.location.assign("/")}>
          بازگشت به صفحه‌ی اصلی
        </Button>
      </div>
    </div>
  );
}

export function App() {
  return (
    <>
      <DocumentTitle />
      <BrandingTheme />
      <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/handoff" element={<Navigate to="/" replace />} />
      <Route
        element={
          <RequireAuth>
            <PortalLayout />
          </RequireAuth>
        }
      >
        <Route index element={<PortalPage />} />
        <Route path="sessions" element={<Navigate to="/" replace />} />
        <Route path="computers" element={<ComputersPage />} />
        <Route path="files" element={<PortalSharedFilesPage />} />
        <Route path="pair/:id" element={<PairingApprovalPage />} />
        <Route path="profile" element={<ProfilePage />} />
      </Route>
      <Route path="/session/:id" element={<Navigate to="/" replace />} />
      <Route path="/rdp/:targetId" element={<Navigate to="/" replace />} />
      <Route
        path="/app/:applicationId"
        element={
          <RequireAuth>
            <RdpSessionPage />
          </RequireAuth>
        }
      />
      <Route
        path="/admin/sessions/:id/observe"
        element={
          <RequireAuth>
            <SessionObserverPage />
          </RequireAuth>
        }
      />
      <Route
        path="/admin"
        element={
          <RequireAdmin>
            <AdminLayout />
          </RequireAdmin>
        }
      >
        <Route
          index
          element={
            <RequirePermission permission="users.read">
              <OverviewPage />
            </RequirePermission>
          }
        />
        <Route
          path="users"
          element={
            <RequirePermission permission="users.read">
              <UsersPage />
            </RequirePermission>
          }
        />
        <Route
          path="groups"
          element={
            <RequirePermission permission="users.read">
              <GroupsPage />
            </RequirePermission>
          }
        />
        <Route
          path="roles"
          element={
            <RequirePermission permission="users.read">
              <RolesPage />
            </RequirePermission>
          }
        />
        <Route
          path="applications"
          element={
            <RequirePermission permission="applications.read">
              <ApplicationsPage />
            </RequirePermission>
          }
        />
        <Route
          path="applications/new"
          element={
            <RequirePermission permission="applications.write">
              <ApplicationEditorPage />
            </RequirePermission>
          }
        />
        <Route
          path="applications/:id"
          element={
            <RequirePermission permission="applications.read">
              <ApplicationEditorPage />
            </RequirePermission>
          }
        />
        <Route
          path="shared-files"
          element={
            <RequirePermission permission="files.read">
              <SharedFilesPage />
            </RequirePermission>
          }
        />
        <Route
          path="hosts"
          element={
            <RequirePermission permission="hosts.read">
              <HostsPage />
            </RequirePermission>
          }
        />
        <Route path="rdp" element={<Navigate to="/admin/hosts" replace />} />
        <Route path="host-pairings" element={<Navigate to="/admin/hosts" replace />} />
        <Route path="host-pairings/:id" element={<LegacyPairingRedirect />} />
        <Route
          path="sessions"
          element={
            <RequirePermission permission="sessions.read">
              <AdminSessionsPage />
            </RequirePermission>
          }
        />
        <Route path="multi-user" element={<Navigate to="/admin/hosts" replace />} />
        <Route
          path="windows-accounts"
          element={
            <RequirePermission permission="hosts.read">
              <AdminWindowsAccountsPage />
            </RequirePermission>
          }
        />
        <Route
          path="audit"
          element={
            <RequirePermission permission="audit.read">
              <AuditPage />
            </RequirePermission>
          }
        />
        <Route
          path="security"
          element={
            <RequirePermission permission="security.read">
              <SecurityPage />
            </RequirePermission>
          }
        />
        <Route
          path="reports"
          element={
            <RequirePermission permission="reports.read">
              <ReportsPage />
            </RequirePermission>
          }
        />
        <Route
          path="settings"
          element={
            <RequirePermission permission="settings.read">
              <SettingsPage />
            </RequirePermission>
          }
        />
        <Route
          path="identity"
          element={
            <RequirePermission permission="settings.read">
              <IdentityProvidersPage />
            </RequirePermission>
          }
        />
        <Route
          path="monitoring"
          element={
            <RequirePermission permission="users.read">
              <MonitoringPage />
            </RequirePermission>
          }
        />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </>
  );
}
