import * as React from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, Monitor, Play, Plug, Power, RefreshCw, Search, Unplug, Users } from "lucide-react";
import { Badge, Button, Input, useToast } from "@netplus/ui";
import { get, post } from "../../lib/api";
import { PageHeader } from "../../components/common";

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
  const { toast } = useToast();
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
  }, [loadHosts, loadMySessions]);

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

  const loadApps = React.useCallback(async (sid: string) => {
    const user = users?.find((entry) => entry.sid === sid);
    if (!user || !sid) {
      setApps(null);
      return;
    }
    setAppsError(null);
    try {
      // The effective-applications endpoint needs a NetPlus user id, not a SID.
      const linked = await get<{ users: { id: string; windowsSid: string | null }[] }>("/admin/users?pageSize=100").catch(() => null);
      const netplusUser = linked?.users.find((entry) => entry.windowsSid === sid);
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
  }, [users]);

  React.useEffect(() => {
    if (selectedUser) void loadApps(selectedUser);
  }, [selectedUser, loadApps]);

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

  return (
    <div className="space-y-5">
      <PageHeader
        title="مدیریت چند کاربره"
        description="کاربران ویندوز، نشست‌ها و برنامه‌های مجاز روی میزبان‌های سازمان."
      />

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
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="p-3 text-start">کاربر</th>
                  <th className="p-3 text-start">دامنه</th>
                  <th className="p-3 text-start">SID</th>
                  <th className="p-3 text-start">وضعیت</th>
                  <th className="p-3 text-start">نشست</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((user) => (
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
                    <td className="p-3">
                      <Badge variant={user.enabled === false ? "destructive" : user.guest ? "warning" : "success"}>
                        {user.enabled === false ? "غیرفعال" : user.guest ? "Guest" : "فعال"}
                      </Badge>
                    </td>
                    <td className="p-3 text-xs">
                      {user.sessionIds.length ? `${user.sessionIds.join(", ")} (${user.sessionStates.join(", ")})` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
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
        <p className="border-t border-border p-3 text-[11px] text-muted-foreground">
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
            برنامه‌ی مجازی برای این کاربر ثبت نشده است (یا هویت NetPlus آن متصل نیست).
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
      </section>
    </div>
  );
}
