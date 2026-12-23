import * as React from "react";
import { Loader2, Plus, RefreshCw, Trash2, UsersRound } from "lucide-react";
import { Badge, Button, Checkbox, Dialog, Field, Input, useToast } from "@netplus/ui";
import { del, get, post, put } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import { EmptyPanel, ErrorPanel, ListToolbar, LoadingPanel, PageHeader, SearchField } from "../../components/common";

interface GroupRow {
  id: string;
  name: string;
  description: string;
  member_count: number;
  application_count: number;
  created_at: string;
}

interface UserOption {
  id: string;
  displayName: string;
  username: string;
}

export function GroupsPage() {
  const { t, locale, digits } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const { data, loading, error, reload } = useApi<{ groups: GroupRow[] }>("/admin/groups");
  const users = useApi<{ users: UserOption[] }>("/admin/users?page=1&pageSize=200");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [membersGroup, setMembersGroup] = React.useState<GroupRow | null>(null);
  const [memberIds, setMemberIds] = React.useState<string[]>([]);
  const [membersBusy, setMembersBusy] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<GroupRow | null>(null);
  const [groupSearch, setGroupSearch] = React.useState("");
  const [memberSearch, setMemberSearch] = React.useState("");

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await post("/admin/groups", { name, description });
      toast({ title: "گروه ایجاد شد", variant: "success" });
      setCreateOpen(false);
      setName("");
      setDescription("");
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ایجاد گروه ناموفق بود", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const openMembers = async (group: GroupRow) => {
    setMembersGroup(group);
    setMemberSearch("");
    setMembersBusy(true);
    try {
      const result = await get<{ members: UserOption[] }>(`/admin/groups/${group.id}`);
      setMemberIds(result.members.map((member) => member.id));
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "بارگذاری اعضا ناموفق بود", variant: "error" });
      setMembersGroup(null);
    } finally {
      setMembersBusy(false);
    }
  };

  const saveMembers = async () => {
    if (!membersGroup) return;
    setMembersBusy(true);
    try {
      await put(`/admin/groups/${membersGroup.id}/members`, { userIds: memberIds });
      toast({ title: "اعضای گروه به‌روزرسانی شدند", variant: "success" });
      setMembersGroup(null);
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ذخیره‌ی اعضا ناموفق بود", variant: "error" });
    } finally {
      setMembersBusy(false);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await del(`/admin/groups/${deleteTarget.id}`);
      toast({ title: "گروه حذف شد", variant: "success" });
      setDeleteTarget(null);
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "حذف گروه ناموفق بود", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const groupNeedle = groupSearch.trim().toLowerCase();
  const visibleGroups = (data?.groups ?? []).filter(
    (group) => !groupNeedle || group.name.toLowerCase().includes(groupNeedle) || group.description.toLowerCase().includes(groupNeedle),
  );
  const memberNeedle = memberSearch.trim().toLowerCase();
  const visibleUsers = (users.data?.users ?? []).filter(
    (user) => !memberNeedle || user.displayName.toLowerCase().includes(memberNeedle) || user.username.toLowerCase().includes(memberNeedle),
  );

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.groups")}
        description="گروه‌ها مبنای تخصیص برنامه هستند. حذف عضو یا گروه، نشست‌های فعلی متأثر را پایان می‌دهد."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={reload}>
              <RefreshCw /> به‌روزرسانی
            </Button>
            {can("groups.write") && (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus /> {t("admin.newGroup")}
              </Button>
            )}
          </>
        }
      />
      {!loading && !error && (data?.groups.length ?? 0) > 0 && (
        <ListToolbar>
          <SearchField
            value={groupSearch}
            onChange={setGroupSearch}
            placeholder="جست‌وجوی نام یا توضیح گروه…"
            ariaLabel="جست‌وجوی گروه‌ها"
          />
          <Badge variant="secondary" className="w-fit rounded-full border border-border px-2.5">
            {digits(visibleGroups.length)} گروه
          </Badge>
        </ListToolbar>
      )}
      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : !data?.groups.length ? (
        <EmptyPanel title="گروهی وجود ندارد" description="با ساخت گروه، تخصیص برنامه به چند کاربر را ساده‌تر کنید." />
      ) : visibleGroups.length === 0 ? (
        <EmptyPanel
          title="گروهی با این جست‌وجو یافت نشد"
          description="عبارت دیگری را امتحان کنید."
          action={
            <Button variant="outline" size="sm" onClick={() => setGroupSearch("")}>
              پاک‌کردن جست‌وجو
            </Button>
          }
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleGroups.map((group) => (
            <div key={group.id} className="rounded-surface border-line border-border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <span className="grid size-9 place-items-center rounded-control bg-secondary text-primary">
                    <UsersRound className="size-4" />
                  </span>
                  <div>
                    <h2 className="font-semibold">{group.name}</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">{group.description || "بدون توضیح"}</p>
                  </div>
                </div>
                <Badge variant="secondary">{digits(group.member_count)} عضو</Badge>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <Badge variant="outline">{digits(group.application_count)} برنامه</Badge>
                <span>ساخته‌شده {formatDate(group.created_at, locale)}</span>
              </div>
              <div className="mt-3 flex gap-1.5">
                <Button variant="outline" size="sm" onClick={() => void openMembers(group)}>اعضا</Button>
                {can("groups.write") && (
                  <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(group)} aria-label="حذف گروه">
                    <Trash2 className="size-4 text-destructive" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title={t("admin.newGroup")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>انصراف</Button>
            <Button type="submit" form="group-form" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : null} ایجاد
            </Button>
          </>
        }
      >
        <form id="group-form" onSubmit={create} className="space-y-3">
          <Field label="نام گروه" htmlFor="group-name">
            <Input id="group-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field label="توضیح" htmlFor="group-description">
            <Input id="group-description" value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(membersGroup)}
        onOpenChange={(open) => !open && setMembersGroup(null)}
        title={`اعضای ${membersGroup?.name ?? ""}`}
        description="تغییر عضویت، دسترسی مؤثر کاربران را بازمحاسبه و نشست‌های آنان را تقویت می‌کند."
        footer={
          <>
            <Button variant="ghost" onClick={() => setMembersGroup(null)}>انصراف</Button>
            <Button onClick={() => void saveMembers()} disabled={membersBusy}>
              {membersBusy ? <Loader2 className="animate-spin" /> : null} ذخیره
            </Button>
          </>
        }
      >
        {membersBusy ? (
          <LoadingPanel />
        ) : (
          <div className="space-y-3">
            <SearchField
              value={memberSearch}
              onChange={setMemberSearch}
              placeholder="جست‌وجوی نام یا نام کاربری…"
              ariaLabel="جست‌وجوی کاربران برای عضویت در گروه"
            />
            {visibleUsers.length === 0 ? (
              <EmptyPanel title="کاربری یافت نشد" description="عبارت دیگری را امتحان کنید." />
            ) : (
              <div className="scrollbar-thin grid max-h-72 gap-2 overflow-y-auto">
                {visibleUsers.map((user) => (
                  <Checkbox
                    key={user.id}
                    label={user.displayName}
                    description={`@${user.username}`}
                    checked={memberIds.includes(user.id)}
                    onCheckedChange={(checked) =>
                      setMemberIds((current) => (checked ? [...new Set([...current, user.id])] : current.filter((id) => id !== user.id)))
                    }
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="حذف گروه"
        description="تخصیص‌های این گروه حذف و نشست‌های اعضای آن پایان می‌یابد."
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
        <p className="text-sm text-muted-foreground">گروه «{deleteTarget?.name}» برای همیشه حذف می‌شود. این عمل قابل بازگشت نیست.</p>
      </Dialog>
    </div>
  );
}
