import * as React from "react";
import { Activity, Download, Eye, Files, Loader2, MessageSquare, Phone, Power, RefreshCw, Video } from "lucide-react";
import { Badge, Button, Dialog, Field, Input, Select, Textarea, useToast } from "@netplus/ui";
import type { SessionShadowTicket } from "@netplus/shared";
import { formatBytes, get, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { formatDate, formatDuration } from "../../lib/format";
import type { SessionRow } from "../../lib/types";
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
import { AppIcon } from "../../components/AppIcon";
import { VideoCallDialog } from "../../components/VideoCallDialog";

interface SessionsResponse {
  sessions: SessionRow[];
  meta: { page: number; pageSize: number; total: number };
}

const PAGE_SIZE = 15;

/**
 * Legacy agent recordings are stored as JPEG stills. Render them into a real
 * WebM video in the browser so administrators always get a video player
 * instead of a previous/next frame browser.
 */
function LegacyFramesVideo({
  frames,
  onVideoReady,
}: {
  frames: { seq: number; at: string; bytes: number; url: string }[];
  onVideoReady?: (url: string | null) => void;
}) {
  const [url, setUrl] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);
    onVideoReady?.(null);
    const run = async () => {
      if (!frames.length || typeof MediaRecorder === "undefined") {
        setFailed(true);
        return;
      }
      const bitmaps: ImageBitmap[] = [];
      for (const frame of frames.slice(0, 600)) {
        const response = await fetch(frame.url, { credentials: "include" });
        if (!response.ok) continue;
        try {
          bitmaps.push(await createImageBitmap(await response.blob()));
        } catch {
          /* skip corrupt legacy frame */
        }
      }
      if (!bitmaps.length || cancelled) {
        for (const bitmap of bitmaps) bitmap.close();
        if (!cancelled) setFailed(true);
        return;
      }
      const maxWidth = Math.max(...bitmaps.map((bitmap) => bitmap.width));
      const scale = Math.min(1, 1280 / maxWidth);
      const width = Math.max(2, Math.floor((bitmaps[0]!.width * scale) / 2) * 2);
      const height = Math.max(2, Math.floor((bitmaps[0]!.height * scale) / 2) * 2);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) {
        for (const bitmap of bitmaps) bitmap.close();
        setFailed(true);
        return;
      }
      const stream = canvas.captureStream(5);
      const mimeType = ["video/webm;codecs=vp8", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type));
      if (!mimeType) {
        for (const bitmap of bitmaps) bitmap.close();
        for (const track of stream.getTracks()) track.stop();
        setFailed(true);
        return;
      }
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 900_000 });
      const chunks: Blob[] = [];
      recorder.addEventListener("dataavailable", (event) => {
        if (event.data?.size) chunks.push(event.data);
      });
      const stopped = new Promise<void>((resolve) => recorder.addEventListener("stop", () => resolve(), { once: true }));
      // Show every still for a short readable dwell; the player still gets a
      // single continuous video timeline.
      const frameDelayMs = frames.length <= 60 ? 300 : 120;
      recorder.start();
      for (const bitmap of bitmaps) {
        if (cancelled) break;
        context.fillStyle = "#000";
        context.fillRect(0, 0, width, height);
        context.drawImage(bitmap, 0, 0, width, height);
        await new Promise((resolve) => window.setTimeout(resolve, frameDelayMs));
      }
      for (const bitmap of bitmaps) bitmap.close();
      try {
        recorder.stop();
      } catch {
        /* recorder already stopped */
      }
      await stopped;
      for (const track of stream.getTracks()) track.stop();
      if (cancelled) return;
      objectUrl = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
      setUrl(objectUrl);
      onVideoReady?.(objectUrl);
    };
    void run().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      onVideoReady?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frames]);
  if (failed) {
    return (
      <p role="alert" className="text-sm text-destructive">
        تبدیل ضبط قدیمی به ویدئو در این مرورگر ممکن نشد.
      </p>
    );
  }
  if (!url) {
    return (
      <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" /> آماده‌سازی ویدئوی ضبط…
      </p>
    );
  }
  return (
    <video
      controls
      playsInline
      src={url}
      className="max-h-[60vh] w-full rounded-control border border-border bg-black"
      data-testid="session-recording-video"
    />
  );
}

