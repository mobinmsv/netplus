import * as React from "react";
import { Clock, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Field, Input, Select, useToast } from "@netplus/ui";
import { ApiError, del, post, put } from "../lib/api";
import { useApi } from "../lib/useApi";

type PrincipalType = "organization" | "user" | "group";

interface WorkingWindowRow {
  id: string;
  principalType: PrincipalType;
  principalId: string | null;
  days: number[];
  start: string;
  end: string;
  timezone: string;
  enabled: boolean;
}

interface UsersResponse {
  users: { id: string; username: string; displayName: string }[];
}

interface GroupsResponse {
  groups: { id: string; name: string }[];
}

const DAYS: { value: number; label: string }[] = [
  { value: 6, label: "شنبه" },
  { value: 0, label: "یکشنبه" },
  { value: 1, label: "دوشنبه" },
  { value: 2, label: "سه‌شنبه" },
  { value: 3, label: "چهارشنبه" },
  { value: 4, label: "پنجشنبه" },
  { value: 5, label: "جمعه" },
];

const DAY_LABELS = new Map(DAYS.map((day) => [day.value, day.label]));

const PRINCIPAL_LABELS: Record<PrincipalType, string> = {
  organization: "کل سازمان",
  user: "کاربر",
  group: "گروه",
};

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

/**
 * SEC-004: organization/group/user security working hours. The server merges
 * every applicable window with "the stricter rule wins"; this panel only edits
 * the policy, it is not the enforcement point.
 */
