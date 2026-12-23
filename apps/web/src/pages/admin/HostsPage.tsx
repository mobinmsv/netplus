import * as React from "react";
import { Link } from "react-router-dom";
import {
  Check,
  Clock,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { Badge, Button, Card, Dialog, useToast } from "@netplus/ui";
import { del, get, patch, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useStepUp, withStepUp } from "../../lib/step-up";
import { useI18n } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import type { HostIsolationHealth, HostRow, InventoryApp } from "../../lib/types";
import {
  EmptyPanel,
  ErrorPanel,
  ListFooter,
  ListToolbar,
  LoadingPanel,
  PageHeader,
  SearchField,
  StatusBadge,
} from "../../components/common";
import { AddComputerDialog, RdpReadinessBadges } from "../../components/HostUi";
import { HostInventoryDialog } from "../../components/HostInventoryDialog";

const PAGE_SIZE = 12;

interface HostsResponse {
  hosts: HostRow[];
  meta: { page: number; pageSize: number; total: number };
}

interface PendingPairing {
  id: string;
  name: string;
  hostname: string;
  os: string;
  version: string;
  status: string;
  createdAt: string;
  expiresAt: string;
  hostId: string | null;
}

export function HostsPage() {
  const { t, locale, digits } = useI18n();
  const { can } = useAuth();
  const { stepUp } = useStepUp();
  const { toast } = useToast();
  const [page, setPage] = React.useState(1);
  const [search, setSearch] = React.useState("");
  const [query, setQuery] = React.useState("");
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const path = `/admin/hosts?page=${page}&pageSize=${PAGE_SIZE}${query ? `&q=${encodeURIComponent(query)}` : ""}`;
  const { data, loading, error, reload } = useApi<HostsResponse>(path);
  const pairings = useApi<{ pairings: PendingPairing[] }>("/admin/host-pairings");
  const [addOpen, setAddOpen] = React.useState(false);
  const [inventoryHost, setInventoryHost] = React.useState<HostRow | null>(null);
  const [inventoryApps, setInventoryApps] = React.useState<InventoryApp[] | null>(null);
  const [inventoryScannedAt, setInventoryScannedAt] = React.useState<string | null>(null);
  const [inventoryBusy, setInventoryBusy] = React.useState(false);
  const [inventoryRefreshBusy, setInventoryRefreshBusy] = React.useState(false);
  const [deleteHost, setDeleteHost] = React.useState<HostRow | null>(null);
  const [deleteBusy, setDeleteBusy] = React.useState(false);
  const [refreshBusy, setRefreshBusy] = React.useState<string | null>(null);
  const [pairBusy, setPairBusy] = React.useState<string | null>(null);

  const reloadPairings = pairings.reload;
  React.useEffect(() => {
    const timer = window.setInterval(() => reloadPairings(), 12_000);
    return () => window.clearInterval(timer);
  }, [reloadPairings]);

  const pendingPairings = (pairings.data?.pairings ?? []).filter(
    (pairing) => pairing.status === "pending" && new Date(pairing.expiresAt).getTime() > Date.now(),
  );
  const hostTotalPages = Math.max(1, Math.ceil((data?.meta.total ?? 0) / PAGE_SIZE));
  React.useEffect(() => {
    if (page > hostTotalPages) setPage(hostTotalPages);
  }, [page, hostTotalPages]);

  const refreshRdpReadiness = async (host: HostRow) => {
    setRefreshBusy(host.id);
    try {
      await post(`/admin/hosts/${host.id}/rdp-readiness/refresh`);
      toast({ title: "وضعیت RDP میزبان به‌روزرسانی شد", variant: "success" });
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "به‌روزرسانی وضعیت RDP ناموفق بود", variant: "error" });
    } finally {
      setRefreshBusy(null);
    }
  };

  const openInventory = async (host: HostRow) => {
    setInventoryHost(host);
    setInventoryApps(null);
    setInventoryScannedAt(host.inventoryScannedAt ?? null);
    setInventoryBusy(true);
    try {
      const result = await get<{ inventory: { apps: InventoryApp[]; scannedAt?: string } | null }>(
        `/admin/hosts/${host.id}/inventory`,
      );
      setInventoryApps(result.inventory?.apps ?? []);
      setInventoryScannedAt(result.inventory?.scannedAt ?? host.inventoryScannedAt ?? null);
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "دریافت فهرست ناموفق بود", variant: "error" });
      setInventoryApps([]);
    } finally {
      setInventoryBusy(false);
    }
  };

  const refreshInventory = async () => {
    if (!inventoryHost) return;
    setInventoryRefreshBusy(true);
    try {
      const result = await post<{ apps: InventoryApp[]; scannedAt: string }>(`/admin/hosts/${inventoryHost.id}/inventory/scan`);
      setInventoryApps(result.apps);
      setInventoryScannedAt(result.scannedAt);
      toast({ title: `فهرست ${result.apps.length} برنامه دریافت شد`, variant: "success" });
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "اسکن ناموفق بود", variant: "error" });
    } finally {
      setInventoryRefreshBusy(false);
    }
  };

  const toggleMaintenance = async (host: HostRow) => {
    try {
      await patch(`/admin/hosts/${host.id}`, { maintenance: !host.maintenance });
      toast({
        title: host.maintenance ? "میزبان از حالت تعمیرات خارج شد" : "میزبان در حالت تعمیرات قرار گرفت",
        variant: "success",
      });
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "تغییر وضعیت ناموفق بود", variant: "error" });
    }
  };

  const remove = async () => {
    if (!deleteHost) return;
    setDeleteBusy(true);
    try {
      await del(`/admin/hosts/${deleteHost.id}`);
      toast({ title: "میزبان حذف شد", variant: "success" });
      setDeleteHost(null);
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "حذف ناموفق بود", variant: "error" });
    } finally {
      setDeleteBusy(false);
    }
  };

  const approvePairingOrganization = async (pairing: PendingPairing) => {
    setPairBusy(pairing.id);
    try {
      await withStepUp(stepUp, () => post(`/admin/host-pairings/${pairing.id}/approve`, {}));
      toast({
        title: "میزبان سازمانی تأیید شد",
        description: "عامل در چند ثانیه متصل می‌شود و فهرست برنامه‌ها خودکار کشف می‌شود.",
        variant: "success",
      });
      pairings.reload();
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "تأیید ناموفق بود", variant: "error" });
    } finally {
      setPairBusy(null);
    }
  };

  const denyPairing = async (pairing: PendingPairing) => {
    if (!window.confirm(`درخواست «${pairing.name}» رد شود؟`)) return;
    setPairBusy(pairing.id);
    try {
      await post(`/admin/host-pairings/${pairing.id}/deny`, {});
      toast({ title: "درخواست رد شد", variant: "default" });
      pairings.reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "رد درخواست ناموفق بود", variant: "error" });
    } finally {
      setPairBusy(null);
    }
  };

  const hasSearch = Boolean(query || search);

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.hosts")}
        description={t("hosts.description")}
        actions={
          <>
            {can("hosts.read") && (
              <Link
                to="/admin/windows-accounts"
                className="inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-sm font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Users className="size-4" /> حساب‌های ویندوز
              </Link>
            )}
            <Button variant="outline" size="sm" onClick={() => { reload(); pairings.reload(); }}>
              <RefreshCw /> به‌روزرسانی
            </Button>
            {can("hosts.enroll") && (
              <Button size="sm" onClick={() => setAddOpen(true)} data-testid="hosts-add">
                <Plus /> {t("admin.enrollHost")}
              </Button>
            )}
          </>
        }
      />

      {pendingPairings.length > 0 && (
        <Card className="mb-4 border-brand/30 bg-brand/5 p-4" data-testid="pending-pairings">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck className="size-4 text-brand" aria-hidden="true" />
                درخواست‌های اتصال در انتظار تأیید
                <Badge variant="brand" className="rounded-full border border-brand/30 bg-brand/10 px-2">{digits(pendingPairings.length)}</Badge>
              </h2>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                عامل میزبان روی این رایانه‌ها درخواست جفت‌سازی داده است. تأیید سازمانی (با تأیید هویت تازه) میزبان را برای کاربران تخصیص‌یافته فعال می‌کند.
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => pairings.reload()} aria-label="تازه‌سازی درخواست‌ها">
              <RefreshCw className="size-4" />
            </Button>
          </div>
          <div className="space-y-2">
            {pendingPairings.map((pairing) => (
              <div
                key={pairing.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-control border-line border-border bg-card p-3"
                data-testid={`pending-pairing-${pairing.id}`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold">{pairing.name}</p>
                    <Badge variant="warning" className="rounded-full border border-warning/30 bg-warning/10 px-2">در انتظار تأیید</Badge>
                  </div>
                  <p className="mono mt-0.5 truncate text-xs text-muted-foreground" dir="ltr">
                    {pairing.hostname} · {pairing.os} · v{pairing.version}
                  </p>
                  <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                    <Clock className="size-3" aria-hidden="true" /> انقضا: {formatDate(pairing.expiresAt, locale)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    disabled={pairBusy === pairing.id}
                    onClick={() => void approvePairingOrganization(pairing)}
                  >
                    {pairBusy === pairing.id ? <Loader2 className="animate-spin" /> : <Check />} تأیید سازمانی
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pairBusy === pairing.id}
                    onClick={() => void denyPairing(pairing)}
                  >
                    <X /> رد
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <ListToolbar>
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="جست‌وجوی نام، میزبان، سیستم‌عامل یا مالک…"
          ariaLabel="جست‌وجوی میزبان‌ها"
        />
        <Badge variant="secondary" className="w-fit rounded-full border border-border px-2.5">
          {digits(data?.meta.total ?? 0)} میزبان
        </Badge>
      </ListToolbar>

      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : !data?.hosts.length ? (
        hasSearch ? (
          <EmptyPanel
            title="میزبانی با این جست‌وجو یافت نشد"
            description="عبارت دیگری را امتحان کنید یا جست‌وجو را پاک کنید."
            action={
              <Button variant="outline" size="sm" onClick={() => setSearch("")}>
                پاک‌کردن جست‌وجو
              </Button>
            }
          />
        ) : (
          <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
            <EmptyPanel
              title="هنوز میزبانی ثبت نشده است"
              description="NetPlus Host Agent را روی رایانه‌ی ویندوزی نصب و باز کنید؛ صفحه‌ی تأیید در مرورگر باز می‌شود. پس از تأیید، میزبان آنلاین می‌شود و فهرست برنامه‌ها خودکار کشف می‌شود."
              action={
                can("hosts.enroll") ? (
                  <Button size="sm" onClick={() => setAddOpen(true)}>
                    <Plus /> {t("admin.enrollHost")}
                  </Button>
                ) : undefined
              }
            />
            <Card className="p-4 text-xs leading-7 text-muted-foreground">
              <p className="mb-2 flex items-center gap-2 font-semibold text-foreground">
                <ShieldCheck className="size-4 text-brand" aria-hidden="true" /> الزامات میزبان
              </p>
              <ul className="list-inside list-disc space-y-1">
                <li>Windows 10/11 یا Windows Server 2019/2022/2025 با دسترسی کاربر تعاملی</li>
                <li>نصب NetPlus Host Agent (بسته‌ی نصب بتا یا Host Agent MSI)</li>
                <li>اجرای عامل با دسترسی Administrator برای مدیریت حساب‌ها و RemoteApp</li>
                <li>دسترسی خروجی به سرویس کنترل روی HTTPS/WSS</li>
                <li>برای چند کاربر مستقل، RDS یا جداسازی VM با مجوز مایکروسافت لازم است</li>
              </ul>
            </Card>
          </div>
        )
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-2">
            {data.hosts.map((host) => (
              <Card key={host.id} className="flex flex-col p-4" data-testid={`host-${host.id}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-surface bg-secondary text-primary">
                      <Server className="size-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold">{host.name}</h2>
                      <p className="mono mt-0.5 break-all text-xs text-muted-foreground" dir="ltr">
                        {host.hostname} · {host.os} · v{host.version}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${
                        host.owner_user_id
                          ? "border-brand/30 bg-brand/10 text-brand"
                          : "border-border text-muted-foreground"
                      }`}
                      title={host.owner_username ?? undefined}
                    >
                      {host.owner_user_id ? `شخصی · ${host.owner_name ?? host.owner_username ?? "کاربر"}` : "سازمانی"}
                    </span>
                    {host.maintenance && <Badge variant="warning" className="rounded-full border border-warning/30 bg-warning/10 px-2">تعمیرات</Badge>}
                    <StatusBadge status={host.online ? "online" : "offline"} />
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-control border-line border-border p-2">
                    <p className="text-muted-foreground">نشست فعال</p>
                    <p className="mt-0.5 text-sm font-semibold">{digits(host.active_sessions)}</p>
                  </div>
                  <div className="rounded-control border-line border-border p-2">
                    <p className="text-muted-foreground">برنامه‌های کشف‌شده</p>
                    <p className="mt-0.5 text-sm font-semibold">{digits(host.inventoryCount)}</p>
                  </div>
                  <div className="rounded-control border-line border-border p-2">
                    <p className="text-muted-foreground">وزن</p>
                    <p className="mt-0.5 text-sm font-semibold">{digits(host.weight)}</p>
                  </div>
                </div>

                <p className="mt-2 text-xs text-muted-foreground">
                  کشف خودکار برنامه‌ها: {host.inventoryScannedAt ? formatDate(host.inventoryScannedAt, locale) : "در انتظار اتصال"} · آخرین اتصال:{" "}
                  {formatDate(host.connected_at, locale)}
                </p>
                <div className="mt-2">
                  <RdpReadinessBadges readiness={host.rdpReadiness ?? null} digits={digits} />
                </div>
                {host.isolation?.health && <IsolationBadges health={host.isolation.health} digits={digits} />}

                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <Button variant="outline" size="sm" onClick={() => void openInventory(host)}>
                    <HardDrive /> فهرست برنامه‌ها
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void refreshRdpReadiness(host)}
                    disabled={!host.online || refreshBusy === host.id || !can("hosts.discover")}
                  >
                    {refreshBusy === host.id ? <Loader2 className="animate-spin" /> : <ShieldCheck />} بررسی وضعیت
                  </Button>
                  {can("hosts.enroll") && (
                    <>
                      <Button variant="ghost" size="sm" onClick={() => void toggleMaintenance(host)}>
                        <Wrench /> {host.maintenance ? "پایان تعمیرات" : "تعمیرات"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setDeleteHost(host)}
                        aria-label={`حذف ${host.name}`}
                        className="ms-auto text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </>
                  )}
                </div>
              </Card>
            ))}
          </div>
          <ListFooter
            page={data.meta.page}
            pageSize={data.meta.pageSize}
            total={data.meta.total}
            onPageChange={setPage}
            unitLabel="میزبان"
          />
        </>
      )}

      <AddComputerDialog open={addOpen} onOpenChange={setAddOpen} />

      <HostInventoryDialog
        open={Boolean(inventoryHost)}
        onOpenChange={(open) => !open && setInventoryHost(null)}
        hostName={inventoryHost?.name ?? ""}
        apps={inventoryApps}
        scannedAt={inventoryScannedAt}
        loading={inventoryBusy}
        onRefresh={inventoryHost?.online ? () => void refreshInventory() : undefined}
        refreshBusy={inventoryRefreshBusy}
      />

      <Dialog
        open={Boolean(deleteHost)}
        onOpenChange={(open) => !open && setDeleteHost(null)}
        title="حذف میزبان"
        description="میزبانی که نشست فعال دارد قابل حذف نیست."
        role="alertdialog"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteHost(null)} disabled={deleteBusy}>انصراف</Button>
            <Button variant="destructive" onClick={() => void remove()} disabled={deleteBusy}>
              {deleteBusy ? <Loader2 className="animate-spin" /> : <Trash2 />} حذف
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-muted-foreground">
          میزبان «{deleteHost?.name}» از فهرست حذف می‌شود. عامل نصب‌شده دیگر نمی‌تواند متصل شود.
        </p>
      </Dialog>
    </div>
  );
}

const ISOLATION_STATUS_LABEL: Record<string, string> = {
  healthy: "سالم",
  degraded: "کاهش‌یافته",
  unhealthy: "ناسالم",
  disabled: "غیرفعال",
};

const APP_LOCKER_LABEL: Record<string, string> = {
  validated: "اعمال‌شده",
  generated: "فقط تولیدشده",
  "not-configured": "اعمال‌نشده",
  invalid: "نامعتبر",
};

/** Reports only what the agent measured; AppLocker is a report, not an enforcement claim. */
function IsolationBadges({ health, digits }: { health: HostIsolationHealth; digits: (value: string | number) => string }) {
  const variant =
    health.status === "healthy" ? "success" : health.status === "degraded" ? "warning" : health.status === "unhealthy" ? "destructive" : "outline";
  const failed = health.checks.filter((check) => !check.ok).length;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <Badge variant={variant} className="rounded-full border border-current/20 px-2">جداسازی: {ISOLATION_STATUS_LABEL[health.status] ?? health.status}</Badge>
      <Badge variant="outline" className="rounded-full border border-border px-2" title="کنترل فرایند فرزند AppLocker؛ فقط خوانده‌شده از ماشین">
        AppLocker: {APP_LOCKER_LABEL[health.appLockerPolicy] ?? health.appLockerPolicy}
      </Badge>
      <Badge variant="outline" className="rounded-full border border-border px-2">مرز فایل: {health.fileBoundary}</Badge>
      {failed > 0 && <span className="text-xs text-muted-foreground">{digits(failed)} بررسی ناموفق</span>}
    </div>
  );
}
