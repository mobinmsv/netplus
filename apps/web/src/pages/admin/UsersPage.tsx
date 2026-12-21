import * as React from "react";
import { KeyRound, Loader2, Plus, RefreshCw, Search, ShieldCheck, UserPlus } from "lucide-react";
import { Badge, Button, Checkbox, Dialog, Field, Input, Pagination, Select, useToast } from "@netplus/ui";
import { get, patch, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import { useApi as useList } from "../../lib/useApi";
import { CopyButton, EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, StatusBadge } from "../../components/common";

interface UserWindowsAccount {
  hostId: string;
  hostName: string;
  username: string;
  sid: string;
  domain: string | null;
  disabledDesired: boolean;
  syncedPasswordVersion: number;
  synced: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface AdminUser {
  id: string;
  email: string;
  username: string;
  displayName: string;
  status: string;
  mustChangePassword: boolean;
  totpEnabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  roleIds: string[];
  roleKeys: string[];
  groupIds: string[];
  groupNames: string[];
  activeSessions: number;
  windowsPasswordVersion?: number;
  windowsAccounts?: UserWindowsAccount[];
}

interface WindowsSyncSummary {
  synced: number;
  failed: Array<{ hostId: string; code: string }>;
}

interface Role {
  id: string;
  key: string;
  name: string;
  permissions: string[];
  is_system: boolean;
}

interface Group {
  id: string;
  name: string;
  member_count: number;
}

interface UsersResponse {
  users: AdminUser[];
  meta: { page: number; pageSize: number; total: number };
}

function UserDialog({
  open,
  onOpenChange,
  user,
  roles,
  groups,
  onSaved,
  onTemporaryPassword,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: AdminUser | null;
  roles: Role[];
  groups: Group[];
  onSaved: () => void;
  onTemporaryPassword: (password: string) => void;
}) {
  const { toast } = useToast();
  const [email, setEmail] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [displayName, setDisplayName] = React.useState("");
  const [roleId, setRoleId] = React.useState("");
  const [groupIds, setGroupIds] = React.useState<string[]>([]);
  const [status, setStatus] = React.useState("active");
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setPassword("");
    setEmail(user?.email ?? "");
    setUsername(user?.username ?? "");
    setDisplayName(user?.displayName ?? "");
    setRoleId(user?.roleIds[0] ?? roles.find((role) => role.key === "user")?.id ?? roles[0]?.id ?? "");
    setGroupIds(user?.groupIds ?? []);
    setStatus(user?.status ?? "active");
  }, [open, user, roles]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (user) {
        await patch(`/admin/users/${user.id}`, {
          email,
          displayName,
          roleId,
          groupIds,
          status,
        });
        toast({ title: "کاربر به‌روزرسانی شد", variant: "success" });
      } else {
        const result = await post<{ id: string; temporaryPassword?: string; windowsAccounts?: { hostName: string }[] }>("/admin/users", {
          email,
          username,
          displayName,
          roleId,
          groupIds,
          status,
          ...(password ? { password } : {}),
        });
        if (result.temporaryPassword) onTemporaryPassword(result.temporaryPassword);
        toast({
          title:
            result.windowsAccounts && result.windowsAccounts.length > 0
              ? `کاربر ساخته شد و حساب ویندوزی روی ${result.windowsAccounts.length} میزبان ایجاد شد`
              : "کاربر ایجاد شد",
          variant: "success",
        });
      }
      onSaved();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "ذخیره‌ی کاربر ناموفق بود");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={user ? "ویرایش کاربر" : "کاربر جدید"}
      description={
        user
          ? "نقش و عضویت گروه‌ها بلافاصله در مجوزدهی مؤثرند."
          : "با ساخت کاربر، یک حساب ویندوزی محلی با همان نام کاربری و همان رمز عبور اولیه روی میزبان‌های آماده ساخته می‌شود. نام کاربری باید ۳ تا ۲۰ نویسهٔ لاتین باشد."
      }
      className="max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            انصراف
          </Button>
          <Button type="submit" form="user-form" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <UserPlus />} ذخیره
          </Button>
        </>
      }
    >
      <form id="user-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field label="نام نمایشی" htmlFor="user-display-name">
          <Input id="user-display-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
        </Field>
        <Field label="ایمیل" htmlFor="user-email">
          <Input id="user-email" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field label="نام کاربری" htmlFor="user-username" hint="۳ تا ۲۰ نویسهٔ لاتین؛ همان نام حساب محلی ویندوز">
          <Input
            id="user-username"
            dir="ltr"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
            disabled={Boolean(user)}
            minLength={3}
            maxLength={20}
            pattern="[A-Za-z0-9._-]{3,20}"
            autoCapitalize="none"
            spellCheck={false}
            data-testid="user-username"
          />
        </Field>
        <Field label="نقش" htmlFor="user-role">
          <Select id="user-role" value={roleId} onChange={(e) => setRoleId(e.target.value)} options={roles.map((role) => ({ value: role.id, label: role.name }))} required />
        </Field>
        <Field label="وضعیت" htmlFor="user-status">
          <Select
            id="user-status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={[
              { value: "active", label: "فعال" },
              { value: "suspended", label: "تعلیق‌شده" },
            ]}
          />
        </Field>
        {!user && (
          <Field label="رمز اولیه (اختیاری)" htmlFor="user-password" hint="اگر خالی بماند یک رمز تصادفی ساخته می‌شود">
            <Input id="user-password" type="password" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          </Field>
        )}
        <div className="sm:col-span-2">
          <p className="mb-2 text-xs font-medium text-muted-foreground">عضویت گروه‌ها</p>
          <div className="scrollbar-thin grid max-h-40 gap-2 overflow-y-auto rounded-control border-line border-border p-3 sm:grid-cols-2">
            {groups.length === 0 ? (
              <p className="text-xs text-muted-foreground">گروهی وجود ندارد.</p>
            ) : (
              groups.map((group) => (
                <Checkbox
                  key={group.id}
                  label={group.name}
                  checked={groupIds.includes(group.id)}
                  onCheckedChange={(checked) =>
                    setGroupIds((current) => (checked ? [...new Set([...current, group.id])] : current.filter((id) => id !== group.id)))
                  }
                />
              ))
            )}
          </div>
        </div>
        {error && <p className="sm:col-span-2 text-xs text-destructive">{error}</p>}
      </form>
    </Dialog>
  );
}

