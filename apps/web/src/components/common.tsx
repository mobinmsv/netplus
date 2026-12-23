import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertTriangle, Check, Copy, Inbox, Loader2, RefreshCw, Search, ShieldAlert, X } from "lucide-react";
import { Badge, Button, Card, Skeleton, cn, Dialog, Input, Pagination, useToast } from "@netplus/ui";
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

export function BrandGlyph({ className, size = "md" }: { className?: string; size?: "sm" | "md" | "lg" }) {
  const box = size === "sm" ? "size-9" : size === "lg" ? "size-12" : "size-10";
  const glyph = size === "sm" ? "size-5" : size === "lg" ? "size-7" : "size-6";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center rounded-control border-line border-brand/35 bg-brand/10 text-brand shadow-control",
        box,
        className,
      )}
    >
      <svg viewBox="0 0 32 32" className={glyph}>
        <path d="M6 24V8h4l8 10V8h4v16h-4L10 14v10z" fill="currentColor" />
        <path d="M24 8v16" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    </span>
  );
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  return (
    <Link to="/" className="flex items-center gap-3 rounded-control text-foreground no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <BrandGlyph />
      {compact ? (
        <span className="sr-only">{t("brand.name")}</span>
      ) : (
        <span className="min-w-0">
          <span className="block truncate font-display text-base font-semibold leading-tight">{t("brand.name")}</span>
          <span className="mt-0.5 hidden truncate text-xs leading-5 text-muted-foreground sm:block">{t("brand.tagline")}</span>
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
    <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-brand">
            <span className="size-1.5 rounded-full bg-brand" aria-hidden="true" />
            {eyebrow}
          </p>
        )}
        <h1 className="font-display text-2xl font-semibold leading-tight sm:text-3xl">{title}</h1>
        {description && <p className="mt-2 max-w-3xl text-sm leading-7 text-muted-foreground sm:text-base sm:leading-8">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function LoadingPanel({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div role="status" aria-busy="true" className="rounded-surface border-line border-border bg-card/50 p-5">
      <span className="sr-only">{label ?? t("common.loading")}</span>
      <div aria-hidden="true" className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((item) => (
            <Skeleton key={item} className="h-20 rounded-control" />
          ))}
        </div>
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </div>
  );
}

export function ErrorPanel({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const message = error instanceof Error ? error.message : "خطای نامشخص";
  return (
    <div role="alert" className="flex min-h-36 flex-col items-center justify-center gap-4 rounded-surface border-line border-destructive/35 bg-destructive/5 px-6 py-8 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-destructive/10 text-destructive">
        <ShieldAlert className="size-6" aria-hidden="true" />
      </span>
      <div>
        <p className="text-base font-semibold text-foreground">{t("common.errorTitle")}</p>
        <p className="mx-auto mt-1 max-w-lg text-sm leading-7 text-muted-foreground">{message}</p>
        <p className="mt-1 text-xs leading-6 text-muted-foreground/90">{t("common.errorHelp")}</p>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw /> {t("common.retry")}
        </Button>
      )}
    </div>
  );
}

export function EmptyPanel({
  title,
  description,
  action,
  icon: Icon = Inbox,
  className,
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-44 flex-col items-center justify-center gap-4 rounded-surface border-line border-dashed border-border bg-card/35 px-6 py-8 text-center", className)}>
      <span className="grid size-12 place-items-center rounded-full bg-brand/10 text-brand">
        <Icon className="size-6" aria-hidden="true" />
      </span>
      <div>
        <p className="text-base font-semibold">{title ?? "موردی وجود ندارد"}</p>
        {description && <p className="mx-auto mt-1.5 max-w-md text-sm leading-7 text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  tone = "default",
  icon: Icon,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: "default" | "success" | "warning" | "danger";
  icon?: React.ComponentType<{ className?: string }>;
}) {
  const toneClass = tone === "success" ? "text-success" : tone === "warning" ? "text-warning" : tone === "danger" ? "text-destructive" : "text-foreground";
  const iconClass =
    tone === "success"
      ? "border-success/30 bg-success/10 text-success"
      : tone === "warning"
        ? "border-warning/30 bg-warning/10 text-warning"
        : tone === "danger"
          ? "border-destructive/30 bg-destructive/10 text-destructive"
          : "border-border bg-secondary/70 text-muted-foreground";
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <p className={cn("mt-1.5 tabular-nums text-3xl font-semibold leading-none", toneClass)}>{value}</p>
          {hint && <p className="mt-2 text-xs leading-6 text-muted-foreground">{hint}</p>}
        </div>
        {Icon && (
          <span className={cn("grid size-10 shrink-0 place-items-center rounded-control border-line", iconClass)}>
            <Icon className="size-5" aria-hidden="true" />
          </span>
        )}
      </div>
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

/** Shared list search input: icon, accessible label and debounced-friendly value. */
export function SearchField({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn("relative w-full sm:max-w-sm", className)}>
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input
        type="search"
        aria-label={ariaLabel ?? placeholder}
        placeholder={placeholder}
        className="ps-10"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** One row above scalable tables/cards: search, active filters, count and actions. */
export function ListToolbar({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center", className)}>{children}</div>;
}

/** Consistent result range + page control below a list. Server metadata is the source of truth. */
export function ListFooter({
  page,
  pageSize,
  total,
  onPageChange,
  unitLabel = "مورد",
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  unitLabel?: string;
}) {
  const { digits } = useI18n();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-col items-center justify-between gap-2 border-t border-border px-4 py-3 sm:flex-row">
      <span className="text-xs text-muted-foreground">
        {total === 0 ? `هیچ ${unitLabel}ای وجود ندارد` : `${digits(from)}–${digits(to)} از ${digits(total)} ${unitLabel}`}
        <span className="mx-2 text-border" aria-hidden="true">|</span>
        صفحه {digits(page)} از {digits(totalPages)}
      </span>
      <Pagination page={page} total={totalPages} onChange={onPageChange} size="sm" />
    </div>
  );
}
