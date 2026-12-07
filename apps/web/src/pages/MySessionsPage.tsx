import * as React from "react";
import { useNavigate } from "react-router-dom";
import { MonitorPlay, Power, QrCode, RefreshCw } from "lucide-react";
import { Badge, Button, Card, useToast } from "@netplus/ui";
import { del, post } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useI18n } from "../lib/i18n";
import { formatDate, formatDuration } from "../lib/format";
import type { ActiveSession } from "../lib/types";
import { EmptyPanel, LoadingPanel, PageHeader, StatusBadge } from "../components/common";
import { SessionHandoffDialog } from "../components/SessionHandoffDialog";

export function MySessionsPage() {
  const { t, locale, digits } = useI18n();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useApi<{ sessions: ActiveSession[] }>("/portal/sessions");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [handoff, setHandoff] = React.useState<ActiveSession | null>(null);

  const reconnect = async (session: ActiveSession) => {
    setBusy(session.id);
    try {
      const result = await post<{ wsToken: string }>(`/portal/sessions/${session.id}/reconnect`);
      sessionStorage.setItem(`np.ws.${session.id}`, result.wsToken);
      if (session.application_id) {
        try {
          sessionStorage.setItem(
            `np.appmeta.${session.application_id}`,
            JSON.stringify({
              icon: session.application_icon ?? "",
              category: session.application_category ?? "",
              name: session.application_name,
              kind: session.application_kind,
            }),
          );
        } catch {
          /* sessionStorage is optional */
        }
      }
      const appQuery = session.application_id ? `&app=${encodeURIComponent(session.application_id)}` : "";
      navigate(`/session/${session.id}?title=${encodeURIComponent(session.application_name)}&kind=${session.application_kind}${appQuery}`);
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "اتصال دوباره ناموفق بود", variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  const end = async (session: ActiveSession) => {
    setBusy(session.id);
    try {
      await del(`/portal/sessions/${session.id}`);
      toast({ title: "نشست پایان یافت", variant: "success" });
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "پایان نشست ناموفق بود", variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="np-enter">
      <PageHeader
        title={t("nav.sessions")}
        description="نشست‌های فعال شما روی میزبان‌های ویندوز. با قطع‌شدن مرورگر، نشست تا مهلت تعیین‌شده باقی می‌ماند."
        actions={
          <Button variant="outline" size="sm" onClick={reload}>
            <RefreshCw /> {t("common.retry")}
          </Button>
        }
      />
      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <EmptyPanel title="بارگذاری نشست‌ها ناموفق بود" description={error instanceof Error ? error.message : "خطای نامشخص"} action={<Button variant="outline" onClick={reload}>{t("common.retry")}</Button>} />
      ) : !data?.sessions.length ? (
        <EmptyPanel title={t("portal.noSessions")} description="برای شروع، از پرتال یکی از برنامه‌های تخصیص‌یافته را اجرا کنید." />
      ) : (
        <div className="grid gap-3">
          {data.sessions.map((session) => (
            <Card key={session.id} className="flex flex-wrap items-center gap-4 p-4">
              <span className="grid size-10 place-items-center rounded-control bg-success/10 text-success">
                <MonitorPlay className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold">{session.application_name}</h2>
                  <Badge variant="outline">{session.application_kind === "desktop" ? "دسکتاپ" : "برنامه"}</Badge>
                  <StatusBadge status={session.status} />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  میزبان {session.host_name} · آغاز {formatDate(session.created_at, locale)} · مدت {formatDuration((Date.now() - new Date(session.created_at).getTime()) / 1000, locale)}
                </p>
              </div>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setHandoff(session)} aria-label={t("handoff.open")} title={t("handoff.open")}>
                  <QrCode /> {t("handoff.open")}
                </Button>
                <Button variant="outline" size="sm" disabled={busy === session.id} onClick={() => void reconnect(session)}>
                  <RefreshCw /> {t("portal.reconnect")}
                </Button>
                <Button variant="ghost" size="sm" disabled={busy === session.id} onClick={() => void end(session)}>
                  <Power className="text-destructive" /> {t("portal.endSession")}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      <p className="mt-4 text-[11px] text-muted-foreground">تعداد نشست‌های فعال: {digits(data?.sessions.length ?? 0)}</p>
      <SessionHandoffDialog
        session={handoff}
        open={handoff !== null}
        onOpenChange={(open) => {
          if (!open) setHandoff(null);
        }}
      />
    </div>
  );
}
