import * as React from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Loader2, RefreshCw, ShieldAlert, Trash2, UserPlus, Users } from "lucide-react";
import { Badge, Button, Checkbox, Combobox, Dialog, Input, useToast } from "@netplus/ui";
import { del, get, patch, post, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { PageHeader, SearchField } from "../../components/common";

interface HostRow {
  id: string;
  name: string;
  hostname: string;
  online: boolean;
}

interface WindowsAccount {
  sid: string | null;
  username: string;
  domain: string | null;
  accountType: string;
  enabled: boolean | null;
  description: string | null;
  local: boolean;
  groups: string[];
  administrators: boolean;
  remoteDesktopUsers: boolean;
  sessionIds: number[];
  sessionStates: string[];
  protectedReason: string | null;
}

interface AccountsResponse {
  elevated: boolean;
  accounts: WindowsAccount[];
}

const PROTECTED_REASONS: Record<string, string> = {
  CURRENT_USER: "کاربر جاری عامل",
  SYSTEM_ACCOUNT: "حساب سامانه/سرویس",
  BUILTIN_GROUP: "گروه داخلی ویندوز",
  BUILTIN_ADMINISTRATOR: "Administrator داخلی",
  BUILTIN_GUEST: "Guest داخلی",
  SYSTEM_MANAGED_ACCOUNT: "حساب مدیریت‌شده توسط ویندوز",
  UNRESOLVED_SID: "SID نامشخص",
};

function errorCode(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null;
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "BLOCKED_PRIVILEGE") return error.message;
    if (error.status === 403) return "دسترسی مدیریت حساب‌ها مجاز نیست.";
    if (error.status === 404) return "میزبان یا حساب یافت نشد.";
    return error.message;
  }
  return error instanceof Error ? error.message : "درخواست ناموفق بود.";
}

