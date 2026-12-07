import * as React from "react";
import {
  Check,
  Download,
  Eye,
  FileUp,
  FolderOpen,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import {
  AlertDialog,
  Badge,
  Button,
  Checkbox,
  Dialog,
  Input,
  Progress,
  Select,
  Separator,
  faFileSize,
  useToast,
} from "@netplus/ui";
import {
  ApiError,
  createSharedFolder,
  deleteSharedFile,
  downloadSharedFile,
  getSharedFolderFiles,
  getSharedFolders,
  previewSharedFile,
  renameSharedFile,
  uploadSharedFile,
  type SessionTransferPreview,
} from "../lib/api";
import { formatDate } from "../lib/format";
import { useI18n } from "../lib/i18n";
import type { SharedFile, SharedFolderLimits, SharedFolderSummary } from "../lib/types";

interface SharedFilesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function fileStatusLabel(status: SharedFile["status"]): string {
  switch (status) {
    case "ready":
      return "آماده";
    case "uploading":
      return "در حال ارسال";
    case "rejected":
      return "ردشده";
    default:
      return "ناموفق";
  }
}

function fileStatusVariant(status: SharedFile["status"]): "success" | "warning" | "destructive" | "outline" {
  if (status === "ready") return "success";
  if (status === "uploading") return "warning";
  if (status === "rejected" || status === "failed") return "destructive";
  return "outline";
}

export function SharedFilesDialog({ open, onOpenChange }: SharedFilesDialogProps) {
  const { toast } = useToast();
  const { locale } = useI18n();
  const [folders, setFolders] = React.useState<SharedFolderSummary[]>([]);
  const [limits, setLimits] = React.useState<SharedFolderLimits | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [files, setFiles] = React.useState<SharedFile[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [newFolderName, setNewFolderName] = React.useState("");
  const [newVisibility, setNewVisibility] = React.useState<"org" | "restricted">("org");
  const [creating, setCreating] = React.useState(false);
  const [selectedFiles, setSelectedFiles] = React.useState<File[]>([]);
  const [overwrite, setOverwrite] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [uploadProgress, setUploadProgress] = React.useState<{ name: string; loaded: number; total: number } | null>(null);
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
  const [previewingId, setPreviewingId] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<{ id: string; data: SessionTransferPreview } | null>(null);
  const [renaming, setRenaming] = React.useState<{ id: string; name: string } | null>(null);
  const [renamingBusy, setRenamingBusy] = React.useState(false);
  const [deleting, setDeleting] = React.useState<SharedFile | null>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const folderRequest = React.useRef(0);
  const fileRequest = React.useRef(0);

  const selectedFolder = folders.find((folder) => folder.id === selectedId) ?? null;
  const readOnly = selectedFolder?.role === "read";
  const quotaPercent =
    selectedFolder && selectedFolder.quotaBytes > 0 ? Math.min(100, (selectedFolder.usedBytes / selectedFolder.quotaBytes) * 100) : 0;
  const maxBytes = (limits?.maxFileSizeMb ?? 0) * 1024 * 1024;
  const progressPercent = uploadProgress && uploadProgress.total > 0 ? (uploadProgress.loaded / uploadProgress.total) * 100 : 0;

  const loadFolders = React.useCallback(async (preferredId?: string | null) => {
    const request = ++folderRequest.current;
    setLoading(true);
    try {
      const result = await getSharedFolders();
      if (request !== folderRequest.current) return;
      setFolders(result.folders);
      setLimits(result.limits);
      setLoadError(null);
      setSelectedId((current) => {
        const wanted = preferredId ?? current;
        return result.folders.some((folder) => folder.id === wanted) ? wanted! : (result.folders[0]?.id ?? null);
      });
    } catch (error) {
      if (request !== folderRequest.current) return;
      setLoadError(error instanceof Error ? error.message : "دریافت پوشه‌های اشتراکی ناموفق بود");
    } finally {
      if (request === folderRequest.current) setLoading(false);
    }
  }, []);

  const loadFiles = React.useCallback(async (folderId: string) => {
    const request = ++fileRequest.current;
    try {
      const result = await getSharedFolderFiles(folderId);
      if (request !== fileRequest.current) return;
      setFiles(result.files);
      setFolders((current) => current.map((folder) => (folder.id === result.folder.id ? result.folder : folder)));
      setLimits(result.limits);
      setLoadError(null);
    } catch (error) {
      if (request !== fileRequest.current) return;
      setLoadError(error instanceof Error ? error.message : "دریافت فایل‌های پوشه ناموفق بود");
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    setSelectedFiles([]);
    setUploadProgress(null);
    setPreview(null);
    setRenaming(null);
    setDeleting(null);
    void loadFolders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  React.useEffect(() => {
    if (!open || !selectedId) {
      setFiles([]);
      return;
    }
    setPreview(null);
    setRenaming(null);
    void loadFiles(selectedId);
  }, [loadFiles, open, selectedId]);

  React.useEffect(() => {
    if (preview?.data.kind !== "image") return;
    const url = preview.data.url;
    return () => URL.revokeObjectURL(url);
  }, [preview]);

  const handleCreateFolder = async () => {
    const name = newFolderName.trim();
    if (!name) {
      toast({ title: "نام پوشه را وارد کنید", variant: "error" });
      return;
    }
    setCreating(true);
    try {
      const result = await createSharedFolder({ name, visibility: newVisibility });
      setNewFolderName("");
      toast({ title: "پوشه ساخته شد", description: result.folder.name, variant: "success" });
      await loadFolders(result.folder.id);
    } catch (error) {
      toast({
        title: "ساخت پوشه ناموفق بود",
        description: error instanceof Error ? error.message : "خطای نامشخص",
        variant: "error",
      });
    } finally {
      setCreating(false);
    }
  };

  const handleUpload = async () => {
    if (!selectedId || selectedFiles.length === 0) return;
    if (readOnly) {
      toast({ title: "این پوشه فقط‌خواندنی است", variant: "error" });
      return;
    }
    setUploading(true);
    let succeeded = 0;
    for (const file of selectedFiles) {
      if (maxBytes > 0 && file.size > maxBytes) {
        toast({ title: `حجم ${file.name} بیش از ${limits?.maxFileSizeMb} مگابایت است`, variant: "error" });
        continue;
      }
      setUploadProgress({ name: file.name, loaded: 0, total: file.size });
      try {
        await uploadSharedFile(selectedId, file, overwrite, (loaded, total) => setUploadProgress({ name: file.name, loaded, total }));
        succeeded += 1;
      } catch (error) {
        toast({
          title: `ارسال ${file.name} ناموفق بود`,
          description: error instanceof ApiError || error instanceof Error ? error.message : "خطای نامشخص",
          variant: "error",
        });
        if (error instanceof ApiError && (error.code === "SHARED_FOLDER_QUOTA" || error.code === "SHARED_ORG_QUOTA")) break;
      }
    }
    setUploading(false);
    setUploadProgress(null);
    setSelectedFiles([]);
    setOverwrite(false);
    if (fileInput.current) fileInput.current.value = "";
    if (succeeded > 0) {
      toast({ title: succeeded === 1 ? "فایل ارسال شد" : `${succeeded} فایل ارسال شد`, variant: "success" });
    }
    await loadFiles(selectedId);
    await loadFolders(selectedId);
  };

  const handleRename = async () => {
    if (!selectedId || !renaming) return;
    setRenamingBusy(true);
    try {
      await renameSharedFile(selectedId, renaming.id, renaming.name);
      toast({ title: "نام فایل تغییر کرد", variant: "success" });
      setRenaming(null);
      await loadFiles(selectedId);
    } catch (error) {
      toast({
        title: "تغییر نام ناموفق بود",
        description: error instanceof Error ? error.message : "خطای نامشخص",
        variant: "error",
      });
    } finally {
      setRenamingBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedId || !deleting) return;
    try {
      await deleteSharedFile(selectedId, deleting.id);
      toast({ title: "فایل حذف شد", description: deleting.name, variant: "success" });
      setPreview((current) => (current?.id === deleting.id ? null : current));
      await loadFiles(selectedId);
      await loadFolders(selectedId);
    } catch (error) {
      toast({
        title: "حذف فایل ناموفق بود",
        description: error instanceof Error ? error.message : "خطای نامشخص",
        variant: "error",
      });
    }
  };

  const handleDownload = async (file: SharedFile) => {
    if (!selectedId) return;
    setDownloadingId(file.id);
    try {
      await downloadSharedFile(selectedId, file.id, file.name);
    } catch (error) {
      toast({
        title: "دانلود ناموفق بود",
        description: error instanceof Error ? error.message : "خطای نامشخص",
        variant: "error",
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handlePreview = async (file: SharedFile) => {
    if (!selectedId) return;
    if (preview?.id === file.id) {
      setPreview(null);
      return;
    }
    setPreviewingId(file.id);
    try {
      setPreview({ id: file.id, data: await previewSharedFile(selectedId, file.id) });
    } catch (error) {
      toast({
        title: "پیش‌نمایش ناموفق بود",
        description: error instanceof Error ? error.message : "خطای نامشخص",
        variant: "error",
      });
    } finally {
      setPreviewingId(null);
    }
  };

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title="فایل‌های اشتراکی"
        description="پوشه‌های سازمانی روی سرور نت‌پلاس ذخیره می‌شوند؛ این قابلیت درایو شبکه، SMB یا WebDAV نیست و اسکن آنتی‌ویروس داخلی ندارد."
        className="max-w-3xl"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <Button variant="ghost" size="sm" onClick={() => void loadFolders(selectedId)} disabled={loading}>
              <RefreshCw className={loading ? "animate-spin" : undefined} /> به‌روزرسانی
            </Button>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              بستن
            </Button>
          </div>
        }
      >
        {loadError ? (
          <div role="alert" className="rounded-control border-line border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            {loadError}
          </div>
        ) : (
          <div className="space-y-4">
            <section className="grid gap-2 sm:grid-cols-[1fr_auto]" aria-labelledby="shared-folder-select-title">
              <div className="space-y-1">
                <h3 id="shared-folder-select-title" className="text-sm font-semibold">پوشه</h3>
                <Select
                  aria-label="انتخاب پوشه‌ی اشتراکی"
                  value={selectedId ?? ""}
                  onChange={(event) => setSelectedId(event.target.value || null)}
                  placeholder={folders.length === 0 ? "هنوز پوشه‌ای وجود ندارد" : undefined}
                  options={folders.map((folder) => ({
                    value: folder.id,
                    label: `${folder.name}${folder.visibility === "restricted" ? " (محدود)" : ""}`,
                  }))}
                  disabled={loading || folders.length === 0}
                />
              </div>
              <div className="flex items-end">
                {selectedFolder && (
                  <Badge variant={readOnly ? "outline" : "brand"} className="mb-2">
                    {readOnly ? "دسترسی فقط‌خواندنی" : "دسترسی نوشتن"}
                  </Badge>
                )}
              </div>
            </section>

            <section className="space-y-2" aria-labelledby="shared-folder-create-title">
              <h3 id="shared-folder-create-title" className="flex items-center gap-2 text-sm font-semibold">
                <Plus className="size-4" /> ساخت پوشه
              </h3>
              <div className="grid gap-2 sm:grid-cols-[1fr_11rem_auto]">
                <Input
                  value={newFolderName}
                  onChange={(event) => setNewFolderName(event.target.value)}
                  placeholder="نام پوشه"
                  aria-label="نام پوشه‌ی جدید"
                  maxLength={80}
                  disabled={creating}
                />
                <Select
                  aria-label="سطح دسترسی پوشه"
                  value={newVisibility}
                  onChange={(event) => setNewVisibility(event.target.value === "restricted" ? "restricted" : "org")}
                  options={[
                    { value: "org", label: "همه‌ی سازمان" },
                    { value: "restricted", label: "محدود (فقط من)" },
                  ]}
                  disabled={creating}
                />
                <Button size="sm" onClick={() => void handleCreateFolder()} disabled={creating || !newFolderName.trim()}>
                  {creating ? <Loader2 className="animate-spin" /> : <Plus />} ساخت
                </Button>
              </div>
            </section>

            {selectedFolder ? (
              <>
                <section className="space-y-1" aria-labelledby="shared-folder-quota-title">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <h3 id="shared-folder-quota-title" className="font-semibold">سهمیه‌ی پوشه</h3>
                    <span className="text-muted-foreground">
                      {faFileSize(selectedFolder.usedBytes)} از {faFileSize(selectedFolder.quotaBytes)}
                    </span>
                  </div>
                  <Progress value={quotaPercent} max={100} size="sm" />
                </section>

                {!readOnly && (
                  <section className="space-y-2" aria-labelledby="shared-file-upload-title">
                    <h3 id="shared-file-upload-title" className="flex items-center gap-2 text-sm font-semibold">
                      <FileUp className="size-4" /> ارسال فایل
                    </h3>
                    <input
                      ref={fileInput}
                      type="file"
                      multiple
                      disabled={uploading}
                      aria-label="انتخاب فایل برای ارسال به پوشه"
                      onChange={(event) => setSelectedFiles(Array.from(event.target.files ?? []))}
                      className="block w-full cursor-pointer rounded-field border-line border-input bg-field px-3 py-2 text-xs file:me-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-primary file:px-2 file:py-1 file:text-primary-foreground"
                    />
                    {selectedFiles.length > 0 && (
                      <p className="text-xs text-muted-foreground">
                        {selectedFiles.length} فایل · {faFileSize(selectedFiles.reduce((sum, file) => sum + file.size, 0))}
                      </p>
                    )}
                    <Checkbox
                      checked={overwrite}
                      onCheckedChange={setOverwrite}
                      disabled={uploading}
                      label="اجازه‌ی جایگزینی فایل هم‌نام"
                      description="بدون این گزینه، اگر فایل هم‌نام آماده‌ای وجود داشته باشد ارسال رد می‌شود."
                    />
                    <div aria-live="polite" className="text-xs text-muted-foreground">
                      {uploadProgress
                        ? `${uploadProgress.name} · ${faFileSize(uploadProgress.loaded)} از ${faFileSize(uploadProgress.total)}`
                        : uploading
                          ? "در حال ارسال…"
                          : ""}
                    </div>
                    {uploading && <Progress value={progressPercent} max={100} size="sm" showValue />}
                    <Button
                      size="sm"
                      onClick={() => void handleUpload()}
                      disabled={uploading || selectedFiles.length === 0}
                    >
                      {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
                      {uploading ? "در حال ارسال…" : "ارسال فایل‌ها"}
                    </Button>
                  </section>
                )}

                <Separator />

                <section className="space-y-2" aria-labelledby="shared-file-list-title">
                  <div className="flex items-center justify-between gap-2">
                    <h3 id="shared-file-list-title" className="text-sm font-semibold">فایل‌ها</h3>
                    <Badge variant="secondary">{files.length}</Badge>
                  </div>
                  {files.length === 0 ? (
                    <p className="py-3 text-center text-xs text-muted-foreground">هنوز فایلی در این پوشه نیست.</p>
                  ) : (
                    <ul className="max-h-80 space-y-2 overflow-auto pe-1">
                      {files.map((file) => (
                        <li key={file.id} className="rounded-control border-line border-border bg-card/60 p-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span dir="auto" className="min-w-0 flex-1 truncate text-xs font-medium">{file.name}</span>
                            <Badge variant={fileStatusVariant(file.status)}>{fileStatusLabel(file.status)}</Badge>
                            <span className="text-[10px] text-muted-foreground">{faFileSize(file.sizeBytes)}</span>
                          </div>
                          <p className="mt-1 text-[10px] text-muted-foreground">{formatDate(file.createdAt, locale)}</p>
                          {file.error && (
                            <p className="mt-1 flex items-center gap-1 text-[10px] text-destructive">
                              <XCircle className="size-3" /> {file.error}
                            </p>
                          )}
                          {renaming?.id === file.id ? (
                            <form
                              className="mt-2 flex flex-wrap items-center gap-2"
                              onSubmit={(event) => {
                                event.preventDefault();
                                void handleRename();
                              }}
                            >
                              <Input
                                autoFocus
                                dir="auto"
                                aria-label="نام جدید فایل"
                                value={renaming.name}
                                onChange={(event) => setRenaming({ id: file.id, name: event.target.value })}
                                maxLength={180}
                                className="h-8 max-w-xs"
                              />
                              <Button type="submit" size="icon" aria-label="ذخیره‌ی نام جدید" disabled={renamingBusy || !renaming.name.trim()}>
                                {renamingBusy ? <Loader2 className="animate-spin" /> : <Check />}
                              </Button>
                              <Button type="button" variant="ghost" size="icon" aria-label="انصراف از تغییر نام" onClick={() => setRenaming(null)}>
                                <X />
                              </Button>
                            </form>
                          ) : (
                            file.status === "ready" && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                <Button size="sm" variant="outline" onClick={() => void handleDownload(file)} disabled={downloadingId === file.id}>
                                  {downloadingId === file.id ? <Loader2 className="animate-spin" /> : <Download />} دانلود
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void handlePreview(file)}
                                  disabled={previewingId === file.id}
                                  aria-expanded={preview?.id === file.id}
                                >
                                  {previewingId === file.id ? <Loader2 className="animate-spin" /> : <Eye />}
                                  {preview?.id === file.id ? "بستن پیش‌نمایش" : "پیش‌نمایش"}
                                </Button>
                                {!readOnly && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setRenaming({ id: file.id, name: file.name })}
                                      aria-label={`تغییر نام ${file.name}`}
                                    >
                                      <Pencil /> تغییر نام
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setDeleting(file)}
                                      aria-label={`حذف ${file.name}`}
                                    >
                                      <Trash2 className="text-destructive" /> حذف
                                    </Button>
                                  </>
                                )}
                              </div>
                            )
                          )}
                          {(file.status === "rejected" || file.status === "failed") && !readOnly && (
                            <div className="mt-1.5">
                              <Button size="sm" variant="ghost" onClick={() => setDeleting(file)} aria-label={`حذف ردیف ${file.name}`}>
                                <Trash2 className="text-destructive" /> پاک کردن ردیف
                              </Button>
                            </div>
                          )}
                          {preview?.id === file.id && (
                            <div className="mt-2 rounded-control border border-border bg-background/70 p-2">
                              {preview.data.kind === "image" ? (
                                <img
                                  src={preview.data.url}
                                  alt={`پیش‌نمایش ${file.name}`}
                                  className="mx-auto max-h-64 max-w-full object-contain"
                                />
                              ) : (
                                <pre dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-left font-mono text-[10px] leading-5">
                                  {preview.data.text || "فایل خالی است."}
                                </pre>
                              )}
                              <p className="mt-1 text-[10px] text-muted-foreground">حداکثر ۵۱۲ کیلوبایت اول فایل.</p>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </>
            ) : (
              <div className="flex flex-col items-center gap-2 py-6 text-center text-xs text-muted-foreground">
                <FolderOpen className="size-6" />
                هنوز پوشه‌ای ندارید؛ با فرم بالا یک پوشه بسازید.
              </div>
            )}
          </div>
        )}
      </Dialog>

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
        title="حذف فایل"
        description={deleting ? `«${deleting.name}» به سبد بازیافت منتقل می‌شود و از فهرست پوشه حذف خواهد شد.` : undefined}
        confirmText="حذف فایل"
        destructive
        onConfirm={handleDelete}
      />
    </>
  );
}
