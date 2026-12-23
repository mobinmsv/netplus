import * as React from "react";
import { useNavigate } from "react-router-dom";
import {
  Info,
  Link2,
  Loader2,
  Monitor,
  Play,
  Plug,
  Plus,
  Power,
  RefreshCw,
  Search,
  Unlink,
  Unplug,
  UserPlus,
  Users,
} from "lucide-react";
import { Badge, Button, Checkbox, Dialog, Field, Input, Select, useToast } from "@netplus/ui";
import { get, post, del } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { CopyButton, PageHeader } from "../../components/common";

interface HostRow {
  id: string;
  name: string;
  hostname: string;
  os: string;
  status: string;
  online: boolean;
  active_sessions: number;
}

interface Capability {
  os: { productName: string | null; edition: string | null; version: string | null; build: string | null; productType: string };
  rds: { sessionHostRole: string; licensingMode: string };
  sessions: { total: number; active: number; disconnected: number; listening: number };
  independentSessionSupport: string;
  concurrentSessionCapacity: number | "unknown";
  applicationPublishingSupport: boolean;
  fullDesktopSupport: boolean;
  warnings: string[];
}

interface WindowsUser {
  sid: string | null;
  username: string;
  displayName: string | null;
  domain: string | null;
  accountType: string;
  enabled: boolean | null;
  guest: boolean;
  service: boolean;
  sessionIds: number[];
  sessionStates: string[];
  remoteSessionEligible: string;
  remoteSessionReason: string;
}

interface WindowsSession {
  id: number;
  state: string;
  stationName: string | null;
  username: string | null;
  domain: string | null;
  userSid: string | null;
  current: boolean;
}

interface MySession {
  id: string;
  status: string;
  applicationName: string;
  applicationKind: string;
  hostName: string;
  createdAt?: string;
}

interface RunningApp {
  applicationId: string;
  applicationName: string;
  applicationKind: string;
  executablePath?: string;
  publisher: string | null;
  windowsSid: string | null;
  sessionId: string;
  processId: number | null;
  launchState: string;
  lifecycleState: string | null;
  windowState: string | null;
  workerHealth: string | null;
  windowRef: string;
}

interface EffectiveApp {
  applicationId: string;
  name: string;
  kind: string;
  allowed: boolean;
  reason: string;
}

interface NetPlusUser {
  id: string;
  username: string;
  displayName: string;
  windowsSid: string | null;
}

interface RoleOption {
  id: string;
  key: string;
  name: string;
}

interface CatalogApp {
  id: string;
  name: string;
  kind: "application" | "desktop";
  enabled: boolean;
}

const statusTone = (status: string) =>
  status === "active" || status === "running" || status === "ready" || status === "connected"
    ? "success"
    : status === "disconnected" || status === "reconnecting"
      ? "warning"
      : status === "failed" || status === "ended" || status === "terminated"
        ? "destructive"
        : "outline";

function errorText(error: unknown): string {
  const value = error as { status?: number; message?: string };
  if (value?.status === 403) return "دسترسی به اطلاعات این میزبان مجاز نیست.";
  return value?.message || "دریافت اطلاعات ناموفق بود.";
}