export function AdminWindowsAccountsPage() {
  const { can } = useAuth();
  const { toast } = useToast();
  const canManage = can("users.write");
  const [hosts, setHosts] = React.useState<HostRow[]>([]);
  const [hostId, setHostId] = React.useState("");
  const [accounts, setAccounts] = React.useState<WindowsAccount[] | null>(null);
  const [elevated, setElevated] = React.useState<boolean | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [privilegeBlocked, setPrivilegeBlocked] = React.useState(false);
  const [form, setForm] = React.useState({ username: "", password: "", confirm: "", description: "", rdp: false });
  const [formError, setFormError] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<WindowsAccount | null>(null);
  const [deleteConfirm, setDeleteConfirm] = React.useState("");
  const [accountSearch, setAccountSearch] = React.useState("");

  const loadHosts = React.useCallback(async () => {
    setLoading(true);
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

  const loadAccounts = React.useCallback(async (id: string) => {
    if (!id) return;
    setBusy("list");
    setError(null);
    try {
      const result = await get<AccountsResponse>(`/admin/hosts/${id}/windows-accounts`);
      setAccounts(result.accounts);
      setElevated(result.elevated);
      setPrivilegeBlocked(false);
    } catch (cause) {
      setAccounts(null);
      setElevated(null);
      setPrivilegeBlocked(errorCode(cause) === "BLOCKED_PRIVILEGE");
      setError(errorText(cause));
    } finally {
      setBusy(null);
    }
  }, []);

  React.useEffect(() => {
    void loadHosts();
  }, [loadHosts]);

  React.useEffect(() => {
    setAccounts(null);
    setElevated(null);
    setPrivilegeBlocked(false);
    void loadAccounts(hostId);
  }, [hostId, loadAccounts]);

  const refresh = () => loadAccounts(hostId);

  const createAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!canManage || !hostId) return;
    if (form.password !== form.confirm) {
      setFormError("رمز عبور و تکرار آن یکسان نیستند.");
      return;
    }
    if (form.password.length < 8) {
      setFormError("رمز عبور باید حداقل ۸ نویسه باشد.");
      return;
    }
    setBusy("create");
    try {
      await post(`/admin/hosts/${hostId}/windows-accounts`, {
        username: form.username,
        password: form.password,
        description: form.description || undefined,
        rdp: form.rdp,
      });
      setForm({ username: "", password: "", confirm: "", description: "", rdp: false });
      toast({ title: "حساب ویندوزی ساخته شد", variant: "success" });
      await refresh();
    } catch (cause) {
      const code = errorCode(cause);
      if (code === "BLOCKED_PRIVILEGE") {
        setPrivilegeBlocked(true);
        setError(errorText(cause));
      } else {
        setFormError(errorText(cause));
      }
    } finally {
      setBusy(null);
    }
  };

  const changeAccount = async (account: WindowsAccount, change: { enabled?: boolean; rdp?: boolean }) => {
    if (!account.sid || !canManage) return;
    const key = `${account.sid}:${change.enabled !== undefined ? "enabled" : "rdp"}`;
    setBusy(key);
    try {
      await patch(`/admin/hosts/${hostId}/windows-accounts/${encodeURIComponent(account.sid)}`, change);
      toast({ title: "حساب به‌روزرسانی شد", variant: "success" });
      await refresh();
    } catch (cause) {
      if (errorCode(cause) === "BLOCKED_PRIVILEGE") setPrivilegeBlocked(true);
      toast({ title: errorText(cause), variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  const removeAccount = async () => {
    const account = deleteTarget;
    if (!account || !account.sid || !canManage) return;
    setBusy(`delete:${account.sid}`);
    try {
      await del(`/admin/hosts/${hostId}/windows-accounts/${encodeURIComponent(account.sid)}`);
      toast({ title: "حساب حذف شد", variant: "success" });
      setDeleteTarget(null);
      setDeleteConfirm("");
      await refresh();
    } catch (cause) {
      if (errorCode(cause) === "BLOCKED_PRIVILEGE") setPrivilegeBlocked(true);
      toast({ title: errorText(cause), variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="حساب‌های ویندوز"
        description="ساخت، فعال/غیرفعال‌سازی و عضویت Remote Desktop Users برای حساب‌های محلی میزبان. عضویت Administrators هرگز از این صفحه اعمال نمی‌شود. برای اتصال یک حساب محلی موجود به کاربر پورتال، از بخش «کاربران» (ستون حساب ویندوز) استفاده کنید."
        actions={
          <Link
            to="/admin/hosts"
            className="inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-sm font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="size-4" /> بازگشت به میزبان‌ها
          </Link>
        }
      />

      {!canManage ? (
        <div role="status" className="rounded-surface border border-border bg-muted/40 p-4 text-sm">
          برای تغییر حساب‌های ویندوز به مجوز «مدیریت کاربران» (users.write) نیاز است. مشاهده با hosts.read مجاز است.
        </div>
      ) : null}

      {privilegeBlocked || elevated === false ? (
        <div role="alert" className="rounded-surface border border-warning/50 bg-warning/10 p-4 text-sm" data-testid="windows-accounts-blocked-privilege">
          <p className="flex items-center gap-2 font-medium">
            <ShieldAlert className="size-4" /> عامل میزبان با دسترسی Administrator اجرا نشده است
          </p>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">
            ایجاد، حذف، فعال/غیرفعال‌سازی و تغییر گروه حساب‌های محلی به توکن Administrator نیاز دارد. سرویس
            NetPlusHostAgent را با حساب Administrator راه‌اندازی یا عامل را با «Run as administrator» اجرا کنید؛
            سپس همین صفحه را تازه‌سازی کنید. هیچ تغییری بدون این دسترسی انجام نمی‌شود.
          </p>
        </div>
      ) : null}

      <section className="rounded-surface border border-border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1" data-testid="windows-accounts-host-select">
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground" htmlFor="windows-accounts-host">
              میزبان
            </label>
            <Combobox
              id="windows-accounts-host"
              value={hostId}
              onChange={setHostId}
              placeholder="انتخاب میزبان…"
              searchPlaceholder="جست‌وجوی نام یا hostname میزبان…"
              emptyLabel="میزبانی یافت نشد"
              options={hosts.map((host) => ({
                value: host.id,
                label: `${host.name} · ${host.online ? "آنلاین" : "آفلاین"}`,
                description: host.hostname,
                keywords: host.hostname,
              }))}
            />
          </div>
          <Button variant="outline" onClick={() => void refresh()} disabled={!hostId || busy === "list"} data-testid="windows-accounts-refresh">
            {busy === "list" ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            تازه‌سازی
          </Button>
        </div>
        {loading ? <p className="mt-4 text-sm text-muted-foreground">در حال دریافت میزبان‌ها…</p> : null}
        {!loading && hosts.length === 0 ? <p className="mt-4 text-sm text-muted-foreground">میزبانی ثبت نشده است.</p> : null}
      </section>

      {error ? (
        <div role="alert" className="rounded-surface border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      <section className="rounded-surface border border-border bg-card" data-testid="windows-accounts-list">
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Users className="size-4" /> حساب‌های محلی
            {accounts ? <Badge variant="secondary" className="rounded-full border border-border px-2">{accounts.length} حساب</Badge> : null}
            {elevated === true ? <Badge variant="success" className="rounded-full border border-success/30 bg-success/10 px-2">عامل ارتقایافته</Badge> : elevated === false ? <Badge variant="warning" className="rounded-full border border-warning/30 bg-warning/10 px-2">بدون دسترسی Administrator</Badge> : null}
          </h2>
          {accounts && accounts.length > 0 ? (
            <SearchField
              value={accountSearch}
              onChange={setAccountSearch}
              placeholder="جست‌وجوی نام، SID یا گروه…"
              ariaLabel="جست‌وجوی حساب‌های ویندوز"
            />
          ) : null}
        </div>
        {busy === "list" && accounts === null ? (
          <p className="p-4 text-sm text-muted-foreground">در حال خواندن حساب‌ها از میزبان…</p>
        ) : accounts === null ? (
          <p className="p-4 text-sm text-muted-foreground">لیست حساب‌ها در دسترس نیست.</p>
        ) : accounts.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">حسابی روی این میزبان یافت نشد.</p>
        ) : (
          (() => {
            const needle = accountSearch.trim().toLowerCase();
            const visibleAccounts = accounts.filter(
              (account) =>
                !needle ||
                account.username.toLowerCase().includes(needle) ||
                (account.sid ?? "").toLowerCase().includes(needle) ||
                (account.description ?? "").toLowerCase().includes(needle) ||
                account.groups.some((group) => group.toLowerCase().includes(needle)),
            );
            if (visibleAccounts.length === 0) {
              return <p className="p-4 text-sm text-muted-foreground">حسابی با این جست‌وجو یافت نشد.</p>;
            }
            return (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="p-3 text-start">حساب</th>
                  <th className="p-3 text-start">SID</th>
                  <th className="p-3 text-start">وضعیت</th>
                  <th className="p-3 text-start">گروه‌ها</th>
                  <th className="p-3 text-start">نشست</th>
                  <th className="p-3 text-start">مدیریت</th>
                </tr>
              </thead>
              <tbody>
                {visibleAccounts.map((account) => {
                  const managed = account.local && !account.protectedReason && Boolean(account.sid);
                  return (
                    <tr key={account.sid ?? `${account.domain}-${account.username}`} className="border-b border-border/60" data-testid="windows-account-row">
                      <td className="p-3">
                        <div className="font-medium">{account.username}</div>
                        <div className="text-xs text-muted-foreground">{account.description || account.accountType}</div>
                      </td>
                      <td className="p-3 font-mono text-xs" dir="ltr">{account.sid ?? "نامشخص"}</td>
                      <td className="p-3">
                        <Badge variant={account.enabled === false ? "destructive" : "success"}>
                          {account.enabled === false ? "غیرفعال" : "فعال"}
                        </Badge>
                      </td>
                      <td className="p-3 text-xs">
                        <div className="flex flex-wrap gap-1">
                          {account.administrators ? <Badge variant="warning">Administrators</Badge> : null}
                          {account.remoteDesktopUsers ? <Badge variant="outline">Remote Desktop</Badge> : null}
                          {account.groups.filter((group) => group !== "Administrators" && group !== "Remote Desktop Users").slice(0, 3).map((group) => (
                            <Badge key={group} variant="outline">{group}</Badge>
                          ))}
                          {account.groups.length === 0 ? <span className="text-muted-foreground">—</span> : null}
                        </div>
                      </td>
                      <td className="p-3 text-xs">
                        {account.sessionIds.length ? `${account.sessionIds.join(", ")} (${account.sessionStates.join(", ")})` : "—"}
                      </td>
                      <td className="p-3">
                        {!managed ? (
                          <span className="text-xs text-muted-foreground" data-testid="windows-account-protected">
                            {account.local ? PROTECTED_REASONS[account.protectedReason ?? ""] ?? "محافظت‌شده" : "حساب دامنه"}
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!canManage || busy !== null}
                              onClick={() => void changeAccount(account, { enabled: account.enabled === false })}
                              data-testid="windows-account-toggle"
                            >
                              {account.enabled === false ? "فعال‌سازی" : "غیرفعال‌سازی"}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!canManage || busy !== null}
                              onClick={() => void changeAccount(account, { rdp: !account.remoteDesktopUsers })}
                              data-testid="windows-account-rdp"
                            >
                              {account.remoteDesktopUsers ? "حذف از RDP" : "افزودن به RDP"}
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={!canManage || busy !== null}
                              onClick={() => {
                                setDeleteTarget(account);
                                setDeleteConfirm("");
                              }}
                              data-testid="windows-account-delete"
                            >
                              <Trash2 className="size-4" /> حذف
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
            );
          })()
        )}
      </section>

      <section className="rounded-surface border border-border bg-card p-4" data-testid="windows-accounts-create">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <UserPlus className="size-4" /> ساخت حساب محلی
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          حساب استاندارد ساخته می‌شود. عضویت Administrators ارائه نمی‌شود. رمز عبور فقط به میزبان ارسال می‌شود و در
          NetPlus ذخیره یا نمایش داده نمی‌شود.
        </p>
        <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(event) => void createAccount(event)}>
          <label className="text-xs font-medium text-muted-foreground">
            نام کاربری
            <Input
              className="mt-1"
              value={form.username}
              onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))}
              maxLength={20}
              autoComplete="off"
              required
              disabled={!canManage}
              data-testid="windows-account-username"
            />
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            توضیح (اختیاری)
            <Input
              className="mt-1"
              value={form.description}
              onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
              maxLength={256}
              disabled={!canManage}
              data-testid="windows-account-description"
            />
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            رمز عبور
            <Input
              className="mt-1"
              type="password"
              value={form.password}
              onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))}
              minLength={8}
              maxLength={256}
              autoComplete="new-password"
              required
              disabled={!canManage}
              data-testid="windows-account-password"
            />
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            تکرار رمز عبور
            <Input
              className="mt-1"
              type="password"
              value={form.confirm}
              onChange={(event) => setForm((current) => ({ ...current, confirm: event.target.value }))}
              minLength={8}
              maxLength={256}
              autoComplete="new-password"
              required
              disabled={!canManage}
              data-testid="windows-account-confirm"
            />
          </label>
          <div className="sm:col-span-2">
            <div data-testid="windows-account-rdp-checkbox">
              <Checkbox
                checked={form.rdp}
                onCheckedChange={(checked) => setForm((current) => ({ ...current, rdp: checked }))}
                disabled={!canManage}
                label="افزودن به گروه Remote Desktop Users"
                description="فقط برای ورود از راه دور؛ عضویت Administrators هرگز اعمال نمی‌شود."
              />
            </div>
          </div>
          {formError ? <p className="text-sm text-destructive sm:col-span-2" role="alert">{formError}</p> : null}
          <div className="sm:col-span-2">
            <Button type="submit" disabled={!canManage || busy === "create" || !hostId} data-testid="windows-account-create">
              {busy === "create" ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />}
              ساخت حساب
            </Button>
          </div>
        </form>
      </section>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeleteConfirm("");
          }
        }}
        role="alertdialog"
        title="حذف حساب ویندوز"
        description="این عملیات حساب محلی را از میزبان حذف می‌کند و قابل بازگشت نیست."
        footer={
          <>
            <Button
              variant="destructive"
              disabled={deleteConfirm !== deleteTarget?.username || busy === `delete:${deleteTarget?.sid}`}
              onClick={() => void removeAccount()}
              data-testid="windows-account-delete-confirm"
            >
              {busy === `delete:${deleteTarget?.sid}` ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              حذف قطعی
            </Button>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>انصراف</Button>
          </>
        }
      >
        <label className="text-xs font-medium text-muted-foreground">
          برای تأیید، نام کاربری «{deleteTarget?.username}» را تایپ کنید
          <Input
            className="mt-1"
            value={deleteConfirm}
            onChange={(event) => setDeleteConfirm(event.target.value)}
            autoComplete="off"
            data-testid="windows-account-delete-confirm-input"
          />
        </label>
        <p className="mt-3 flex items-start gap-2 text-xs text-warning">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          حساب‌های Administrator/Guest داخلی، کاربر جاری عامل و SIDهای سامانه محافظت‌شده‌اند و حذف نمی‌شوند.
        </p>
      </Dialog>
    </div>
  );
}
