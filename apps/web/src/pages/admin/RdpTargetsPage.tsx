import * as React from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, Monitor, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  Dialog,
  Field,
  Input,
  Select,
  Switch,
  useToast,
} from "@netplus/ui";
import { del, get, patch, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader } from "../../components/common";

interface RdpCapabilities {
  tunnelScaffold: boolean;
  realGuacdAcceptance: boolean;
  browserClient: boolean;
  rdpRendering: boolean;
  remoteApp?: boolean;
  productAvailable: boolean;
}

interface RdpTarget {
  id: string;
  name: string;
  hostId: string;
  applicationId: string | null;
  rdpHost: string;
  rdpPort: number;
  domain: string;
  username: string;
  security: "nla" | "tls" | "negotiate" | "rdp";
  certificateMode: "pinned" | "tofu";
  certificateFingerprints: string[];
  executionMode: "desktop" | "remoteapp";
  remoteAppProgram: string;
  remoteAppArguments: string;
  remoteAppWorkingDirectory: string;
  width: number;
  height: number;
  dpi: number;
  enabled: boolean;
}

interface HostRow {
  id: string;
  name: string;
  status: string;
}

interface ApplicationRow {
  id: string;
  name: string;
}

const EMPTY: Omit<RdpTarget, "id"> = {
  name: "RDP Test",
  hostId: "",
  applicationId: null,
  rdpHost: "151.233.49.87",
  rdpPort: 5374,
  domain: "",
  username: "",
  security: "nla",
  certificateMode: "tofu",
  certificateFingerprints: [],
  executionMode: "desktop",
  remoteAppProgram: "",
  remoteAppArguments: "",
  remoteAppWorkingDirectory: "",
  width: 1280,
  height: 800,
  dpi: 96,
  enabled: true,
};

