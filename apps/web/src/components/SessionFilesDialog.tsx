import * as React from "react";
import {
  CheckCircle2,
  Download,
  Eye,
  FileUp,
  FolderDown,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Upload,
  XCircle,
} from "lucide-react";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  Input,
  Progress,
  Separator,
  faFileSize,
  useToast,
} from "@netplus/ui";
import {
  ApiError,
  cancelSessionTransfer,
  downloadSessionTransfer,
  getSessionFiles,
  previewSessionTransfer,
  requestSessionDownload,
  uploadSessionFile,
  type SessionTransferPreview,
} from "../lib/api";
import { formatDate } from "../lib/format";
import { useI18n } from "../lib/i18n";
import type { SessionFileTransfer, SessionFilesResponse } from "../lib/types";

interface SessionFilesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
}

function directionLabel(direction: SessionFileTransfer["direction"]): string {
  return direction === "upload" ? "ارسال به نشست" : "دریافت از نشست";
}

function statusLabel(status: SessionFileTransfer["status"]): string {
  switch (status) {
    case "pending":
      return "در انتظار میزبان";
    case "in_progress":
      return "در حال انتقال";
    case "completed":
      return "تکمیل‌شده";
    case "cancelled":
      return "لغو‌شده";
    default:
      return "ناموفق";
  }
}

function statusVariant(status: SessionFileTransfer["status"]): "success" | "warning" | "destructive" | "outline" {
  if (status === "completed") return "success";
  if (status === "failed") return "destructive";
  if (status === "pending" || status === "in_progress") return "warning";
  return "outline";
}

