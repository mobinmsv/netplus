import * as React from "react";
import { Link, useParams } from "react-router-dom";
import {
  Building2,
  CheckCircle2,
  Clock,
  Loader2,
  MonitorSmartphone,
  ShieldAlert,
  UserRound,
  X,
} from "lucide-react";
import { Badge, Button, Card, Dialog, useToast } from "@netplus/ui";
import { post } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { useStepUp, withStepUp } from "../lib/step-up";
import { formatDate } from "../lib/format";
import { ErrorPanel, LoadingPanel, PageHeader } from "../components/common";

interface PairingInfo {
  pairing: {
    id: string;
    name: string;
    hostname: string;
    os: string;
    version: string;
    status: string;
    createdAt: string;
    expiresAt: string;
    approvedAt: string | null;
    hostId: string | null;
  };
  pending: boolean;
  canApprove: boolean;
  canEnrollOrganization: boolean;
}

interface ApprovedResult {
  hostId: string;
  hostName: string;
  scope: "personal" | "organization";
}

function statusLabel(pairing: PairingInfo["pairing"], pending: boolean): { label: string; variant: "warning" | "success" | "secondary" | "destructive" } {
  if (pending) return { label: "در انتظار تأیید", variant: "warning" };
  if (pairing.status === "approved") return { label: "تأییدشده", variant: "success" };
  if (pairing.status === "expired") return { label: "منقضی‌شده", variant: "secondary" };
  if (pairing.status === "denied") return { label: "رد‌شده", variant: "destructive" };
  return { label: pairing.status, variant: "secondary" };
}

