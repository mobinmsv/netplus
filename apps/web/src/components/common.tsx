import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertTriangle, Check, Copy, Inbox, Loader2, RefreshCw, ShieldAlert, X } from "lucide-react";
import { Badge, Button, Card, cn, Dialog, useToast } from "@netplus/ui";
import { useI18n } from "../lib/i18n";

/** Keyboard-first escape from the navigation to the page content. */
export function SkipLink({ label = "رفتن به محتوای اصلی" }: { label?: string }) {
  return (
    <a
      href="#main-content"
      className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[80] focus:rounded-control focus:border-line focus:border-border focus:bg-popover focus:px-3 focus:py-2 focus:text-sm focus:text-popover-foreground focus:shadow-overlay"
    >
      {label}
    </a>
  );
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2.5 text-foreground no-underline">
      <span className="grid size-9 shrink-0 place-items-center rounded-control border-line border-brand/40 bg-brand/10 text-brand">
        <svg viewBox="0 0 32 32" className="size-5" aria-hidden="true">
          <path d="M6 24V8h4l8 10V8h4v16h-4L10 14v10z" fill="currentColor" />
          <path d="M24 8v16" stroke="currentColor" strokeWidth="2.5" />
        </svg>
      </span>
      {compact ? (
        <span className="sr-only">نت پلاس</span>
      ) : (
        <span className="min-w-0">
          <span className="block font-display text-base font-semibold leading-tight">نت پلاس</span>
          <span className="block text-[10px] text-muted-foreground">RemoteAccess Enterprise</span>
        </span>
      )}
    </Link>
  );
}

const STATUS_LABELS: Record<string, { fa: string; en: string; variant: "success" | "warning" | "destructive" | "secondary" | "brand" }> = {
  running: { fa: "در حال اجرا", en: "Running", variant: "success" },
  launching: { fa: "در حال راه‌اندازی", en: "Launching", variant: "warning" },
  requested: { fa: "درخواست‌شده", en: "Requested", variant: "warning" },
  disconnected: { fa: "قطع‌شده", en: "Disconnected", variant: "warning" },
  ended: { fa: "پایان‌یافته", en: "Ended", variant: "secondary" },
  failed: { fa: "ناموفق", en: "Failed", variant: "destructive" },
  active: { fa: "فعال", en: "Active", variant: "success" },
  suspended: { fa: "تعلیق‌شده", en: "Suspended", variant: "destructive" },
  disabled: { fa: "غیرفعال", en: "Disabled", variant: "secondary" },
  online: { fa: "آنلاین", en: "Online", variant: "success" },
  offline: { fa: "آفلاین", en: "Offline", variant: "secondary" },
  maintenance: { fa: "تعمیرات", en: "Maintenance", variant: "warning" },
  info: { fa: "اطلاع", en: "Info", variant: "secondary" },
  warning: { fa: "هشدار", en: "Warning", variant: "warning" },
  critical: { fa: "بحرانی", en: "Critical", variant: "destructive" },
  allow: { fa: "اجازه", en: "Allow", variant: "success" },
  deny: { fa: "منع", en: "Deny", variant: "destructive" },
  application: { fa: "برنامه", en: "Application", variant: "brand" },
  desktop: { fa: "دسکتاپ کامل", en: "Full desktop", variant: "warning" },
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const { locale } = useI18n();
  const info = STATUS_LABELS[status] ?? { fa: status, en: status, variant: "secondary" as const };
  return (
    <Badge variant={info.variant} className={cn("gap-1", className)}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {locale === "fa" ? info.fa : info.en}
    </Badge>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <p className="terminal-label mb-1">{eyebrow}</p>}
        <h1 className="text-xl font-semibold leading-tight sm:text-2xl">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm leading-7 text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function LoadingPanel({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-40 items-center justify-center gap-2 rounded-surface border-line border-border bg-card/50 text-sm text-muted-foreground" role="status">
      <Loader2 className="size-4 animate-spin text-brand" aria-hidden="true" />
      {label ?? t("common.loading")}
    </div>
  );
}

export function ErrorPanel({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const message = error instanceof Error ? error.message : "خطای نامشخص";
  return (
    <div role="alert" className="flex min-h-32 flex-col items-center justify-center gap-3 rounded-surface border-line border-destructive/40 bg-destructive/5 p-6 text-center">
      <ShieldAlert className="size-6 text-destructive" aria-hidden="true" />
      <div>
        <p className="text-sm font-medium">درخواست انجام نشد</p>
        <p className="mt-1 text-xs text-muted-foreground">{message}</p>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw /> {t("common.retry")}
        </Button>
      )}
    </div>
  );
}

export function EmptyPanel({ title, description, action }: { title?: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-surface border-line border-dashed border-border bg-card/30 p-6 text-center">
      <Inbox className="size-6 text-muted-foreground" aria-hidden="true" />
      <div>
        <p className="text-sm font-medium">{title ?? "موردی وجود ندارد"}</p>
        {description && <p className="mt-1 max-w-md text-xs leading-6 text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function StatCard({ label, value, hint, tone = "default" }: { label: React.ReactNode; value: React.ReactNode; hint?: React.ReactNode; tone?: "default" | "success" | "warning" | "danger" }) {
  const toneClass = tone === "success" ? "text-success" : tone === "warning" ? "text-warning" : tone === "danger" ? "text-destructive" : "text-foreground";
  return (
    <Card className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("mt-1 tabular-nums text-2xl font-semibold leading-tight", toneClass)}>{value}</p>
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </Card>
  );
}

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [copied, setCopied] = React.useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          toast({ title: t("common.copied"), variant: "success" });
          setTimeout(() => setCopied(false), 1800);
        } catch {
          toast({ title: "کپی ممکن نشد", variant: "error" });
        }
      }}
      aria-label={label ?? t("common.copy")}
    >
      {copied ? <Check /> : <Copy />}
      {label ?? t("common.copy")}
    </Button>
  );
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => Promise<void> | void;
}) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      role="alertdialog"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            انصراف
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onOpenChange(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Loader2 className="animate-spin" /> : null}
            {confirmLabel ?? "تأیید"}
          </Button>
        </div>
      }
    >
      <div className="flex items-start gap-3 text-sm text-muted-foreground">
        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" />
        <p>این عملیات ممکن است روی نشست‌های فعال اثر بگذارد. ادامه می‌دهید؟</p>
      </div>
    </Dialog>
  );
}

export function ToastClose() {
  return <X className="size-4" />;
}

export function BackLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link to={to} className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
      {children}
    </Link>
  );
}

export function useAsyncAction() {
  const [busy, setBusy] = React.useState(false);
  const run = React.useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    setBusy(true);
    try {
      return await fn();
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, run };
}

export function navigateToLogin() {
  const navigate = useNavigate();
  return () => navigate("/login", { replace: true });
}