export function SessionFilesDialog({ open, onOpenChange, sessionId }: SessionFilesDialogProps) {
  const { toast } = useToast();
  const { locale } = useI18n();
  const [data, setData] = React.useState<SessionFilesResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [overwrite, setOverwrite] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [uploadProgress, setUploadProgress] = React.useState<{ loaded: number; total: number } | null>(null);
  const [downloadPath, setDownloadPath] = React.useState("");
  const [requesting, setRequesting] = React.useState(false);
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
  const [cancellingId, setCancellingId] = React.useState<string | null>(null);
  const [previewingId, setPreviewingId] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<{ id: string; data: SessionTransferPreview } | null>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const requestRef = React.useRef(0);

  const load = React.useCallback(async () => {
    const request = ++requestRef.current;
    setLoading((current) => (data ? current : true));
    try {
      const result = await getSessionFiles(sessionId);
      if (request !== requestRef.current) return;
      setData(result);
      setLoadError(null);
    } catch (error) {
      if (request !== requestRef.current) return;
      setLoadError(error instanceof Error ? error.message : "دریافت وضعیت انتقال فایل ناموفق بود");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [data, sessionId]);

  React.useEffect(() => {
    if (!open) return;
    setData(null);
    setLoadError(null);
    setSelectedFile(null);
    setUploadProgress(null);
    setDownloadPath("");
    setPreview(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId]);

  // Poll only while a transfer is queued or moving; completed/failed history is
  // static and does not need background requests.
  React.useEffect(() => {
    if (!open || !data) return;
    const active = data.transfers.some((transfer) => transfer.status === "pending" || transfer.status === "in_progress");
    if (!active) return;
    const timer = window.setTimeout(() => void load(), 1200);
    return () => window.clearTimeout(timer);
  }, [data, load, open]);

  const mode = data?.policy.fileTransfer ?? "disabled";
  const canUpload = mode === "upload" || mode === "both";
  const canDownload = mode === "download" || mode === "both";
  const disabled = !data || data.accessRevoked || data.session.status !== "running" || !data.session.hostOnline;
  const maxBytes = (data?.limits.maxFileSizeMb ?? 0) * 1024 * 1024;
  const accept = data?.policy.allowedExtensions.length ? data.policy.allowedExtensions.join(",") : undefined;
  const progressPercent = uploadProgress && uploadProgress.total > 0 ? (uploadProgress.loaded / uploadProgress.total) * 100 : 0;

  const handleUpload = async () => {
    if (!selectedFile || !data) return;
    if (maxBytes > 0 && selectedFile.size > maxBytes) {
      toast({ title: `حجم فایل بیش از ${data.limits.maxFileSizeMb} مگابایت است`, variant: "error" });
      return;
    }
    setUploading(true);
    setUploadProgress({ loaded: 0, total: selectedFile.size });
    try {
      await uploadSessionFile(sessionId, selectedFile, overwrite, (loaded, total) => setUploadProgress({ loaded, total }));
      toast({ title: "فایل به میزبان ارسال شد", description: selectedFile.name, variant: "success" });
      setSelectedFile(null);
      setOverwrite(false);
      if (fileInput.current) fileInput.current.value = "";
      await load();
    } catch (error) {
      const message = error instanceof ApiError || error instanceof Error ? error.message : "بارگذاری فایل ناموفق بود";
      toast({ title: "بارگذاری فایل ناموفق بود", description: message, variant: "error" });
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleDownloadRequest = async () => {
    const path = downloadPath.trim();
    if (!path) {
      toast({ title: "مسیر فایل روی میزبان را وارد کنید", variant: "error" });
      return;
    }
    setRequesting(true);
    try {
      await requestSessionDownload(sessionId, path);
      toast({ title: "درخواست دریافت ثبت شد", description: "میزبان فایل را بررسی و ارسال می‌کند.", variant: "success" });
      await load();
    } catch (error) {
      const message = error instanceof ApiError || error instanceof Error ? error.message : "درخواست دریافت ناموفق بود";
      toast({ title: "درخواست دریافت ناموفق بود", description: message, variant: "error" });
    } finally {
      setRequesting(false);
    }
  };

  // Revoke the previous image preview (or the one on unmount) so blob URLs do
  // not accumulate while the dialog stays open.
  React.useEffect(() => {
    if (preview?.data.kind !== "image") return;
    const url = preview.data.url;
    return () => URL.revokeObjectURL(url);
  }, [preview]);

  const handleCancel = async (transfer: SessionFileTransfer) => {
    setCancellingId(transfer.id);
    try {
      await cancelSessionTransfer(sessionId, transfer.id);
      toast({ title: "انتقال فایل لغو شد", description: transfer.filename, variant: "success" });
      setPreview((current) => (current?.id === transfer.id ? null : current));
      await load();
    } catch (error) {
      toast({
        title: "لغو انتقال ناموفق بود",
        description: error instanceof Error ? error.message : "خطای نامشخص",
        variant: "error",
      });
    } finally {
      setCancellingId(null);
    }
  };

  const handlePreview = async (transfer: SessionFileTransfer) => {
    if (preview?.id === transfer.id) {
      setPreview(null);
      return;
    }
    setPreviewingId(transfer.id);
    try {
      setPreview({ id: transfer.id, data: await previewSessionTransfer(sessionId, transfer.id) });
    } catch (error) {
      const message = error instanceof ApiError || error instanceof Error ? error.message : "پیش‌نمایش فایل ناموفق بود";
      toast({ title: "پیش‌نمایش فایل ناموفق بود", description: message, variant: "error" });
    } finally {
      setPreviewingId(null);
    }
  };

  const handleDownloadFile = async (transfer: SessionFileTransfer) => {
    setDownloadingId(transfer.id);
    try {
      await downloadSessionTransfer(sessionId, transfer.id, transfer.filename);
    } catch (error) {
      toast({
        title: "دانلود فایل ناموفق بود",
        description: error instanceof Error ? error.message : "خطای نامشخص",
        variant: "error",
      });
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="انتقال فایل"
      description="فایل‌ها فقط با سیاست برنامه و از مسیرهای مجاز میزبان منتقل می‌شوند. محتوا رمزنگاری‌شده در مسیر TLS جابه‌جا می‌شود."
      className="max-w-2xl"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={loading ? "animate-spin" : undefined} /> به‌روزرسانی
          </Button>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            بستن
          </Button>
        </div>
      }
    >
      {loading && !data ? (
        <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> در حال دریافت وضعیت انتقال فایل…
        </div>
      ) : loadError ? (
        <div role="alert" className="rounded-control border-line border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {loadError}
        </div>
      ) : data ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant={mode === "disabled" ? "outline" : "brand"}>
              سیاست: {mode === "both" ? "دوطرفه" : mode === "upload" ? "فقط ارسال" : mode === "download" ? "فقط دریافت" : "غیرفعال"}
            </Badge>
            <Badge variant="outline">حداکثر {data.limits.maxFileSizeMb} مگابایت</Badge>
            <Badge variant="outline">سهمیه‌ی نشست {data.limits.sessionQuotaMb} مگابایت</Badge>
            {data.policy.allowedExtensions.length > 0 && (
              <Badge variant="outline">پسوندها: {data.policy.allowedExtensions.join("، ")}</Badge>
            )}
          </div>

          {data.accessRevoked ? (
            <div role="alert" className="flex items-start gap-2 rounded-control border-line border-destructive/40 bg-destructive/10 p-3 text-xs leading-6 text-destructive">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              دسترسی شما به این برنامه لغو شده است؛ انتقال فایل مسدود است.
            </div>
          ) : mode === "disabled" ? (
            <div role="alert" className="flex items-start gap-2 rounded-control border-line border-warning/40 bg-warning/10 p-3 text-xs leading-6 text-warning">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              مدیر سامانه انتقال فایل را برای این برنامه غیرفعال کرده است.
            </div>
          ) : null}

          {data.session.status !== "running" || !data.session.hostOnline ? (
            <div role="alert" className="rounded-control border-line border-warning/40 bg-warning/10 p-3 text-xs leading-6 text-warning">
              نشست در وضعیت «{data.session.status}» است و میزبان {data.session.hostOnline ? "آنلاین" : "آفلاین"} است؛ انتقال جدید ممکن نیست.
            </div>
          ) : null}

          {canUpload && (
            <section className="space-y-2" aria-labelledby="file-upload-title">
              <h3 id="file-upload-title" className="flex items-center gap-2 text-sm font-semibold">
                <FileUp className="size-4" /> ارسال فایل به پوشه‌ی نشست
              </h3>
              <input
                ref={fileInput}
                type="file"
                accept={accept}
                disabled={disabled || uploading}
                aria-label="انتخاب فایل برای ارسال"
                onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)}
                className="block w-full cursor-pointer rounded-field border-line border-input bg-field px-3 py-2 text-xs file:me-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-primary file:px-2 file:py-1 file:text-primary-foreground"
              />
              {selectedFile && (
                <p className="text-xs text-muted-foreground">
                  {selectedFile.name} · {faFileSize(selectedFile.size)}
                </p>
              )}
              <Checkbox
                checked={overwrite}
                onCheckedChange={setOverwrite}
                disabled={disabled || uploading}
                label="اجازه‌ی جایگزینی فایل هم‌نام در پوشه‌ی نشست"
                description="بدون این گزینه، اگر فایل هم‌نام وجود داشته باشد انتقال ناموفق می‌شود."
              />
              {uploading && (
                <Progress
                  value={progressPercent}
                  max={100}
                  showValue
                  size="sm"
                  label={uploadProgress ? `${faFileSize(uploadProgress.loaded)} از ${faFileSize(uploadProgress.total)}` : "در حال ارسال"}
                />
              )}
              <Button
                onClick={() => void handleUpload()}
                disabled={!selectedFile || uploading || disabled}
                size="sm"
              >
                {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
                {uploading ? "در حال ارسال…" : "ارسال فایل"}
              </Button>
            </section>
          )}

          {canUpload && canDownload && <Separator />}

          {canDownload && (
            <section className="space-y-2" aria-labelledby="file-download-title">
              <h3 id="file-download-title" className="flex items-center gap-2 text-sm font-semibold">
                <FolderDown className="size-4" /> دریافت فایل از میزبان
              </h3>
              <Input
                dir="ltr"
                value={downloadPath}
                onChange={(event) => setDownloadPath(event.target.value)}
                placeholder="C:\Users\...\report.pdf"
                aria-label="مسیر فایل روی میزبان"
                disabled={disabled || requesting}
              />
              {data.policy.allowedDirectories.length > 0 ? (
                <div className="space-y-1">
                  <p className="text-[11px] text-muted-foreground">پوشه‌های مجاز میزبان (برای درج مسیر کلیک کنید):</p>
                  <div className="flex flex-wrap gap-1">
                    {data.policy.allowedDirectories.map((directory) => (
                      <button
                        key={directory}
                        type="button"
                        dir="ltr"
                        onClick={() => setDownloadPath(`${directory}\\`)}
                        className="max-w-full truncate rounded border border-border bg-muted/40 px-2 py-1 text-[10px] hover:bg-accent"
                        title={directory}
                      >
                        {directory}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  هیچ پوشه‌ی میزبان مجاز نیست؛ فقط فایل‌هایی که در همین نشست ارسال کرده‌اید قابل دریافت‌اند.
                </p>
              )}
              <Button
                onClick={() => void handleDownloadRequest()}
                disabled={disabled || requesting || !downloadPath.trim()}
                size="sm"
                variant="outline"
              >
                {requesting ? <Loader2 className="animate-spin" /> : <Download />}
                {requesting ? "در حال ثبت…" : "درخواست دریافت"}
              </Button>
              <p className="text-[11px] leading-5 text-muted-foreground">
                میزبان فقط مسیرهای داخل پوشه‌های مجاز را می‌خواند. پسوند و حجم نیز دوباره در عامل اجرا بررسی می‌شوند.
              </p>
            </section>
          )}

          <Separator />

          <section className="space-y-2" aria-labelledby="file-history-title">
            <h3 id="file-history-title" className="text-sm font-semibold">تاریخچه‌ی انتقال‌ها</h3>
            {data.transfers.length === 0 ? (
              <p className="py-3 text-center text-xs text-muted-foreground">هنوز انتقالی ثبت نشده است.</p>
            ) : (
              <ul className="max-h-64 space-y-2 overflow-auto pe-1">
                {data.transfers.map((transfer) => (
                  <li key={transfer.id} className="rounded-control border-line border-border bg-card/60 p-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={transfer.direction === "upload" ? "brand" : "outline"}>
                        {directionLabel(transfer.direction)}
                      </Badge>
                      <span dir="auto" className="min-w-0 flex-1 truncate text-xs font-medium">
                        {transfer.filename}
                      </span>
                      <Badge variant={statusVariant(transfer.status)}>{statusLabel(transfer.status)}</Badge>
                    </div>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      {faFileSize(transfer.sizeBytes)} · {formatDate(transfer.createdAt, locale)}
                      {transfer.completedAt ? ` · پایان ${formatDate(transfer.completedAt, locale)}` : ""}
                    </p>
                    {transfer.remotePath && transfer.status === "completed" && transfer.direction === "upload" && (
                      <p dir="ltr" className="mt-1 break-all font-mono text-[10px] text-muted-foreground">
                        {transfer.remotePath}
                      </p>
                    )}
                    {transfer.error && (
                      <p className="mt-1 flex items-center gap-1 text-[10px] text-destructive">
                        <XCircle className="size-3" /> {transfer.error}
                      </p>
                    )}
                    {(transfer.status === "pending" || transfer.status === "in_progress") && (
                      <div className="mt-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleCancel(transfer)}
                          disabled={cancellingId === transfer.id}
                        >
                          {cancellingId === transfer.id ? <Loader2 className="animate-spin" /> : <XCircle />}
                          {cancellingId === transfer.id ? "در حال لغو…" : "لغو انتقال"}
                        </Button>
                      </div>
                    )}
                    {transfer.direction === "download" && transfer.status === "completed" && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleDownloadFile(transfer)}
                          disabled={downloadingId === transfer.id}
                        >
                          {downloadingId === transfer.id ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
                          {downloadingId === transfer.id ? "در حال دانلود…" : "دانلود فایل"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handlePreview(transfer)}
                          disabled={previewingId === transfer.id}
                          aria-expanded={preview?.id === transfer.id}
                        >
                          {previewingId === transfer.id ? <Loader2 className="animate-spin" /> : <Eye />}
                          {preview?.id === transfer.id ? "بستن پیش‌نمایش" : "پیش‌نمایش"}
                        </Button>
                        {data.limits.retentionMinutes > 0 && (
                          <span className="text-[10px] text-muted-foreground">
                            نگه‌داری موقت تا {data.limits.retentionMinutes} دقیقه
                          </span>
                        )}
                      </div>
                    )}
                    {preview?.id === transfer.id && (
                      <div className="mt-2 rounded-control border border-border bg-background/70 p-2">
                        {preview.data.kind === "image" ? (
                          <img
                            src={preview.data.url}
                            alt={`پیش‌نمایش ${transfer.filename}`}
                            className="mx-auto max-h-64 max-w-full object-contain"
                          />
                        ) : (
                          <pre dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-left font-mono text-[10px] leading-5">
                            {preview.data.text || "فایل خالی است."}
                          </pre>
                        )}
                        <p className="mt-1 text-[10px] text-muted-foreground">
                          حداکثر ۵۱۲ کیلوبایت اول فایل؛ محتوای کامل با دانلود دریافت می‌شود.
                        </p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </Dialog>
  );
}
