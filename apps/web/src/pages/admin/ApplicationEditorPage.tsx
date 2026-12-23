import * as React from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AppWindow,
  ArrowLeft,
  CheckCircle2,
  Compass,
  Eye,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserRound,
  UsersRound,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Combobox,
  Dialog,
  Field,
  Input,
  Select,
  Separator,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  cn,
  useToast,
} from "@netplus/ui";
import { DEFAULT_APPLICATION_POLICY, type ApplicationPolicy } from "@netplus/shared";
import { get, patch, post, del } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, StatusBadge } from "../../components/common";
import { AppIcon } from "../../components/AppIcon";
import { ImageUploadField } from "../../components/ImageUploadField";
import type { AdminApplication, HostRow } from "../../lib/types";

const DAYS = [
  { value: 6, label: "شنبه" },
  { value: 0, label: "یکشنبه" },
  { value: 1, label: "دوشنبه" },
  { value: 2, label: "سه‌شنبه" },
  { value: 3, label: "چهارشنبه" },
  { value: 4, label: "پنجشنبه" },
  { value: 5, label: "جمعه" },
];

interface FormState {
  name: string;
  description: string;
  kind: "application" | "desktop";
  executablePath: string;
  arguments: string;
  workingDirectory: string;
  environmentText: string;
  icon: string;
  category: string;
  hostId: string;
  desktopUserId: string;
  enabled: boolean;
  instanceLimit: number;
  sessionTimeoutSeconds: number;
  idleTimeoutSeconds: number;
  reuseSessions: boolean;
  policy: ApplicationPolicy;
  scheduleEnabled: boolean;
  days: number[];
  start: string;
  end: string;
  timezone: string;
}

interface Assignment {
  id: string;
  principal_type: "user" | "group";
  principal_id: string;
  principal_name: string;
  principal_username: string | null;
  effect: "allow" | "deny";
  policy_overrides: Record<string, unknown>;
  enabled: boolean;
  created_at: string;
}

interface UserOption {
  id: string;
  username: string;
  displayName: string;
}

interface GroupOption {
  id: string;
  name: string;
}

interface InventoryApp {
  name: string;
  executablePath: string;
  version: string;
  publisher: string;
}

function defaultForm(kind: "application" | "desktop" = "application", labels?: { name: string; description: string; category: string }): FormState {
  const desktop = kind === "desktop";
  return {
    name: desktop ? (labels?.name ?? "دسکتاپ ویندوز") : "",
    description: desktop ? (labels?.description ?? "دسکتاپ کامل ویندوز از طریق میزبان سازمان") : "",
    kind,
    executablePath: "",
    arguments: "",
    workingDirectory: "",
    environmentText: "",
    icon: "",
    category: desktop ? (labels?.category ?? "دسکتاپ") : "عمومی",
    hostId: "",
    desktopUserId: "",
    enabled: true,
    instanceLimit: 1,
    sessionTimeoutSeconds: 28800,
    idleTimeoutSeconds: 1800,
    reuseSessions: false,
    // A desktop entry point needs a usable default for day-to-day work. Access
    // is still deny-by-default until an assignment exists, and every override
    // can only tighten these values.
    policy: desktop
      ? { ...DEFAULT_APPLICATION_POLICY, clipboard: "readwrite", fileTransfer: "both", captureMode: "desktop" }
      : { ...DEFAULT_APPLICATION_POLICY },
    scheduleEnabled: false,
    days: [6, 0, 1, 2, 3, 4],
    start: "08:00",
    end: "18:00",
    timezone: "Asia/Tehran",
  };
}

function parseEnvironment(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index > 0) env[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
  }
  return env;
}

function environmentText(env: Record<string, string> | undefined): string {
  return Object.entries(env ?? {}).map(([key, value]) => `${key}=${value}`).join("\n");
}