export function UsersPage() {
  const { t, locale, digits } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const [page, setPage] = React.useState(1);
  const [search, setSearch] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const path = `/admin/users?page=${page}&pageSize=25${debounced ? `&q=${encodeURIComponent(debounced)}` : ""}`;
  const { data, loading, error, reload } = useApi<UsersResponse>(path);
  const roles = useList<{ roles: Role[] }>("/admin/roles");
  const groups = useList<{ groups: Group[] }>("/admin/groups");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<AdminUser | null>(null);
  const [temporary, setTemporary] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const resetPassword = async (user: AdminUser) => {
    if (!window.confirm(`رمز عبور ${user.displayName} بازنشانی شود؟ همه‌ی نشست‌های او بسته می‌شوند.`)) return;
    setBusyId(user.id);
    try {
      const result = await post<{ temporaryPassword: string; windowsSync?: WindowsSyncSummary }>(
        `/admin/users/${user.id}/reset-password`,
      );
      setTemporary(result.temporaryPassword);
      if (result.windowsSync && result.windowsSync.failed.length > 0) {
        toast({
          title: `رمز بازنشانی شد، اما همگام‌سازی حساب ویندوز روی ${result.windowsSync.failed.length} میزبان ناموفق بود`,
          variant: "error",
        });
      } else if (result.windowsSync && result.windowsSync.synced > 0) {
        toast({ title: "رمز بازنشانی و با حساب ویندوزی همگام شد", variant: "success" });
      }
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "بازنشانی ناموفق بود", variant: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const toggleStatus = async (user: AdminUser) => {
    const next = user.status === "active" ? "suspended" : "active";
    if (next === "suspended" && !window.confirm(`حساب ${user.displayName} تعلیق شود؟ نشست‌های فعال پایان می‌یابند.`)) return;
    setBusyId(user.id);
    try {
      const result = await patch<{ windowsSync?: WindowsSyncSummary }>(`/admin/users/${user.id}`, { status: next });
      if (result.windowsSync && result.windowsSync.failed.length > 0) {
        toast({
          title: `وضعیت کاربر تغییر کرد، اما حساب ویندوز روی ${result.windowsSync.failed.length} میزبان همگام نشد`,
          variant: "error",
        });
      } else {
        toast({ title: next === "active" ? "حساب فعال شد" : "حساب تعلیق شد", variant: "success" });
      }
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "تغییر وضعیت ناموفق بود", variant: "error" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.users")}
        description="هویت‌های پرتال، نقش‌ها و گروه‌ها. ساخت کاربر، حساب ویندوزی متناظر را روی میزبان‌های آماده ایجاد می‌کند و رمز عبور پرتال با آن همگام می‌ماند."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={reload}>
              <RefreshCw /> به‌روزرسانی
            </Button>
            {can("users.write") && (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus /> {t("admin.newUser")}
              </Button>
            )}
          </>
        }
      />
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="جست‌وجوی کاربران" placeholder="جست‌وجوی نام، ایمیل یا نام کاربری…" className="ps-9" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <Badge variant="secondary">{digits(data?.meta.total ?? 0)} کاربر</Badge>
        {(!roles.data || !groups.data) && <span className="text-xs text-muted-foreground">در حال بارگذاری نقش‌ها…</span>}
      </div>
      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : !data?.users.length ? (
        <EmptyPanel title="کاربری یافت نشد" description="می‌توانید یک کاربر جدید بسازید یا جست‌وجو را تغییر دهید." />
      ) : (
        <div className="overflow-hidden rounded-surface border-line border-border">
          <div className="np-table-wrap" role="region" aria-label="کاربران" tabIndex={0}>
            <table className="w-full text-xs">
              <thead className="bg-card/70">
                <tr className="border-b border-border text-muted-foreground">
                  <th className="px-3 py-2.5 text-start font-medium">کاربر</th>
                  <th className="px-3 py-2.5 text-start font-medium">حساب ویندوز</th>
                  <th className="px-3 py-2.5 text-start font-medium">نقش</th>
                  <th className="px-3 py-2.5 text-start font-medium">گروه‌ها</th>
                  <th className="px-3 py-2.5 text-start font-medium">وضعیت</th>
                  <th className="px-3 py-2.5 text-start font-medium">نشست</th>
                  <th className="px-3 py-2.5 text-start font-medium">آخرین ورود</th>
                  <th className="px-3 py-2.5 text-start font-medium">اقدام</th>
                </tr>
              </thead>
              <tbody>
                {data.users.map((user) => (
                  <tr key={user.id} className="border-b border-border/60 last:border-0 hover:bg-accent/30">
                    <td className="px-3 py-2.5">
                      <p className="font-medium">{user.displayName}</p>
                      <p className="mono text-[10px] text-muted-foreground" dir="ltr">{user.email}</p>
                      <p className="mono text-[10px] text-muted-foreground" dir="ltr" title="نام حساب ویندوزی">{user.username}</p>
                    </td>
                    <td className="px-3 py-2.5" data-testid={`user-windows-${user.username}`}>
                      <WindowsAccountsCell user={user} digits={digits} />
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {user.roleKeys.map((role) => (
                          <Badge key={role} variant="secondary">{role}</Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{user.groupNames.join("، ") || "—"}</td>
                    <td className="px-3 py-2.5"><StatusBadge status={user.status} /></td>
                    <td className="px-3 py-2.5">
                      <span className={user.activeSessions > 0 ? "text-success" : "text-muted-foreground"}>{digits(user.activeSessions)}</span>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{formatDate(user.lastLoginAt, locale)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {can("users.write") && (
                          <>
                            <Button variant="ghost" size="sm" onClick={() => setEditing(user)}>ویرایش</Button>
                            <Button variant="ghost" size="sm" onClick={() => void resetPassword(user)} disabled={busyId === user.id} aria-label="بازنشانی رمز">
                              <KeyRound className="text-warning" />
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => void toggleStatus(user)} disabled={busyId === user.id}>
                              {user.status === "active" ? "تعلیق" : "فعال‌سازی"}
                            </Button>
                          </>
                        )}
                        {user.totpEnabled && <Badge variant="success">MFA</Badge>}
                        
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-border px-3 py-2">
            <span className="text-[11px] text-muted-foreground">صفحه {digits(data.meta.page)} از {digits(Math.max(1, Math.ceil(data.meta.total / data.meta.pageSize)))}</span>
            <Pagination page={data.meta.page} total={Math.max(1, Math.ceil(data.meta.total / data.meta.pageSize))} onChange={setPage} size="sm" />
          </div>
        </div>
      )}

      <UserDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        user={null}
        roles={roles.data?.roles ?? []}
        groups={groups.data?.groups ?? []}
        onSaved={reload}
        onTemporaryPassword={setTemporary}
      />
      <UserDialog
        open={Boolean(editing)}
        onOpenChange={(open) => !open && setEditing(null)}
        user={editing}
        roles={roles.data?.roles ?? []}
        groups={groups.data?.groups ?? []}
        onSaved={reload}
        onTemporaryPassword={setTemporary}
      />
      <Dialog
        open={Boolean(temporary)}
        onOpenChange={(open) => !open && setTemporary(null)}
        title="رمز موقت کاربر"
        description="این رمز فقط یک بار نمایش داده می‌شود و روی حساب ویندوزی میزبان‌های همگام نیز تنظیم شده است. آن را از مسیر امن به کاربر برسانید."
        footer={<Button onClick={() => setTemporary(null)}>متوجه شدم</Button>}
      >
        <div className="flex items-center gap-2">
          <code className="mono flex-1 break-all rounded-control border border-border bg-background p-3 text-sm">{temporary}</code>
          <CopyButton value={temporary ?? ""} />
        </div>
      </Dialog>
      <div className="mt-4 flex items-center gap-2 text-[11px] text-muted-foreground">
        <ShieldCheck className="size-3.5 text-brand" />
        ورودهای ناموفق پس از ۵ تلاش، حساب را ۱۵ دقیقه قفل می‌کند. همه‌ی اقدامات مدیریتی ممیزی می‌شوند.
      </div>
    </div>
  );
}

function WindowsAccountsCell({
  user,
  digits,
}: {
  user: AdminUser;
  digits: (value: string | number) => string;
}) {
  const accounts = user.windowsAccounts ?? [];
  if (accounts.length === 0) {
    return <span className="text-[10px] text-muted-foreground">حساب ویندوزی ثبت نشده است</span>;
  }
  return (
    <div className="flex flex-col gap-1 text-[10px]">
      {accounts.map((account) => {
        const variant = account.disabledDesired
          ? "secondary"
          : !account.synced || account.lastError
            ? "warning"
            : "success";
        const label = account.disabledDesired
          ? "غیرفعال"
          : !account.synced
            ? "در انتظار همگام‌سازی رمز"
            : account.lastError
              ? "خطای آخرین همگام‌سازی"
              : "همگام";
        return (
          <div key={account.hostId} className="flex flex-wrap items-center gap-1">
            <span className="font-medium text-foreground" dir="ltr">
              {account.hostName}: {account.username}
            </span>
            <Badge variant={variant}>{label}</Badge>
            {account.lastError && (
              <span className="mono text-destructive" dir="ltr" title={account.lastError}>
                {account.lastError}
              </span>
            )}
          </div>
        );
      })}
      <span className="text-muted-foreground">
        نسخهٔ رمز ویندوز: {digits(user.windowsPasswordVersion ?? 1)}
      </span>
    </div>
  );
}
