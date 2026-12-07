import * as React from "react";
import { Activity, AlertTriangle, Globe2, KeyRound, Loader2, Network, RefreshCw, Save, ShieldAlert, ShieldCheck, TestTube2 } from "lucide-react";
import { Badge, Button, Field, Input, Select, Textarea, useToast } from "@netplus/ui";
import { ApiError, post, put } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import type { AuditEvent } from "../../lib/types";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, StatCard, StatusBadge } from "../../components/common";
import { WorkingHoursPanel } from "../../components/WorkingHoursPanel";
import { SecurityPosturePanel } from "../../components/SecurityPosturePanel";
import { TrustedDevicesPanel } from "../../components/TrustedDevicesPanel";

interface Summary {
  failedLogins24h: number;
  lockedAccounts: number;
  criticalEvents7d: number;
  topSecurityActions: { action: string; count: number }[];
}

type NetworkMode = "disabled" | "allowlist" | "denylist";
type CountryPolicy = "disabled" | "allow" | "deny";

interface NetworkSettings {
  mode: NetworkMode;
  cidrs: string[];
  countryPolicy: CountryPolicy;
  countryCodes: string[];
  updatedAt?: string | null;
  updatedBy?: string | null;
}

interface GeoResolverStatus {
  kind: "unavailable" | "maxmind-mmdb";
  state: "available" | "not_configured" | "missing" | "invalid";
  available: boolean;
  configured: boolean;
  databasePath: string | null;
  databaseType: string | null;
  buildEpoch: number | null;
  error: string | null;
}

interface NetworkResponse {
  settings: NetworkSettings;
  resolver: GeoResolverStatus;
  warnings: string[];
  enforcement: {
    requestIp: string;
    requestSource: string;
    loopbackBypass: boolean;
    trustedProxyCount: number;
    allowed: boolean;
    reason: string;
  };
}

interface NetworkTestResult {
  ip: string;
  allowed: boolean;
  reason: string;
  country: string | null;
  matchedCidr: string | null;
  loopbackBypassApplied: boolean;
  resolver: GeoResolverStatus;
  warnings: string[];
}

const MODE_LABELS: Record<NetworkMode, string> = {
  disabled: "غیرفعال",
  allowlist: "فقط فهرست مجاز",
  denylist: "فهرست مسدود",
};

const COUNTRY_LABELS: Record<CountryPolicy, string> = {
  disabled: "غیرفعال",
  allow: "فقط کشورهای مجاز",
  deny: "کشورهای مسدود",
};

const RESOLVER_STATE_LABELS: Record<GeoResolverStatus["state"], string> = {
  available: "در دسترس",
  not_configured: "پیکربندی نشده",
  missing: "فایل یافت نشد",
  invalid: "پایگاه/خواننده نامعتبر",
};