export function PairingApprovalPage() {
  const { id } = useParams<{ id: string }>();
  const { t, locale, digits } = useI18n();
  const { user } = useAuth();
  const { stepUp } = useStepUp();
  const { toast } = useToast();
  const { data, loading, error, reload } = useApi<PairingInfo>(id ? `/host-pairings/${encodeURIComponent(id)}` : null);
  const [busy, setBusy] = React.useState<"personal" | "organization" | "deny" | null>(null);
  const [done, setDone] = React.useState<ApprovedResult | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [denyOpen, setDenyOpen] = React.useState(false);
  const canOrganization = Boolean(user?.permissions.includes("hosts.enroll"));

  const approve = async (scope: "personal" | "organization") => {
    if (!id) return;
    setBusy(scope);
    setActionError(null);
    try {
      const result = await withStepUp(stepUp, () =>
        post<ApprovedResult>(`/host-pairings/${encodeURIComponent(id)}/approve`, { scope }),
      );
      setDone(result);
      toast({
        title: scope === "personal" ? "رایانه به حساب شما اضافه شد" : "میزبان سازمانی اضافه شد",
        description: "عامل در چند ثانیه متصل می‌شود و برنامه‌ها خودکار کشف می‌شوند.",
        variant: "success",
      });
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "تأیید ناموفق بود");
      reload();
    } finally {
      setBusy(null);
    }
  };

  const deny = async () => {
    if (!id) return;
    setBusy("deny");
    setActionError(null);
    try {
      await post(`/host-pairings/${encodeURIComponent(id)}/deny`, {});
      setDenyOpen(false);
      toast({ title: "درخواست رد شد", variant: "default" });
      reload();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "رد درخواست ناموفق بود");
      setDenyOpen(false);
      reload();
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-2xl np-enter">
        <PageHeader title={t("pair.title")} />
        <LoadingPanel />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-2xl np-enter">
        <PageHeader title={t("pair.title")} />
        <ErrorPanel error={error ?? new Error("درخواست جفت‌سازی یافت نشد")} onRetry={reload} />
        <p className="mt-3 text-center text-xs text-muted-foreground">
          پیوندهای تأیید ۱۰ دقیقه اعتبار دارند. برای ساخت پیوند تازه، NetPlus Host Agent را روی رایانه دوباره باز کنید.
        </p>
      </div>
    );
  }

  const pairing = data.pairing;
  const status = statusLabel(pairing, data.pending);
  const minutesLeft = Math.max(0, Math.ceil((new Date(pairing.expiresAt).getTime() - Date.now()) / 60_000));

  return (
    <div className="mx-auto max-w-2xl np-enter">
      <PageHeader
        title={t("pair.title")}
        description="یک رایانه‌ی ویندوزی درخواست اتصال به نت‌پلاس داده است. مشخصات آن را بررسی و تأیید یا رد کنید."
      />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 p-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-surface bg-brand/10 text-brand">
              <MonitorSmartphone className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold">{pairing.name}</h2>
              <p className="mono mt-0.5 truncate text-xs text-muted-foreground" dir="ltr">
                {pairing.hostname}
              </p>
            </div>
          </div>
          <Badge
            variant={status.variant}
            className={`rounded-full border px-2.5 ${
              status.variant === "success"
                ? "border-success/30 bg-success/10"
                : status.variant === "warning"
                  ? "border-warning/30 bg-warning/10"
                  : status.variant === "destructive"
                    ? "border-destructive/30 bg-destructive/10"
                    : "border-border"
            }`}
          >
            {status.label}
          </Badge>
        </div>

        <dl className="grid gap-3 p-5 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">نام رایانه</dt>
            <dd className="mt-0.5 font-medium">{pairing.name}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">نام میزبان</dt>
            <dd className="mono mt-0.5 font-medium" dir="ltr">{pairing.hostname}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">سیستم‌عامل</dt>
            <dd className="mt-0.5 font-medium">{pairing.os} · نسخه {pairing.version}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">زمان درخواست</dt>
            <dd className="mt-0.5 font-medium">{formatDate(pairing.createdAt, locale)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">اعتبار پیوند</dt>
            <dd className="mt-0.5 flex items-center gap-1.5 font-medium">
              <Clock className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {data.pending ? `${digits(minutesLeft)} دقیقه باقی‌مانده` : formatDate(pairing.expiresAt, locale)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">شناسه‌ی درخواست</dt>
            <dd className="mono mt-0.5 text-xs text-muted-foreground" dir="ltr">{pairing.id}</dd>
          </div>
        </dl>

        <div className="border-t border-border/70 p-5">
          {done ? (
            <ApprovedState result={done} canOrganization={canOrganization} />
          ) : data.pending ? (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-surface border border-warning/30 bg-warning/10 p-3 text-xs leading-6 text-warning">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-semibold">فقط رایانه‌ای را تأیید کنید که خودتان به آن دسترسی دارید.</p>
                  <p className="mt-0.5 opacity-90">{t("pair.securityNote")}</p>
                </div>
              </div>
              {actionError && (
                <p role="alert" className="rounded-control border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
                  {actionError}
                </p>
              )}
              <div className="flex flex-col gap-2">
                {canOrganization ? (
                  <Button
                    size="md"
                    onClick={() => void approve("organization")}
                    disabled={busy !== null}
                    data-testid="pair-approve-organization"
                    className="w-full sm:w-auto"
                  >
                    {busy === "organization" ? <Loader2 className="animate-spin" /> : <Building2 />}
                    {t("pair.approveOrganization")}
                  </Button>
                ) : (
                  <Button
                    size="md"
                    onClick={() => void approve("personal")}
                    disabled={busy !== null}
                    data-testid="pair-approve-personal"
                    className="w-full sm:w-auto"
                  >
                    {busy === "personal" ? <Loader2 className="animate-spin" /> : <UserRound />}
                    {t("pair.approvePersonal")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDenyOpen(true)}
                  disabled={busy !== null}
                  className="w-fit text-muted-foreground hover:text-destructive"
                >
                  <X /> {t("pair.deny")}
                </Button>
              </div>
              <p className="text-xs leading-6 text-muted-foreground">
                تأیید افزودن رایانه یک عملیات حساس است؛ اگر ورود شما تازه نباشد، رمز عبور (و کد دومرحله‌ای در صورت فعال‌بودن) دوباره پرسیده می‌شود.
                {canOrganization
                  ? " به‌عنوان مدیر، رایانه‌ی متصل به NetPlus Manager همیشه به‌صورت میزبان سازمانی ثبت می‌شود تا برای کاربران تخصیص‌یافته قابل استفاده باشد."
                  : " این رایانه به‌صورت شخصی به حساب شما اضافه می‌شود و فقط برنامه‌های تخصیص‌یافته‌ی شما روی آن اجرا می‌شوند."}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start gap-2.5 rounded-surface border-line border-border bg-secondary/40 p-3 text-xs leading-6 text-muted-foreground">
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div>
                  {pairing.status === "approved"
                    ? "این درخواست قبلاً تأیید شده است. اگر رایانه را خودتان تأیید کرده‌اید، وضعیت آن را در بخش رایانه‌ها/میزبان‌ها ببینید."
                    : pairing.status === "denied"
                      ? "این درخواست رد شده است. برای تلاش دوباره، NetPlus Host Agent را روی رایانه باز کنید تا پیوند تازه ساخته شود."
                      : "اعتبار این پیوند به پایان رسیده است. برای ساخت پیوند تازه، NetPlus Host Agent را روی رایانه دوباره باز کنید."}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {pairing.status === "approved" && pairing.hostId && (
                  <Link
                    to="/computers"
                    className="inline-flex h-9 items-center gap-1.5 rounded-control bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    <MonitorSmartphone className="size-4" /> رایانه‌های من
                  </Link>
                )}
                {canOrganization && pairing.status === "approved" && (
                  <Link
                    to="/admin/hosts"
                    className="inline-flex h-9 items-center gap-1.5 rounded-control border border-input px-3 text-xs font-semibold hover:bg-accent"
                  >
                    <Building2 className="size-4" /> میزبان‌های سازمان
                  </Link>
                )}
              </div>
            </div>
          )}
        </div>
      </Card>

      <Dialog
        open={denyOpen}
        onOpenChange={setDenyOpen}
        title="رد درخواست اتصال"
        description={`درخواست «${pairing.name}» (${pairing.hostname}) رد شود؟`}
        role="alertdialog"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDenyOpen(false)} disabled={busy === "deny"}>
              انصراف
            </Button>
            <Button variant="destructive" onClick={() => void deny()} disabled={busy === "deny"}>
              {busy === "deny" ? <Loader2 className="animate-spin" /> : <X />} رد درخواست
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-muted-foreground">
          عامل روی آن رایانه دیگر نمی‌تواند تأیید شود. برای درخواست تازه، NetPlus Host Agent را دوباره باز کنید.
        </p>
      </Dialog>
    </div>
  );
}

function ApprovedState({ result, canOrganization }: { result: ApprovedResult; canOrganization: boolean }) {
  return (
    <div className="space-y-4" data-testid="pair-approved">
      <div className="flex items-start gap-3 rounded-surface border border-success/30 bg-success/10 p-4">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-success">رایانه «{result.hostName}» تأیید شد</p>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">
            نوع میزبان: {result.scope === "personal" ? "رایانه‌ی شخصی شما (فقط برای حساب شما)" : "میزبان سازمانی (برای کاربران تخصیص‌یافته)"}
          </p>
        </div>
      </div>
      <ol className="space-y-2 text-xs leading-6 text-muted-foreground">
        <li className="flex items-start gap-2">
          <span className="mt-1 size-1.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />
          عامل ظرف چند ثانیه متصل می‌شود و وضعیت رایانه «آنلاین» می‌شود.
        </li>
        <li className="flex items-start gap-2">
          <span className="mt-1 size-1.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />
          فهرست برنامه‌های نصب‌شده به‌صورت خودکار اسکن و ذخیره می‌شود؛ نیازی به دکمه‌ی اسکن نیست.
        </li>
        <li className="flex items-start gap-2">
          <span className="mt-1 size-1.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />
          {result.scope === "personal"
            ? "برای ساخت حساب ویندوزی روی این رایانه، در صفحه‌ی «رایانه‌های من» دکمه‌ی آماده‌سازی حساب را بزنید یا یک‌بار دوباره وارد پرتال شوید."
            : "حساب ویندوزی کاربران تخصیص‌یافته با ورود بعدی آن‌ها یا آماده‌سازی دستی روی میزبان ساخته می‌شود."}
        </li>
      </ol>
      <div className="flex flex-wrap gap-2">
        {result.scope === "personal" ? (
          <Link
            to="/computers"
            className="inline-flex h-9 items-center gap-1.5 rounded-control bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <MonitorSmartphone className="size-4" /> مشاهده‌ی رایانه‌های من
          </Link>
        ) : (
          <Link
            to="/admin/hosts"
            className="inline-flex h-9 items-center gap-1.5 rounded-control bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <Building2 className="size-4" /> مشاهده‌ی میزبان‌ها
          </Link>
        )}
        {canOrganization && result.scope === "personal" && (
          <Link
            to="/admin/hosts"
            className="inline-flex h-9 items-center gap-1.5 rounded-control border border-input px-3 text-xs font-semibold hover:bg-accent"
          >
            میزبان‌های سازمان
          </Link>
        )}
      </div>
    </div>
  );
}