export function WorkingHoursPanel({ canWrite }: { canWrite: boolean }): React.JSX.Element {
  const { toast } = useToast();
  const windows = useApi<{ windows: WorkingWindowRow[] }>("/admin/security/working-hours");
  const users = useApi<UsersResponse>("/admin/users?page=1&pageSize=100");
  const groups = useApi<GroupsResponse>("/admin/groups");

  const [principalType, setPrincipalType] = React.useState<PrincipalType>("organization");
  const [principalId, setPrincipalId] = React.useState("");
  const [days, setDays] = React.useState<number[]>([6, 0, 1, 2, 3]);
  const [start, setStart] = React.useState("08:00");
  const [end, setEnd] = React.useState("18:00");
  const [timezone, setTimezone] = React.useState("Asia/Tehran");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const reset = () => {
    setPrincipalType("organization");
    setPrincipalId("");
    setDays([6, 0, 1, 2, 3]);
    setStart("08:00");
    setEnd("18:00");
    setTimezone("Asia/Tehran");
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await post("/admin/security/working-hours", {
        principalType,
        principalId: principalType === "organization" ? null : principalId || null,
        days,
        start,
        end,
        timezone: timezone.trim(),
        enabled: true,
      });
      reset();
      windows.reload();
      toast({ title: "بازه‌ی کاری ذخیره شد", variant: "success" });
    } catch (caught) {
      setError(messageOf(caught, "ذخیره‌ی بازه‌ی کاری ناموفق بود"));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (row: WorkingWindowRow) => {
    setBusy(true);
    setError(null);
    try {
      await put(`/admin/security/working-hours/${row.id}`, {
        principalType: row.principalType,
        principalId: row.principalId,
        days: row.days,
        start: row.start,
        end: row.end,
        timezone: row.timezone,
        enabled: !row.enabled,
      });
      windows.reload();
    } catch (caught) {
      setError(messageOf(caught, "تغییر وضعیت ناموفق بود"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row: WorkingWindowRow) => {
    setBusy(true);
    setError(null);
    try {
      await del(`/admin/security/working-hours/${row.id}`);
      windows.reload();
    } catch (caught) {
      setError(messageOf(caught, "حذف ناموفق بود"));
    } finally {
      setBusy(false);
    }
  };

  const principalName = (row: WorkingWindowRow): string => {
    if (row.principalType === "organization") return "کل سازمان";
    if (row.principalType === "user") {
      const found = users.data?.users.find((item) => item.id === row.principalId);
      return found ? found.displayName || found.username : "کاربر";
    }
    const found = groups.data?.groups.find((item) => item.id === row.principalId);
    return found ? found.name : "گروه";
  };

  const principalOptions = React.useMemo(
    () => [
      { value: "organization", label: "کل سازمان" },
      { value: "user", label: "کاربر" },
      { value: "group", label: "گروه" },
    ],
    [],
  );
  const userOptions = React.useMemo(
    () => [{ value: "", label: "انتخاب کنید…" }, ...(users.data?.users ?? []).map((user) => ({ value: user.id, label: user.displayName || user.username }))],
    [users.data],
  );
  const groupOptions = React.useMemo(
    () => [{ value: "", label: "انتخاب کنید…" }, ...(groups.data?.groups ?? []).map((group) => ({ value: group.id, label: group.name }))],
    [groups.data],
  );

  const valid =
    days.length > 0 &&
    TIME_PATTERN.test(start) &&
    TIME_PATTERN.test(end) &&
    (principalType === "organization" || principalId.length > 0);

  return (
    <section className="mt-4 overflow-hidden rounded-surface border-line border-border bg-card" aria-labelledby="working-hours-heading">
      <div className="flex items-center justify-between border-b border-border bg-card/50 px-4 py-3">
        <h2 id="working-hours-heading" className="flex items-center gap-2 text-sm font-semibold">
          <Clock className="size-4 text-brand" aria-hidden="true" /> ساعات کاری امنیتی
        </h2>
        <Badge variant={windows.data?.windows.length ? "warning" : "outline"}>
          {windows.data?.windows.length ? `${windows.data.windows.length} بازه` : "بدون محدودیت"}
        </Badge>
      </div>
      <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
        محدودیت مستقل از زمان‌بندی هر برنامه است؛ هر دو اعمال می‌شوند و سخت‌گیرانه‌تر برنده است. ورود به نشست خارج از این بازه در سرور رد و ثبت می‌شود.
      </p>
      <div className="grid gap-4 p-4 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="دامنه" htmlFor="hours-principal-type">
              <Select
                id="hours-principal-type"
                options={principalOptions}
                value={principalType}
                disabled={!canWrite || busy}
                onChange={(event) => {
                  setPrincipalType(event.target.value as PrincipalType);
                  setPrincipalId("");
                }}
              />
            </Field>
            {principalType === "user" && (
              <Field label="کاربر" htmlFor="hours-principal-user">
                <Select id="hours-principal-user" options={userOptions} value={principalId} disabled={!canWrite || busy} onChange={(event) => setPrincipalId(event.target.value)} />
              </Field>
            )}
            {principalType === "group" && (
              <Field label="گروه" htmlFor="hours-principal-group">
                <Select id="hours-principal-group" options={groupOptions} value={principalId} disabled={!canWrite || busy} onChange={(event) => setPrincipalId(event.target.value)} />
              </Field>
            )}
          </div>
          <Field label="روزها" htmlFor="hours-days">
            <div id="hours-days" className="flex flex-wrap gap-2">
              {DAYS.map((day) => {
                const active = days.includes(day.value);
                return (
                  <button
                    key={day.value}
                    type="button"
                    aria-pressed={active}
                    disabled={!canWrite || busy}
                    onClick={() => setDays((current) => (current.includes(day.value) ? current.filter((value) => value !== day.value) : [...current, day.value]))}
                    className={"rounded-full border px-3 py-1 text-xs " + (active ? "border-brand bg-brand/10 text-brand" : "border-border text-muted-foreground")}
                  >
                    {day.label}
                  </button>
                );
              })}
            </div>
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="شروع" htmlFor="hours-start">
              <Input id="hours-start" type="time" value={start} disabled={!canWrite || busy} onChange={(event) => setStart(event.target.value)} />
            </Field>
            <Field label="پایان" htmlFor="hours-end">
              <Input id="hours-end" type="time" value={end} disabled={!canWrite || busy} onChange={(event) => setEnd(event.target.value)} />
            </Field>
            <Field label="منطقه‌ی زمانی" htmlFor="hours-timezone" hint="مثال: Asia/Tehran">
              <Input id="hours-timezone" value={timezone} disabled={!canWrite || busy} onChange={(event) => setTimezone(event.target.value)} />
            </Field>
          </div>
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
          <Button size="sm" disabled={!canWrite || busy || !valid} onClick={submit}>
            <Plus /> افزودن بازه
          </Button>
        </div>

        <div className="space-y-2">
          {windows.loading ? (
            <p className="text-xs text-muted-foreground">در حال بارگذاری…</p>
          ) : windows.error ? (
            <p role="alert" className="text-xs text-danger">{messageOf(windows.error, "بارگذاری بازه‌ها ناموفق بود")}</p>
          ) : (windows.data?.windows.length ?? 0) === 0 ? (
            <p className="text-xs text-muted-foreground">هیچ بازه‌ای تعریف نشده است؛ دسترسی محدود نمی‌شود.</p>
          ) : (
            windows.data!.windows.map((row) => (
              <div key={row.id} className="rounded-lg border border-border px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {PRINCIPAL_LABELS[row.principalType]} · {principalName(row)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {row.days.map((day) => DAY_LABELS.get(day) ?? day).join("، ")} · {row.start}–{row.end} · {row.timezone}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Badge variant={row.enabled ? "success" : "outline"}>{row.enabled ? "فعال" : "غیرفعال"}</Badge>
                    <Button size="sm" variant="ghost" disabled={!canWrite || busy} onClick={() => toggle(row)}>
                      {row.enabled ? "غیرفعال" : "فعال"}
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="حذف بازه" disabled={!canWrite || busy} onClick={() => remove(row)}>
                      <Trash2 />
                    </Button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