function splitCidrs(value: string): string[] {
  return value
    .split(/[\n,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function splitCountryCodes(value: string): string[] {
  return value
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toUpperCase())
    .filter(Boolean);
}

function detailText(details: unknown): string | null {
  if (!details || typeof details !== "object") return null;
  const record = details as Record<string, unknown>;
  const parts: string[] = [];
  if (Array.isArray(record.invalidCidrs)) parts.push(...record.invalidCidrs.map(String));
  if (Array.isArray(record.invalidCountryCodes)) parts.push(...record.invalidCountryCodes.map(String));
  return parts.length ? parts.join("، ") : null;
}

export function SecurityPage() {
  const { t, locale, digits } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const canWrite = can("security.write");
  const summary = useApi<Summary>("/admin/security/summary");
  const events = useApi<{ events: AuditEvent[]; meta: { total: number } }>("/admin/security/events?pageSize=50");
  const capabilities = useApi<{ capabilities: Record<string, boolean> }>("/admin/capabilities");
  const network = useApi<NetworkResponse>("/admin/security/network");

  const [mode, setMode] = React.useState<NetworkMode>("disabled");
  const [cidrsText, setCidrsText] = React.useState("");
  const [countryPolicy, setCountryPolicy] = React.useState<CountryPolicy>("disabled");
  const [countryCodesText, setCountryCodesText] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [formError, setFormError] = React.useState<{ message: string; details?: string | null } | null>(null);
  const [lockout, setLockout] = React.useState<{ message: string; details?: unknown } | null>(null);
  const [testIp, setTestIp] = React.useState("");
  const [testResult, setTestResult] = React.useState<NetworkTestResult | null>(null);
  const [dirty, setDirty] = React.useState(false);

  React.useEffect(() => {
    const data = network.data;
    if (!data) return;
    setMode(data.settings.mode);
    setCidrsText(data.settings.cidrs.join("\n"));
    setCountryPolicy(data.settings.countryPolicy);
    setCountryCodesText(data.settings.countryCodes.join(", "));
    setTestIp((current) => current || data.enforcement.requestIp);
    setDirty(false);
  }, [network.data]);

  const refresh = () => {
    summary.reload();
    events.reload();
    capabilities.reload();
    network.reload();
  };

  const save = async (confirmLockout: boolean) => {
    setSaving(true);
    setFormError(null);
    try {
      const result = await put<NetworkResponse & { saved: boolean; lockoutWarning: boolean; reason: string }>("/admin/security/network", {
        mode,
        cidrs: splitCidrs(cidrsText),
        countryPolicy,
        countryCodes: splitCountryCodes(countryCodesText),
        confirmLockout,
      });
      setLockout(null);
      setTestResult(null);
      setDirty(false);
      network.setData(result);
      // A confirmed lockout intentionally blocks this browser; do not fire
      // follow-up requests that would only paint avoidable 403 errors.
      if (!result.lockoutWarning) {
        summary.reload();
        events.reload();
      }
      toast({ title: "سیاست دسترسی شبکه ذخیره شد", variant: "success" });
      if (result.lockoutWarning) {
        toast({
          title: "هشدار: دسترسی نشانی فعلی با این سیاست قطع می‌شود",
          description: "برای بازگردانی، از کنسول محلی یا پایگاه داده استفاده کنید.",
          variant: "error",
        });
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === "ACCESS_POLICY_LOCKOUT") {
        setLockout({ message: error.message, details: error.details });
      } else if (error instanceof ApiError) {
        setFormError({ message: error.message, details: detailText(error.details) });
      } else {
        setFormError({ message: "ذخیره‌ی سیاست دسترسی ناموفق بود" });
      }
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setFormError(null);
    try {
      const result = await post<NetworkTestResult>("/admin/security/network/test", testIp.trim() ? { ip: testIp.trim() } : {});
      setTestResult(result);
    } catch (error) {
      setTestResult(null);
      setFormError({ message: error instanceof Error ? error.message : "آزمایش سیاست ناموفق بود" });
    } finally {
      setTesting(false);
    }
  };

  const resolver = network.data?.resolver;
  const enforcement = network.data?.enforcement;
  const modeLabel = MODE_LABELS[mode];
  const countryLabel = COUNTRY_LABELS[countryPolicy];
  const warnings = network.data?.warnings ?? [];
  const invalid = formError?.details;

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.security")}
        description="نمای امنیتی مبتنی بر رویدادهای واقعی: تلاش‌های ورود، قفل حساب‌ها و اقدامات حساس. سیاست شبکه در سرور اعمال می‌شود و پنهان‌کردن دکمه هرگز جایگزین کنترل واقعی نیست."
        actions={
          <Button variant="outline" size="sm" onClick={refresh}>
            <RefreshCw /> به‌روزرسانی
          </Button>
        }
      />
      <WorkingHoursPanel canWrite={canWrite} />
      <SecurityPosturePanel />
      <TrustedDevicesPanel canWrite={canWrite} />
      <div className="dashboard-grid">
        <StatCard label="ورود ناموفق ۲۴ ساعت" value={digits(summary.data?.failedLogins24h ?? 0)} tone={(summary.data?.failedLogins24h ?? 0) > 0 ? "warning" : "default"} hint="شامل رمز نادرست و کد دومرحله‌ای نادرست" />
        <StatCard label="حساب‌های قفل‌شده" value={digits(summary.data?.lockedAccounts ?? 0)} tone={(summary.data?.lockedAccounts ?? 0) > 0 ? "danger" : "default"} />
        <StatCard label="رویداد بحرانی (۷ روز)" value={digits(summary.data?.criticalEvents7d ?? 0)} tone={(summary.data?.criticalEvents7d ?? 0) > 0 ? "danger" : "success"} />
        <StatCard label="نشست‌های فعال" value={digits(events.data?.meta.total ?? 0)} hint="رویدادهای امنیتی ثبت‌شده" />
      </div>

      <section className="mt-4 overflow-hidden rounded-surface border-line border-border bg-card" aria-labelledby="network-policy-heading">
        <div className="flex flex-col gap-2 border-b border-border bg-card/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="network-policy-heading" className="flex items-center gap-2 text-sm font-semibold">
            <Network className="size-4 text-brand" aria-hidden="true" /> کنترل دسترسی شبکه
            {dirty && <Badge variant="warning">تغییرات ذخیره‌نشده</Badge>}
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={mode === "disabled" ? "outline" : "warning"}>{modeLabel}</Badge>
            <Badge variant={countryPolicy === "disabled" ? "outline" : "warning"}>{countryLabel}</Badge>
            <Badge variant={resolver?.available ? "success" : resolver?.state === "not_configured" ? "outline" : "warning"}>
              GeoIP: {resolver ? RESOLVER_STATE_LABELS[resolver.state] : "—"}
            </Badge>
          </div>
        </div>

        {network.loading ? (
          <div className="p-4"><LoadingPanel /></div>
        ) : network.error ? (
          <div className="p-4"><ErrorPanel error={network.error} onRetry={network.reload} /></div>
        ) : (
          <>
            <div className="grid gap-5 p-4 lg:grid-cols-2">
              <div className="space-y-4">
                <Field label="حالت سیاست IP" htmlFor="network-mode" hint="فهرست مجاز یا مسدود، بر پایه‌ی CIDRهای IPv4 و IPv6. حالت غیرفعال فقط سیاست IP را خاموش می‌کند.">
                  <Select
                    id="network-mode"
                    value={mode}
                    disabled={!canWrite || saving}
                    onChange={(event) => {
                      setMode(event.target.value as NetworkMode);
                      setDirty(true);
                    }}
                    options={[
                      { value: "disabled", label: "غیرفعال" },
                      { value: "allowlist", label: "فقط فهرست مجاز (allowlist)" },
                      { value: "denylist", label: "فهرست مسدود (denylist)" },
                    ]}
                  />
                </Field>

                <Field
                  label="فهرست CIDR"
                  htmlFor="network-cidrs"
                  hint="هر خط یک CIDR؛ مثال: 192.168.10.0/24 یا 2001:db8::/32. یک IP بدون / به‌صورت میزبان کامل (/32 یا /128) پذیرفته می‌شود."
                >
                  <Textarea
                    id="network-cidrs"
                    dir="ltr"
                    className="mono min-h-32 text-xs"
                    value={cidrsText}
                    disabled={!canWrite || saving}
                    spellCheck={false}
                    placeholder={"192.168.10.0/24\n2001:db8::/32"}
                    onChange={(event) => {
                      setCidrsText(event.target.value);
                      setDirty(true);
                    }}
                  />
                </Field>

                <Field label="سیاست جغرافیایی" htmlFor="network-country-policy" hint="برای اعمال واقعی، یک پایگاه MaxMind MMDB محلی و بسته‌ی اختیاری maxmind لازم است. داده‌ی ساختگی همراه محصول نیست.">
                  <Select
                    id="network-country-policy"
                    value={countryPolicy}
                    disabled={!canWrite || saving}
                    onChange={(event) => {
                      setCountryPolicy(event.target.value as CountryPolicy);
                      setDirty(true);
                    }}
                    options={[
                      { value: "disabled", label: "غیرفعال" },
                      { value: "allow", label: "فقط کشورهای مجاز" },
                      { value: "deny", label: "کشورهای مسدود" },
                    ]}
                  />
                </Field>

                <Field
                  label="کدهای کشور"
                  htmlFor="network-country-codes"
                  hint="کد دوحرفی ISO 3166-1؛ با کاما یا فاصله جدا کنید. مثال: IR, DE"
                >
                  <Textarea
                    id="network-country-codes"
                    dir="ltr"
                    className="mono min-h-16 text-xs"
                    value={countryCodesText}
                    disabled={!canWrite || saving || countryPolicy === "disabled"}
                    spellCheck={false}
                    placeholder="IR, DE"
                    onChange={(event) => {
                      setCountryCodesText(event.target.value);
                      setDirty(true);
                    }}
                  />
                </Field>
              </div>

              <div className="space-y-4">
                <div className="rounded-control border-line border-border bg-background/40 p-3">
                  <h3 className="flex items-center gap-2 text-xs font-semibold">
                    <Globe2 className="size-4 text-primary" aria-hidden="true" /> وضعیت پایگاه GeoIP
                    <Badge variant={resolver?.available ? "success" : resolver?.state === "not_configured" ? "outline" : "warning"}>
                      {resolver ? RESOLVER_STATE_LABELS[resolver.state] : "—"}
                    </Badge>
                  </h3>
                  <dl className="mt-2 space-y-1 text-[11px] text-muted-foreground">
                    <div className="flex justify-between gap-2"><dt>وضعیت</dt><dd className="mono" dir="ltr">{resolver?.state ?? "not_configured"}</dd></div>
                    <div className="flex justify-between gap-2"><dt>نوع</dt><dd className="mono" dir="ltr">{resolver?.kind ?? "unavailable"}</dd></div>
                    <div className="flex justify-between gap-2"><dt>مسیر پیکربندی‌شده</dt><dd className="mono max-w-[70%] truncate" dir="ltr">{resolver?.databasePath ?? "—"}</dd></div>
                    <div className="flex justify-between gap-2"><dt>نوع پایگاه</dt><dd className="mono" dir="ltr">{resolver?.databaseType ?? "—"}</dd></div>
                  </dl>
                  <p className="mt-2 text-[11px] leading-6 text-muted-foreground">
                    {resolver?.available
                      ? "کشورها فقط از فایل محلی خوانده می‌شوند؛ هیچ درخواست شبکه‌ای برای GeoIP انجام نمی‌شود."
                      : resolver?.error ?? "GEOIP_MMDB_PATH پیکربندی نشده است. اگر سیاست جغرافیایی فعال باشد، درخواست‌ها به‌صورت بسته رد می‌شوند."}
                  </p>
                  {resolver?.available && resolver.databaseType?.toLowerCase().includes("dbip") && (
                    <p className="mt-1 text-[10px] leading-5 text-muted-foreground">
                      <a href="https://db-ip.com" target="_blank" rel="noreferrer" className="underline hover:text-foreground">
                        IP Geolocation by DB-IP
                      </a>{" "}
                      · داده تحت CC BY 4.0
                    </p>
                  )}
                  {resolver?.available && resolver.databaseType?.toLowerCase().includes("geolite2") && (
                    <p className="mt-1 text-[10px] leading-5 text-muted-foreground">
                      This product includes GeoLite2 data created by MaxMind, available from{" "}
                      <a href="https://www.maxmind.com" target="_blank" rel="noreferrer" className="underline hover:text-foreground">maxmind.com</a>.
                    </p>
                  )}
                  {!resolver?.available && (
                    <p className="mt-1 text-[10px] leading-5 text-muted-foreground">
                      برای داده‌ی واقعی: <span className="mono" dir="ltr">npx tsx scripts/geoip/update-geoip.ts --provider dbip --accept-license</span> سپس مسیر چاپ‌شده را در{" "}
                      <span className="mono" dir="ltr">GEOIP_MMDB_PATH</span> قرار دهید. داده‌ی ساختگی همراه محصول نیست.
                    </p>
                  )}
                </div>

                {warnings.length > 0 && (
                  <div className="rounded-control border-line border-warning/40 bg-warning/5 p-3" role="status">
                    <h3 className="flex items-center gap-2 text-xs font-semibold text-warning">
                      <AlertTriangle className="size-4" aria-hidden="true" /> هشدارهای سیاست
                    </h3>
                    <ul className="mt-2 list-disc space-y-1 ps-5 text-[11px] leading-6 text-muted-foreground">
                      {warnings.map((warning) => <li key={warning}>{warning}</li>)}
                    </ul>
                  </div>
                )}

                <div className="rounded-control border-line border-border bg-background/40 p-3">
                  <h3 className="text-xs font-semibold">وضعیت درخواست فعلی</h3>
                  <dl className="mt-2 space-y-1 text-[11px] text-muted-foreground">
                    <div className="flex justify-between gap-2"><dt>نشانی مؤثر</dt><dd className="mono" dir="ltr">{enforcement?.requestIp ?? "—"}</dd></div>
                    <div className="flex justify-between gap-2"><dt>منبع</dt><dd className="mono" dir="ltr">{enforcement?.requestSource ?? "—"}</dd></div>
                    <div className="flex justify-between gap-2"><dt>تصمیم فعلی</dt><dd><Badge variant={enforcement?.allowed ? "success" : "destructive"}>{enforcement?.allowed ? "مجاز" : "مسدود"}</Badge></dd></div>
                    <div className="flex justify-between gap-2"><dt>عبور لوپ‌بک</dt><dd>{enforcement?.loopbackBypass ? "فعال (bootstrap)" : "غیرفعال"}</dd></div>
                    <div className="flex justify-between gap-2"><dt>پروکسی‌های مورد اعتماد</dt><dd>{digits(enforcement?.trustedProxyCount ?? 0)}</dd></div>
                  </dl>
                </div>

                <div className="rounded-control border-line border-border bg-background/40 p-3">
                  <h3 className="flex items-center gap-2 text-xs font-semibold">
                    <TestTube2 className="size-4 text-primary" aria-hidden="true" /> آزمایش سیاست
                  </h3>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
                    <Field label="نشانی IP آزمایشی" htmlFor="network-test-ip" className="min-w-0 flex-1">
                      <Input
                        id="network-test-ip"
                        dir="ltr"
                        className="mono"
                        value={testIp}
                        onChange={(event) => setTestIp(event.target.value)}
                        placeholder="203.0.113.5"
                      />
                    </Field>
                    <Button variant="outline" onClick={test} disabled={testing}>
                      {testing ? <Loader2 className="animate-spin" /> : <TestTube2 />} آزمایش
                    </Button>
                  </div>
                  {testResult && (
                    <div className="mt-3 rounded-control border-line border-border p-2 text-[11px]" aria-live="polite">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={testResult.allowed ? "success" : "destructive"}>{testResult.allowed ? "مجاز" : "مسدود"}</Badge>
                        <span className="mono text-muted-foreground" dir="ltr">{testResult.reason}</span>
                        {testResult.country && <Badge variant="outline">{testResult.country}</Badge>}
                        {testResult.matchedCidr && <span className="mono text-muted-foreground" dir="ltr">{testResult.matchedCidr}</span>}
                      </div>
                      <p className="mt-1 text-muted-foreground">
                        نشانی آزمایش‌شده: <span className="mono" dir="ltr">{testResult.ip}</span>
                        {testResult.loopbackBypassApplied ? " · عبور لوپ‌بک اعمال شد" : ""}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {lockout && (
              <div className="mx-4 mb-4 rounded-control border-line border-destructive/40 bg-destructive/5 p-3" role="alert">
                <h3 className="flex items-center gap-2 text-xs font-semibold text-destructive">
                  <ShieldAlert className="size-4" aria-hidden="true" /> قطع دسترسی تأییدنشده
                </h3>
                <p className="mt-1 text-[11px] leading-6 text-muted-foreground">{lockout.message}</p>
                {typeof lockout.details === "object" && lockout.details !== null && (
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    تصمیم: <span className="mono" dir="ltr">{String((lockout.details as Record<string, unknown>).reason ?? "—")}</span> · IP:{" "}
                    <span className="mono" dir="ltr">{String((lockout.details as Record<string, unknown>).ip ?? "—")}</span>
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button variant="destructive" size="sm" onClick={() => save(true)} disabled={!canWrite || saving}>
                    <ShieldAlert /> تأیید و ذخیره با قطع دسترسی
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setLockout(null)}>انصراف</Button>
                </div>
                <p className="mt-2 text-[10px] leading-5 text-muted-foreground">
                  فقط در صورتی تأیید کنید که از کنسول محلی یا مسیر بازیابی پایگاه داده مطمئن هستید. عبور لوپ‌بک (در صورت فعال بودن) دسترسی محلی را حفظ می‌کند.
                </p>
              </div>
            )}

            {formError && (
              <div className="mx-4 mb-4 rounded-control border-line border-destructive/40 bg-destructive/5 p-3" role="alert">
                <p className="text-xs font-medium text-destructive">ذخیره یا آزمایش انجام نشد</p>
                <p className="mt-1 text-[11px] text-muted-foreground">{formError.message}</p>
                {invalid && <p className="mt-1 mono text-[10px] text-muted-foreground" dir="ltr">{invalid}</p>}
              </div>
            )}

            <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-2xl text-[10px] leading-5 text-muted-foreground">
                سیاست در هر درخواست API و در اجرا/اتصال مجدد نشست اعمال می‌شود. هر رد شدن با IP، دلیل و وضعیت resolver در رویدادهای امنیتی ثبت می‌شود.
                ذخیره‌ی سیاستی که نشانی فعلی شما را مسدود کند، بدون تأیید صریح رد می‌شود.
              </p>
              <Button onClick={() => save(false)} disabled={!canWrite || saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />} ذخیره سیاست
              </Button>
            </div>
            {!canWrite && <p className="px-4 pb-4 text-[10px] text-muted-foreground">برای تغییر سیاست، مجوز security.write لازم است.</p>}
          </>
        )}
      </section>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.4fr_0.6fr]">
        <div className="overflow-hidden rounded-surface border-line border-border">
          <div className="flex items-center justify-between border-b border-border bg-card/50 px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><ShieldAlert className="size-4 text-warning" /> رویدادهای امنیتی</h2>
            <Badge variant="secondary">{digits(events.data?.meta.total ?? 0)}</Badge>
          </div>
          {events.loading ? (
            <LoadingPanel />
          ) : events.error ? (
            <div className="p-4"><ErrorPanel error={events.error} onRetry={events.reload} /></div>
          ) : !events.data?.events.length ? (
            <div className="p-4"><EmptyPanel title="رویداد امنیتی ثبت نشده" description="پس از ورودهای ناموفق یا اقدامات حساس، رویدادها اینجا نمایش داده می‌شوند." /></div>
          ) : (
            <div className="scrollbar-thin max-h-[34rem] overflow-y-auto" role="region" aria-label="رویدادهای امنیتی" tabIndex={0}>
              <table className="w-full text-xs">
                <caption className="sr-only">رویدادهای امنیتی</caption>
                <thead className="sticky top-0 bg-card/95 backdrop-blur">
                  <tr className="border-b border-border text-muted-foreground">
                    <th scope="col" className="px-3 py-2 text-start font-medium">زمان</th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">کنش</th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">کنشگر</th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">شدت</th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">IP</th>
                  </tr>
                </thead>
                <tbody>
                  {events.data.events.map((event) => (
                    <tr key={event.id} className="border-b border-border/60 last:border-0">
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{formatDate(event.created_at, locale)}</td>
                      <td className="px-3 py-2"><span className="mono text-[11px]" dir="ltr">{event.action}</span></td>
                      <td className="px-3 py-2">{event.actor_label || "—"}</td>
                      <td className="px-3 py-2"><StatusBadge status={event.severity} /></td>
                      <td className="mono px-3 py-2 text-[10px]" dir="ltr">{event.ip || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div className="rounded-surface border-line border-border bg-card p-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><KeyRound className="size-4 text-primary" /> وضعیت ورود</h2>
            <ul className="space-y-2 text-xs text-muted-foreground">
              <li className="flex items-center justify-between"><span>سیاست رمز</span><Badge variant="success">حداقل ۱۲ نویسه</Badge></li>
              <li className="flex items-center justify-between"><span>قفل حساب</span><Badge variant="success">۵ تلاش / ۱۵ دقیقه</Badge></li>
              <li className="flex items-center justify-between"><span>MFA (TOTP)</span><Badge variant="success">فعال</Badge></li>
              <li className="flex items-center justify-between"><span>WebAuthn / Passkey</span><Badge variant={capabilities.data?.capabilities?.passkeys ? "success" : "outline"}>{capabilities.data?.capabilities?.passkeys ? "قابل استفاده" : "غیرفعال"}</Badge></li>
              <li className="flex items-center justify-between"><span>ضبط نشست</span><Badge variant={capabilities.data?.capabilities?.sessionRecording ? "success" : "outline"}>{capabilities.data?.capabilities?.sessionRecording ? "فعال (سیاستی)" : "غیرفعال"}</Badge></li>
              <li className="flex items-center justify-between"><span>محدودیت جغرافیایی</span><Badge variant={countryPolicy === "disabled" ? "outline" : "success"}>{countryLabel}</Badge></li>
              <li className="flex items-center justify-between"><span>محدودیت IP</span><Badge variant={mode === "disabled" ? "outline" : "success"}>{modeLabel}</Badge></li>
            </ul>
            <p className="mt-3 text-[10px] leading-5 text-muted-foreground">
              پاسکی اختیاری است و به پشتیبانی مرورگر و دامنه‌ی معتبر (HTTPS) وابسته است؛ ورود با رمز و TOTP همچنان فعال می‌ماند.
            </p>
            {resolver && !resolver.available && (
              <p className="mt-1 text-[10px] leading-5 text-warning">
                GeoIP در دسترس نیست؛ سیاست جغرافیایی تا نصب یک MMDB واقعی به‌صورت بسته عمل می‌کند.
              </p>
            )}
          </div>
          <div className="rounded-surface border-line border-warning/30 bg-warning/5 p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-warning"><AlertTriangle className="size-4" /> مرزهای امنیتی</h2>
            <p className="mt-2 text-[11px] leading-6 text-muted-foreground">
              سیاست‌های دسترسی در کنترل‌پلین و عامل اجرا اعمال می‌شوند. جداسازی سیستم‌عامل‌محور برنامه‌ها نیازمند سرویس ویندوز، توکن محدود و Job Object است و تا تکمیل آن، به‌عنوان کنترل کامل تبلیغ نمی‌شود.
            </p>
          </div>
          <div className="rounded-surface border-line border-border bg-card p-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-brand" /> قابلیت‌های فعال</h2>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(capabilities.data?.capabilities ?? {})
                .filter(([, enabled]) => enabled)
                .map(([key]) => <Badge key={key} variant="success">{key}</Badge>)}
            </div>
            <h2 className="mb-2 mt-4 flex items-center gap-2 text-sm font-semibold"><Activity className="size-4 text-muted-foreground" /> غیرفعال</h2>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(capabilities.data?.capabilities ?? {})
                .filter(([, enabled]) => !enabled)
                .map(([key]) => <Badge key={key} variant="outline">{key}</Badge>)}
            </div>
          </div>
        </div>
      </div>
      <p className="mt-3 text-[10px] text-muted-foreground">تعداد اقدامات امنیتی برتر ۷ روز: {summary.data?.topSecurityActions?.map((item) => `${item.action} (${item.count})`).join(" · ") || "—"}</p>
    </div>
  );
}