export function ApplicationEditorPage() {
  const { id } = useParams();
  const isNew = !id || id === "new";
  const [searchParams] = useSearchParams();
  const initialKind: FormState["kind"] = isNew && searchParams.get("kind") === "desktop" ? "desktop" : "application";
  const { t } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const canWrite = can("applications.write");
  const canAssign = can("assignments.write");
  const [tab, setTab] = React.useState("general");
  const [form, setForm] = React.useState<FormState>(() =>
    defaultForm(initialKind, {
      name: t("admin.desktopDefaultName"),
      description: t("admin.desktopDefaultDescription"),
      category: t("admin.desktopCategory"),
    }),
  );
  const [loaded, setLoaded] = React.useState(isNew);
  const [loadError, setLoadError] = React.useState<unknown>(null);
  const [saving, setSaving] = React.useState(false);
  const [assignOpen, setAssignOpen] = React.useState(false);
  const [assignBusy, setAssignBusy] = React.useState(false);
  const [assignment, setAssignment] = React.useState({ principalType: "user", principalId: "", effect: "allow", clipboard: "", fileTransfer: "", printing: "" });
  const [previewUserId, setPreviewUserId] = React.useState("");
  const [preview, setPreview] = React.useState<{ allowed: boolean; reason: string; policy: ApplicationPolicy; application: { name: string } } | null>(null);
  const [previewBusy, setPreviewBusy] = React.useState(false);
  const [discoverOpen, setDiscoverOpen] = React.useState(false);
  const [discoverHost, setDiscoverHost] = React.useState("");
  const [inventory, setInventory] = React.useState<InventoryApp[]>([]);
  const [inventoryBusy, setInventoryBusy] = React.useState(false);

  const hosts = useApi<{ hosts: HostRow[] }>("/admin/hosts?pageSize=100");
  const users = useApi<{ users: UserOption[] }>("/admin/users?page=1&pageSize=200");
  const groups = useApi<{ groups: GroupOption[] }>("/admin/groups");
  const assignments = useApi<{ assignments: Assignment[] }>(id && id !== "new" ? `/admin/applications/${id}/assignments` : null);

  React.useEffect(() => {
    if (isNew || !id) return;
    let cancelled = false;
    setLoaded(false);
    get<{ application: AdminApplication }>(`/admin/applications/${id}`)
      .then(({ application }) => {
        if (cancelled) return;
        setForm({
          name: application.name,
          description: application.description,
          kind: application.kind,
          executablePath: application.executable_path,
          arguments: application.arguments,
          workingDirectory: application.working_directory,
          environmentText: environmentText(application.environment),
          icon: application.icon,
          category: application.category,
          hostId: application.host_id ?? "",
          desktopUserId: application.desktop_user_id ?? "",
          enabled: application.enabled,
          instanceLimit: application.instance_limit,
          sessionTimeoutSeconds: application.session_timeout_seconds,
          idleTimeoutSeconds: application.idle_timeout_seconds,
          reuseSessions: application.reuse_sessions,
          policy: { ...DEFAULT_APPLICATION_POLICY, ...(application.policy ?? {}) },
          scheduleEnabled: Boolean(application.schedule),
          days: application.schedule?.days ?? [6, 0, 1, 2, 3, 4],
          start: application.schedule?.start ?? "08:00",
          end: application.schedule?.end ?? "18:00",
          timezone: application.schedule?.timezone ?? "Asia/Tehran",
        });
        setLoaded(true);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [id, isNew]);

  const save = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!form.name.trim()) {
      toast({ title: "نام برنامه الزامی است", variant: "error" });
      return;
    }
    if (form.kind === "application" && !/^[a-zA-Z]:\\|^\\\\/.test(form.executablePath)) {
      toast({ title: "مسیر اجرایی باید مطلق ویندوزی باشد", variant: "error" });
      return;
    }
    setSaving(true);
    try {
      const body = {
        name: form.name,
        description: form.description,
        kind: form.kind,
        executablePath: form.kind === "desktop" ? "" : form.executablePath,
        arguments: form.arguments,
        workingDirectory: form.workingDirectory,
        environment: parseEnvironment(form.environmentText),
        icon: form.icon,
        category: form.category,
        hostId: form.hostId || null,
        desktopUserId: form.kind === "desktop" ? form.desktopUserId || null : null,
        enabled: form.enabled,
        instanceLimit: form.instanceLimit,
        sessionTimeoutSeconds: form.sessionTimeoutSeconds,
        idleTimeoutSeconds: form.idleTimeoutSeconds,
        reuseSessions: form.reuseSessions,
        policy: form.policy,
        schedule: form.scheduleEnabled ? { days: form.days, start: form.start, end: form.end, timezone: form.timezone } : null,
      };
      if (isNew) {
        const result = await post<{ id: string }>("/admin/applications", body);
        toast({ title: "برنامه ایجاد شد", variant: "success" });
        navigate(`/admin/applications/${result.id}`, { replace: true });
      } else {
        await patch(`/admin/applications/${id}`, body);
        toast({ title: "برنامه ذخیره شد", variant: "success" });
      }
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ذخیره ناموفق بود", variant: "error" });
    } finally {
      setSaving(false);
    }
  };

  const addAssignment = async () => {
    if (!id || !assignment.principalId) return;
    setAssignBusy(true);
    try {
      const overrides: Record<string, unknown> = {};
      if (assignment.clipboard) overrides.clipboard = assignment.clipboard;
      if (assignment.fileTransfer) overrides.fileTransfer = assignment.fileTransfer;
      if (assignment.printing) overrides.printing = assignment.printing === "true";
      await post(`/admin/applications/${id}/assignments`, {
        applicationId: id,
        principalType: assignment.principalType,
        principalId: assignment.principalId,
        effect: assignment.effect,
        policyOverrides: overrides,
      });
      toast({ title: "تخصیص ذخیره شد", variant: "success" });
      setAssignOpen(false);
      setAssignment({ principalType: "user", principalId: "", effect: "allow", clipboard: "", fileTransfer: "", printing: "" });
      assignments.reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ثبت تخصیص ناموفق بود", variant: "error" });
    } finally {
      setAssignBusy(false);
    }
  };

  const removeAssignment = async (item: Assignment) => {
    if (!id || !window.confirm(`تخصیص «${item.principal_name}» حذف شود؟ نشست‌های فعال او پایان می‌یابند.`)) return;
    try {
      await del(`/admin/applications/${id}/assignments/${item.id}`);
      toast({ title: "تخصیص حذف شد", variant: "success" });
      assignments.reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "حذف تخصیص ناموفق بود", variant: "error" });
    }
  };

  const checkEffective = async () => {
    if (!id || !previewUserId) return;
    setPreviewBusy(true);
    try {
      const result = await get<{ allowed: boolean; reason: string; policy: ApplicationPolicy; application: { name: string } }>(
        `/admin/applications/${id}/effective?userId=${previewUserId}`,
      );
      setPreview(result);
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "بررسی دسترسی ناموفق بود", variant: "error" });
    } finally {
      setPreviewBusy(false);
    }
  };

  const openDiscovery = async () => {
    setDiscoverOpen(true);
    const hostId = discoverHost || hosts.data?.hosts[0]?.id || "";
    setDiscoverHost(hostId);
    if (hostId) await loadInventory(hostId);
  };

  const loadInventory = async (hostId: string) => {
    setInventoryBusy(true);
    try {
      const result = await get<{ inventory: { apps: InventoryApp[] } }>(`/admin/hosts/${hostId}/inventory`);
      setInventory(result.inventory?.apps ?? []);
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "دریافت فهرست برنامه‌ها ناموفق بود", variant: "error" });
      setInventory([]);
    } finally {
      setInventoryBusy(false);
    }
  };

  const setPolicy = <K extends keyof ApplicationPolicy>(key: K, value: ApplicationPolicy[K]) => {
    setForm((current) => ({ ...current, policy: { ...current.policy, [key]: value } }));
  };

  /** Prefill the one-click Windows desktop template without discarding a name
   *  the administrator has already typed. The executable path is explicitly
   *  empty: desktop mode captures the real Windows session, not a process. */
  const applyDesktopPreset = () => {
    setForm((current) => ({
      ...current,
      kind: "desktop",
      name: current.name.trim() ? current.name : t("admin.desktopDefaultName"),
      description: current.description.trim() ? current.description : t("admin.desktopDefaultDescription"),
      executablePath: "",
      arguments: "",
      workingDirectory: "",
      category: !current.category.trim() || current.category === "عمومی" ? t("admin.desktopCategory") : current.category,
      policy: { ...current.policy, clipboard: "readwrite", fileTransfer: "both", captureMode: "desktop" },
    }));
  };

  const applyApplicationPreset = () => {
    setForm((current) => ({
      ...current,
      kind: "application",
      desktopUserId: "",
      // Switching away from a desktop entry point should not leave the broader
      // desktop policy silently attached to an application. Least privilege.
      policy: { ...current.policy, clipboard: "disabled", fileTransfer: "disabled", captureMode: "window" },
    }));
  };

  const changeKind = (next: FormState["kind"]) => {
    if (next === form.kind) return;
    if (next === "desktop") applyDesktopPreset();
    else applyApplicationPreset();
  };

  if (!isNew && loadError) {
    return <ErrorPanel error={loadError} onRetry={() => window.location.reload()} />;
  }
  if (!loaded) return <LoadingPanel />;

  return (
    <div className="np-enter">
      <PageHeader
        eyebrow={isNew ? "انتشار برنامه" : "ویرایش برنامه"}
        title={isNew ? "برنامه‌ی جدید" : form.name}
        description={
          isNew
            ? form.kind === "desktop"
              ? "دسکتاپ کامل ویندوز را منتشر کنید؛ مسیر اجرایی لازم نیست. سیاست پیش‌فرض کلیپ‌بورد و انتقال فایل دوطرفه است و دسترسی تا زمان تخصیص بسته می‌ماند."
              : "مسیر اجرایی، میزبان و سیاست‌ها را تعریف کنید. تخصیص کاربران در مرحله‌ی بعد انجام می‌شود."
            : "ویرایش تعریف برنامه، سیاست و دامنه‌ی دسترسی. هر تغییر امنیتی نشست‌های فعال را بازنشانی می‌کند."
        }
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => navigate("/admin/applications")}>
              <ArrowLeft /> بازگشت
            </Button>
            {canWrite && (
              <Button size="sm" onClick={() => void save()} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />} ذخیره
              </Button>
            )}
          </>
        }
      />

      {isNew && (
        <Card className="mb-4 border-brand/30 bg-brand/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">{t("admin.templateTitle")}</h2>
              <p className="mt-1 max-w-2xl text-xs leading-6 text-muted-foreground">{t("admin.templateHint")}</p>
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t("admin.templateTitle")}>
              <Button
                variant={form.kind === "desktop" ? "brand" : "outline"}
                size="sm"
                onClick={applyDesktopPreset}
                aria-pressed={form.kind === "desktop"}
                disabled={!canWrite}
              >
                <Laptop /> {t("admin.desktopPreset")}
              </Button>
              <Button
                variant={form.kind === "application" ? "default" : "outline"}
                size="sm"
                onClick={applyApplicationPreset}
                aria-pressed={form.kind === "application"}
                disabled={!canWrite}
              >
                <AppWindow /> {t("admin.applicationPreset")}
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Tabs value={tab} onValueChange={setTab} defaultValue="general">
        <TabsList aria-label="بخش‌های برنامه">
          <TabsTrigger value="general">تعریف برنامه</TabsTrigger>
          <TabsTrigger value="policy">سیاست اجرا</TabsTrigger>
          {!isNew && <TabsTrigger value="access">دسترسی‌ها</TabsTrigger>}
        </TabsList>

        <TabsContent value="general">
          <form id="application-form" onSubmit={save} className="grid gap-4 xl:grid-cols-[1.3fr_0.7fr]">
            <Card className="p-5">
              <h2 className="mb-4 text-sm font-semibold">مشخصات و مسیر اجرا</h2>
              <fieldset disabled={!canWrite} className="grid gap-4 sm:grid-cols-2">
                <Field label="نام نمایشی" htmlFor="app-name">
                  <Input id="app-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                </Field>
                <Field label="دسته‌بندی" htmlFor="app-category">
                  <Input id="app-category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
                </Field>
                <Field label="نوع" htmlFor="app-kind">
                  <Select
                    id="app-kind"
                    value={form.kind}
                    onChange={(e) => changeKind(e.target.value as FormState["kind"])}
                    options={[
                      { value: "application", label: "برنامه (RemoteApp)" },
                      { value: "desktop", label: "دسکتاپ کامل ویندوز" },
                    ]}
                  />
                </Field>
                <Field label="میزبان" htmlFor="app-host" hint="خالی یعنی انتخاب خودکار؛ رایانه‌ی شخصی آماده‌ی کاربر ترجیح داده می‌شود">
                  <Combobox
                    id="app-host"
                    value={form.hostId}
                    onChange={(value) => setForm({ ...form, hostId: value })}
                    placeholder="انتخاب خودکار / هر میزبان آنلاین"
                    searchPlaceholder="جست‌وجوی نام یا سیستم میزبان…"
                    emptyLabel="میزبانی یافت نشد"
                    options={[
                      { value: "", label: "انتخاب خودکار / هر میزبان آنلاین", description: "اجرا روی هر میزبان آنلاین آماده" },
                      ...(hosts.data?.hosts ?? []).map((host) => ({
                        value: host.id,
                        label: `${host.name}${host.online ? "" : " (آفلاین)"}`,
                        description: `${host.owner_user_id ? "رایانه‌ی شخصی" : "میزبان سازمانی"} · ${host.hostname} · ${host.os}`,
                        keywords: `${host.hostname} ${host.os} ${host.owner_name ?? ""} ${host.owner_username ?? ""}`,
                      })),
                    ]}
                  />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="مسیر اجرایی" htmlFor="app-path" hint={form.kind === "desktop" ? t("admin.desktopPathDisabled") : "مثال: C:\\Program Files\\App\\app.exe"}>
                    <div className="flex gap-2">
                      <Input
                        id="app-path"
                        dir="ltr"
                        className="flex-1"
                        value={form.kind === "desktop" ? "" : form.executablePath}
                        onChange={(e) => setForm({ ...form, executablePath: e.target.value })}
                        required={form.kind === "application"}
                        disabled={form.kind === "desktop"}
                        placeholder={form.kind === "desktop" ? "—" : undefined}
                      />
                      <Button type="button" variant="outline" onClick={() => void openDiscovery()} disabled={form.kind === "desktop"}>
                        <Compass /> کشف
                      </Button>
                    </div>
                  </Field>
                </div>
                {form.kind === "desktop" && (
                  <>
                    <div className="sm:col-span-2">
                      <Field
                        label="حساب ویندوزی اجراکننده"
                        htmlFor="app-desktop-user"
                        hint="برای دسکتاپ اشتراکی، حساب ویندوزی کاربر انتخاب‌شده اجرا می‌شود و دیگران با تخصیص همین دسکتاپ به آن دسترسی دارند. برنامه‌های RemoteApp همیشه با حساب ویندوزی خود کاربر درخواست‌کننده اجرا می‌شوند."
                      >
                        <Combobox
                          id="app-desktop-user"
                          value={form.desktopUserId}
                          onChange={(value) => setForm({ ...form, desktopUserId: value })}
                          placeholder="خود کاربر درخواست‌کننده (بدون تخصیص)"
                          searchPlaceholder="جست‌وجوی نام یا نام کاربری…"
                          emptyLabel="کاربری یافت نشد"
                          options={[
                            {
                              value: "",
                              label: "خود کاربر درخواست‌کننده (بدون تخصیص)",
                              description: "رفتار قبلی: هر کاربر با حساب ویندوزی متصل به خودش وارد می‌شود",
                            },
                            ...(users.data?.users ?? []).map((user) => ({
                              value: user.id,
                              label: user.displayName,
                              description: `@${user.username}`,
                              keywords: `${user.displayName} ${user.username}`,
                            })),
                          ]}
                        />
                      </Field>
                    </div>
                    <div className="flex items-start gap-2 rounded-control border-line border-brand/30 bg-brand/10 p-3 text-xs leading-6 text-brand sm:col-span-2">
                      <Laptop className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <span>دسکتاپ ویندوز با کلیپ‌بورد دوطرفه و انتقال فایل دوطرفه منتشر می‌شود. تا زمانی که کاربر یا گروهی تخصیص نداشته باشد، اجرای آن رد می‌شود. دسکتاپ با حساب ویندوزی انتخاب‌شده فقط روی میزبان‌های سازمانی (یا میزبان شخصی خود درخواست‌کننده) اجرا می‌شود و هم‌زمان فقط یک نشست فعال برای آن حساب مجاز است.</span>
                    </div>
                  </>
                )}
                <Field label="آرگومان‌ها" htmlFor="app-args" hint="فقط آرگومان‌های ثابت؛ هرگز از ورودی کاربر ساخته نمی‌شود">
                  <Input id="app-args" dir="ltr" value={form.arguments} onChange={(e) => setForm({ ...form, arguments: e.target.value })} />
                </Field>
                <Field label="پوشه‌ی کاری" htmlFor="app-cwd">
                  <Input id="app-cwd" dir="ltr" value={form.workingDirectory} onChange={(e) => setForm({ ...form, workingDirectory: e.target.value })} />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="توضیح" htmlFor="app-description">
                    <Input id="app-description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field label="متغیرهای محیطی" htmlFor="app-env" hint="هر خط KEY=VALUE">
                    <Textarea id="app-env" dir="ltr" rows={3} value={form.environmentText} onChange={(e) => setForm({ ...form, environmentText: e.target.value })} />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <ImageUploadField
                    id="app-icon"
                    label="آیکون برنامه (اختیاری)"
                    hint="فایل PNG، JPEG یا WebP تا ۱ مگابایت؛ در پرتال، دسکتاپ و فهرست‌ها استفاده می‌شود."
                    value={form.icon}
                    onChange={(value) => setForm({ ...form, icon: value })}
                    disabled={!canWrite}
                    previewAlt="پیش‌نمایش آیکون برنامه"
                  />
                </div>
                <Field label="وضعیت انتشار" htmlFor="app-enabled">
                  <div className="flex h-10 items-center gap-3 rounded-field border-line border-border px-3">
                    <Switch checked={form.enabled} onCheckedChange={(checked) => setForm({ ...form, enabled: checked })} id="app-enabled" label="وضعیت انتشار" />
                    <span className="text-sm">{form.enabled ? "فعال" : "غیرفعال"}</span>
                  </div>
                </Field>
              </fieldset>
            </Card>

            <Card className="p-5">
              <h2 className="mb-4 text-sm font-semibold">محدودیت‌ها و زمان‌بندی</h2>
              <fieldset disabled={!canWrite} className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="حد نشست هم‌زمان" htmlFor="app-instances">
                    <Input id="app-instances" type="number" min={1} max={100} dir="ltr" value={form.instanceLimit} onChange={(e) => setForm({ ...form, instanceLimit: Number(e.target.value) })} />
                  </Field>
                  <Field label="مهلت نشست (ثانیه)" htmlFor="app-timeout">
                    <Input id="app-timeout" type="number" min={60} dir="ltr" value={form.sessionTimeoutSeconds} onChange={(e) => setForm({ ...form, sessionTimeoutSeconds: Number(e.target.value) })} />
                  </Field>
                  <Field label="مهلت بی‌کاری (ثانیه)" htmlFor="app-idle">
                    <Input id="app-idle" type="number" min={60} dir="ltr" value={form.idleTimeoutSeconds} onChange={(e) => setForm({ ...form, idleTimeoutSeconds: Number(e.target.value) })} />
                  </Field>
                  <Field label="بازاستفاده‌ی نشست" htmlFor="app-reuse">
                    <div className="flex h-10 items-center gap-2 rounded-field border-line border-border px-3">
                      <Switch checked={form.reuseSessions} onCheckedChange={(checked) => setForm({ ...form, reuseSessions: checked })} id="app-reuse" label="بازاستفاده‌ی نشست" />
                      <span className="text-xs">{form.reuseSessions ? "فعال" : "غیرفعال"}</span>
                    </div>
                  </Field>
                </div>
                <Separator />
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium">زمان‌بندی دسترسی</p>
                    <p className="text-xs text-muted-foreground">خارج از این بازه، اجرای جدید رد می‌شود.</p>
                  </div>
                  <Switch checked={form.scheduleEnabled} onCheckedChange={(checked) => setForm({ ...form, scheduleEnabled: checked })} label="زمان‌بندی دسترسی" />
                </div>
                {form.scheduleEnabled && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-2">
                      {DAYS.map((day) => (
                        <Checkbox
                          key={day.value}
                          label={day.label}
                          checked={form.days.includes(day.value)}
                          onCheckedChange={(checked) =>
                            setForm({ ...form, days: checked ? [...new Set([...form.days, day.value])].sort() : form.days.filter((d) => d !== day.value) })
                          }
                        />
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="از ساعت" htmlFor="app-start">
                        <Input id="app-start" type="time" dir="ltr" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
                      </Field>
                      <Field label="تا ساعت" htmlFor="app-end">
                        <Input id="app-end" type="time" dir="ltr" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} />
                      </Field>
                    </div>
                    <p className="text-xs text-muted-foreground">منطقه‌ی زمانی: <span className="mono" dir="ltr">{form.timezone}</span></p>
                  </div>
                )}
                {form.kind === "desktop" && (
                  <div className="rounded-control border-line border-warning/40 bg-warning/10 p-3 text-xs leading-6 text-warning">
                    {t("admin.desktopWarning")}
                  </div>
                )}
              </fieldset>
            </Card>
          </form>
        </TabsContent>

        <TabsContent value="policy">
          <Card className="p-5">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">سیاست اجرا و کانال‌ها</h2>
                <p className="mt-1 text-xs leading-6 text-muted-foreground">این سیاست سقف مجاز است. تخصیص‌های فردی فقط می‌توانند آن را محدودتر کنند.</p>
              </div>
              <Badge variant="brand">DENY BY DEFAULT</Badge>
            </div>
            <fieldset disabled={!canWrite} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              <Field label="حالت ضبط تصویر" htmlFor="policy-capture">
                <Select
                  id="policy-capture"
                  value={form.policy.captureMode}
                  onChange={(e) => setPolicy("captureMode", e.target.value as "window" | "desktop")}
                  options={[
                    { value: "window", label: "پنجره‌ی برنامه" },
                    { value: "desktop", label: "کل دسکتاپ" },
                  ]}
                />
              </Field>
              <Field label="کلیپ‌بورد" htmlFor="policy-clipboard">
                <Select
                  id="policy-clipboard"
                  value={form.policy.clipboard}
                  onChange={(e) => setPolicy("clipboard", e.target.value as ApplicationPolicy["clipboard"])}
                  options={[
                    { value: "disabled", label: "غیرفعال" },
                    { value: "read", label: "دریافت از نشست" },
                    { value: "write", label: "ارسال به نشست" },
                    { value: "readwrite", label: "دوطرفه" },
                  ]}
                />
              </Field>
              <Field label="انتقال فایل" htmlFor="policy-file">
                <Select
                  id="policy-file"
                  value={form.policy.fileTransfer}
                  onChange={(e) => setPolicy("fileTransfer", e.target.value as ApplicationPolicy["fileTransfer"])}
                  options={[
                    { value: "disabled", label: "غیرفعال" },
                    { value: "upload", label: "فقط بارگذاری" },
                    { value: "download", label: "فقط دانلود" },
                    { value: "both", label: "دوطرفه" },
                  ]}
                />
              </Field>
              <Field label="چاپ" htmlFor="policy-printing">
                <div className="flex h-10 items-center gap-2 rounded-field border-line border-border px-3">
                  <Switch checked={form.policy.printing} onCheckedChange={(checked) => setPolicy("printing", checked)} id="policy-printing" label="چاپ" />
                  <span className="text-xs">{form.policy.printing ? "مجاز" : "غیرفعال"}</span>
                </div>
              </Field>
              <Field label="صدای خروجی" htmlFor="policy-audio">
                <div className="flex h-10 items-center gap-2 rounded-field border-line border-border px-3">
                  <Switch checked={form.policy.audio} onCheckedChange={(checked) => setPolicy("audio", checked)} id="policy-audio" label="صدای خروجی" />
                  <span className="text-xs">{form.policy.audio ? "فعال" : "غیرفعال"}</span>
                </div>
              </Field>
              <Field label="میکروفون" htmlFor="policy-mic">
                <div className="flex h-10 items-center gap-2 rounded-field border-line border-border px-3">
                  <Switch checked={form.policy.microphone} onCheckedChange={(checked) => setPolicy("microphone", checked)} id="policy-mic" label="میکروفون" />
                  <span className="text-xs">{form.policy.microphone ? "فعال" : "غیرفعال"}</span>
                </div>
              </Field>
              <Field label="دوربین میزبان" htmlFor="policy-webcam">
                <div className="flex h-10 items-center gap-2 rounded-field border-line border-border px-3">
                  <Switch checked={form.policy.webcam} onCheckedChange={(checked) => setPolicy("webcam", checked)} id="policy-webcam" label="دوربین میزبان" />
                  <span className="text-xs">{form.policy.webcam ? "فعال" : "غیرفعال"}</span>
                </div>
              </Field>
              <Field label="شبکه" htmlFor="policy-network">
                <Select
                  id="policy-network"
                  value={form.policy.network}
                  onChange={(e) => setPolicy("network", e.target.value as "allow" | "deny")}
                  options={[
                    { value: "allow", label: "مجاز" },
                    { value: "deny", label: "مسدود" },
                  ]}
                />
              </Field>
              <Field label="حد حجم فایل (مگابایت)" htmlFor="policy-filesize">
                <Input id="policy-filesize" type="number" min={1} dir="ltr" value={form.policy.fileSizeLimitMb} onChange={(e) => setPolicy("fileSizeLimitMb", Number(e.target.value))} />
              </Field>
              <Field label="ضبط نشست" htmlFor="policy-recording">
                <div className="flex h-10 items-center gap-2 rounded-field border-line border-border px-3">
                  <Switch checked={form.policy.sessionRecording} onCheckedChange={(checked) => setPolicy("sessionRecording", checked)} id="policy-recording" label="ضبط نشست" />
                  <span className="text-xs">{form.policy.sessionRecording ? "درخواست‌شده" : "غیرفعال"}</span>
                </div>
              </Field>
              <div className="md:col-span-2 xl:col-span-3">
                <Field label="پوشه‌های مجاز میزبان" htmlFor="policy-dirs" hint="هر خط یک مسیر مطلق؛ خالی یعنی هیچ پوشه‌ای مجاز نیست">
                  <Textarea
                    id="policy-dirs"
                    dir="ltr"
                    rows={3}
                    value={form.policy.allowedDirectories.join("\n")}
                    onChange={(e) => setPolicy("allowedDirectories", e.target.value.split(/\r?\n/).map((v) => v.trim()).filter(Boolean))}
                  />
                </Field>
              </div>
              <div className="md:col-span-2 xl:col-span-3">
                <Field label="پسوندهای مجاز" htmlFor="policy-ext" hint="با کاما جدا کنید؛ مثال: .pdf, .docx, .xlsx">
                  <Input
                    id="policy-ext"
                    dir="ltr"
                    value={form.policy.allowedExtensions.join(", ")}
                    onChange={(e) => setPolicy("allowedExtensions", e.target.value.split(",").map((v) => v.trim()).filter(Boolean))}
                  />
                </Field>
              </div>
            </fieldset>
            <div className="mt-4 flex items-start gap-2 rounded-control border-line border-warning/40 bg-warning/10 p-3 text-xs leading-6 text-warning">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              جداسازی واقعی برنامه در این نسخه به سرویس/کارگر نشست ویندوز وابسته است. سیاست‌های بالا در عامل اجرا و کنترل‌پلین اعمال می‌شوند، اما جایگزین مرز امنیتی سیستم‌عامل نیستند.
            </div>
          </Card>
        </TabsContent>

        {!isNew && (
          <TabsContent value="access">
            <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
              <Card className="p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">تخصیص‌های دسترسی</h2>
                    <p className="text-xs text-muted-foreground">allow حداقل یک مسیر لازم است؛ deny همیشه اولویت دارد.</p>
                  </div>
                  {canAssign && (
                    <Button size="sm" onClick={() => setAssignOpen(true)}>
                      <Plus /> تخصیص جدید
                    </Button>
                  )}
                </div>
                {assignments.loading ? (
                  <LoadingPanel />
                ) : assignments.error ? (
                  <ErrorPanel error={assignments.error} onRetry={assignments.reload} />
                ) : !assignments.data?.assignments.length ? (
                  <EmptyPanel title="هیچ تخصیصی وجود ندارد" description="تا زمانی که کاربر یا گروهی allow نشود، هیچ‌کس نمی‌تواند این برنامه را اجرا کند." />
                ) : (
                  <div className="space-y-2">
                    {assignments.data.assignments.map((item) => (
                      <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-control border-line border-border p-3">
                        <span className="grid size-8 place-items-center rounded-full bg-secondary">
                          {item.principal_type === "user" ? <UserRound className="size-4" /> : <UsersRound className="size-4" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{item.principal_name}</p>
                          <p className="truncate text-xs text-muted-foreground">{item.principal_username ?? (item.principal_type === "group" ? "گروه" : "")}</p>
                        </div>
                        <StatusBadge status={item.effect} />
                        {Object.keys(item.policy_overrides ?? {}).length > 0 && <Badge variant="outline">محدودیت فردی</Badge>}
                        {canAssign && (
                          <Button variant="ghost" size="sm" onClick={() => void removeAssignment(item)} aria-label="حذف تخصیص">
                            <Trash2 className="size-4 text-destructive" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-5">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Eye className="size-4 text-primary" /> پیش‌نمایش دسترسی مؤثر
                </h2>
                <p className="mt-1 text-xs leading-6 text-muted-foreground">نتیجه‌ی همان الگوریتم سمت سرور را برای یک کاربر بررسی کنید.</p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <Combobox
                    aria-label="کاربر برای پیش‌نمایش"
                    value={previewUserId}
                    onChange={setPreviewUserId}
                    placeholder="انتخاب کاربر…"
                    searchPlaceholder="جست‌وجوی نام یا نام کاربری…"
                    emptyLabel="کاربری یافت نشد"
                    options={(users.data?.users ?? []).map((user) => ({
                      value: user.id,
                      label: user.displayName,
                      description: `@${user.username}`,
                      keywords: `${user.displayName} ${user.username}`,
                    }))}
                    className="flex-1"
                  />
                  <Button variant="outline" onClick={() => void checkEffective()} disabled={!previewUserId || previewBusy}>
                    {previewBusy ? <Loader2 className="animate-spin" /> : <Eye />} بررسی
                  </Button>
                </div>
                {preview && (
                  <div className={cn("mt-4 rounded-control border-line p-3", preview.allowed ? "border-success/40 bg-success/10" : "border-destructive/40 bg-destructive/10")}>
                    <div className="flex items-center gap-2">
                      {preview.allowed ? <CheckCircle2 className="size-4 text-success" /> : <ShieldAlert className="size-4 text-destructive" />}
                      <p className="text-sm font-medium">{preview.allowed ? "دسترسی مجاز است" : "دسترسی رد می‌شود"}</p>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">کد دلیل: <span className="mono">{preview.reason}</span></p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      <Badge variant="outline">کلیپ‌بورد: {preview.policy.clipboard}</Badge>
                      <Badge variant="outline">فایل: {preview.policy.fileTransfer}</Badge>
                      <Badge variant="outline">چاپ: {preview.policy.printing ? "مجاز" : "غیرفعال"}</Badge>
                    </div>
                  </div>
                )}
                <div className="mt-4 flex items-start gap-2 text-xs leading-6 text-muted-foreground">
                  <ShieldCheck className="mt-1 size-3.5 shrink-0 text-brand" />
                  پنهان‌شدن کارت برنامه در پرتال، مکانیزم امنیتی نیست. API اجرا و عامل میزبان مستقل از رابط کاربری بررسی می‌کنند.
                </div>
              </Card>
            </div>
          </TabsContent>
        )}
      </Tabs>

      <Dialog
        open={assignOpen}
        onOpenChange={setAssignOpen}
        title="تخصیص دسترسی"
        description="کاربر یا گروه را انتخاب کنید. deny بر همه‌ی allowها اولویت دارد."
        footer={
          <>
            <Button variant="ghost" onClick={() => setAssignOpen(false)}>انصراف</Button>
            <Button onClick={() => void addAssignment()} disabled={assignBusy || !assignment.principalId}>
              {assignBusy ? <Loader2 className="animate-spin" /> : null} ثبت تخصیص
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="نوع اصلی" htmlFor="assign-type">
            <Select
              id="assign-type"
              value={assignment.principalType}
              onChange={(e) => setAssignment({ ...assignment, principalType: e.target.value, principalId: "" })}
              options={[
                { value: "user", label: "کاربر" },
                { value: "group", label: "گروه" },
              ]}
            />
          </Field>
          <Field label={assignment.principalType === "user" ? "کاربر" : "گروه"} htmlFor="assign-principal">
            <Combobox
              id="assign-principal"
              value={assignment.principalId}
              onChange={(value) => setAssignment({ ...assignment, principalId: value })}
              placeholder={assignment.principalType === "user" ? "انتخاب کاربر…" : "انتخاب گروه…"}
              searchPlaceholder={assignment.principalType === "user" ? "جست‌وجوی نام یا نام کاربری…" : "جست‌وجوی نام گروه…"}
              emptyLabel={assignment.principalType === "user" ? "کاربری یافت نشد" : "گروهی یافت نشد"}
              options={
                assignment.principalType === "user"
                  ? (users.data?.users ?? []).map((user) => ({
                      value: user.id,
                      label: user.displayName,
                      description: `@${user.username}`,
                      keywords: `${user.displayName} ${user.username}`,
                    }))
                  : (groups.data?.groups ?? []).map((group) => ({
                      value: group.id,
                      label: group.name,
                    }))
              }
            />
          </Field>
          <Field label="اثر" htmlFor="assign-effect">
            <Select
              id="assign-effect"
              value={assignment.effect}
              onChange={(e) => setAssignment({ ...assignment, effect: e.target.value })}
              options={[
                { value: "allow", label: "اجازه (allow)" },
                { value: "deny", label: "منع (deny)" },
              ]}
            />
          </Field>
          <Separator />
          <p className="text-xs text-muted-foreground">محدودیت‌های اختیاری برای همین تخصیص (فقط سخت‌گیرانه‌تر):</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="کلیپ‌بورد" htmlFor="assign-clipboard">
              <Select
                id="assign-clipboard"
                value={assignment.clipboard}
                onChange={(e) => setAssignment({ ...assignment, clipboard: e.target.value })}
                options={[
                  { value: "", label: "بدون تغییر" },
                  { value: "disabled", label: "غیرفعال" },
                  { value: "read", label: "دریافت" },
                  { value: "write", label: "ارسال" },
                  { value: "readwrite", label: "دوطرفه" },
                ]}
              />
            </Field>
            <Field label="انتقال فایل" htmlFor="assign-file">
              <Select
                id="assign-file"
                value={assignment.fileTransfer}
                onChange={(e) => setAssignment({ ...assignment, fileTransfer: e.target.value })}
                options={[
                  { value: "", label: "بدون تغییر" },
                  { value: "disabled", label: "غیرفعال" },
                  { value: "upload", label: "بارگذاری" },
                  { value: "download", label: "دانلود" },
                  { value: "both", label: "دوطرفه" },
                ]}
              />
            </Field>
          </div>
          <Field label="چاپ" htmlFor="assign-printing">
            <Select
              id="assign-printing"
              value={assignment.printing}
              onChange={(e) => setAssignment({ ...assignment, printing: e.target.value })}
              options={[
                { value: "", label: "بدون تغییر" },
                { value: "false", label: "غیرفعال" },
              ]}
            />
          </Field>
        </div>
      </Dialog>

      <Dialog
        open={discoverOpen}
        onOpenChange={setDiscoverOpen}
        title="کشف برنامه‌های نصب‌شده"
        description="فهرست از عامل میزبان خوانده می‌شود؛ یک برنامه را انتخاب کنید تا مسیر اجرایی پر شود."
        className="max-w-2xl"
        footer={<Button variant="ghost" onClick={() => setDiscoverOpen(false)}>بستن</Button>}
      >
        <div className="space-y-3">
          <Field label="میزبان" htmlFor="discover-host">
            <Combobox
              id="discover-host"
              value={discoverHost}
              onChange={(value) => {
                setDiscoverHost(value);
                void loadInventory(value);
              }}
              placeholder="انتخاب میزبان…"
              searchPlaceholder="جست‌وجوی نام یا سیستم میزبان…"
              emptyLabel="میزبانی یافت نشد"
              options={(hosts.data?.hosts ?? []).map((host) => ({
                value: host.id,
                label: host.name,
                description: `${host.inventoryCount} برنامه · ${host.hostname}${host.online ? "" : " · آفلاین"}`,
                keywords: `${host.hostname} ${host.os} ${host.owner_name ?? ""}`,
              }))}
            />
          </Field>
          {inventoryBusy ? (
            <LoadingPanel />
          ) : inventory.length === 0 ? (
            <EmptyPanel title="فهرستی موجود نیست" description="فهرست برنامه‌ها هنگام اتصال هر میزبان خودکار کشف می‌شود؛ اگر میزبان تازه متصل شده، چند لحظه بعد دوباره تلاش کنید." />
          ) : (
            <div className="scrollbar-thin max-h-80 space-y-1 overflow-y-auto">
              {inventory.map((item) => (
                <button
                  key={`${item.executablePath}-${item.name}`}
                  type="button"
                  className="flex w-full items-center gap-2.5 rounded-control border-line border-transparent px-3 py-2 text-start hover:border-border hover:bg-accent"
                  onClick={() => {
                    setForm((current) => ({
                      ...current,
                      executablePath: item.executablePath,
                      name: current.name || item.name,
                      description: current.description || `${item.publisher} ${item.version}`.trim(),
                    }));
                    setDiscoverOpen(false);
                  }}
                >
                  <AppIcon icon="" name={item.name} kind="application" category={item.publisher || "برنامه"} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{item.name}</span>
                    <span className="mono block truncate text-xs text-muted-foreground" dir="ltr">{item.executablePath}</span>
                  </span>
                  <Badge variant="outline" className="rounded-full border border-border px-2">{item.version || "—"}</Badge>
                </button>
              ))}
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
