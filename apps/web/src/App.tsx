import * as React from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { Button } from "@netplus/ui";
import { RequireAuth, RequirePermission, useAuth } from "./lib/auth";
import { useI18n } from "./lib/i18n";
import { AdminLayout, PortalLayout } from "./components/layouts";
import { LoginPage } from "./pages/LoginPage";
import { PortalPage } from "./pages/PortalPage";
import { MySessionsPage } from "./pages/MySessionsPage";
import { SessionPage } from "./pages/SessionPage";
import { SessionObserverPage } from "./pages/SessionObserverPage";
import { SessionHandoffPage } from "./pages/SessionHandoffPage";
import { RdpSessionPage } from "./pages/RdpSessionPage";
import { ProfilePage } from "./pages/ProfilePage";
import { OverviewPage } from "./pages/admin/OverviewPage";
import { UsersPage } from "./pages/admin/UsersPage";
import { GroupsPage } from "./pages/admin/GroupsPage";
import { RolesPage } from "./pages/admin/RolesPage";
import { ApplicationsPage } from "./pages/admin/ApplicationsPage";
import { ApplicationEditorPage } from "./pages/admin/ApplicationEditorPage";
import { HostsPage } from "./pages/admin/HostsPage";
import { RdpTargetsPage } from "./pages/admin/RdpTargetsPage";
import { HostPairingsPage } from "./pages/admin/HostPairingsPage";
import { AdminSessionsPage } from "./pages/admin/AdminSessionsPage";
import { AdminMultiUserPage } from "./pages/admin/AdminMultiUserPage";
import { AdminWindowsAccountsPage } from "./pages/admin/AdminWindowsAccountsPage";
import { AuditPage } from "./pages/admin/AuditPage";
import { SecurityPage } from "./pages/admin/SecurityPage";
import { ReportsPage } from "./pages/admin/ReportsPage";
import { SettingsPage } from "./pages/admin/SettingsPage";
import { IdentityProvidersPage } from "./pages/admin/IdentityProvidersPage";
import { MonitoringPage } from "./pages/admin/MonitoringPage";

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
      ["/session/", "نشست ریموت"],
      ["/handoff", t("handoff.title")],
      ["/sessions", t("nav.sessions")],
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

function NotFoundPage() {
  return (
    <div className="grid min-h-screen place-items-center p-6" dir="rtl">
      <div className="max-w-md text-center">
        <p className="terminal-label mb-2">HTTP 404 / NOT FOUND</p>
        <h1 className="text-2xl font-semibold">این صفحه وجود ندارد</h1>
        <p className="mt-2 text-sm leading-7 text-muted-foreground">نشانی واردشده معتبر نیست یا صفحه جابه‌جا شده است.</p>
        <Button asChild={false} className="mt-5" onClick={() => window.location.assign("/")}>
          بازگشت به پرتال
        </Button>
      </div>
    </div>
  );
}

export function App() {
  return (
    <>
      <DocumentTitle />
      <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/handoff" element={<SessionHandoffPage />} />
      <Route
        element={
          <RequireAuth>
            <PortalLayout />
          </RequireAuth>
        }
      >
        <Route index element={<PortalPage />} />
        <Route path="sessions" element={<MySessionsPage />} />
        <Route path="profile" element={<ProfilePage />} />
      </Route>
      <Route
        path="/session/:id"
        element={
          <RequireAuth>
            <SessionPage />
          </RequireAuth>
        }
      />
      <Route
        path="/rdp/:targetId"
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
          path="hosts"
          element={
            <RequirePermission permission="hosts.read">
              <HostsPage />
            </RequirePermission>
          }
        />
        <Route
          path="rdp"
          element={
            <RequirePermission permission="applications.read">
              <RdpTargetsPage />
            </RequirePermission>
          }
        />
        <Route
          path="host-pairings"
          element={
            <RequirePermission permission="hosts.enroll">
              <HostPairingsPage />
            </RequirePermission>
          }
        />
        <Route
          path="host-pairings/:id"
          element={
            <RequirePermission permission="hosts.enroll">
              <HostPairingsPage />
            </RequirePermission>
          }
        />
        <Route
          path="sessions"
          element={
            <RequirePermission permission="sessions.read">
              <AdminSessionsPage />
            </RequirePermission>
          }
        />
        <Route
          path="multi-user"
          element={
            <RequirePermission permission="hosts.discover">
              <AdminMultiUserPage />
            </RequirePermission>
          }
        />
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
