import * as React from "react";
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Network,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  XCircle,
} from "lucide-react";
import { Badge, Button, Card, Field, Input, Select, Switch, useToast } from "@netplus/ui";
import type { AdminLdapSettings, LdapGroupRoleMapping, LdapTestResult } from "@netplus/shared";
import { post, put } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { ErrorPanel, LoadingPanel, PageHeader } from "../../components/common";
import { formatDate } from "../../lib/format";

interface RoleRow {
  id: string;
  key: string;
  name: string;
}

interface LdapForm {
  name: string;
  enabled: boolean;
  url: string;
  baseDn: string;
  bindDn: string;
  bindPassword: string;
  userFilter: string;
  groupAttribute: string;
  uniqueIdAttribute: string;
  displayNameAttribute: string;
  groupRoleMap: LdapGroupRoleMapping[];
  jitProvisioning: boolean;
  startTls: boolean;
  tlsVerify: boolean;
  connectTimeoutMs: string;
  operationTimeoutMs: string;
}

function emptyForm(): LdapForm {
  return {
    name: "LDAP / Active Directory",
    enabled: false,
    url: "",
    baseDn: "",
    bindDn: "",
    bindPassword: "",
    userFilter: "(&(objectClass=user)(sAMAccountName={{login}}))",
    groupAttribute: "memberOf",
    uniqueIdAttribute: "objectGUID",
    displayNameAttribute: "displayName",
    groupRoleMap: [],
    jitProvisioning: false,
    startTls: false,
    tlsVerify: true,
    connectTimeoutMs: "5000",
    operationTimeoutMs: "10000",
  };
}

function fromView(view: AdminLdapSettings): LdapForm {
  return {
    name: view.name,
    enabled: view.enabled,
    url: view.url,
    baseDn: view.baseDn,
    bindDn: view.bindDn,
    bindPassword: "",
    userFilter: view.userFilter,
    groupAttribute: view.groupAttribute,
    uniqueIdAttribute: view.uniqueIdAttribute,
    displayNameAttribute: view.displayNameAttribute,
    groupRoleMap: view.groupRoleMap.map((mapping) => ({ ...mapping })),
    jitProvisioning: view.jitProvisioning,
    startTls: view.startTls,
    tlsVerify: view.tlsVerify,
    connectTimeoutMs: String(view.connectTimeoutMs),
    operationTimeoutMs: String(view.operationTimeoutMs),
  };
}

function parseTimeout(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1000 && parsed <= 30_000 ? parsed : null;
}

/**
 * LDAP/AD configuration. The bind password is write-only: the API returns
 * only `hasBindPassword`. "Test connection" always tests the saved settings,
 * so the page saves first and then runs the bind test.
 */
