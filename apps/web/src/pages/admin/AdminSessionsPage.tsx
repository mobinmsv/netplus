import * as React from "react";
import { Activity, ChevronLeft, ChevronRight, Download, Eye, Files, Loader2, MessageSquare, Power, RefreshCw, Search, Video } from "lucide-react";
import { Badge, Button, Dialog, Field, Input, Select, Textarea, useToast } from "@netplus/ui";
import type { SessionShadowTicket } from "@netplus/shared";
import { formatBytes, get, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { formatDate, formatDuration } from "../../lib/format";
import type { SessionRow } from "../../lib/types";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, StatusBadge } from "../../components/common";

interface SessionsResponse {
  sessions: SessionRow[];
  meta: { page: number; pageSize: number; total: number };
}

export function AdminSessionsPage() {
  const { t, locale, digits } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const [status, setStatus] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [query, setQuery] = React.useState("");
  React.useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const path = `/admin/sessions?pageSize=50${status ? `&status=${status}` : ""}${query ? `&q=${encodeURIComponent(query)}` : ""}`;
  const { data, loading, error, reload } = useApi<SessionsResponse>(path);
  const [terminateTarget, setTerminateTarget] = React.useState<SessionRow | null>(null);
  const [reason, setReason] = React.useState("admin_requested");
  const [busy, setBusy] = React.useState(false);
  const [messageTarget, setMessageTarget] = React.useState<SessionRow | null>(null);
  const [message, setMessage] = React.useState("");
  const [events, setEvents] = React.useState<{ id: string; type: string; detail: Record<string, unknown>; created_at: string }[] | null>(null);
  const [eventsBusy, setEventsBusy] = React.useState(false);
  const [transferTarget, setTransferTarget] = React.useState<SessionRow | null>(null);
  const [transfers, setTransfers] = React.useState<{
    id: string;
    direction: "upload" | "download";
    filename: string;
    sizeBytes: number;
    status: string;
    error: string | null;
    createdAt: string;
    completedAt: string | null;
  }[]>([]);
  const [transfersBusy, setTransfersBusy] = React.useState(false);
  const [recordingTarget, setRecordingTarget] = React.useState<SessionRow | null>(null);
  const [recordingFrames, setRecordingFrames] = React.useState<{ seq: number; at: string; bytes: number; url: string }[]>([]);
  const [recordingIndex, setRecordingIndex] = React.useState(0);
  const [recordingBusy, setRecordingBusy] = React.useState(false);

  React.useEffect(() => {
    const timer = window.setInterval(reload, 15000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const observe = async (session: SessionRow) => {
    try {
      const result = await post<SessionShadowTicket>(`/admin/sessions/${session.id}/shadow`, {});
      // The one-time ticket travels in the fragment, never to the server.
      window.open(`${result.observeUrl}#${encodeURIComponent(result.ticket)}`, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "درخواست مشاهده ناموفق بود", variant: "error" });
    }
  };

  const terminate = async () => {
    if (!terminateTarget) return;
    setBusy(true);
    try {
      await post(`/admin/sessions/${terminateTarget.id}/terminate`, { reason });
      toast({ title: "نشست پایان یافت", variant: "success" });
      setTerminateTarget(null);
      reload();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "پایان نشست ناموفق بود", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const sendMessage = async () => {
    if (!messageTarget || !message.trim()) return;
    setBusy(true);
    try {
      const result = await post<{ deliveredTo: number }>(`/admin/sessions/${messageTarget.id}/message`, { text: message });
      toast({ title: result.deliveredTo > 0 ? "پیام به کاربر متصل ارسال شد" : "کاربر در این لحظه متصل نیست", variant: result.deliveredTo > 0 ? "success" : "default" });
      setMessageTarget(null);
      setMessage("");
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "ارسال پیام ناموفق بود", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const openRecordings = async (session: SessionRow) => {
    setRecordingTarget(session);
    setRecordingFrames([]);
    setRecordingIndex(0);
    setRecordingBusy(true);
    try {
      const result = await get<{ frames: { seq: number; at: string; bytes: number; url: string }[] }>(`/admin/sessions/${session.id}/recordings`);
      setRecordingFrames(result.frames);
      if (!result.frames.length) toast({ title: "برای این نشست فریمی ضبط نشده است", variant: "default" });
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "دریافت ضبط ناموفق بود", variant: "error" });
    } finally {
      setRecordingBusy(false);
    }
  };

  const openTransfers = async (session: SessionRow) => {
    setTransferTarget(session);
    setTransfers([]);
    setTransfersBusy(true);
    try {
      const result = await get<{ transfers: typeof transfers }>(`/admin/sessions/${session.id}/transfers`);
      setTransfers(result.transfers);
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "دریافت انتقال‌های فایل ناموفق بود", variant: "error" });
    } finally {
      setTransfersBusy(false);
    }
  };

  const openEvents = async (session: SessionRow) => {
    setEventsBusy(true);
    setEvents([]);
    try {
      const result = await get<{ events: typeof events }>(`/admin/sessions/${session.id}/events`);
      setEvents(result.events);
      setMessageTarget(null);
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "دریافت رویدادها ناموفق بود", variant: "error" });
    } finally {
      setEventsBusy(false);
    }
  };

  return (
    <div className="np-enter">
      <PageHeader
        title={t("admin.sessions")}
        description="نشست‌های جاری، مهلت‌ها و امکان ابطال. پایان دادن به نشست، فرآیند برنامه را در میزبان نیز خاتمه می‌دهد."
        actions={
          <Button variant="outline" size="sm" onClick={reload}>
            <RefreshCw /> به‌روزرسانی
          </Button>
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="جست‌وجوی نشست‌ها" placeholder="کاربر، برنامه یا میزبان…" className="ps-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select
          aria-label="وضعیت نشست"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          options={[
            { value: "", label: "همه‌ی وضعیت‌ها" },
            { value: "running", label: "در حال اجرا" },
            { value: "launching", label: "در حال راه‌اندازی" },
            { value: "disconnected", label: "قطع‌شده" },
            { value: "ended", label: "پایان‌یافته" },
            { value: "failed", label: "ناموفق" },
          ]}
          className="w-44"
        />
        <Badge variant="secondary">{digits(data?.meta.total ?? 0)} نشست</Badge>
      </div>
      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : !data?.sessions.length ? (
        <EmptyPanel title="نشستی یافت نشد" description="با اجرای یک برنامه توسط کاربر، نشست اینجا ظاهر می‌شود." />
      ) : (
        <div className="overflow-hidden rounded-surface border-line border-border">
          <div className="np-table-wrap" role="region" aria-label="نشست‌های زنده" tabIndex={0}>
            <table className="w-full text-xs">
              <thead className="bg-card/70">
                <tr className="border-b border-border text-muted-foreground">
                  <th className="px-3 py-2.5 text-start font-medium">کاربر</th>
                  <th className="px-3 py-2.5 text-start font-medium">برنامه</th>
                  <th className="px-3 py-2.5 text-start font-medium">میزبان</th>
                  <th className="px-3 py-2.5 text-start font-medium">وضعیت</th>
                  <th className="px-3 py-2.5 text-start font-medium">مدت</th>
                  <th className="px-3 py-2.5 text-start font-medium">IP</th>
                  <th className="px-3 py-2.5 text-start font-medium">اقدام</th>
                </tr>
              </thead>
              <tbody>
                {data.sessions.map((session) => (
                  <tr key={session.id} className="border-b border-border/60 last:border-0 hover:bg-accent/30">
                    <td className="px-3 py-2.5">
                      <p className="font-medium">{session.user_name}</p>
                      <p className="mono text-[10px] text-muted-foreground" dir="ltr">{session.user_email}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <span>{session.application_name}</span>
                        <Badge variant="outline">{session.application_kind === "desktop" ? "دسکتاپ" : "برنامه"}</Badge>
                        <Badge variant={session.transport === "rdp" ? "brand" : "secondary"}>
                          {session.transport === "rdp" ? "RDP" : "Agent"}
                        </Badge>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{session.host_name}</td>
                    <td className="px-3 py-2.5"><StatusBadge status={session.status} /></td>
                    <td className="px-3 py-2.5 text-muted-foreground">
                      {formatDuration((Date.now() - new Date(session.created_at).getTime()) / 1000, locale)}
                      <span className="block text-[10px]">{formatDate(session.created_at, locale)}</span>
                    </td>
                    <td className="mono px-3 py-2.5 text-[10px] text-muted-foreground" dir="ltr">{session.client_ip || "—"}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {can("sessions.manage") && ["running", "launching", "disconnected"].includes(session.status) && (
                          <>
                            <Button variant="ghost" size="sm" onClick={() => setTerminateTarget(session)} aria-label="پایان نشست">
                              <Power className="size-4 text-destructive" />
                            </Button>
                            {session.transport !== "rdp" && (
                              <>
                                <Button variant="ghost" size="sm" onClick={() => setMessageTarget(session)} aria-label="ارسال پیام">
                                  <MessageSquare className="size-4" />
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => void observe(session)} aria-label="مشاهده‌ی نشست">
                                  <Eye className="size-4" />
                                </Button>
                              </>
                            )}
                          </>
                        )}
                        {session.transport !== "rdp" && (
                          <Button variant="ghost" size="sm" onClick={() => void openTransfers(session)} aria-label="انتقال‌های فایل">
                            <Files className="size-4" />
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => void openEvents(session)} aria-label="رویدادها">
                          <Activity className="size-4" />
                        </Button>
                        {session.transport !== "rdp" && Boolean((session.metadata as { policy?: { sessionRecording?: boolean } } | undefined)?.policy?.sessionRecording) && (
                          <Button variant="ghost" size="sm" onClick={() => void openRecordings(session)} aria-label="ضبط نشست">
                            <Video className="size-4" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <p className="mt-3 text-[10px] text-muted-foreground">
        ضبط تصویر فقط برای برنامه‌هایی فعال می‌شود که سیاست «ضبط نشست» دارند. مشاهده‌ی زنده فقط‌خواندنی است، به رضایت آگاهانه‌ی کاربر (پیام درون‌نشست) و ثبت رویداد امنیتی وابسته است و حداکثر ۱۵ دقیقه دوام دارد.
      </p>

      <Dialog
        open={Boolean(terminateTarget)}
        onOpenChange={(open) => !open && setTerminateTarget(null)}
        title="پایان دادن به نشست"
        description={`نشست ${terminateTarget?.user_name} روی ${terminateTarget?.host_name}`}
        role="alertdialog"
        footer={
          <>
            <Button variant="ghost" onClick={() => setTerminateTarget(null)}>انصراف</Button>
            <Button variant="destructive" onClick={() => void terminate()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Power />} پایان نشست
            </Button>
          </>
        }
      >
        <Field label="دلیل" htmlFor="terminate-reason">
          <Select
            id="terminate-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            options={[
              { value: "admin_requested", label: "درخواست مدیر" },
              { value: "policy_violation", label: "نقض سیاست" },
              { value: "security_incident", label: "حادثه‌ی امنیتی" },
              { value: "maintenance", label: "تعمیرات" },
            ]}
          />
        </Field>
      </Dialog>

      <Dialog
        open={Boolean(recordingTarget)}
        onOpenChange={(open) => !open && setRecordingTarget(null)}
        title="ضبط نشست"
        description={recordingTarget ? `${recordingTarget.user_name} · ${recordingTarget.application_name}` : undefined}
        footer={
          recordingFrames.length ? (
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => setRecordingIndex((index) => Math.max(0, index - 1))} disabled={recordingIndex === 0}>
                <ChevronRight /> قبلی
              </Button>
              <Button variant="outline" onClick={() => setRecordingIndex((index) => Math.min(recordingFrames.length - 1, index + 1))} disabled={recordingIndex >= recordingFrames.length - 1}>
                بعدی <ChevronLeft />
              </Button>
              <a className="inline-flex items-center gap-1 text-xs text-primary underline" href={recordingFrames[recordingIndex]?.url} download>
                <Download className="size-4" /> دانلود فریم
              </a>
            </div>
          ) : undefined
        }
      >
        {recordingBusy ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="animate-spin" /> در حال دریافت…</p>
        ) : recordingFrames.length ? (
          <div className="space-y-2">
            <img
              src={recordingFrames[recordingIndex]?.url}
              alt={`فریم ${recordingIndex + 1} از ضبط نشست`}
              className="max-h-[60vh] w-full rounded-control border border-border object-contain"
            />
            <p className="text-center text-xs text-muted-foreground" dir="auto">
              فریم {recordingIndex + 1} از {recordingFrames.length} · {new Date(recordingFrames[recordingIndex]!.at).toLocaleString(locale === "fa" ? "fa-IR" : "en-US")} · {Math.round(recordingFrames[recordingIndex]!.bytes / 1024)} KB
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">برای این نشست فریمی ضبط نشده است. ضبط باید پیش از اجرای نشست در سیاست برنامه فعال شده باشد.</p>
        )}
      </Dialog>

      <Dialog
        open={Boolean(messageTarget)}
        onOpenChange={(open) => !open && setMessageTarget(null)}
        title="ارسال پیام به کاربر"
        description="پیام فقط به مرورگر متصل نمایش داده می‌شود و در رویدادهای نشست ثبت می‌شود."
        footer={
          <>
            <Button variant="ghost" onClick={() => setMessageTarget(null)}>انصراف</Button>
            <Button onClick={() => void sendMessage()} disabled={busy || !message.trim()}>
              {busy ? <Loader2 className="animate-spin" /> : null} ارسال
            </Button>
          </>
        }
      >
        <Field label="متن پیام" htmlFor="session-message">
          <Textarea id="session-message" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} />
        </Field>
      </Dialog>

      <Dialog
        open={Boolean(transferTarget)}
        onOpenChange={(open) => !open && setTransferTarget(null)}
        title="انتقال‌های فایل"
        description={transferTarget ? `${transferTarget.user_name} · ${transferTarget.application_name}` : undefined}
        className="max-w-3xl"
        footer={<Button variant="ghost" onClick={() => setTransferTarget(null)}>بستن</Button>}
      >
        {transfersBusy ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="animate-spin" /> در حال دریافت…</p>
        ) : !transfers.length ? (
          <EmptyPanel title="انتقالی ثبت نشده است" description="برای این نشست فایلی آپلود یا دانلود نشده است." />
        ) : (
          <div className="scrollbar-thin max-h-[60vh] overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-card">
                <tr className="border-b border-border text-muted-foreground">
                  <th className="px-2 py-2 text-start font-medium">فایل</th>
                  <th className="px-2 py-2 text-start font-medium">جهت</th>
                  <th className="px-2 py-2 text-start font-medium">وضعیت</th>
                  <th className="px-2 py-2 text-start font-medium">حجم</th>
                  <th className="px-2 py-2 text-start font-medium">زمان</th>
                </tr>
              </thead>
              <tbody>
                {transfers.map((transfer) => (
                  <tr key={transfer.id} className="border-b border-border/60 last:border-0">
                    <td className="max-w-60 truncate px-2 py-2" title={transfer.filename}>{transfer.filename}</td>
                    <td className="px-2 py-2 text-muted-foreground">{transfer.direction === "upload" ? "آپلود" : "دانلود"}</td>
                    <td className="px-2 py-2">
                      <Badge variant={transfer.status === "completed" ? "success" : transfer.status === "failed" ? "destructive" : "outline"}>
                        {transfer.status === "completed" ? "کامل" : transfer.status === "failed" ? "ناموفق" : transfer.status === "cancelled" ? "لغو" : transfer.status === "in_progress" ? "در حال انتقال" : "در انتظار"}
                      </Badge>
                      {transfer.error && <span className="block text-[10px] text-destructive">{transfer.error}</span>}
                    </td>
                    <td className="px-2 py-2 text-muted-foreground">{formatBytes(transfer.sizeBytes)}</td>
                    <td className="px-2 py-2 text-muted-foreground">{formatDate(transfer.createdAt, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Dialog>

      <Dialog
        open={events !== null}
        onOpenChange={(open) => !open && setEvents(null)}
        title="رویدادهای نشست"
        className="max-w-2xl"
        footer={<Button variant="ghost" onClick={() => setEvents(null)}>بستن</Button>}
      >
        {eventsBusy ? (
          <LoadingPanel />
        ) : !events?.length ? (
          <EmptyPanel title="رویدادی ثبت نشده است" />
        ) : (
          <div className="scrollbar-thin max-h-96 space-y-2 overflow-y-auto">
            {events.map((event) => (
              <div key={event.id} className="rounded-control border-line border-border p-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="mono">{event.type}</span>
                  <span className="text-[10px] text-muted-foreground">{formatDate(event.created_at, locale)}</span>
                </div>
                {Object.keys(event.detail ?? {}).length > 0 && <pre dir="ltr" className="mono mt-1 max-h-24 overflow-auto whitespace-pre-wrap text-[10px] text-muted-foreground">{JSON.stringify(event.detail, null, 2)}</pre>}
              </div>
            ))}
          </div>
        )}
      </Dialog>
    </div>
  );
}
