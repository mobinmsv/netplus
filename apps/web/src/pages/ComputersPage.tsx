import * as React from "react";
import {
  AppWindow,
  CheckCircle2,
  KeyRound,
  Loader2,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Badge, Button, Card, Dialog, useToast } from "@netplus/ui";
import { del, get, post } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useI18n } from "../lib/i18n";
import { useStepUp } from "../lib/step-up";
import { formatDate } from "../lib/format";
import type { InventoryApp, PortalComputer } from "../lib/types";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, StatusBadge } from "../components/common";
import { AddComputerDialog, RdpReadinessBadges } from "../components/HostUi";
import { HostInventoryDialog } from "../components/HostInventoryDialog";

export function ComputersPage() {
  const { t, locale, digits } = useI18n();
  const { toast } = useToast();
  const { stepUp } = useStepUp();
  const { data, loading, error, reload } = useApi<{ computers: PortalComputer[] }>("/portal/computers");
  const [addOpen, setAddOpen] = React.useState(false);
  const [inventoryTarget, setInventoryTarget] = React.useState<PortalComputer | null>(null);
  const [inventoryApps, setInventoryApps] = React.useState<InventoryApp[] | null>(null);
  const [inventoryScannedAt, setInventoryScannedAt] = React.useState<string | null>(null);
  const [inventoryLoading, setInventoryLoading] = React.useState(false);
  const [inventoryRefreshBusy, setInventoryRefreshBusy] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<PortalComputer | null>(null);
  const [deleteBusy, setDeleteBusy] = React.useState(false);
  const [accountBusy, setAccountBusy] = React.useState<string | null>(null);

  React.useEffect(() => {
    const timer = window.setInterval(reload, 15_000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const openInventory = async (computer: PortalComputer) => {
    setInventoryTarget(computer);
    setInventoryApps(null);
    setInventoryScannedAt(computer.inventoryScannedAt);
    setInventoryLoading(true);
    try {
      const result = await get<{ computer: PortalComputer; inventory: { apps: InventoryApp[]; scannedAt: string } | null }>(
        `/portal/computers/${computer.id}`,
      );
      setInventoryApps(result.inventory?.apps ?? []);
      setInventoryScannedAt(result.inventory?.scannedAt ?? null);
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : "دریافت فهرست برنامه‌ها ناموفق بود", variant: "error" });
      setInventoryApps([]);
    } finally {
      setInventoryLoading(false);
    }
  };

  const refreshInventory = async () => {
    if (!inventoryTarget) return;
    setInventoryRefreshBusy(true);
    try {
      const result = await post<{ apps: InventoryApp[]; scannedAt: string }>(
        `/portal/computers/${inventoryTarget.id}/inventory/refresh`,
        {},
      );
      setInventoryApps(result.apps);
      setInventoryScannedAt(result.scannedAt);
      toast({ title: `فهرست ${digits(result.apps.length)} برنامه به‌روزرسانی شد`, variant: "success" });
      reload();
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : "به‌روزرسانی فهرست ناموفق بود", variant: "error" });
    } finally {
      setInventoryRefreshBusy(false);
    }
  };

  const prepareAccount = async (computer: PortalComputer) => {
    setAccountBusy(computer.id);
    try {
      const ok = await stepUp();
      if (ok) {
        toast({
          title: "حساب ویندوزی آماده شد",
          description: "اگر رایانه آماده باشد، حساب ویندوزی شما هم‌اکنون همگام شده است.",
          variant: "success",
        });
        reload();
      }
    } finally {
      setAccountBusy(null);
    }
  };

  const removeComputer = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await del(`/portal/computers/${deleteTarget.id}`);
      toast({ title: "رایانه حذف شد", variant: "success" });
      setDeleteTarget(null);
      reload();
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : "حذف رایانه ناموفق بود", variant: "error" });
    } finally {
      setDeleteBusy(false);
    }
  };

  const computers = data?.computers ?? [];

  return (
    <div className="np-enter">
      <PageHeader
        title={t("computers.title")}
        description={t("computers.description")}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={reload}>
              <RefreshCw /> {t("computers.refresh")}
            </Button>
            <Button variant="brand" size="sm" onClick={() => setAddOpen(true)} data-testid="computers-add">
              <Plus /> {t("computers.add")}
            </Button>
          </>
        }
      />

      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : computers.length === 0 ? (
        <div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
          <EmptyPanel
            icon={MonitorSmartphone}
            title={t("computers.emptyTitle")}
            description={t("computers.emptyDescription")}
            action={
              <Button size="md" onClick={() => setAddOpen(true)}>
                <Plus /> {t("computers.add")}
              </Button>
            }
          />
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <ShieldCheck className="size-5 text-brand" aria-hidden="true" /> راهنمای شروع
            </h2>
            <ol className="mt-4 space-y-4 text-sm leading-7 text-muted-foreground">
              {[
                "NetPlus Host Agent را روی رایانه‌ی ویندوزی نصب و از منوی Start باز کنید.",
                "صفحه‌ی تأیید در مرورگر باز می‌شود؛ با همین حساب وارد شوید و رایانه را تأیید کنید.",
                "برنامه‌های نصب‌شده خودکار کشف می‌شوند و رایانه فقط برای شما قابل استفاده است.",
                "برای ساخت حساب ویندوزی و اجرای برنامه‌ها، عامل باید با دسترسی Administrator اجرا شود.",
              ].map((step, index) => (
                <li key={step} className="flex items-start gap-3">
                  <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-brand/10 text-xs font-semibold text-brand" aria-hidden="true">
                    {digits(index + 1)}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {computers.map((computer) => {
            const readiness = computer.rdpReadiness;
            const canPrepareAccount = Boolean(
              computer.online && readiness?.rdpReady && readiness.managementElevated && !computer.windowsAccountReady,
            );
            return (
              <Card key={computer.id} className="flex flex-col p-5" data-testid={`computer-${computer.id}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3.5">
                    <span className="grid size-12 shrink-0 place-items-center rounded-surface bg-brand/10 text-brand">
                      <MonitorSmartphone className="size-6" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-semibold">{computer.name}</h2>
                      <p className="mono mt-1 truncate text-xs text-muted-foreground" dir="ltr">
                        {computer.hostname} · {computer.os} · v{computer.version}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                    {computer.maintenance && (
                      <Badge variant="warning" className="rounded-full border border-warning/30 bg-warning/10 px-2.5">تعمیرات</Badge>
                    )}
                    <StatusBadge status={computer.online ? "online" : "offline"} />
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2.5 text-center">
                  <div className="rounded-control border-line border-border bg-secondary/25 p-3">
                    <p className="text-xs text-muted-foreground">برنامه‌های کشف‌شده</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">{digits(computer.inventoryCount)}</p>
                  </div>
                  <div className="rounded-control border-line border-border bg-secondary/25 p-3">
                    <p className="text-xs text-muted-foreground">حساب ویندوز</p>
                    <p className={`mt-1.5 text-xs font-semibold ${computer.windowsAccountReady ? "text-success" : "text-warning"}`}>
                      {computer.windowsAccountReady ? "آماده" : "در انتظار همگام‌سازی"}
                    </p>
                  </div>
                  <div className="rounded-control border-line border-border bg-secondary/25 p-3">
                    <p className="text-xs text-muted-foreground">نشست فعال</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">{digits(computer.activeSessions)}</p>
                  </div>
                </div>

                <p className="mt-3 text-xs leading-6 text-muted-foreground">
                  کشف خودکار: {computer.inventoryScannedAt ? formatDate(computer.inventoryScannedAt, locale) : "هنوز انجام نشده"} · آخرین اتصال:{" "}
                  {formatDate(computer.connectedAt, locale)}
                </p>

                <div className="mt-3">
                  <RdpReadinessBadges readiness={readiness} digits={digits} />
                </div>

                {!computer.windowsAccountReady && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-control border-line border-border bg-secondary/30 p-3.5">
                    <p className="min-w-0 flex-1 text-xs leading-6 text-muted-foreground">
                      {canPrepareAccount
                        ? "حساب ویندوزی شما هنوز روی این رایانه ساخته نشده است. با تأیید هویت، همین حالا همگام می‌شود."
                        : "پس از آنلاین‌شدن رایانه و اجرای عامل با دسترسی Administrator، حساب ویندوزی شما همگام می‌شود."}
                    </p>
                    {canPrepareAccount && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void prepareAccount(computer)}
                        disabled={accountBusy === computer.id}
                      >
                        {accountBusy === computer.id ? <Loader2 className="animate-spin" /> : <KeyRound />}
                        آماده‌سازی حساب ویندوز
                      </Button>
                    )}
                  </div>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border/70 pt-4">
                  <Button variant="outline" size="sm" onClick={() => void openInventory(computer)}>
                    <AppWindow /> برنامه‌های کشف‌شده
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setDeleteTarget(computer)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-4" /> حذف رایانه
                  </Button>
                  {computer.windowsAccountReady && (
                    <span className="ms-auto inline-flex items-center gap-1.5 text-xs font-medium text-success">
                      <CheckCircle2 className="size-4" aria-hidden="true" /> آماده‌ی اجرای برنامه‌ها
                    </span>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <AddComputerDialog open={addOpen} onOpenChange={setAddOpen} />

      <HostInventoryDialog
        open={Boolean(inventoryTarget)}
        onOpenChange={(open) => !open && setInventoryTarget(null)}
        hostName={inventoryTarget?.name ?? ""}
        apps={inventoryApps}
        scannedAt={inventoryScannedAt}
        loading={inventoryLoading}
        onRefresh={() => void refreshInventory()}
        refreshBusy={inventoryRefreshBusy}
      />

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="حذف رایانه"
        description="این رایانه از حساب شما حذف می‌شود و عامل نصب‌شده دیگر نمی‌تواند متصل شود."
        role="alertdialog"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleteTarget(null)} disabled={deleteBusy}>
              انصراف
            </Button>
            <Button variant="destructive" onClick={() => void removeComputer()} disabled={deleteBusy}>
              {deleteBusy ? <Loader2 className="animate-spin" /> : <Trash2 />} حذف
            </Button>
          </div>
        }
      >
        <p className="text-sm leading-7 text-muted-foreground">
          رایانه‌ی «{deleteTarget?.name}» حذف شود؟ اگر نشست فعال دارد، ابتدا نشست‌ها را پایان دهید.
        </p>
      </Dialog>
    </div>
  );
}