export function AdminMultiUserPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const { toast } = useToast();
  const canManageUsers = can("users.write");
  const canAssign = can("assignments.write");
  const [hosts, setHosts] = React.useState<HostRow[]>([]);
  const [hostId, setHostId] = React.useState("");
  const [capability, setCapability] = React.useState<Capability | null>(null);
  const [users, setUsers] = React.useState<WindowsUser[] | null>(null);
  const [sessions, setSessions] = React.useState<WindowsSession[] | null>(null);
  const [mySessions, setMySessions] = React.useState<MySession[]>([]);
  const [selectedUser, setSelectedUser] = React.useState<string>("");
  const [apps, setApps] = React.useState<EffectiveApp[] | null>(null);
  const [runningApps, setRunningApps] = React.useState<RunningApp[] | null>(null);
  const [runningError, setRunningError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [scanning, setScanning] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [appsError, setAppsError] = React.useState<string | null>(null);
  const [netplusUsers, setNetplusUsers] = React.useState<NetPlusUser[]>([]);
  const [roles, setRoles] = React.useState<RoleOption[]>([]);
  const [desktopApps, setDesktopApps] = React.useState<CatalogApp[]>([]);
  const [linkTarget, setLinkTarget] = React.useState<WindowsUser | null>(null);
  const [linkMode, setLinkMode] = React.useState<"new" | "existing">("new");
  const [linkExistingId, setLinkExistingId] = React.useState("");
  const [linkDisplayName, setLinkDisplayName] = React.useState("");
  const [linkRoleId, setLinkRoleId] = React.useState("");
  const [linkGrantApps, setLinkGrantApps] = React.useState<string[]>([]);
  const [linkBusy, setLinkBusy] = React.useState(false);
  const [linkError, setLinkError] = React.useState<string | null>(null);
  const [credentials, setCredentials] = React.useState<{ username: string; password: string } | null>(null);
  const [assigningId, setAssigningId] = React.useState<string | null>(null);

  const loadHosts = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await get<{ hosts: HostRow[] }>("/admin/hosts?pageSize=100");
      setHosts(result.hosts);
      setHostId((current) => current || result.hosts[0]?.id || "");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadNetplusUsers = React.useCallback(async () => {
    try {
      const result = await get<{ users: NetPlusUser[] }>("/admin/users?pageSize=100");
      setNetplusUsers(result.users);
      return result.users;
    } catch {
      setNetplusUsers([]);
      return [];
    }
  }, []);

  const loadRunningApps = React.useCallback(async () => {
    try {
      const result = await get<{ applications: RunningApp[] }>("/portal/windows/applications");
      setRunningApps(result.applications);
      setRunningError(null);
    } catch (cause) {
      setRunningApps([]);
      setRunningError(errorText(cause));
    }
  }, []);

  const loadMySessions = React.useCallback(async () => {
    try {
      const result = await get<{ sessions: MySession[] }>("/portal/windows/sessions");
      setMySessions(result.sessions);
    } catch {
      // A caller without a linked Windows identity simply has no broker sessions.
      setMySessions([]);
    }
  }, []);

  React.useEffect(() => {
    void loadHosts();
    void loadMySessions();
    void loadRunningApps();
    void loadNetplusUsers();
  }, [loadHosts, loadMySessions, loadRunningApps, loadNetplusUsers]);

  React.useEffect(() => {
    if (canManageUsers) {
      void get<{ roles: RoleOption[] }>("/admin/roles")
        .then((result) => {
          setRoles(result.roles);
          const defaultRole = result.roles.find((role) => role.key === "user") ?? result.roles[0];
          setLinkRoleId((current) => current || defaultRole?.id || "");
        })
        .catch(() => undefined);
    }
    if (canAssign) {
      void get<{ applications: CatalogApp[] }>("/admin/applications?pageSize=100")
        .then((result) => {
          setDesktopApps(result.applications.filter((app) => app.kind === "desktop" && app.enabled));
        })
        .catch(() => undefined);
    }
  }, [canAssign, canManageUsers]);

  const loadCapability = React.useCallback(async (id: string) => {
    if (!id) return;
    try {
      const result = await get<{ capability: Capability }>(`/admin/hosts/${id}/capability`);
      setCapability(result.capability);
    } catch {
      setCapability(null);
    }
  }, []);

  React.useEffect(() => {
    setUsers(null);
    setSessions(null);
    setSelectedUser("");
    setApps(null);
    void loadCapability(hostId);
  }, [hostId, loadCapability]);

  const scan = async () => {
    if (!hostId) return;
    setScanning(true);
    setError(null);
    try {
      const result = await post<{ capability: Capability; users: WindowsUser[]; sessions: WindowsSession[] }>(
        `/admin/hosts/${hostId}/users/discover`,
        {},
      );
      setCapability(result.capability);
      setUsers(result.users);
      setSessions(result.sessions);
      setSelectedUser((current) => current || result.users[0]?.sid || "");
    } catch (cause) {
      setError(errorText(cause));
      setUsers([]);
      setSessions([]);
    } finally {
      setScanning(false);
    }
  };

  const loadApps = React.useCallback(async (sid: string, usersList?: NetPlusUser[]) => {
    const known = usersList ?? netplusUsers;
    const user = users?.find((entry) => entry.sid === sid);
    if (!user || !sid) {
      setApps(null);
      return;
    }
    setAppsError(null);
    try {
      // The effective-applications endpoint needs a NetPlus user id, not a SID.
      const netplusUser = known.find((entry) => entry.windowsSid === sid);
      if (!netplusUser) {
        setApps([]);
        return;
      }
      const result = await get<{ applications: EffectiveApp[] }>(`/admin/users/${netplusUser.id}/effective-applications`);
      setApps(result.applications.filter((app) => app.allowed));
    } catch (cause) {
      setAppsError(errorText(cause));
      setApps([]);
    }
  }, [netplusUsers, users]);

  React.useEffect(() => {
    if (selectedUser) void loadApps(selectedUser);
  }, [selectedUser, loadApps]);

  const linkedUserFor = (sid: string | null): NetPlusUser | null =>
    sid ? netplusUsers.find((entry) => entry.windowsSid === sid) ?? null : null;

  const openLink = (user: WindowsUser) => {
    if (!user.sid) return;
    setLinkTarget(user);
    setLinkMode("new");
    setLinkExistingId("");
    setLinkDisplayName(user.displayName || user.username);
    setLinkRoleId((current) => current || roles.find((role) => role.key === "user")?.id || roles[0]?.id || "");
    setLinkGrantApps(desktopApps.map((app) => app.id));
    setLinkError(null);
  };

  const submitLink = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!linkTarget?.sid || linkBusy) return;
    if (linkMode === "existing" && !linkExistingId) {
      setLinkError("یک کاربر NetPlus انتخاب کنید.");
      return;
    }
    setLinkBusy(true);
    setLinkError(null);
    try {
      let userId = linkExistingId;
      let generatedPassword: string | undefined;
      if (linkMode === "new") {
        const roleId = linkRoleId || roles.find((role) => role.key === "user")?.id || roles[0]?.id;
        if (!roleId) throw new Error("نقش کاربر انتخاب نشده است.");
        const created = await post<{ id: string; temporaryPassword?: string }>("/admin/users", {
          username: linkTarget.username,
          displayName: linkDisplayName,
          roleId,
          groupIds: [],
          status: "active",
        });
        userId = created.id;
        generatedPassword = created.temporaryPassword;
      }
      if (!userId) throw new Error("یک کاربر NetPlus انتخاب کنید.");
      await post(`/admin/users/${userId}/windows-identity`, {
        sid: linkTarget.sid,
        username: linkTarget.username,
        domain: linkTarget.domain ?? undefined,
        disabled: false,
      });
      for (const appId of linkGrantApps) {
        if (!desktopApps.some((app) => app.id === appId)) continue;
        await post(`/admin/applications/${appId}/assignments`, {
          principalType: "user",
          principalId: userId,
          effect: "allow",
          policyOverrides: {},
        });
      }
      const sid = linkTarget.sid;
      const updatedUsers = await loadNetplusUsers();
      setSelectedUser(sid);
      await loadApps(sid, updatedUsers);
      setLinkTarget(null);
      if (linkMode === "new" && generatedPassword) {
        setCredentials({ username: linkTarget.username, password: generatedPassword });
      } else {
        toast({ title: "هویت ویندوزی متصل شد", variant: "success" });
      }
    } catch (cause) {
      setLinkError(errorText(cause));
    } finally {
      setLinkBusy(false);
    }
  };

  const unlinkUser = async (netplusUser: NetPlusUser) => {
    if (!window.confirm(`اتصال هویت ویندوزی «${netplusUser.displayName}» برداشته شود؟`)) return;
    setBusy(`unlink:${netplusUser.id}`);
    try {
      await del(`/admin/users/${netplusUser.id}/windows-identity`);
      toast({ title: "اتصال هویت ویندوزی برداشته شد", variant: "success" });
      const updatedUsers = await loadNetplusUsers();
      if (selectedUser) await loadApps(selectedUser, updatedUsers);
    } catch (cause) {
      toast({ title: errorText(cause), variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  const assignDesktop = async (app: CatalogApp) => {
    const linked = linkedUserFor(selectedUser);
    if (!linked) return;
    setAssigningId(app.id);
    try {
      await post(`/admin/applications/${app.id}/assignments`, {
        principalType: "user",
        principalId: linked.id,
        effect: "allow",
        policyOverrides: {},
      });
      toast({ title: `دسترسی «${app.name}» داده شد`, variant: "success" });
      await loadApps(selectedUser);
    } catch (cause) {
      toast({ title: errorText(cause), variant: "error" });
    } finally {
      setAssigningId(null);
    }
  };

  const attach = async (session: MySession) => {
    setBusy(session.id);
    try {
      const result = await post<{ wsToken: string }>(`/portal/windows/sessions/${session.id}/attach`, {});
      sessionStorage.setItem(`np.ws.${session.id}`, result.wsToken);
      navigate(
        `/session/${session.id}?title=${encodeURIComponent(session.applicationName)}&kind=${
          session.applicationKind === "desktop" ? "desktop" : "application"
        }`,
      );
    } catch (cause) {
      toast({ title: errorText(cause), variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  const lifecycle = async (session: MySession, action: "disconnect" | "reconnect" | "logoff") => {
    if (action === "logoff" && !window.confirm(`نشست «${session.applicationName}» بسته شود؟`)) return;
    if (action === "disconnect" && !window.confirm(`اتصال نشست «${session.applicationName}» قطع شود؟`)) return;
    setBusy(session.id);
    try {
      await post(`/portal/windows/sessions/${session.id}/${action}`, {});
      toast({ title: action === "logoff" ? "نشست بسته شد" : action === "disconnect" ? "نشست قطع شد" : "اتصال دوباره انجام شد", variant: "success" });
      await loadMySessions();
      await loadRunningApps();
      if (users) await scan();
    } catch (cause) {
      toast({ title: errorText(cause), variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  const filteredUsers = (users ?? []).filter((user) => {
    const needle = search.trim().toLowerCase();
    if (!needle) return true;
    return [user.username, user.displayName ?? "", user.domain ?? "", user.sid ?? ""]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  });
  const selectedNetplusUser = linkedUserFor(selectedUser);
  const allowedAppIds = new Set((apps ?? []).map((app) => app.applicationId));
  const missingDesktopApps = desktopApps.filter((app) => !allowedAppIds.has(app.id));

  return (
    <div className="space-y-5">
      <PageHeader
        title="مدیریت چند کاربره"
        description="کاربران ویندوز، نشست‌ها و برنامه‌های مجاز روی میزبان‌های سازمان."
      />

      <section className="rounded-surface border border-border bg-card p-4" data-testid="multi-user-guide">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Info className="size-4 text-brand" /> راهنمای سریع تست چند‌نشستی
        </h2>
        <ol className="mt-2 grid list-inside list-decimal gap-1.5 text-xs leading-6 text-muted-foreground sm:grid-cols-2">
          <li>با حساب ویندوزی دوم از طریق RDP وارد شوید (اگر حساب ندارید از «حساب‌های ویندوز» بسازید) و پنجرهٔ RDP را باز نگه دارید تا نشست دوم فعال بماند.</li>
          <li>میزبان را انتخاب و «اسکن کاربران» را بزنید.</li>
          <li>حساب ویندوزی دوم را به کاربر NetPlus متصل یا برای آن کاربر بسازید و دسکتاپ را تخصیص دهید.</li>
          <li>در حالی که نشست RDP باز است، در پنجرهٔ ناشناس با کاربر جدید وارد پرتال شوید و «باز کردن دسکتاپ» را بزنید.</li>
        </ol>
      </section>

      {error ? (
        <div role="alert" className="rounded-surface border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      <section className="rounded-surface border border-border bg-card p-4" data-testid="multi-user-host-overview">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-56 flex-1 text-xs font-medium text-muted-foreground">
            میزبان
            <select
              className="mt-1 w-full rounded-control border border-border bg-background px-3 py-2 text-sm"
              value={hostId}
              onChange={(event) => setHostId(event.target.value)}
              data-testid="multi-user-host-select"
            >
              {hosts.map((host) => (
                <option key={host.id} value={host.id}>
                  {host.name} ({host.hostname}) — {host.online ? "آنلاین" : "آفلاین"}
                </option>
              ))}
            </select>
          </label>
          <Button onClick={() => void scan()} disabled={!hostId || scanning} data-testid="multi-user-scan">
            {scanning ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            اسکن کاربران
          </Button>
        </div>

        {loading ? (
          <p className="mt-4 text-sm text-muted-foreground">در حال دریافت میزبان‌ها…</p>
        ) : !hosts.length ? (
          <p className="mt-4 text-sm text-muted-foreground">میزبانی ثبت نشده است.</p>
        ) : capability ? (
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">ویندوز</dt>
              <dd className="font-medium">{capability.os.productName ?? "نامشخص"}</dd>
              <dd className="text-xs text-muted-foreground">Build {capability.os.build ?? "?"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">نشست‌ها</dt>
              <dd className="font-medium">
                {capability.sessions.active} فعال / {capability.sessions.disconnected} قطع‌شده
              </dd>
              <dd className="text-xs text-muted-foreground">{capability.sessions.total} کل</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">ظرفیت</dt>
              <dd className="font-medium">
                {capability.independentSessionSupport === "no" ? "تک‌نشستی (Client)" : capability.independentSessionSupport}
              </dd>
              <dd className="text-xs text-muted-foreground">حداکثر: {String(capability.concurrentSessionCapacity)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">RDS</dt>
              <dd className="font-medium">{capability.rds.sessionHostRole === "installed" ? "نصب‌شده" : "نصب نشده"}</dd>
              <dd className="text-xs text-muted-foreground">لایسنس: {capability.rds.licensingMode}</dd>
            </div>
          </dl>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">
            قابلیت این میزبان گزارش نشده است. «اسکن کاربران» را اجرا کنید.
          </p>
        )}
      </section>

      <section className="rounded-surface border border-border bg-card" data-testid="multi-user-users">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Users className="size-4" /> کاربران ویندوز
          </h2>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="ps-9"
              placeholder="جست‌وجوی نام، دامنه یا SID"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              data-testid="multi-user-user-search"
            />
          </div>
        </div>
        {scanning ? (
          <p className="p-4 text-sm text-muted-foreground">در حال اسکن حساب‌ها…</p>
        ) : users === null ? (
          <p className="p-4 text-sm text-muted-foreground">برای مشاهده کاربران، «اسکن کاربران» را اجرا کنید.</p>
        ) : filteredUsers.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground" data-testid="multi-user-users-empty">
            کاربری مطابق جست‌وجو یافت نشد.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="p-3 text-start">کاربر</th>
                  <th className="p-3 text-start">دامنه</th>
                  <th className="p-3 text-start">SID</th>
                  <th className="p-3 text-start">کاربر NetPlus</th>
                  <th className="p-3 text-start">وضعیت</th>
                  <th className="p-3 text-start">نشست</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((user) => {
                  const linked = linkedUserFor(user.sid);
                  return (
                    <tr
                      key={user.sid ?? `${user.domain}-${user.username}`}
                      className="cursor-pointer border-b border-border/60 hover:bg-muted/40"
                      onClick={() => setSelectedUser(user.sid ?? "")}
                      data-testid="multi-user-user-row"
                    >
                      <td className="p-3">
                        <div className="font-medium">{user.username}</div>
                        <div className="text-xs text-muted-foreground">{user.displayName || user.accountType}</div>
                      </td>
                      <td className="p-3">{user.domain ?? "—"}</td>
                      <td className="p-3 font-mono text-xs" dir="ltr">{user.sid ?? "نامشخص"}</td>
                      <td className="p-3" onClick={(event) => event.stopPropagation()}>
                        {linked ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="success" title={linked.username}>{linked.displayName}</Badge>
                            <span className="text-xs text-muted-foreground" dir="ltr">@{linked.username}</span>
                            {canManageUsers && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => void unlinkUser(linked)}
                                disabled={busy === `unlink:${linked.id}`}
                                data-testid="multi-user-unlink"
                              >
                                {busy === `unlink:${linked.id}` ? <Loader2 className="size-3.5 animate-spin" /> : <Unlink className="size-3.5" />}
                                قطع اتصال
                              </Button>
                            )}
                          </div>
                        ) : canManageUsers && user.sid ? (
                          <Button size="sm" variant="outline" onClick={() => openLink(user)} data-testid="multi-user-link">
                            <Link2 className="size-3.5" /> اتصال / ساخت کاربر
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">متصل نشده</span>
                        )}
                      </td>
                      <td className="p-3">
                        <Badge variant={user.enabled === false ? "destructive" : user.guest ? "warning" : "success"}>
                          {user.enabled === false ? "غیرفعال" : user.guest ? "Guest" : "فعال"}
                        </Badge>
                      </td>
                      <td className="p-3 text-xs">
                        {user.sessionIds.length ? `${user.sessionIds.join(", ")} (${user.sessionStates.join(", ")})` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {sessions && sessions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground" data-testid="multi-user-windows-sessions">
            <Monitor className="size-3.5" /> نشست‌های ویندوز میزبان:
            {sessions.map((session) => (
              <Badge key={session.id} variant={session.state === "active" ? "success" : "outline"}>
                {session.id} · {session.username ?? "بدون کاربر"} · {session.state}
              </Badge>
            ))}
          </div>
        ) : null}
      </section>

      <section className="rounded-surface border border-border bg-card" data-testid="multi-user-sessions">
        <div className="flex items-center justify-between border-b border-border p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Monitor className="size-4" /> نشست‌های من
          </h2>
          <Button variant="ghost" size="sm" onClick={() => void loadMySessions()} data-testid="multi-user-refresh-sessions">
            <RefreshCw className="size-4" /> تازه‌سازی
          </Button>
        </div>
        {mySessions.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground" data-testid="multi-user-sessions-empty">
            نشست فعالی برای این حساب وجود ندارد.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {mySessions.map((session) => (
              <div key={session.id} className="flex flex-wrap items-center gap-3 p-4">
                <div className="min-w-40 flex-1">
                  <div className="text-sm font-medium">{session.applicationName}</div>
                  <div className="text-xs text-muted-foreground">
                    {session.hostName} · {session.applicationKind === "desktop" ? "دسکتاپ" : "برنامه"}
                  </div>
                </div>
                <Badge variant={statusTone(session.status) as "success" | "warning" | "destructive" | "outline"}>{session.status}</Badge>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void attach(session)} disabled={busy === session.id} data-testid="multi-user-connect">
                    {busy === session.id ? <Loader2 className="size-4 animate-spin" /> : <Plug className="size-4" />}
                    اتصال
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void lifecycle(session, "disconnect")} disabled={busy === session.id} data-testid="multi-user-disconnect">
                    <Unplug className="size-4" /> قطع
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void lifecycle(session, "reconnect")} disabled={busy === session.id} data-testid="multi-user-reconnect">
                    <RefreshCw className="size-4" /> اتصال دوباره
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => void lifecycle(session, "logoff")} disabled={busy === session.id} data-testid="multi-user-logoff">
                    <Power className="size-4" /> خروج
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="border-t border-border p-3 text-xs text-muted-foreground">
          مدیریت نشست فقط برای مالک همان نشست مجاز است؛ نشست کاربران دیگر از این صفحه قابل کنترل نیست.
        </p>
      </section>

      <section className="rounded-surface border border-border bg-card" data-testid="multi-user-running-apps">
        <div className="flex items-center justify-between border-b border-border p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Play className="size-4" /> برنامه‌های در حال اجرا
          </h2>
          <Button variant="ghost" size="sm" onClick={() => void loadRunningApps()} data-testid="multi-user-refresh-apps">
            <RefreshCw className="size-4" /> تازه‌سازی
          </Button>
        </div>
        {runningError ? (
          <p className="p-4 text-sm text-destructive">{runningError}</p>
        ) : runningApps === null ? (
          <p className="p-4 text-sm text-muted-foreground">در حال دریافت برنامه‌ها…</p>
        ) : runningApps.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground" data-testid="multi-user-running-empty">
            برنامه‌ی در حال اجرا برای این حساب وجود ندارد.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {runningApps.map((app) => (
              <div key={app.sessionId} className="flex flex-wrap items-center gap-2 p-4" data-testid="multi-user-running-row">
                <div className="min-w-44 flex-1">
                  <div className="text-sm font-medium">{app.applicationName}</div>
                  <div className="text-xs text-muted-foreground" dir="ltr">
                    SID {app.windowsSid ?? "?"} · PID {app.processId ?? "—"} · {app.windowRef}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {app.publisher ?? "ناشر نامشخص"} · Worker: {app.workerHealth ?? "بدون Worker"}
                  </div>
                </div>
                <Badge variant={statusTone(app.launchState) as "success" | "warning" | "destructive" | "outline"}>{app.launchState}</Badge>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" onClick={() => void attach({ ...app, id: app.sessionId, status: app.launchState, applicationName: app.applicationName, applicationKind: app.applicationKind, hostName: "" })} data-testid="multi-user-app-attach">
                    <Plug className="size-4" /> اتصال
                  </Button>
                  {(["minimize", "maximize", "restore", "focus"] as const).map((action) => (
                    <Button
                      key={action}
                      size="sm"
                      variant="outline"
                      data-testid={`multi-user-app-${action}`}
                      onClick={async () => {
                        try {
                          await post(`/portal/windows/sessions/${app.sessionId}/window`, { action });
                          await loadRunningApps();
                        } catch (cause) {
                          toast({ title: errorText(cause), variant: "error" });
                        }
                      }}
                    >
                      {action === "minimize" ? "کمینه" : action === "maximize" ? "بزرگ" : action === "restore" ? "بازگردانی" : "فوکوس"}
                    </Button>
                  ))}
                  <Button size="sm" variant="destructive" data-testid="multi-user-app-terminate" onClick={() => void lifecycle({ ...app, id: app.sessionId, status: app.launchState, applicationName: app.applicationName, applicationKind: app.applicationKind, hostName: "" }, "logoff")}>
                    <Power className="size-4" /> پایان
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-surface border border-border bg-card" data-testid="multi-user-apps">
        <div className="border-b border-border p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Play className="size-4" /> برنامه‌های مجاز کاربر انتخاب‌شده
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {selectedUser ? `SID: ${selectedUser}` : "برای مشاهده، یک کاربر را از جدول بالا انتخاب کنید."}
            {selectedNetplusUser ? ` · کاربر NetPlus: ${selectedNetplusUser.displayName} (@${selectedNetplusUser.username})` : ""}
          </p>
        </div>
        {appsError ? (
          <p className="p-4 text-sm text-destructive">{appsError}</p>
        ) : !selectedUser ? (
          <p className="p-4 text-sm text-muted-foreground">کاربری انتخاب نشده است.</p>
        ) : apps === null ? (
          <p className="p-4 text-sm text-muted-foreground">در حال دریافت برنامه‌ها…</p>
        ) : apps.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground" data-testid="multi-user-apps-empty">
            {selectedNetplusUser
              ? "برنامه‌ی مجازی برای این کاربر ثبت نشده است."
              : "این حساب ویندوزی به کاربر NetPlus متصل نیست؛ ابتدا از جدول بالا آن را متصل کنید."}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {apps.map((app) => (
              <li key={app.applicationId} className="flex items-center gap-3 p-3 text-sm">
                <span className="flex-1">{app.name}</span>
                <Badge variant="outline">{app.kind === "desktop" ? "دسکتاپ" : "برنامه"}</Badge>
                <Badge variant="success">مجاز</Badge>
              </li>
            ))}
          </ul>
        )}
        {selectedNetplusUser && canAssign && missingDesktopApps.length > 0 ? (
          <div className="border-t border-border p-4" data-testid="multi-user-quick-assign">
            <p className="text-xs text-muted-foreground">تخصیص سریع دسکتاپ برای تست:</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {missingDesktopApps.map((app) => (
                <Button
                  key={app.id}
                  size="sm"
                  variant="outline"
                  disabled={assigningId === app.id}
                  onClick={() => void assignDesktop(app)}
                  data-testid="multi-user-assign-desktop"
                >
                  {assigningId === app.id ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                  تخصیص «{app.name}»
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {selectedNetplusUser ? (
          <p className="border-t border-border p-3 text-xs leading-6 text-muted-foreground">
            برای تست نشست اختصاصی، ابتدا با حساب ویندوزی از طریق RDP وارد شوید و پنجرهٔ RDP را باز نگه دارید؛ سپس در
            پنجرهٔ ناشناس با نام کاربری <span dir="ltr">{selectedNetplusUser.username}</span> وارد پرتال شوید و «باز کردن دسکتاپ» را بزنید.
          </p>
        ) : null}
      </section>

      <Dialog
        open={linkTarget !== null}
        onOpenChange={(open) => {
          if (!open && !linkBusy) setLinkTarget(null);
        }}
        title="اتصال حساب ویندوزی"
        description={
          linkTarget
            ? `${linkTarget.domain ? `${linkTarget.domain}\\` : ""}${linkTarget.username} · ${linkTarget.sid ?? ""}`
            : undefined
        }
        className="max-w-xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setLinkTarget(null)} disabled={linkBusy}>
              انصراف
            </Button>
            <Button type="submit" form="multi-user-link-form" disabled={linkBusy} data-testid="multi-user-link-submit">
              {linkBusy ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
              {linkMode === "new" ? "ساخت کاربر و اتصال" : "اتصال"}
            </Button>
          </>
        }
      >
        <form id="multi-user-link-form" className="space-y-4" onSubmit={(event) => void submitLink(event)}>
          <div className="flex gap-2" role="group" aria-label="نوع کاربر NetPlus">
            <Button
              type="button"
              size="sm"
              variant={linkMode === "new" ? "default" : "outline"}
              aria-pressed={linkMode === "new"}
              onClick={() => setLinkMode("new")}
              data-testid="multi-user-link-mode-new"
            >
              <UserPlus className="size-4" /> کاربر جدید
            </Button>
            <Button
              type="button"
              size="sm"
              variant={linkMode === "existing" ? "default" : "outline"}
              aria-pressed={linkMode === "existing"}
              disabled={!netplusUsers.length}
              onClick={() => setLinkMode("existing")}
              data-testid="multi-user-link-mode-existing"
            >
              <Users className="size-4" /> کاربر موجود
            </Button>
          </div>

          {linkMode === "new" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="نام نمایشی" htmlFor="multi-user-link-display-name">
                <Input
                  id="multi-user-link-display-name"
                  value={linkDisplayName}
                  onChange={(event) => setLinkDisplayName(event.target.value)}
                  required
                  data-testid="multi-user-link-display-name"
                />
              </Field>
              <Field label="نقش" htmlFor="multi-user-link-role">
                <Select
                  id="multi-user-link-role"
                  value={linkRoleId}
                  onChange={(event) => setLinkRoleId(event.target.value)}
                  options={roles.map((role) => ({ value: role.id, label: role.name }))}
                  required
                />
              </Field>
              <p className="text-xs leading-6 text-muted-foreground sm:col-span-2">
                رمز عبور به‌صورت خودکار ساخته و پس از اتصال فقط همین یک‌بار نمایش داده می‌شود.
              </p>
            </div>
          ) : (
            <Field label="کاربر NetPlus" htmlFor="multi-user-link-existing">
              <Select
                id="multi-user-link-existing"
                value={linkExistingId}
                onChange={(event) => setLinkExistingId(event.target.value)}
                placeholder="یک کاربر انتخاب کنید"
                required
                options={netplusUsers
                  .filter((user) => !user.windowsSid || user.windowsSid === linkTarget?.sid)
                  .map((user) => ({
                    value: user.id,
                    label: `${user.displayName} (@${user.username})`,
                  }))}
              />
            </Field>
          )}

          {canAssign && desktopApps.length > 0 ? (
            <fieldset className="rounded-control border border-border p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">دسترسی به دسکتاپ</legend>
              <div className="space-y-2">
                {desktopApps.map((app) => (
                  <Checkbox
                    key={app.id}
                    checked={linkGrantApps.includes(app.id)}
                    onCheckedChange={(checked) =>
                      setLinkGrantApps((current) =>
                        checked ? [...new Set([...current, app.id])] : current.filter((id) => id !== app.id),
                      )
                    }
                    label={`تخصیص «${app.name}» به این کاربر`}
                  />
                ))}
              </div>
            </fieldset>
          ) : null}

          {linkError ? (
            <p className="text-sm text-destructive" role="alert">
              {linkError}
            </p>
          ) : null}
        </form>
      </Dialog>

      <Dialog
        open={credentials !== null}
        onOpenChange={(open) => {
          if (!open) setCredentials(null);
        }}
        title="کاربر NetPlus ساخته و متصل شد"
        description="با این اطلاعات در پنجرهٔ ناشناس وارد پرتال شوید. رمز فقط همین یک‌بار نمایش داده می‌شود."
        footer={<Button onClick={() => setCredentials(null)}>متوجه شدم</Button>}
      >
        {credentials ? (
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">نام کاربری</dt>
              <dd className="mt-1 flex items-center justify-between gap-2 rounded-control border border-border bg-muted/30 px-3 py-2" dir="ltr">
                <span className="font-mono text-xs">{credentials.username}</span>
                <CopyButton value={credentials.username} label="کپی" />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">رمز عبور موقت</dt>
              <dd className="mt-1 flex items-center justify-between gap-2 rounded-control border border-border bg-muted/30 px-3 py-2" dir="ltr">
                <span className="font-mono text-xs" data-testid="multi-user-created-password">
                  {credentials.password}
                </span>
                <CopyButton value={credentials.password} label="کپی" />
              </dd>
            </div>
            <p className="text-xs leading-6 text-muted-foreground">
              برای تست، پنجرهٔ ناشناس (Incognito) باز کنید، با این حساب وارد پرتال شوید و «باز کردن دسکتاپ» را بزنید.
              پنجرهٔ RDP حساب ویندوزی متصل باید باز و متصل بماند.
            </p>
          </dl>
        ) : null}
      </Dialog>
    </div>
  );
}
