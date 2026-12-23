import * as React from "react";
import { FolderOpen, Loader2, ShieldAlert, Trash2 } from "lucide-react";
import { Badge, Button, Field, Input, Select, useToast } from "@netplus/ui";
import { del, get, post } from "../lib/api";
import { useAuth } from "../lib/auth";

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

export function HostFoldersPanel(): React.ReactElement {
  const { can } = useAuth();
  const { toast } = useToast();
  const [grants, setGrants] = React.useState<HostGrant[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [label, setLabel] = React.useState("");
  const [rootPath, setRootPath] = React.useState("");
  const [userId, setUserId] = React.useState("");
  const [access, setAccess] = React.useState<"read" | "write">("read");
  const canManage = can("files.manage");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const result = await get<{ grants: HostGrant[] }>("/admin/host-folders");
      setGrants(result.grants);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "خواندن grantها ناموفق بود");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => { void load(); }, [load]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await post("/admin/host-folders", { userId, label, rootPath, access });
      setLabel("");
      setRootPath("");
      setUserId("");
      toast({ title: "دسترسی فولدر میزبان ثبت شد", variant: "success" });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "ثبت grant ناموفق بود");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (grant: HostGrant) => {
    if (!window.confirm(`دسترسی «${grant.label}» برای ${grant.userUsername} لغو شود؟`)) return;
    setBusy(true);
    try {
      await del(`/admin/host-folders/${grant.id}`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "لغو ناموفق بود");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-4 overflow-hidden rounded-surface border-line border-border bg-card" aria-labelledby="host-folders-heading">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card/50 px-4 py-3">
        <h2 id="host-folders-heading" className="flex items-center gap-2 text-sm font-semibold">
          <FolderOpen className="size-4 text-brand" /> فولدرهای میزبان (کنترل‌پلین)
          <Badge variant="outline">{grants.length}</Badge>
        </h2>
        <span className="text-xs text-muted-foreground">فقط مسیر canonical روی همین میزبان؛ symlink/junction مسدود است.</span>
      </div>
      {error && <p role="alert" className="border-b border-border p-3 text-xs text-destructive">{error}</p>}
      <div className="grid gap-3 p-4 lg:grid-cols-[1fr_1.4fr_1fr_auto_auto] lg:items-end">
        <Field label="برچسب" htmlFor="host-folder-label"><Input id="host-folder-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Documents" /></Field>
        <Field label="مسیر مطلق ویندوز" htmlFor="host-folder-root"><Input id="host-folder-root" dir="ltr" value={rootPath} onChange={(e) => setRootPath(e.target.value)} placeholder="D:\Shared\Docs" /></Field>
        <Field label="UUID کاربر" htmlFor="host-folder-user"><Input id="host-folder-user" dir="ltr" value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="user uuid" /></Field>
        <Field label="دسترسی" htmlFor="host-folder-access"><Select id="host-folder-access" value={access} onChange={(e) => setAccess(e.target.value as "read" | "write")} options={[{ value: "read", label: "خواندن" }, { value: "write", label: "خواندن/نوشتن" }]} /></Field>
        <Button onClick={() => void create()} disabled={!canManage || busy || !label.trim() || !rootPath.trim() || !userId.trim()}>
          {busy ? <Loader2 className="animate-spin" /> : <FolderOpen />} ثبت
        </Button>
      </div>
      {!canManage && <p className="px-4 pb-3 text-xs text-muted-foreground"><ShieldAlert className="inline size-3.5" /> برای تغییر به مجوز files.manage نیاز است.</p>}
      {loading ? <p className="p-4 text-xs text-muted-foreground">در حال خواندن…</p> : grants.length === 0 ? <p className="p-4 text-xs text-muted-foreground">هنوز فولدر میزبانی grant نشده است.</p> : (
        <ul className="divide-y divide-border border-t border-border">
          {grants.map((grant) => (
            <li key={grant.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
              <div>
                <p className="font-medium">{grant.label} · @{grant.userUsername}</p>
                <p className="mono mt-0.5 text-xs text-muted-foreground" dir="ltr">{grant.rootPath} · {grant.access}</p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => void revoke(grant)} disabled={!canManage || busy}><Trash2 className="size-4 text-destructive" /> لغو</Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
