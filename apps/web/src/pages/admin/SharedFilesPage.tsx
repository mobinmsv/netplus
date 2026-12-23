import * as React from "react";
import { FolderInput, FolderOpen, Loader2, RefreshCw, ShieldAlert, Trash2, UserRound } from "lucide-react";
import { Badge, Button, Card, Combobox, Field, Input, Select, useToast } from "@netplus/ui";
import { del, get, post } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import { ErrorPanel, LoadingPanel, PageHeader } from "../../components/common";
import { HostFolderPickerDialog } from "../../components/HostFolderPickerDialog";

interface HostGrant {
  id: string;
  userId: string;
  userUsername: string;
  userDisplayName: string;
  label: string;
  rootPath: string;
  access: "read" | "write";
  createdAt: string;
}

interface HostOption {
  id: string;
  name: string;
  online: boolean;
}

interface UserOption {
  id: string;
  username: string;
  displayName: string;
}

export function SharedFilesPage() {
  const { can } = useAuth();
  const { toast } = useToast();
  const { locale, digits } = useI18n();
  const canManage = can("files.manage");
  const [grants, setGrants] = React.useState<HostGrant[]>([]);
  const [hosts, setHosts] = React.useState<HostOption[]>([]);
  const [users, setUsers] = React.useState<UserOption[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [form, setForm] = React.useState({
    hostId: "",
    userId: "",
    label: "",
    rootPath: "",
    access: "read" as "read" | "write",
  });
  const [pickerOpen, setPickerOpen] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const grantsResult = await get<{ grants: HostGrant[] }>("/admin/host-folders");
      setGrants(grantsResult.grants);
      const [hostsResult, usersResult] = await Promise.allSettled([
        get<{ hosts: HostOption[] }>("/admin/hosts?pageSize=100"),
        get<{ users: UserOption[] }>("/admin/users?pageSize=200"),
      ]);
      if (hostsResult.status === "fulfilled") {
        setHosts(hostsResult.value.hosts);
        setForm((current) => ({
          ...current,
          hostId:
            current.hostId && hostsResult.value.hosts.some((host) => host.id === current.hostId)
              ? current.hostId
              : hostsResult.value.hosts.find((host) => host.online)?.id ?? hostsResult.value.hosts[0]?.id ?? "",
        }));
      }
      if (usersResult.status === "fulfilled") setUsers(usersResult.value.users);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "دریافت فهرست پوشه‌های اشتراکی ناموفق بود");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage || busy) return;
    setBusy(true);
    setError(null);
    try {
      await post("/admin/host-folders", {
        userId: form.userId,
        label: form.label.trim(),
        rootPath: form.rootPath,
        access: form.access,
      });
      toast({ title: "دسترسی پوشه برای کاربر ثبت شد", variant: "success" });
      setForm((current) => ({ ...current, userId: "", label: "", rootPath: "" }));
      await load();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "ثبت دسترسی ناموفق بود";
      setError(message);
      toast({ title: message, variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (grant: HostGrant) => {
    if (!window.confirm(`دسترسی «${grant.label}» برای ${grant.userUsername} لغو شود؟`)) return;
    setBusy(true);
    setError(null);
    try {
      await del(`/admin/host-folders/${grant.id}`);
      toast({ title: "دسترسی پوشه لغو شد", variant: "success" });
      await load();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "لغو دسترسی ناموفق بود";
      setError(message);
      toast({ title: message, variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const selectedHost = hosts.find((host) => host.id === form.hostId) ?? null;
  const selectedUser = users.find((user) => user.id === form.userId) ?? null;

  return (
    <div className="np-enter space-y-5">
      <PageHeader
        title="فایل‌های اشتراکی"
        description="پوشه‌های میزبان را برای هر کاربر تخصیص دهید؛ بدون تایپ مسیر و بدون وابستگی به برنامه‌ی خاص. کاربران در پرتال و در پنجره‌های انتخاب فایل ویندوز (RAIL) به پوشه‌های مجاز خود دسترسی دارند."
        actions={
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={loading ? "animate-spin" : undefined} /> به‌روزرسانی
          </Button>
        }
      />

      <div className="rounded-surface border border-border bg-brand/5 p-4 text-xs leading-6 text-muted-foreground">
        <p className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden="true" />
          <span>
            دسترسی هر پوشه فقط به همان کاربر تخصیص داده می‌شود و به برنامه‌ها گره نمی‌خورد؛ فایل‌های اشتراکی سازمان (فضای ابری) و پوشه‌های
            میزبان در صفحه‌ی «فایل‌های اشتراکی» پرتال برای همان کاربر نمایش داده می‌شوند.
          </span>
        </p>
      </div>

      {!canManage && (
        <div role="status" className="rounded-surface border border-border bg-muted/40 p-4 text-sm">
          برای تخصیص یا لغو دسترسی به پوشه‌ها مجوز «مدیریت فایل‌ها» (files.manage) لازم است.
        </div>
      )}

      {error && !loading && (
        <div role="alert" className="rounded-surface border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <Card className="p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <FolderInput className="size-4 text-brand" /> تخصیص پوشه به کاربر
        </h2>
        <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(event) => void create(event)}>
          <Field label="میزبان (برای مرور پوشه‌ها)" htmlFor="shared-host">
            <Select
              id="shared-host"
              value={form.hostId}
              onChange={(event) => setForm((current) => ({ ...current, hostId: event.target.value }))}
              options={hosts.map((host) => ({
                value: host.id,
                label: `${host.name}${host.online ? "" : " (آفلاین)"}`,
              }))}
              placeholder={hosts.length === 0 ? "میزبانی در دسترس نیست" : "انتخاب میزبان…"}
              disabled={!canManage || busy || hosts.length === 0}
              data-testid="shared-host"
            />
          </Field>
          <Field label="کاربر دریافت‌کننده" htmlFor="shared-user">
            <Combobox
              id="shared-user"
              value={form.userId}
              onChange={(value) => setForm((current) => ({ ...current, userId: value }))}
              options={users.map((user) => ({
                value: user.id,
                label: `${user.displayName} (@${user.username})`,
                description: user.username,
                keywords: `${user.username} ${user.displayName}`,
              }))}
              placeholder="انتخاب کاربر…"
              searchPlaceholder="جست‌وجوی نام یا نام کاربری…"
              emptyLabel="کاربری یافت نشد"
              disabled={!canManage || busy || users.length === 0}
              clearable
            />
          </Field>
          <Field label="برچسب پوشه" htmlFor="shared-label">
            <Input
              id="shared-label"
              value={form.label}
              maxLength={120}
              placeholder="مثلاً اسناد مالی"
              onChange={(event) => setForm((current) => ({ ...current, label: event.target.value }))}
              disabled={!canManage || busy}
              data-testid="shared-label"
            />
          </Field>
          <Field label="سطح دسترسی" htmlFor="shared-access">
            <Select
              id="shared-access"
              value={form.access}
              onChange={(event) =>
                setForm((current) => ({ ...current, access: event.target.value === "write" ? "write" : "read" }))
              }
              options={[
                { value: "read", label: "فقط خواندن" },
                { value: "write", label: "خواندن و نوشتن" },
              ]}
              disabled={!canManage || busy}
            />
          </Field>
          <div className="sm:col-span-2">
            <Field
              label="پوشه روی میزبان"
              htmlFor="shared-root-path"
              hint="با دکمه‌ی انتخاب پوشه، درخت پوشه‌های میزبان را مرور کنید؛ نیازی به تایپ مسیر نیست."
            >
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="shared-root-path"
                  dir="ltr"
                  readOnly
                  value={form.rootPath}
                  placeholder="پوشه‌ای انتخاب نشده است"
                  className="min-w-52 flex-1"
                  data-testid="shared-root-path"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPickerOpen(true)}
                  disabled={!canManage || busy || !form.hostId}
                  data-testid="shared-pick-folder"
                >
                  <FolderOpen className="size-4" /> انتخاب پوشه از میزبان
                </Button>
              </div>
            </Field>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
            <p className="min-h-5 text-xs text-muted-foreground">
              {selectedUser
                ? `کاربر انتخاب‌شده: ${selectedUser.displayName} (@${selectedUser.username})`
                : "کاربر را از فهرست انتخاب کنید."}
            </p>
            <Button
              type="submit"
              disabled={!canManage || busy || !form.userId || !form.label.trim() || !form.rootPath}
              data-testid="shared-grant-submit"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <FolderInput className="size-4" />}
              ثبت دسترسی
            </Button>
          </div>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <UserRound className="size-4 text-brand" /> دسترسی‌های فعال
          </h2>
          <Badge variant="secondary" className="rounded-full border border-border px-2.5">
            {digits(grants.length)} مورد
          </Badge>
        </div>
        {loading ? (
          <div className="p-4">
            <LoadingPanel />
          </div>
        ) : error && grants.length === 0 ? (
          <div className="p-4">
            <ErrorPanel error={new Error(error)} onRetry={() => void load()} />
          </div>
        ) : grants.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            <FolderOpen className="mx-auto mb-2 size-8 opacity-60" />
            هنوز پوشه‌ای به کاربری تخصیص داده نشده است. از فرم بالا اولین دسترسی را ایجاد کنید.
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {grants.map((grant) => (
              <li key={grant.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <FolderOpen className="size-4 text-brand" aria-hidden="true" />
                    <span>{grant.label}</span>
                    <Badge variant={grant.access === "write" ? "brand" : "outline"}>
                      {grant.access === "write" ? "خواندن و نوشتن" : "فقط خواندن"}
                    </Badge>
                  </p>
                  <p className="mono break-all text-xs text-muted-foreground" dir="ltr">{grant.rootPath}</p>
                  <p className="text-xs text-muted-foreground">
                    کاربر: <span className="font-medium text-foreground">{grant.userDisplayName}</span>{" "}
                    <span dir="ltr">@{grant.userUsername}</span> · {formatDate(grant.createdAt, locale)}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void revoke(grant)}
                  disabled={!canManage || busy}
                  aria-label={`لغو دسترسی ${grant.label} برای ${grant.userUsername}`}
                >
                  <Trash2 className="size-4 text-destructive" /> لغو دسترسی
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <HostFolderPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        hosts={hosts}
        defaultHostId={form.hostId}
        onSelect={({ hostId, path }) => {
          setForm((current) => ({
            ...current,
            hostId,
            rootPath: path,
            label: current.label || path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "",
          }));
          toast({ title: "پوشه انتخاب شد", description: path, variant: "success" });
        }}
      />
    </div>
  );
}
