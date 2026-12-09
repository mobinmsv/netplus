import * as React from "react";
import { Check, Clock, RefreshCw, ShieldAlert, X } from "lucide-react";
import { Badge, Button, Card, useToast } from "@netplus/ui";
import { post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useStepUp, withStepUp } from "../../lib/step-up";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader } from "../../components/common";

interface Pairing {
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
}

export function HostPairingsPage() {
  const { stepUp } = useStepUp();
  const { toast } = useToast();
  const { data, loading, error, reload } = useApi<{ pairings: Pairing[] }>("/admin/host-pairings");
  const [busy, setBusy] = React.useState<string | null>(null);

  const approve = async (pairing: Pairing) => {
    setBusy(pairing.id);
    try {
      await withStepUp(stepUp, () => post(`/admin/host-pairings/${pairing.id}/approve`, {}));
      toast({ title: "درخواست جفت‌سازی تأیید شد", description: "عامل در چند ثانیه وصل می‌شود.", variant: "success" });
      await reload();
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : "تأیید ناموفق بود", variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  const deny = async (pairing: Pairing) => {
    if (!window.confirm(`درخواست «${pairing.name}» رد شود؟`)) return;
    setBusy(pairing.id);
    try {
      await post(`/admin/host-pairings/${pairing.id}/deny`, {});
      toast({ title: "درخواست رد شد", variant: "default" });
      await reload();
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : "رد ناموفق بود", variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="np-enter mx-auto max-w-5xl">
      <PageHeader
        title="درخواست‌های جفت‌سازی میزبان"
        description="عامل NetPlus یک لینک تأیید باز می‌کند؛ با تأیید شما میزبان بدون وارد کردن توکن وصل می‌شود."
        actions={
          <Button variant="ghost" size="sm" onClick={() => void reload()}>
            <RefreshCw className="size-4" /> تازه‌سازی
          </Button>
        }
      />

      <Card className="mb-4 border-warning/40 bg-warning/5 p-4 text-sm">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warning" />
          <div>
            <p className="font-semibold">فقط درخواست‌های خودتان را تأیید کنید.</p>
            <p className="mt-1 text-muted-foreground">
              تأیید جفت‌سازی معادل ساخت اعتبارنامهٔ ماندگار برای یک میزبان است و به تأیید هویت تازه
              نیاز دارد. اگر درخواست ناشناس است، آن را رد کنید.
            </p>
          </div>
        </div>
      </Card>

      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={() => void reload()} />
      ) : !data?.pairings.length ? (
        <EmptyPanel title="درخواست جفت‌سازی وجود ندارد" description="وقتی عامل با --pair اجرا شود، اینجا ظاهر می‌شود." />
      ) : (
        <div className="space-y-3">
          {data.pairings.map((pairing) => {
            const pending = pairing.status === "pending" && new Date(pairing.expiresAt).getTime() > Date.now();
            return (
              <Card key={pairing.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{pairing.name}</p>
                    <Badge variant={pending ? "warning" : pairing.status === "approved" ? "success" : "secondary"}>
                      {pending ? "در انتظار تأیید" : pairing.status === "approved" ? "تأییدشده" : pairing.status}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {pairing.hostname} · {pairing.os} · نسخهٔ {pairing.version}
                  </p>
                  <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Clock className="size-3" /> انقضا: {new Date(pairing.expiresAt).toLocaleString("fa-IR")}
                    <span className="mono ms-2 text-[10px] opacity-70">{pairing.id.slice(0, 8)}</span>
                  </p>
                </div>
                <div className="flex gap-1">
                  {pending && (
                    <>
                      <Button size="sm" disabled={busy === pairing.id} onClick={() => void approve(pairing)}>
                        <Check className="size-4" /> تأیید
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy === pairing.id} onClick={() => void deny(pairing)}>
                        <X className="size-4" /> رد
                      </Button>
                    </>
                  )}
                  {pairing.hostId && (
                    <span className="text-xs text-muted-foreground">Host: {pairing.hostId.slice(0, 8)}</span>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