export function AdminSessionsPage() {
  const { t, locale, digits } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const [page, setPage] = React.useState(1);
  const [status, setStatus] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [query, setQuery] = React.useState("");
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (status) params.set("status", status);
  if (query) params.set("q", query);
  const path = `/admin/sessions?${params.toString()}`;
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
  const [recordingVideo, setRecordingVideo] = React.useState<{ url: string; bytes: number; chunks: number; durationMs?: number; finalized?: boolean } | null>(null);
  const [legacyVideoUrl, setLegacyVideoUrl] = React.useState<string | null>(null);
  const [recordingBusy, setRecordingBusy] = React.useState(false);
  const [chatTarget, setChatTarget] = React.useState<SessionRow | null>(null);
  const [chatMessages, setChatMessages] = React.useState<
    { id: string; from: "user" | "admin"; text: string; actorLabel: string | null; createdAt: string }[]
  >([]);
  const [chatText, setChatText] = React.useState("");
  const [chatBusy, setChatBusy] = React.useState(false);
  const [chatError, setChatError] = React.useState<string | null>(null);
  const [callTarget, setCallTarget] = React.useState<SessionRow | null>(null);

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
    setRecordingVideo(null);
    setLegacyVideoUrl(null);
    setRecordingBusy(true);
    try {
      const result = await get<{
        frames: { seq: number; at: string; bytes: number; url: string }[];
        video?: { url: string; bytes: number; chunks: number; durationMs?: number; finalized?: boolean } | null;
      }>(`/admin/sessions/${session.id}/recordings`);
      setRecordingFrames(result.frames);
      setRecordingVideo(result.video ?? null);
      if (!result.frames.length && !result.video) toast({ title: "برای این نشست ضبطی ثبت نشده است", variant: "default" });
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "دریافت ضبط ناموفق بود", variant: "error" });
    } finally {
      setRecordingBusy(false);
    }
  };

  const loadChat = React.useCallback(async (sessionId: string) => {
    try {
      const result = await get<{
        messages: { id: string; from: "user" | "admin"; text: string; actorLabel: string | null; createdAt: string }[];
      }>(`/admin/sessions/${encodeURIComponent(sessionId)}/chat`);
      setChatMessages(result.messages);
      setChatError(null);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "دریافت گفتگو ناموفق بود");
    }
  }, []);

  React.useEffect(() => {
    if (!chatTarget) return;
    void loadChat(chatTarget.id);
    const timer = window.setInterval(() => void loadChat(chatTarget.id), 3000);
    return () => window.clearInterval(timer);
  }, [chatTarget, loadChat]);

  const sendChat = async () => {
    if (!chatTarget || !chatText.trim() || chatBusy) return;
    setChatBusy(true);
    setChatError(null);
    try {
      await post(`/admin/sessions/${encodeURIComponent(chatTarget.id)}/chat`, { text: chatText.trim() });
      setChatText("");
      await loadChat(chatTarget.id);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "ارسال پیام ناموفق بود");
    } finally {
      setChatBusy(false);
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
      <ListToolbar>
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="جست‌وجوی کاربر، برنامه یا میزبان…"
          ariaLabel="جست‌وجوی نشست‌ها"
        />
        <Select
          aria-label="وضعیت نشست"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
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
        <Badge variant="secondary" className="w-fit rounded-full border border-border px-2.5">
          {digits(data?.meta.total ?? 0)} نشست
        </Badge>
        {(status || query) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setStatus("");
              setSearch("");
              setQuery("");
              setPage(1);
            }}
          >
            پاک‌کردن فیلترها
          </Button>
        )}
      </ListToolbar>
      {loading ? (
        <LoadingPanel />
      ) : error ? (
        <ErrorPanel error={error} onRetry={reload} />
      ) : !data?.sessions.length ? (
        <EmptyPanel
          title="نشستی یافت نشد"
          description={
            status || query
              ? "فیلتر وضعیت یا جست‌وجو را تغییر دهید."
              : "با اجرای یک برنامه توسط کاربر، نشست اینجا ظاهر می‌شود."
          }
        />
      ) : (
        <div className="overflow-hidden rounded-surface border-line border-border bg-card/40">
          <div className="np-table-wrap" role="region" aria-label="نشست‌های زنده" tabIndex={0}>
            <table className="w-full text-xs">
              <thead className="bg-card/80">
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
                      <p className="mono text-xs text-muted-foreground" dir="ltr">{session.user_username}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <AppIcon
                          icon={session.application_icon}
                          name={session.application_name}
                          kind={session.application_kind}
                          category={session.application_category ?? ""}
                          size="sm"
                        />
                        <span className="min-w-0">
                          <span className="block max-w-44 truncate">{session.application_name}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-1">
                            <Badge variant="outline" className="rounded-full border border-border px-1.5 text-xs">
                              {session.application_kind === "desktop" ? "دسکتاپ" : "برنامه"}
                            </Badge>
                            <Badge
                              variant={session.transport === "rdp" ? "brand" : "secondary"}
                              className={`rounded-full border px-1.5 text-xs ${session.transport === "rdp" ? "border-brand/30 bg-brand/10" : "border-border"}`}
                            >
                              {session.transport === "rdp" ? "RDP" : "Agent"}
                            </Badge>
                          </span>
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{session.host_name}</td>
                    <td className="px-3 py-2.5"><StatusBadge status={session.status} /></td>
                    <td className="px-3 py-2.5 text-muted-foreground">
                      {formatDuration((Date.now() - new Date(session.created_at).getTime()) / 1000, locale)}
                      <span className="block text-xs">{formatDate(session.created_at, locale)}</span>
                    </td>
                    <td className="mono px-3 py-2.5 text-xs text-muted-foreground" dir="ltr">{session.client_ip || "—"}</td>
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
                        <Button variant="ghost" size="sm" onClick={() => { setChatTarget(session); setChatText(""); setChatError(null); }} aria-label="گفتگوی نشست" data-testid={`session-chat-${session.id}`}>
                          <MessageSquare className="size-4" />
                        </Button>
                        {can("sessions.manage") && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setCallTarget(session)}
                            aria-label="تماس تصویری"
                            data-testid={`session-call-${session.id}`}
                          >
                            <Phone className="size-4" />
                          </Button>
                        )}
                        {Boolean((session.metadata as { policy?: { sessionRecording?: boolean } } | undefined)?.policy?.sessionRecording) && (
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
          <ListFooter
            page={data.meta.page}
            pageSize={data.meta.pageSize}
            total={data.meta.total}
            onPageChange={setPage}
            unitLabel="نشست"
          />
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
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
        onOpenChange={(open) => {
          if (!open) {
            setRecordingTarget(null);
            setRecordingVideo(null);
            setLegacyVideoUrl(null);
          }
        }}
        title="ویدئوی ضبط نشست"
        description={recordingTarget ? `${recordingTarget.user_name} · ${recordingTarget.application_name}` : undefined}
        className="max-w-4xl"
        footer={
          recordingVideo || (recordingFrames.length > 0 && legacyVideoUrl) ? (
            <div className="flex flex-wrap items-center gap-2">
              <a
                className="inline-flex items-center gap-1 text-xs text-primary underline"
                href={recordingVideo?.url ?? legacyVideoUrl ?? "#"}
                download={`recording-${recordingTarget?.id ?? "session"}.webm`}
              >
                <Download className="size-4" /> دانلود ویدئو
              </a>
              {recordingVideo && (
                <span className="text-xs text-muted-foreground">
                  {recordingVideo.chunks} قطعه · {formatBytes(recordingVideo.bytes)}
                  {recordingVideo.durationMs
                    ? ` · ${formatDuration(recordingVideo.durationMs / 1000, locale)}`
                    : ""}
                </span>
              )}
            </div>
          ) : undefined
        }
      >
        {recordingBusy ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="animate-spin" /> در حال دریافت ضبط…</p>
        ) : recordingVideo ? (
          <video
            controls
            playsInline
            preload="metadata"
            src={recordingVideo.url}
            className="max-h-[60vh] w-full rounded-control border border-border bg-black"
            data-testid="session-recording-video"
          />
        ) : recordingFrames.length ? (
          <div className="space-y-2">
            <LegacyFramesVideo frames={recordingFrames} onVideoReady={setLegacyVideoUrl} />
            <p className="text-center text-xs text-muted-foreground">
              ضبط قدیمی از {recordingFrames.length} تصویر ساخته شده و به‌صورت ویدئو پخش می‌شود.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            برای این نشست ضبطی ثبت نشده است. اگر ضبط را تازه فعال کرده‌اید، باید هنگام اجرای نشست فعال باشد؛ نشست‌های قبلی ضبط نمی‌شوند.
          </p>
        )}
      </Dialog>

      <Dialog
        open={Boolean(chatTarget)}
        onOpenChange={(open) => {
          if (!open && !chatBusy) setChatTarget(null);
        }}
        title="گفتگوی نشست"
        description={chatTarget ? `${chatTarget.user_name} · ${chatTarget.application_name}` : undefined}
        className="max-w-lg"
        footer={
          <Button variant="outline" onClick={() => setChatTarget(null)} disabled={chatBusy}>
            بستن
          </Button>
        }
      >
        <div className="space-y-3">
          {chatError && <p role="alert" className="text-xs text-destructive">{chatError}</p>}
          <div data-testid="admin-chat-messages" className="scrollbar-thin max-h-72 min-h-32 space-y-2 overflow-y-auto rounded-control border border-border bg-muted/20 p-3">
            {chatMessages.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">هنوز پیامی در این نشست ثبت نشده است.</p>
            ) : (
              chatMessages.map((message) => (
                <div key={message.id} className={`flex ${message.from === "admin" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-control px-3 py-2 text-xs leading-6 ${
                      message.from === "admin"
                        ? "bg-primary text-primary-foreground"
                        : "border border-border bg-card text-card-foreground"
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words" dir="auto">{message.text}</p>
                    <p className={`mt-1 text-xs ${message.from === "admin" ? "opacity-75" : "text-muted-foreground"}`}>
                      {message.from === "admin" ? "مدیر" : chatTarget?.user_name || "کاربر"} ·{" "}
                      {new Date(message.createdAt).toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit" })}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void sendChat();
            }}
          >
            <Input
              value={chatText}
              onChange={(event) => setChatText(event.target.value)}
              placeholder="پاسخ به کاربر…"
              aria-label="متن پیام گفتگو"
              maxLength={2000}
              disabled={chatBusy}
              data-testid="admin-chat-input"
            />
            <Button type="submit" disabled={chatBusy || !chatText.trim()} data-testid="admin-chat-send">
              {chatBusy ? <Loader2 className="animate-spin" /> : null} ارسال
            </Button>
          </form>
        </div>
      </Dialog>

      <VideoCallDialog
        open={Boolean(callTarget)}
        onOpenChange={(open) => {
          if (!open) setCallTarget(null);
        }}
        sessionId={callTarget?.id ?? ""}
        role="admin"
        sessionLabel={callTarget ? `${callTarget.user_name} · ${callTarget.application_name}` : undefined}
      />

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
                      {transfer.error && <span className="block text-xs text-destructive">{transfer.error}</span>}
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
                  <span className="text-xs text-muted-foreground">{formatDate(event.created_at, locale)}</span>
                </div>
                {Object.keys(event.detail ?? {}).length > 0 && <pre dir="ltr" className="mono mt-1 max-h-24 overflow-auto whitespace-pre-wrap text-xs text-muted-foreground">{JSON.stringify(event.detail, null, 2)}</pre>}
              </div>
            ))}
          </div>
        )}
      </Dialog>
    </div>
  );
}
