import * as React from "react";
import { KeyRound, Loader2, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { Badge, Button, Checkbox, Dialog, Field, Input, Textarea, useToast } from "@netplus/ui";
import { del, patch, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { ErrorPanel, LoadingPanel, PageHeader, SearchField } from "../../components/common";

interface Role {
  id: string;
  key: string;
  name: string;
  description: string;
  permissions: string[];
  is_system: boolean;
  user_count: number;
}

const PERMISSION_LABELS: Record<string, string> = {
  "applications.read": "مشاهده برنامه‌ها",
  "applications.write": "ایجاد/ویرایش برنامه‌ها",
  "assignments.read": "مشاهده تخصیص‌ها",
  "assignments.write": "تغییر تخصیص‌ها",
  "users.read": "مشاهده کاربران",
  "users.write": "مدیریت کاربران",
  "groups.write": "مدیریت گروه‌ها",
  "roles.write": "مدیریت نقش‌ها",
  "sessions.read": "مشاهده نشست‌ها",
  "sessions.manage": "مدیریت/پایان نشست‌ها",
  "hosts.read": "مشاهده میزبان‌ها",
  "hosts.enroll": "مدیریت/ثبت میزبان‌ها",
  "files.read": "مشاهده فایل‌ها",
  "files.manage": "مدیریت فایل‌ها",
  "audit.read": "مشاهده رویدادها",
  "security.read": "مشاهده امنیت",
  "security.write": "تغییر سیاست امنیتی",
  "settings.read": "مشاهده تنظیمات",
  "settings.write": "تغییر تنظیمات",
  "reports.read": "مشاهده گزارش‌ها",
  "backups.read": "خروجی پشتیبان",
  "backups.write": "مدیریت پشتیبان",
};

export function RolesPage() {
  const { t, digits } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const roles = useApi<{ roles: Role[] }>("/admin/roles");
  const permissions = useApi<{ permissions: string[] }>("/admin/permissions");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Role | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Role | null>(null);
  const [key, setKey] = React.useState("");
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [selected, setSelected] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [permissionSearch, setPermissionSearch] = React.useState("");

  const openCreate = () => {
    setEditing(null);
    setKey("");
    setName("");
    setDescription("");
    setSelected([]);
    setPermissionSearch("");
    setCreateOpen(true);
  };

  const openEdit = (role: Role) => {
    setEditing(role);
    setKey(role.key);
    setName(role.name);
    setDescription(role.description);
    setSelected(role.permissions);
    setPermissionSearch("");
    setCreateOpen(true);
  };

  const save = async () => {
    setBusy(true);
    try {
      if (editing) {
        await patch(`/admin/roles/${editing.id}`, { name, description, permissions: selected });
        toast({ title: "نقش به‌روزرسانی شد", variant: "success" });
      } else {
        await post("/admin/roles", { key, name, description, permissions: selected });
        toast({ title: "نقش ایجاد شد", variant: "success" });
      }
      setCreateOpen(false);
      roles.reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ذخیره‌ی نقش ناموفق بود", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await del(`/admin/roles/${deleteTarget.id}`);
      toast({ title: "نقش حذف شد", variant: "success" });
      setDeleteTarget(null);
      roles.reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "حذف نقش ناموفق بود", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="np-enter">
      <PageHeader
        title="نقش‌ها و مجوزها"
        description="نقش‌های سیستمی قابل ویرایش نیستند؛ نقش سفارشی بسازید و فقط مجوزهای لازم را بدهید. تغییر نقش در درخواست بعدی کاربر اعمال می‌شود."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => { roles.reload(); permissions.reload(); }}>
              <RefreshCw /> به‌روزرسانی
            </Button>
            {can("roles.write") && (
              <Button size="sm" onClick={openCreate}>
                <Plus /> نقش جدید
              </Button>
            )}
          </>
        }
      />
      {roles.loading ? (
        <LoadingPanel />
      ) : roles.error ? (
        <ErrorPanel error={roles.error} onRetry={roles.reload} />
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {roles.data?.roles.map((role) => (
            <div key={role.id} className="rounded-surface border-line border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <span className="grid size-9 place-items-center rounded-control bg-secondary text-primary"><KeyRound className="size-4" /></span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-semibold">{role.name}</h2>
                      <Badge variant={role.is_system ? "secondary" : "brand"}>{role.is_system ? "سیستمی" : "سفارشی"}</Badge>
                    </div>
                    <p className="mono text-xs text-muted-foreground" dir="ltr">{role.key}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{role.description || "بدون توضیح"}</p>
                  </div>
                </div>
                <Badge variant="outline">{digits(role.user_count)} کاربر</Badge>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {role.permissions.length === 0 ? (
                  <Badge variant="outline">بدون مجوز مدیریتی</Badge>
                ) : (
                  role.permissions.map((permission) => (
                    <Badge key={permission} variant="secondary" title={permission}>
                      {PERMISSION_LABELS[permission] ?? permission}
                    </Badge>
                  ))
                )}
              </div>
              {!role.is_system && can("roles.write") && (
                <div className="mt-3 flex gap-1.5">
                  <Button variant="outline" size="sm" onClick={() => openEdit(role)}>ویرایش</Button>
                  <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(role)} aria-label="حذف نقش">
                    <Trash2 className="size-4 text-destructive" />
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title={editing ? "ویرایش نقش" : "نقش جدید"}
        description="مجوزها فقط از فهرست مجاز انتخاب می‌شوند. نقش‌های سیستمی محافظت‌شده‌اند."
        className="max-w-3xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>انصراف</Button>
            <Button onClick={() => void save()} disabled={busy || !name.trim() || (!editing && !/^[a-z][a-z0-9_]{2,40}$/.test(key))}>
              {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} ذخیره
            </Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="کلید لاتین" htmlFor="role-key" hint="برای نقش جدید؛ مثال: app_operator">
            <Input id="role-key" dir="ltr" value={key} onChange={(e) => setKey(e.target.value)} disabled={Boolean(editing)} placeholder="role_key" />
          </Field>
          <Field label="نام نمایشی" htmlFor="role-name">
            <Input id="role-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="توضیح" htmlFor="role-description">
              <Textarea id="role-description" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
          </div>
        </div>
        <div className="mt-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">مجوزها ({selected.length} انتخاب‌شده)</p>
            <SearchField
              value={permissionSearch}
              onChange={setPermissionSearch}
              placeholder="جست‌وجوی مجوز…"
              ariaLabel="جست‌وجوی مجوزها"
              className="sm:max-w-56"
            />
          </div>
          <div className="scrollbar-thin grid max-h-72 gap-2 overflow-y-auto rounded-control border-line border-border p-3 sm:grid-cols-2">
            {(permissions.data?.permissions ?? [])
              .filter((permission) => {
                const needle = permissionSearch.trim().toLowerCase();
                return !needle || `${PERMISSION_LABELS[permission] ?? ""} ${permission}`.toLowerCase().includes(needle);
              })
              .map((permission) => (
                <Checkbox
                  key={permission}
                  label={PERMISSION_LABELS[permission] ?? permission}
                  description={<span className="mono text-xs" dir="ltr">{permission}</span>}
                  checked={selected.includes(permission)}
                  onCheckedChange={(checked) => setSelected((current) => checked ? [...new Set([...current, permission])] : current.filter((item) => item !== permission))}
                />
              ))}
          </div>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="حذف نقش"
        role="alertdialog"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>انصراف</Button>
            <Button variant="destructive" onClick={() => void remove()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : null} حذف
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">نقش «{deleteTarget?.name}» حذف شود؟ اگر به کاربری تخصیص دارد، API حذف را رد می‌کند.</p>
      </Dialog>
    </div>
  );
}
