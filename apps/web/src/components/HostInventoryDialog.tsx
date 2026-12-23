import * as React from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Button, Dialog } from "@netplus/ui";
import { AppIcon } from "./AppIcon";
import { EmptyPanel, LoadingPanel, SearchField } from "./common";
import { formatDate } from "../lib/format";
import { useI18n } from "../lib/i18n";
import type { InventoryApp } from "../lib/types";

export function HostInventoryDialog({
  open,
  onOpenChange,
  hostName,
  apps,
  scannedAt,
  loading,
  onRefresh,
  refreshBusy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hostName: string;
  apps: InventoryApp[] | null;
  scannedAt?: string | null;
  loading?: boolean;
  onRefresh?: () => void;
  refreshBusy?: boolean;
}) {
  const { locale, digits } = useI18n();
  const [search, setSearch] = React.useState("");

  React.useEffect(() => {
    if (!open) setSearch("");
  }, [open]);

  const needle = search.trim().toLowerCase();
  const visible = (apps ?? []).filter(
    (app) =>
      !needle ||
      app.name.toLowerCase().includes(needle) ||
      app.executablePath.toLowerCase().includes(needle) ||
      (app.publisher ?? "").toLowerCase().includes(needle),
  );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`برنامه‌های کشف‌شده روی ${hostName || "میزبان"}`}
      description={
        scannedAt
          ? `کشف خودکار هنگام اتصال · آخرین اسکن: ${formatDate(scannedAt, locale)}. این فهرست صرفاً پیشنهاد است و انتشار برنامه همچنان نیازمند تأیید مدیر است.`
          : "این فهرست از رجیستری Uninstall ویندوز خوانده می‌شود و صرفاً پیشنهاد است؛ انتشار نهایی نیازمند بازبینی مدیر است."
      }
      className="max-w-2xl"
      footer={
        <>
          {onRefresh && (
            <Button variant="outline" size="sm" onClick={() => onRefresh()} disabled={refreshBusy}>
              {refreshBusy ? <Loader2 className="animate-spin" /> : <RefreshCw />} به‌روزرسانی فهرست
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            بستن
          </Button>
        </>
      }
    >
      {loading ? (
        <LoadingPanel />
      ) : !apps || apps.length === 0 ? (
        <EmptyPanel
          title="برنامه‌ای کشف نشد"
          description="عامل میزبان فهرست برنامه‌ها را هنگام اتصال خودکار می‌خواند. اگر رایانه همین حالا متصل شده، چند لحظه بعد دوباره بررسی کنید."
        />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <SearchField
              value={search}
              onChange={setSearch}
              placeholder="جست‌وجوی نام، ناشر یا مسیر برنامه…"
              ariaLabel="جست‌وجوی برنامه‌های کشف‌شده"
            />
            <span className="text-xs text-muted-foreground">
              {digits(visible.length)} از {digits(apps.length)} برنامه
            </span>
          </div>
          {visible.length === 0 ? (
            <EmptyPanel title="برنامه‌ای با این جست‌وجو یافت نشد" description="عبارت دیگری را امتحان کنید." />
          ) : (
            <div className="scrollbar-thin max-h-96 divide-y divide-border overflow-y-auto rounded-control border-line border-border">
              {visible.map((app) => (
                <div key={`${app.executablePath}-${app.name}`} className="flex items-center gap-3 p-2.5">
                  <AppIcon icon="" name={app.name} kind="application" category={app.publisher || "برنامه"} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{app.name}</p>
                    <p className="mono truncate text-xs text-muted-foreground" dir="ltr">
                      {app.executablePath}
                    </p>
                    {app.publisher && <p className="truncate text-xs text-muted-foreground">{app.publisher}</p>}
                  </div>
                  <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                    {app.version || "—"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
