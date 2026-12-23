import * as React from "react";
import { CheckCircle2, Download, ExternalLink, ShieldCheck } from "lucide-react";
import { Button, Dialog } from "@netplus/ui";

export function RdpReadinessBadges({
  readiness,
  digits,
}: {
  readiness: {
    rdpReady: boolean;
    remoteAppReady: boolean;
    managementElevated: boolean;
    remoteAppSyncOk: boolean;
    remoteAppSyncedPaths: string[];
    remoteAppSyncError: string | null;
    rdpError: string | null;
    address: string;
    port: number;
    certificateSha256: string;
  } | null;
  digits: (value: string | number) => string;
}) {
  if (!readiness) {
    return (
      <div className="flex flex-wrap items-center gap-2" data-testid="host-rdp-readiness">
        <span className="inline-flex items-center rounded-full border border-border px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
          اتصال دسکتاپ: بدون گزارش
        </span>
        <span className="text-xs leading-6 text-muted-foreground">
          عامل میزبان باید آنلاین و با دسترسی Administrator اجرا شود تا اتصال دسکتاپ، حساب‌ها و برنامه‌ها آماده شوند.
        </span>
      </div>
    );
  }
  const address = readiness.address ? `${readiness.address}:${readiness.port}` : "—";
  const guidance = readiness.rdpError
    ? `خطای اتصال دسکتاپ: ${readiness.rdpError}`
    : !readiness.managementElevated
      ? "عامل میزبان با دسترسی Administrator اجرا نشده است؛ ساخت حساب ویندوزی و همگام‌سازی برنامه‌ها ممکن نیست."
      : readiness.remoteAppSyncError
        ? `خطای همگام‌سازی برنامه‌ها: ${readiness.remoteAppSyncError}`
        : !readiness.remoteAppSyncOk
          ? "فهرست برنامه‌ها هنوز با میزبان همگام نشده است."
          : null;
  return (
    <div className="space-y-1.5" data-testid="host-rdp-readiness">
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
            readiness.rdpReady ? "border-success/30 bg-success/10 text-success" : "border-warning/30 bg-warning/10 text-warning"
          }`}
        >
          <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
          دسکتاپ: {readiness.rdpReady ? "آماده" : "ناآماده"}
        </span>
        {readiness.rdpReady && (
          <span className="mono text-xs text-muted-foreground" dir="ltr">
            {address}
          </span>
        )}
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
            readiness.managementElevated ? "border-success/30 bg-success/10 text-success" : "border-warning/30 bg-warning/10 text-warning"
          }`}
        >
          دسترسی مدیر: {readiness.managementElevated ? "فعال" : "غیرفعال"}
        </span>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
            readiness.remoteAppSyncOk ? "border-success/30 bg-success/10 text-success" : "border-border text-muted-foreground"
          }`}
        >
          برنامه‌ها: {readiness.remoteAppSyncOk ? `همگام (${digits(readiness.remoteAppSyncedPaths.length)})` : "همگام‌نشده"}
        </span>
        {readiness.certificateSha256 && (
          <span className="mono rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground" dir="ltr" title={readiness.certificateSha256}>
            گواهی: {readiness.certificateSha256.slice(0, 12)}…
          </span>
        )}
      </div>
      {guidance && <p className="text-xs leading-6 text-muted-foreground">{guidance}</p>}
    </div>
  );
}

export function AddComputerDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const steps = [
    {
      icon: Download,
      title: "عامل میزبان را نصب و باز کنید",
      body: "روی رایانه‌ی ویندوزی، بسته‌ی نصب NetPlus Host Agent (یا NetPlus Beta Setup) را اجرا کنید و «NetPlus Host Agent» را از منوی Start باز کنید. اگر از قبل نصب است، فقط همان میان‌بر را باز کنید.",
    },
    {
      icon: ExternalLink,
      title: "صفحه‌ی تأیید در مرورگر باز می‌شود",
      body: "عامل یک درخواست کوتاه‌مدت می‌سازد و پیوند تأیید را در مرورگر همین رایانه باز می‌کند. این پیوند ۱۰ دقیقه اعتبار دارد و نیازی به تنظیم دستی نیست.",
    },
    {
      icon: CheckCircle2,
      title: "تأیید کنید؛ برنامه‌ها خودکار کشف می‌شوند",
      body: "با حساب NetPlus خود وارد شوید و دکمه‌ی تأیید را بزنید. به‌محض اتصال، فهرست برنامه‌های نصب‌شده به‌صورت خودکار خوانده می‌شود و رایانه در فهرست میزبان‌ها/رایانه‌های شما ظاهر می‌شود.",
    },
  ];
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="افزودن رایانه به نت‌پلاس"
      description="فقط نصب عامل و یک تأیید در مرورگر؛ بدون تنظیم دستی یا کپی اطلاعات فنی."
      className="max-w-2xl"
      footer={<Button onClick={() => onOpenChange(false)}>متوجه شدم</Button>}
    >
      <ol className="space-y-3">
        {steps.map((step, index) => (
          <li key={step.title} className="flex items-start gap-3.5 rounded-surface border-line border-border bg-card/55 p-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand/10 text-brand" aria-hidden="true">
              <step.icon className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                <span className="text-xs font-medium text-muted-foreground">مرحله {index + 1}</span>
                {step.title}
              </p>
              <p className="mt-1 text-sm leading-7 text-muted-foreground">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex items-start gap-2.5 rounded-surface border-line border-border bg-secondary/40 p-3.5 text-xs leading-6 text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden="true" />
        <div className="space-y-1">
          <p>
            <span className="font-medium text-foreground">حساب کاربری:</span> هر حساب پرتال فعالی می‌تواند رایانه‌ی شخصی خود را ثبت کند؛ این رایانه فقط برای همان حساب قابل استفاده است. مدیر سامانه می‌تواند همان درخواست را به‌عنوان میزبان سازمانی تأیید کند.
          </p>
          <p>
            <span className="font-medium text-foreground">دسترسی لازم:</span> برای ساخت خودکار حساب ویندوزی و همگام‌سازی RemoteApp، عامل باید با دسترسی Administrator اجرا شود و RDP میزبان فعال باشد؛ در غیر این صورت وضعیت میزبان صادقانه «ناآماده» نمایش داده می‌شود.
          </p>
        </div>
      </div>
    </Dialog>
  );
}