export function RdpTargetsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const targets = useApi<{ targets: RdpTarget[]; capabilities: RdpCapabilities }>("/admin/rdp/targets");
  const hosts = useApi<{ hosts: HostRow[] }>("/admin/hosts?pageSize=100");
  const applications = useApi<{ applications: ApplicationRow[] }>("/admin/applications?pageSize=100");
  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<RdpTarget | null>(null);
  const [form, setForm] = React.useState<Omit<RdpTarget, "id">>(EMPTY);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<RdpTarget | null>(null);

  const canWrite = can("applications.write");
  const capabilities = targets.data?.capabilities;

  const beginCreate = (preset?: Partial<Omit<RdpTarget, "id">>) => {
    const firstHost = hosts.data?.hosts[0]?.id ?? "";
    setEditing(null);
    setForm({ ...EMPTY, hostId: firstHost, ...preset });
    setError(null);
    setOpen(true);
  };

  const beginEdit = (target: RdpTarget) => {
    setEditing(target);
    setForm({ ...target });
    setError(null);
    setOpen(true);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const body = {
      ...form,
      applicationId: form.applicationId || null,
      certificateFingerprints: form.certificateFingerprints.filter(Boolean),
    };
    try {
      if (editing) await patch(`/admin/rdp/targets/${editing.id}`, body);
      else await post("/admin/rdp/targets", body);
      setOpen(false);
      await targets.reload();
      toast({ title: editing ? "هدف RDP به‌روزرسانی شد" : "هدف RDP ساخته شد", variant: "success" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "ذخیرهٔ هدف RDP ناموفق بود");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await del(`/admin/rdp/targets/${deleteTarget.id}`);
      setDeleteTarget(null);
      await targets.reload();
      toast({ title: "هدف RDP حذف شد", variant: "default" });
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : "حذف ناموفق بود", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="np-enter mx-auto max-w-6xl">
      <PageHeader
        title="اهداف RDP"
        description="پیکربندی هدف‌های RDP سمت سرور؛ رمز عبور هرگز در این صفحه یا مدل هدف ذخیره نمی‌شود."
        actions={
          canWrite ? (
            <Button onClick={() => beginCreate()}>
              <Plus className="size-4" /> هدف RDP تازه
            </Button>
          ) : null
        }
      />

      <Card className="mb-4 border-warning/40 bg-warning/5 p-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" />
          <div className="space-y-2 text-sm">
            <p className="font-semibold">پیکربندی اهداف RDP</p>
            <p className="text-muted-foreground">
              اتصال دسکتاپ با IronRDP روی میزبان ویندوز آزمایشگاهی تأیید شده است. حالت RemoteApp/RAIL
              فقط روی میزبانی کار می‌کند که RemoteApp را ارائه می‌دهد (RDS Session Host یا ویندوز با
              سیاست RemoteApp فعال)؛ در غیر این صورت میزبان اتصال را رد می‌کند. رمز عبور در مدل هدف
              ذخیره نمی‌شود و هنگام اتصال در مرورگر وارد می‌شود.
            </p>
            {capabilities && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Badge variant={capabilities.productAvailable ? "success" : "warning"}>
                  productAvailable: {String(capabilities.productAvailable)}
                </Badge>
                <Badge variant="secondary">browserClient: {String(capabilities.browserClient)}</Badge>
                <Badge variant="secondary">guacd: {String(capabilities.realGuacdAcceptance)}</Badge>
                <Badge variant="secondary">rendering: {String(capabilities.rdpRendering)}</Badge>
                <Badge variant="secondary">remoteApp: {String(capabilities.remoteApp ?? false)}</Badge>
              </div>
            )}
          </div>
        </div>
      </Card>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          هدف تست پیشنهادی: <span className="font-medium">151.233.49.87:5374</span> — نام کاربری و
          اعتبارنامه را باید تأمین‌کنندهٔ سمت سرور تعیین کند.
        </p>
        <div className="flex gap-2">
          {canWrite && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => beginCreate({ name: "RDP Test 151.233.49.87", rdpHost: "151.233.49.87", rdpPort: 5374 })}
            >
              پیش‌تنظیم هدف تست
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => void targets.reload()}>
            <RefreshCw className="size-4" /> تازه‌سازی
          </Button>
        </div>
      </div>

      {targets.loading ? (
        <LoadingPanel />
      ) : targets.error ? (
        <ErrorPanel error={targets.error} onRetry={() => void targets.reload()} />
      ) : !targets.data?.targets.length ? (
        <EmptyPanel title="هنوز هدف RDP ثبت نشده" description="برای آزمایش، هدف تست را با دکمهٔ بالا بسازید." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-secondary/40 text-start">
              <tr>
                <th className="p-3 text-start">نام</th>
                <th className="p-3 text-start">میزبان/برنامه</th>
                <th className="p-3 text-start">RDP</th>
                <th className="p-3 text-start">کاربر</th>
                <th className="p-3 text-start">امنیت/گواهی</th>
                <th className="p-3 text-start">وضعیت</th>
                <th className="p-3 text-end">عملیات</th>
              </tr>
            </thead>
            <tbody>
              {targets.data.targets.map((target) => {
                const host = hosts.data?.hosts.find((item) => item.id === target.hostId);
                const app = applications.data?.applications.find((item) => item.id === target.applicationId);
                return (
                  <tr key={target.id} className="border-b border-line/60 last:border-0">
                    <td className="p-3 font-medium">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{target.name}</span>
                        <Badge variant={target.executionMode === "remoteapp" ? "default" : "secondary"}>
                          {target.executionMode === "remoteapp" ? "RemoteApp" : "دسکتاپ"}
                        </Badge>
                      </div>
                    </td>
                    <td className="p-3 text-muted-foreground">
                      {host?.name ?? target.hostId.slice(0, 8)} / {app?.name ?? "—"}
                    </td>
                    <td className="mono p-3">{target.rdpHost}:{target.rdpPort}</td>
                    <td className="p-3">{target.username}{target.domain ? `@${target.domain}` : ""}</td>
                    <td className="p-3">{target.security} / {target.certificateMode}</td>
                    <td className="p-3">
                      <Badge variant={target.enabled ? "success" : "secondary"}>{target.enabled ? "فعال" : "غیرفعال"}</Badge>
                    </td>
                    <td className="p-3">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => navigate(`/rdp/${target.id}`)}
                          disabled={!target.enabled}
                          aria-label={`اتصال آزمایشی به ${target.name}`}
                        >
                          <Monitor className="size-4" /> اتصال
                        </Button>
                        {canWrite && (
                          <>
                            <Button variant="ghost" size="icon" onClick={() => beginEdit(target)} aria-label={`ویرایش ${target.name}`}>
                              <Pencil className="size-4" />
                            </Button>
                            <Button variant="ghost" size="icon" onClick={() => setDeleteTarget(target)} aria-label={`حذف ${target.name}`}>
                              <Trash2 className="size-4" />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={editing ? "ویرایش هدف RDP" : "هدف RDP تازه"}
        description="اطلاعات اتصال سمت سرور. رمز عبور در این فرم وجود ندارد و باید از تأمین‌کنندهٔ امن اعتبارنامه بیاید."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setOpen(false)} disabled={busy}>انصراف</Button>
            <Button
              type="submit"
              form="rdp-target-form"
              disabled={
                busy ||
                !form.hostId ||
                !form.username ||
                !form.rdpHost ||
                (form.executionMode === "remoteapp" && !form.remoteAppProgram.trim())
              }
            >
              {busy ? "در حال ذخیره…" : "ذخیره"}
            </Button>
          </div>
        }
      >
        <form id="rdp-target-form" className="space-y-3" onSubmit={(event) => void save(event)}>
          <Field label="نام">
            <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="میزبان NetPlus">
              <Select
                value={form.hostId}
                onChange={(event) => setForm({ ...form, hostId: event.target.value })}
                options={(hosts.data?.hosts ?? []).map((host) => ({ value: host.id, label: `${host.name} (${host.status})` }))}
              />
            </Field>
            <Field label="برنامه (اختیاری)">
              <Select
                value={form.applicationId ?? ""}
                onChange={(event) => setForm({ ...form, applicationId: event.target.value || null })}
                options={[{ value: "", label: "بدون برنامه" }, ...(applications.data?.applications ?? []).map((app) => ({ value: app.id, label: app.name }))]}
              />
            </Field>
            <Field label="آدرس RDP">
              <Input value={form.rdpHost} onChange={(event) => setForm({ ...form, rdpHost: event.target.value })} required />
            </Field>
            <Field label="پورت">
              <Input type="number" min={1} max={65535} value={form.rdpPort} onChange={(event) => setForm({ ...form, rdpPort: Number(event.target.value) })} required />
            </Field>
            <Field label="نام کاربری">
              <Input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} required />
            </Field>
            <Field label="دامنه">
              <Input value={form.domain} onChange={(event) => setForm({ ...form, domain: event.target.value })} />
            </Field>
            <Field label="امنیت">
              <Select
                value={form.security}
                onChange={(event) => setForm({ ...form, security: event.target.value as RdpTarget["security"] })}
                options={[
                  { value: "nla", label: "NLA" },
                  { value: "tls", label: "TLS" },
                  { value: "negotiate", label: "Negotiate" },
                  { value: "rdp", label: "RDP (legacy)" },
                ]}
              />
            </Field>
            <Field label="حالت اجرا">
              <Select
                value={form.executionMode}
                onChange={(event) => setForm({ ...form, executionMode: event.target.value as RdpTarget["executionMode"] })}
                options={[
                  { value: "desktop", label: "دسکتاپ کامل (IronRDP)" },
                  { value: "remoteapp", label: "RemoteApp / RAIL (برنامهٔ ایزوله)" },
                ]}
              />
            </Field>
            <Field label="حالت گواهی">
              <Select
                value={form.certificateMode}
                onChange={(event) => setForm({ ...form, certificateMode: event.target.value as RdpTarget["certificateMode"] })}
                options={[
                  { value: "tofu", label: "TOFU (آزمایشی)" },
                  { value: "pinned", label: "Pinned (SHA-256)" },
                ]}
              />
            </Field>
            <Field label="عرض">
              <Input type="number" min={640} max={7680} value={form.width} onChange={(event) => setForm({ ...form, width: Number(event.target.value) })} />
            </Field>
            <Field label="ارتفاع">
              <Input type="number" min={480} max={4320} value={form.height} onChange={(event) => setForm({ ...form, height: Number(event.target.value) })} />
            </Field>
            <Field label="DPI">
              <Input type="number" min={72} max={240} value={form.dpi} onChange={(event) => setForm({ ...form, dpi: Number(event.target.value) })} />
            </Field>
          </div>
          {form.executionMode === "remoteapp" && (
            <div className="space-y-3 rounded-control border border-line p-3">
              <p className="text-xs leading-6 text-muted-foreground">
                برنامه باید روی میزبانی اجرا شود که RemoteApp/RAIL (RDS Session Host یا سرویس پشتیبان
                سازگار) را ارائه می‌دهد. پوستهٔ برنامه و نشانگر توسط خود سرور RDP رسم می‌شود.
              </p>
              <Field label="برنامهٔ RemoteApp (مسیر کامل یا ||نام‌مستعار)">
                <Input
                  dir="ltr"
                  value={form.remoteAppProgram}
                  onChange={(event) => setForm({ ...form, remoteAppProgram: event.target.value })}
                  placeholder="C:\\Windows\\System32\\notepad.exe یا ||notepad"
                  required
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="آرگومان‌ها (اختیاری)">
                  <Input
                    dir="ltr"
                    value={form.remoteAppArguments}
                    onChange={(event) => setForm({ ...form, remoteAppArguments: event.target.value })}
                  />
                </Field>
                <Field label="پوشهٔ کاری (اختیاری)">
                  <Input
                    dir="ltr"
                    value={form.remoteAppWorkingDirectory}
                    onChange={(event) => setForm({ ...form, remoteAppWorkingDirectory: event.target.value })}
                  />
                </Field>
              </div>
            </div>
          )}
          {form.certificateMode === "pinned" && (
            <Field label="اثر انگشت گواهی (SHA-256، با کاما جدا کنید)">
              <Input
                value={form.certificateFingerprints.join(", ")}
                onChange={(event) => setForm({ ...form, certificateFingerprints: event.target.value.split(",").map((value) => value.trim()).filter(Boolean) })}
                placeholder="AA:BB:…"
              />
            </Field>
          )}
          <label className="flex items-center justify-between rounded-control border border-line p-3 text-sm">
            <span>هدف فعال باشد</span>
            <Switch checked={form.enabled} onCheckedChange={(checked) => setForm({ ...form, enabled: checked })} aria-label="هدف فعال باشد" />
          </label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(next) => { if (!next) setDeleteTarget(null); }}
        title="حذف هدف RDP"
        description={`«${deleteTarget?.name ?? ""}» حذف شود؟ این عملیات قابل بازگشت نیست.`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleteTarget(null)} disabled={busy}>انصراف</Button>
            <Button variant="destructive" onClick={() => void remove()} disabled={busy}>حذف</Button>
          </div>
        }
      />
    </div>
  );
}
