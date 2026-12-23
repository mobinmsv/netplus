import * as React from "react";
import { KeyRound, Link2, Loader2, Plus, RefreshCw, ShieldCheck, Unlink, UserPlus } from "lucide-react";
import { Badge, Button, Checkbox, Combobox, Dialog, Field, Input, Select, useToast } from "@netplus/ui";
import { del, get, patch, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import { useApi as useList } from "../../lib/useApi";
import {
  CopyButton,
  EmptyPanel,
  ErrorPanel,
  ListFooter,
  ListToolbar,
  LoadingPanel,
  PageHeader,
  SearchField,
  StatusBadge,
} from "../../components/common";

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
  const [username, setUsername] = React.useState("");
  const [displayName, setDisplayName] = React.useState("");
  const [roleId, setRoleId] = React.useState("");
  const [groupIds, setGroupIds] = React.useState<string[]>([]);
  const [status, setStatus] = React.useState("active");
  const [password, setPassword] = React.useState("");
  const [linkExisting, setLinkExisting] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setPassword("");
    setLinkExisting(false);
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
          displayName,
          roleId,
          groupIds,
          status,
        });
        toast({ title: "کاربر به‌روزرسانی شد", variant: "success" });
      } else {
        const result = await post<{ id: string; temporaryPassword?: string; windowsAccounts?: { hostName: string }[] }>("/admin/users", {
          username,
          displayName,
          roleId,
          groupIds,
          status,
          ...(password ? { password } : {}),
          ...(linkExisting ? { linkExistingWindowsAccount: true } : {}),
        });
        if (result.temporaryPassword) onTemporaryPassword(result.temporaryPassword);
        toast({
          title:
            result.windowsAccounts && result.windowsAccounts.length > 0
              ? `کاربر ساخته شد و حساب ویندوزی روی ${result.windowsAccounts.length} میزبان آماده شد`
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
          : "با ساخت کاربر، یک حساب ویندوزی محلی با همان نام کاربری و همان رمز عبور اولیه روی میزبان‌های آماده ساخته می‌شود. نام کاربری باید ۳ تا ۲۰ نویسهٔ لاتین باشد. اگر حسابی با همین نام از قبل روی میزبان وجود دارد، گزینهٔ «اتصال به حساب ویندوزی موجود» را فعال کنید."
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
        {!user && (
          <div className="sm:col-span-2">
            <div data-testid="user-link-existing-box">
              <Checkbox
                checked={linkExisting}
                onCheckedChange={setLinkExisting}
                label="اتصال به حساب ویندوزی موجود با همین نام"
                description="اگر حساب محلی با همین نام کاربری از قبل روی میزبان وجود دارد، به‌جای خطای تکراری به این کاربر متصل و رمز آن با رمز پورتال همگام می‌شود."
              />
            </div>
          </div>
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

interface HostOption {
  id: string;
  name: string;
  hostname: string;
  online: boolean;
}

interface LocalWindowsAccount {
  sid: string | null;
  username: string;
  domain: string | null;
  enabled: boolean | null;
  description: string | null;
  local: boolean;
  groups: string[];
  remoteDesktopUsers: boolean;
  protectedReason: string | null;
  linkedUser?: { id: string; username: string; displayName: string } | null;
}

function windowsAccountState(account: Pick<UserWindowsAccount, "disabledDesired" | "synced" | "lastError">): {
  label: string;
  variant: "secondary" | "warning" | "success";
} {
  if (account.disabledDesired) return { label: "غیرفعال", variant: "secondary" };
  if (!account.synced) return { label: "در انتظار همگام‌سازی رمز", variant: "warning" };
  if (account.lastError) return { label: "خطای آخرین همگام‌سازی", variant: "warning" };
  return { label: "همگام", variant: "success" };
}

function LinkWindowsAccountDialog({
  open,
  onOpenChange,
  user,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: AdminUser | null;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [accounts, setAccounts] = React.useState<UserWindowsAccount[]>([]);
  const [hosts, setHosts] = React.useState<HostOption[]>([]);
  const [hostId, setHostId] = React.useState("");
  const [localAccounts, setLocalAccounts] = React.useState<LocalWindowsAccount[] | null>(null);
  const [accountSid, setAccountSid] = React.useState("");
  const [loadingHosts, setLoadingHosts] = React.useState(false);
  const [loadingAccounts, setLoadingAccounts] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || !user) return;
    setAccounts(user.windowsAccounts ?? []);
    setError(null);
    setAccountSid("");
    setLocalAccounts(null);
    setLoadingHosts(true);
    get<{ hosts: HostOption[] }>("/admin/hosts?pageSize=100")
      .then((result) => {
        setHosts(result.hosts);
        setHostId((current) =>
          result.hosts.some((host) => host.id === current)
            ? current
            : result.hosts.find((host) => host.online)?.id ?? result.hosts[0]?.id ?? "",
        );
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : "دریافت میزبان‌ها ناموفق بود"))
      .finally(() => setLoadingHosts(false));
    // Reset only when the dialog opens for a user; actions update local state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user?.id]);

  React.useEffect(() => {
    if (!open || !hostId) {
      setLocalAccounts(null);
      return;
    }
    let cancelled = false;
    setLoadingAccounts(true);
    setLocalAccounts(null);
    setAccountSid("");
    setError(null);
    get<{ elevated: boolean; accounts: LocalWindowsAccount[] }>(`/admin/hosts/${hostId}/windows-accounts`)
      .then((result) => {
        if (!cancelled) setLocalAccounts(result.accounts);
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "دریافت حساب‌های ویندوز ناموفق بود");
      })
      .finally(() => {
        if (!cancelled) setLoadingAccounts(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, hostId]);

  const unprotectedAccounts = (localAccounts ?? []).filter(
    (account) => account.local && Boolean(account.sid) && !account.protectedReason,
  );
  const ownLinkedSids = new Set(
    accounts.filter((account) => account.hostId === hostId).map((account) => account.sid.toUpperCase()),
  );
  const isLinkedToCurrentUser = (account: LocalWindowsAccount) =>
    account.linkedUser?.id === user?.id || ownLinkedSids.has((account.sid ?? "").toUpperCase());
  // Accounts already linked to this portal user are shown in the section above;
  // accounts linked to other portal users stay visible but cannot be selected.
  const accountOptions = unprotectedAccounts
    .filter((account) => !isLinkedToCurrentUser(account))
    .map((account) => {
      const linked = account.linkedUser;
      return {
        value: account.sid ?? "",
        label: `${account.username}${account.enabled === false ? " (غیرفعال)" : ""}${
          linked ? ` — متصل به ${linked.displayName || linked.username}` : ""
        }`,
        description: [account.sid, account.description].filter(Boolean).join(" · "),
        keywords: account.groups.join(" "),
        disabled: Boolean(linked),
      };
    });
  const availableAccounts = accountOptions.filter((option) => !option.disabled);
  const selectedAccountAvailable = availableAccounts.some((option) => option.value === accountSid);
  const ownLinkedCount = unprotectedAccounts.filter(isLinkedToCurrentUser).length;
  const otherLinkedCount = unprotectedAccounts.filter(
    (account) => account.linkedUser && account.linkedUser.id !== user?.id,
  ).length;

  const link = async () => {
    if (!user || !hostId || !accountSid) return;
    setBusy("link");
    setError(null);
    try {
      const result = await post<{ account: UserWindowsAccount }>(`/admin/users/${user.id}/windows-accounts`, {
        hostId,
        sid: accountSid,
      });
      setAccounts((current) => [
        ...current.filter((account) => account.hostId !== result.account.hostId),
        result.account,
      ]);
      setAccountSid("");
      toast({
        title: "حساب ویندوزی متصل شد",
        description:
          "رمز عبور در نخستین ورود بعدی کاربر (یا پس از بازنشانی رمز) با حساب ویندوزی همگام می‌شود؛ تا آن زمان اجرای برنامه‌ها بسته می‌ماند.",
        variant: "success",
      });
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "اتصال حساب ناموفق بود");
    } finally {
      setBusy(null);
    }
  };

  const unlink = async (account: UserWindowsAccount) => {
    if (!user) return;
    if (
      !window.confirm(
        `اتصال حساب «${account.username}» از کاربر ${user.displayName} برداشته شود؟ حساب ویندوزی روی میزبان «${account.hostName}» باقی می‌ماند.`,
      )
    ) {
      return;
    }
    setBusy(`unlink:${account.hostId}`);
    setError(null);
    try {
      await del(`/admin/users/${user.id}/windows-accounts/${account.hostId}`);
      setAccounts((current) => current.filter((item) => item.hostId !== account.hostId));
      toast({ title: "اتصال حساب ویندوزی برداشته شد", variant: "success" });
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "قطع اتصال ناموفق بود");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      open={open && Boolean(user)}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      title="حساب ویندوزی کاربر"
      description={user ? `${user.displayName} · ${user.username}` : undefined}
      className="max-w-2xl"
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy !== null}>
          بستن
        </Button>
      }
    >
      <div className="space-y-4">
        <section aria-labelledby="linked-windows-heading">
          <h3 id="linked-windows-heading" className="text-sm font-semibold">حساب‌های متصل</h3>
          {accounts.length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground" data-testid="user-windows-linked-empty">
              هنوز حساب ویندوزی به این کاربر متصل نیست.
            </p>
          ) : (
            <ul className="mt-2 space-y-2">
              {accounts.map((account) => {
                const state = windowsAccountState(account);
                return (
                  <li
                    key={account.hostId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-border bg-muted/20 p-2.5 text-xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="font-medium" dir="ltr">{account.hostName}: {account.username}</p>
                      <p className="mono break-all text-muted-foreground" dir="ltr">{account.sid}</p>
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant={state.variant}>{state.label}</Badge>
                        {account.lastError ? <span className="mono text-destructive" dir="ltr">{account.lastError}</span> : null}
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void unlink(account)}
                      disabled={busy !== null}
                      data-testid={`user-windows-unlink-${account.hostId}`}
                    >
                      {busy === `unlink:${account.hostId}` ? <Loader2 className="animate-spin" /> : <Unlink />}
                      قطع اتصال
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="border-t border-border pt-4" aria-labelledby="link-windows-heading">
          <h3 id="link-windows-heading" className="text-sm font-semibold">اتصال حساب ویندوزی موجود</h3>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">
            فقط حساب‌های محلی، غیرمحافظت‌شده و دارای SID قابل اتصال‌اند. حساب انتخاب‌شده در صورت نیاز فعال و به گروه
            Remote Desktop Users افزوده می‌شود. رمز عبور ذخیره نمی‌شود؛ در نخستین ورود بعدی کاربر یا پس از بازنشانی رمز،
            با رمز پرتال همگام می‌شود.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="میزبان" htmlFor="link-windows-host">
              <Select
                id="link-windows-host"
                value={hostId}
                onChange={(event) => setHostId(event.target.value)}
                options={hosts.map((host) => ({
                  value: host.id,
                  label: `${host.name}${host.online ? "" : " (آفلاین)"}`,
                }))}
                placeholder={loadingHosts ? "در حال دریافت میزبان‌ها…" : "انتخاب میزبان…"}
                disabled={loadingHosts || hosts.length === 0 || busy !== null}
                data-testid="user-windows-link-host"
              />
            </Field>
            <Field label="حساب ویندوزی" htmlFor="link-windows-account">
              {loadingAccounts ? (
                <Input id="link-windows-account" value="" placeholder="در حال خواندن حساب‌ها…" disabled readOnly />
              ) : (
                <Combobox
                  id="link-windows-account"
                  value={accountSid}
                  onChange={setAccountSid}
                  options={accountOptions}
                  placeholder="انتخاب حساب…"
                  searchPlaceholder="جست‌وجوی نام، SID یا گروه…"
                  emptyLabel="حساب محلی قابل اتصالی یافت نشد"
                  disabled={!hostId || busy !== null || accountOptions.length === 0}
                  clearable
                />
              )}
            </Field>
          </div>
          {loadingAccounts ? <p className="mt-2 text-xs text-muted-foreground">در حال خواندن حساب‌های محلی از میزبان…</p> : null}
          {!loadingHosts && hosts.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">میزبانی ثبت نشده است.</p> : null}
          {hostId && !loadingAccounts && localAccounts && availableAccounts.length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground" data-testid="user-windows-link-empty">
              {unprotectedAccounts.length === 0
                ? "هیچ حساب محلی غیرمحافظت‌شده و دارای SID روی این میزبان وجود ندارد؛ از صفحهٔ «حساب‌های ویندوز» حساب جدید بسازید."
                : otherLinkedCount === 0
                  ? "همهٔ حساب‌های محلی غیرمحافظت‌شدهٔ این میزبان به همین کاربر متصل‌اند؛ حساب آزاد دیگری برای اتصال نیست."
                  : ownLinkedCount === 0
                    ? "همهٔ حساب‌های محلی غیرمحافظت‌شدهٔ این میزبان از قبل به کاربران پورتال متصل‌اند؛ برای جابه‌جایی، اتصال فعلی را از همان کاربر قطع کنید."
                    : "حساب آزادی برای اتصال نیست؛ حساب‌های محلی غیرمحافظت‌شده یا به همین کاربر یا به کاربران دیگر متصل‌اند. برای جابه‌جایی، اتصال فعلی را از همان کاربر قطع کنید."}
            </p>
          ) : null}
          {error ? <p role="alert" className="mt-2 text-xs text-destructive">{error}</p> : null}
          <div className="mt-3 flex justify-end">
            <Button
              onClick={() => void link()}
              disabled={!hostId || !selectedAccountAvailable || busy !== null}
              data-testid="user-windows-link-submit"
            >
              {busy === "link" ? <Loader2 className="animate-spin" /> : <Link2 />}
              اتصال حساب
            </Button>
          </div>
        </section>
      </div>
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
  const [linkUser, setLinkUser] = React.useState<AdminUser | null>(null);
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
      <ListToolbar>
        <SearchField
          value={search}
          onChange={(value) => {
            setSearch(value);
            setPage(1);
          }}
          placeholder="جست‌وجوی نام یا نام کاربری…"
          ariaLabel="جست‌وجوی کاربران"
        />
        <Badge variant="secondary" className="w-fit rounded-full border border-border px-2.5">
          {digits(data?.meta.total ?? 0)} کاربر
        </Badge>
        {(!roles.data || !groups.data) && <span className="text-xs text-muted-foreground">در حال بارگذاری نقش‌ها…</span>}
      </ListToolbar>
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
                      <p className="mono text-xs text-muted-foreground" dir="ltr" title="نام کاربری">{user.username}</p>
                    </td>
                    <td className="px-3 py-2.5" data-testid={`user-windows-${user.username}`}>
                      <WindowsAccountsCell
                        user={user}
                        digits={digits}
                        onManage={can("users.write") ? () => setLinkUser(user) : undefined}
                      />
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
          <ListFooter
            page={data.meta.page}
            pageSize={data.meta.pageSize}
            total={data.meta.total}
            onPageChange={setPage}
            unitLabel="کاربر"
          />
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
      <LinkWindowsAccountDialog
        open={Boolean(linkUser)}
        onOpenChange={(open) => {
          if (!open) setLinkUser(null);
        }}
        user={linkUser}
        onChanged={reload}
      />
      <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="size-3.5 text-brand" />
        ورودهای ناموفق پس از ۵ تلاش، حساب را ۱۵ دقیقه قفل می‌کند. همه‌ی اقدامات مدیریتی ممیزی می‌شوند.
      </div>
    </div>
  );
}

function WindowsAccountsCell({
  user,
  digits,
  onManage,
}: {
  user: AdminUser;
  digits: (value: string | number) => string;
  onManage?: () => void;
}) {
  const accounts = user.windowsAccounts ?? [];
  return (
    <div className="flex flex-col gap-1 text-xs">
      {accounts.length === 0 ? (
        <span className="text-muted-foreground">حساب ویندوزی ثبت نشده است</span>
      ) : (
        <>
          {accounts.map((account) => {
            const state = windowsAccountState(account);
            return (
              <div key={account.hostId} className="flex flex-wrap items-center gap-1">
                <span className="font-medium text-foreground" dir="ltr">
                  {account.hostName}: {account.username}
                </span>
                <Badge variant={state.variant}>{state.label}</Badge>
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
        </>
      )}
      {onManage ? (
        <Button
          variant="ghost"
          size="sm"
          className="w-fit"
          onClick={onManage}
          data-testid={`user-windows-manage-${user.username}`}
        >
          <Link2 />
          {accounts.length === 0 ? "اتصال حساب ویندوزی" : "مدیریت حساب‌ها"}
        </Button>
      ) : null}
    </div>
  );
}