export function IdentityProvidersPage() {
  const { locale } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const settings = useApi<{ ldap: AdminLdapSettings }>("/admin/directory/ldap");
  const roles = useApi<{ roles: RoleRow[] }>(can("users.read") ? "/admin/roles" : null);
  const [form, setForm] = React.useState<LdapForm>(emptyForm);
  const [busy, setBusy] = React.useState<"save" | "test" | null>(null);
  const view = settings.data?.ldap;

  React.useEffect(() => {
    if (settings.data?.ldap) setForm(fromView(settings.data.ldap));
  }, [settings.data]);

  const roleOptions = React.useMemo(
    () => (roles.data?.roles ?? []).map((role) => ({ value: role.key, label: `${role.name} (${role.key})` })),
    [roles.data],
  );

  const update = <K extends keyof LdapForm>(key: K, value: LdapForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const updateMapping = (index: number, patch: Partial<LdapGroupRoleMapping>) => {
    setForm((current) => ({
      ...current,
      groupRoleMap: current.groupRoleMap.map((mapping, mappingIndex) =>
        mappingIndex === index ? { ...mapping, ...patch } : mapping,
      ),
    }));
  };

  const addMapping = () => {
    setForm((current) => ({
      ...current,
      groupRoleMap: [...current.groupRoleMap, { group: "", role: roleOptions[0]?.value ?? "user" }],
    }));
  };

  const removeMapping = (index: number) => {
    setForm((current) => ({
      ...current,
      groupRoleMap: current.groupRoleMap.filter((_mapping, mappingIndex) => mappingIndex !== index),
    }));
  };

  const buildPayload = (): Record<string, unknown> | null => {
    const connectTimeoutMs = parseTimeout(form.connectTimeoutMs);
    const operationTimeoutMs = parseTimeout(form.operationTimeoutMs);
    if (connectTimeoutMs === null || operationTimeoutMs === null) {
      toast({ title: "زمان‌های اتصال باید بین ۱ تا ۳۰ ثانیه باشند", variant: "error" });
      return null;
    }
    const mappings = form.groupRoleMap
      .map((mapping) => ({ group: mapping.group.trim(), role: mapping.role.trim() }))
      .filter((mapping) => mapping.group || mapping.role);
    if (mappings.some((mapping) => !mapping.group || !mapping.role)) {
      toast({ title: "هر نگاشت باید هم گروه و هم نقش داشته باشد", variant: "error" });
      return null;
    }
    return {
      name: form.name.trim(),
      enabled: form.enabled,
      url: form.url.trim(),
      baseDn: form.baseDn.trim(),
      bindDn: form.bindDn.trim(),
      ...(form.bindPassword ? { bindPassword: form.bindPassword } : {}),
      userFilter: form.userFilter.trim(),
      groupAttribute: form.groupAttribute.trim(),
      uniqueIdAttribute: form.uniqueIdAttribute.trim(),
      displayNameAttribute: form.displayNameAttribute.trim(),
      groupRoleMap: mappings,
      jitProvisioning: form.jitProvisioning,
      startTls: form.startTls,
      tlsVerify: form.tlsVerify,
      connectTimeoutMs,
      operationTimeoutMs,
    };
  };

  const save = async () => {
    const payload = buildPayload();
    if (!payload) return;
    setBusy("save");
    try {
      const result = await put<{ ldap: AdminLdapSettings }>("/admin/directory/ldap", payload);
      setForm((current) => ({ ...fromView(result.ldap), bindPassword: "" }));
      toast({ title: "پیکربندی دایرکتوری ذخیره شد", variant: "success" });
      settings.reload();
    } catch (error) {
      toast({
        title: error instanceof Error ? error.message : "ذخیره‌ی پیکربندی ناموفق بود",
        variant: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    try {
      const result = await post<{ result: LdapTestResult }>("/admin/directory/ldap/test", {});
      toast({
        title: result.result.ok
          ? `اتصال برقرار شد (${result.result.elapsedMs} میلی‌ثانیه)`
          : `آزمایش اتصال ناموفق بود: ${result.result.code}`,
        variant: result.result.ok ? "success" : "error",
      });
      settings.reload();
    } catch (error) {
      toast({ title: error instanceof Error ? error.message : "آزمایش اتصال ناموفق بود", variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  const writable = can("settings.write");

  return (
    <div className="np-enter">
      <PageHeader
        title="ارائه‌دهندگان هویت"
        description="ورود با LDAP / Active Directory. رمز حساب سرویس فقط رمزنگاری‌شده ذخیره می‌شود و هرگز بازگردانده نمی‌شود. نگاشت گروه به نقش صریح است؛ مقدار گروه هرگز مستقیماً نقش تعیین نمی‌کند. آزمایش اتصال روی تنظیمات ذخیره‌شده انجام می‌شود."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => settings.reload()} disabled={settings.loading}>
              <RefreshCw /> به‌روزرسانی
            </Button>
            {writable && (
              <Button variant="outline" size="sm" onClick={() => void test()} disabled={busy !== null || !view?.configured}>
                {busy === "test" ? <Loader2 className="animate-spin" /> : <Network />} آزمایش اتصال
              </Button>
            )}
            {writable && (
              <Button size="sm" onClick={() => void save()} disabled={busy !== null}>
                {busy === "save" ? <Loader2 className="animate-spin" /> : <Save />} ذخیره
              </Button>
            )}
          </>
        }
      />

      {settings.loading ? (
        <LoadingPanel />
      ) : settings.error ? (
        <ErrorPanel error={settings.error} onRetry={settings.reload} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid gap-4">
            <Card className="p-4">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="grid size-9 place-items-center rounded-control bg-secondary text-primary">
                    <Users className="size-4" />
                  </span>
                  <div>
                    <h2 className="font-semibold">اتصال LDAP / Active Directory</h2>
                    <p className="text-xs text-muted-foreground">
                      Bind با حساب سرویس، جست‌وجوی کاربر با فیلتر امن و سپس Bind با رمز خود کاربر.
                    </p>
                  </div>
                </div>
                <Badge variant={form.enabled ? "success" : "secondary"}>
                  {form.enabled ? "فعال" : "غیرفعال"}
                </Badge>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="نام نمایشی" htmlFor="ldap-name">
                  <Input id="ldap-name" value={form.name} onChange={(event) => update("name", event.target.value)} disabled={!writable} />
                </Field>
                <div className="flex items-end justify-between gap-3 rounded-control border-line border-border px-3 py-2">
                  <div>
                    <p className="text-sm font-medium">ورود دایرکتوری فعال باشد</p>
                    <p className="text-xs text-muted-foreground">با خاموش بودن، مسیر ورود به‌صورت بسته پاسخ می‌دهد.</p>
                  </div>
                  <Switch
                    checked={form.enabled}
                    onCheckedChange={(checked) => update("enabled", checked)}
                    label="فعال‌سازی ورود دایرکتوری"
                    disabled={!writable}
                  />
                </div>
                <Field label="آدرس سرور" htmlFor="ldap-url" hint="ldaps://dc01.example.com:636 یا ldap://...، در production فقط TLS.">
                  <Input id="ldap-url" dir="ltr" value={form.url} onChange={(event) => update("url", event.target.value)} placeholder="ldaps://dc01.example.com:636" disabled={!writable} />
                </Field>
                <Field label="Base DN" htmlFor="ldap-base-dn">
                  <Input id="ldap-base-dn" dir="ltr" value={form.baseDn} onChange={(event) => update("baseDn", event.target.value)} placeholder="OU=People,DC=example,DC=com" disabled={!writable} />
                </Field>
                <Field label="Bind DN / UPN حساب سرویس" htmlFor="ldap-bind-dn">
                  <Input id="ldap-bind-dn" dir="ltr" value={form.bindDn} onChange={(event) => update("bindDn", event.target.value)} placeholder="CN=svc-netplus,OU=Service,DC=example,DC=com" disabled={!writable} />
                </Field>
                <Field
                  label="رمز حساب سرویس"
                  htmlFor="ldap-bind-password"
                  hint={view?.hasBindPassword ? "رمز ذخیره شده است؛ برای تغییر رمز جدید را وارد کنید." : "رمز فقط رمزنگاری‌شده ذخیره می‌شود."}
                >
                  <Input
                    id="ldap-bind-password"
                    dir="ltr"
                    type="password"
                    autoComplete="new-password"
                    value={form.bindPassword}
                    onChange={(event) => update("bindPassword", event.target.value)}
                    placeholder={view?.hasBindPassword ? "بدون تغییر" : "رمز حساب سرویس"}
                    disabled={!writable}
                  />
                </Field>
                <Field label="فیلتر جست‌وجوی کاربر" htmlFor="ldap-filter" hint="باید شامل {{login}} باشد؛ مقدار ورود به‌صورت RFC 4515 escape می‌شود.">
                  <Input id="ldap-filter" dir="ltr" value={form.userFilter} onChange={(event) => update("userFilter", event.target.value)} disabled={!writable} />
                </Field>
                <Field label="ویژگی گروه‌ها" htmlFor="ldap-group-attribute" hint="برای AD معمولاً memberOf.">
                  <Input id="ldap-group-attribute" dir="ltr" value={form.groupAttribute} onChange={(event) => update("groupAttribute", event.target.value)} disabled={!writable} />
                </Field>
                <Field label="ویژگی شناسه‌ی پایدار" htmlFor="ldap-unique-id" hint="برای AD: objectGUID (هگز)؛ در نبود آن DN استفاده می‌شود.">
                  <Input id="ldap-unique-id" dir="ltr" value={form.uniqueIdAttribute} onChange={(event) => update("uniqueIdAttribute", event.target.value)} disabled={!writable} />
                </Field>
                <Field label="ویژگی نام نمایشی" htmlFor="ldap-display-attribute">
                  <Input id="ldap-display-attribute" dir="ltr" value={form.displayNameAttribute} onChange={(event) => update("displayNameAttribute", event.target.value)} disabled={!writable} />
                </Field>
                <Field label="زمان اتصال (میلی‌ثانیه)" htmlFor="ldap-connect-timeout">
                  <Input id="ldap-connect-timeout" dir="ltr" type="number" min={1000} max={30000} value={form.connectTimeoutMs} onChange={(event) => update("connectTimeoutMs", event.target.value)} disabled={!writable} />
                </Field>
                <Field label="زمان عملیات (میلی‌ثانیه)" htmlFor="ldap-operation-timeout">
                  <Input id="ldap-operation-timeout" dir="ltr" type="number" min={1000} max={30000} value={form.operationTimeoutMs} onChange={(event) => update("operationTimeoutMs", event.target.value)} disabled={!writable} />
                </Field>
                <div className="flex items-center justify-between gap-3 rounded-control border-line border-border px-3 py-2">
                  <div>
                    <p className="text-sm font-medium">StartTLS</p>
                    <p className="text-xs text-muted-foreground">برای ldap://؛ با ldaps:// باید خاموش باشد.</p>
                  </div>
                  <Switch checked={form.startTls} onCheckedChange={(checked) => update("startTls", checked)} label="StartTLS" disabled={!writable} />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-control border-line border-border px-3 py-2">
                  <div>
                    <p className="text-sm font-medium">بررسی گواهی TLS</p>
                    <p className="text-xs text-muted-foreground">در production خاموش‌کردن مجاز نیست.</p>
                  </div>
                  <Switch checked={form.tlsVerify} onCheckedChange={(checked) => update("tlsVerify", checked)} label="بررسی گواهی TLS" disabled={!writable} />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-control border-line border-border px-3 py-2 sm:col-span-2">
                  <div>
                    <p className="text-sm font-medium">ایجاد خودکار حساب (JIT)</p>
                    <p className="text-xs text-muted-foreground">
                      فقط وقتی هیچ حساب محلی با نام کاربری دایرکتوری وجود ندارد. اتصال خودکار به حساب موجود انجام نمی‌شود.
                    </p>
                  </div>
                  <Switch checked={form.jitProvisioning} onCheckedChange={(checked) => update("jitProvisioning", checked)} label="ایجاد خودکار حساب" disabled={!writable} />
                </div>
              </div>
            </Card>

            <Card className="p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold">نگاشت گروه دایرکتوری به نقش</h2>
                  <p className="text-xs text-muted-foreground">
                    گروه می‌تواند DN کامل یا نام CN باشد. هر ورود، نقش‌های حساب متصل را با همین نگاشت همگام می‌کند.
                  </p>
                </div>
                {writable && (
                  <Button variant="outline" size="sm" onClick={addMapping}>
                    <Plus /> نگاشت جدید
                  </Button>
                )}
              </div>
              {form.groupRoleMap.length === 0 ? (
                <p className="rounded-control border-line border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  نگاشتی تعریف نشده است؛ حساب‌های دایرکتوری بدون نقش مدیریتی وارد می‌شوند.
                </p>
              ) : (
                <div className="grid gap-2">
                  {form.groupRoleMap.map((mapping, index) => (
                    <div key={`${index}-${mapping.group}`} className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_220px_auto]">
                      <Field label="گروه" htmlFor={`ldap-group-${index}`}>
                        <Input
                          id={`ldap-group-${index}`}
                          dir="ltr"
                          aria-label={`گروه ${index + 1}`}
                          value={mapping.group}
                          onChange={(event) => updateMapping(index, { group: event.target.value })}
                          placeholder="CN=NetPlus Admins,OU=Groups,DC=example,DC=com"
                          disabled={!writable}
                        />
                      </Field>
                      <Field label="نقش" htmlFor={`ldap-role-${index}`}>
                        {roleOptions.length > 0 ? (
                          <Select
                            id={`ldap-role-${index}`}
                            aria-label={`نقش ${index + 1}`}
                            options={roleOptions}
                            value={mapping.role}
                            onChange={(event) => updateMapping(index, { role: event.target.value })}
                            disabled={!writable}
                          />
                        ) : (
                          <Input
                            id={`ldap-role-${index}`}
                            dir="ltr"
                            aria-label={`نقش ${index + 1}`}
                            value={mapping.role}
                            onChange={(event) => updateMapping(index, { role: event.target.value })}
                            placeholder="role_key"
                            disabled={!writable}
                          />
                        )}
                      </Field>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => removeMapping(index)}
                        aria-label="حذف نگاشت"
                        disabled={!writable}
                      >
                        <Trash2 className="size-4 text-destructive" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <div className="grid content-start gap-4">
            <Card className="p-4">
              <h2 className="mb-3 flex items-center gap-2 font-semibold">
                <ShieldCheck className="size-4 text-primary" /> وضعیت
              </h2>
              <dl className="grid gap-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">پیکربندی</dt>
                  <dd><Badge variant={view?.configured ? "brand" : "secondary"}>{view?.configured ? "ذخیره شده" : "ذخیره نشده"}</Badge></dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">ورود دایرکتوری</dt>
                  <dd><Badge variant={view?.enabled ? "success" : "secondary"}>{view?.enabled ? "فعال" : "غیرفعال"}</Badge></dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">رمز ذخیره‌شده</dt>
                  <dd><Badge variant={view?.hasBindPassword ? "success" : "warning"}>{view?.hasBindPassword ? "بله" : "خیر"}</Badge></dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">ایجاد خودکار</dt>
                  <dd><Badge variant={view?.jitProvisioning ? "warning" : "outline"}>{view?.jitProvisioning ? "روشن" : "خاموش"}</Badge></dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">آخرین آزمایش</dt>
                  <dd className="text-xs">{view?.lastTestAt ? formatDate(view.lastTestAt, locale) : "—"}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">نتیجه‌ی آزمایش</dt>
                  <dd>
                    {view?.lastTestOk === true ? (
                      <Badge variant="success" className="gap-1"><CheckCircle2 className="size-3" /> موفق</Badge>
                    ) : view?.lastTestOk === false ? (
                      <Badge variant="destructive" className="gap-1"><XCircle className="size-3" /> {view?.lastErrorCode ?? "ناموفق"}</Badge>
                    ) : (
                      <Badge variant="outline">آزمایش نشده</Badge>
                    )}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">آخرین به‌روزرسانی</dt>
                  <dd className="text-xs">{view?.updatedAt ? formatDate(view.updatedAt, locale) : "—"}</dd>
                </div>
              </dl>
            </Card>

            <Card className="border-warning/40 bg-warning/5 p-4">
              <h2 className="mb-2 flex items-center gap-2 font-semibold"><ShieldAlert className="size-4 text-warning" /> محدودیت‌های این نسخه</h2>
              <ul className="list-disc space-y-1.5 ps-4 text-xs leading-6 text-muted-foreground">
                <li>ورود دومرحله‌ای محلی روی حساب دایرکتوری پشتیبانی نمی‌شود؛ در این حالت نشست صادر نمی‌شود و پیام روشن برگردانده می‌شود.</li>
                <li>گروه‌های تودرتوی AD (nested groups) و گروه اصلی حساب (primary group) در memberOf دیده نمی‌شوند؛ این برش فقط عضویت مستقیم را نگاشت می‌کند.</li>
                <li>اتصال به AD واقعی/Entra هنوز پذیرش نشده است؛ این بخش با دایرکتوری آزمایشی محلی آزموده می‌شود.</li>
                <li>فقط simple bind روی TLS پیاده شده است؛ Kerberos / Windows Integrated Authentication در این برش وجود ندارد.</li>
                <li>حساب محلی موجود با نام کاربری یکسان به‌صورت خودکار متصل نمی‌شود تا ارتقای سطح دسترسی رخ ندهد.</li>
              </ul>
            </Card>

            <Card className="p-4">
              <h2 className="mb-2 flex items-center gap-2 font-semibold"><KeyRound className="size-4 text-primary" /> امنیت</h2>
              <p className="text-xs leading-6 text-muted-foreground">
                فیلتر ورود با قواعد RFC 4515 escape می‌شود، جست‌وجو باید دقیقاً یک کاربر برگرداند، و خطاهای دایرکتوری فقط با کد پایدار
                ثبت می‌شوند. رمز حساب سرویس با AES-256-GCM ذخیره می‌شود و در هیچ پاسخ API بازگردانده نمی‌شود.
              </p>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
