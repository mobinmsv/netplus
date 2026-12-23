import * as React from "react";
import {
  ArrowUp,
  Download,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  Home,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import { Badge, Button, Card, Checkbox, Dialog, Field, Input, Progress, Select, faFileSize, useToast } from "@netplus/ui";
import {
  ApiError,
  createSharedFolder,
  deleteSharedFile,
  deleteSharedFolder,
  downloadHostFolderFile,
  downloadSharedFile,
  getHostFolderEntries,
  getHostFolderGrants,
  getSharedFolderFiles,
  getSharedFolders,
  previewSharedFile,
  renameSharedFile,
  uploadSharedFile,
  type SessionTransferPreview,
} from "../lib/api";
import { formatDate } from "../lib/format";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import type {
  HostFolderEntry,
  HostFolderGrant,
  SharedFile,
  SharedFolderLimits,
  SharedFolderSummary,
} from "../lib/types";
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader } from "../components/common";

type Selection = { kind: "folder"; id: string } | { kind: "host"; id: string } | null;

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

export function SharedFilesPage() {
  const { can } = useAuth();
  const { toast } = useToast();
  const { locale, digits } = useI18n();
  const [folders, setFolders] = React.useState<SharedFolderSummary[]>([]);
  const [hostGrants, setHostGrants] = React.useState<HostFolderGrant[]>([]);
  const [limits, setLimits] = React.useState<SharedFolderLimits | null>(null);
  const [selection, setSelection] = React.useState<Selection>(null);
  const [files, setFiles] = React.useState<SharedFile[]>([]);
  const [hostEntries, setHostEntries] = React.useState<HostFolderEntry[]>([]);
  const [hostPath, setHostPath] = React.useState("");
  const [hostTruncated, setHostTruncated] = React.useState(false);
  const [loadingList, setLoadingList] = React.useState(true);
  const [loadingContent, setLoadingContent] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newFolderName, setNewFolderName] = React.useState("");
  const [newVisibility, setNewVisibility] = React.useState<"org" | "restricted">("org");
  const [creating, setCreating] = React.useState(false);
  const [pendingFiles, setPendingFiles] = React.useState<File[]>([]);
  const [overwrite, setOverwrite] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [uploadProgress, setUploadProgress] = React.useState<{ name: string; loaded: number; total: number } | null>(null);
  const [busyFileId, setBusyFileId] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<{ id: string; name: string; data: SessionTransferPreview } | null>(null);
  const [renaming, setRenaming] = React.useState<{ id: string; name: string } | null>(null);
  const [renamingBusy, setRenamingBusy] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const selectedFolder =
    selection?.kind === "folder" ? folders.find((folder) => folder.id === selection.id) ?? null : null;
  const selectedGrant =
    selection?.kind === "host" ? hostGrants.find((grant) => grant.id === selection.id) ?? null : null;
  const readOnly = selectedFolder?.role === "read";
  const quotaPercent =
    selectedFolder && selectedFolder.quotaBytes > 0
      ? Math.min(100, (selectedFolder.usedBytes / selectedFolder.quotaBytes) * 100)
      : 0;
  const maxBytes = (limits?.maxFileSizeMb ?? 0) * 1024 * 1024;
  const uploadPercent =
    uploadProgress && uploadProgress.total > 0 ? (uploadProgress.loaded / uploadProgress.total) * 100 : 0;

  const loadList = React.useCallback(async (prefer?: Selection) => {
    setLoadingList(true);
    setError(null);
    try {
      const [folderResult, grantResult] = await Promise.all([getSharedFolders(), getHostFolderGrants()]);
      setFolders(folderResult.folders);
      setLimits(folderResult.limits);
      setHostGrants(grantResult.grants);
      setSelection((current) => {
        const wanted = prefer ?? current;
        if (wanted?.kind === "folder" && folderResult.folders.some((folder) => folder.id === wanted.id)) return wanted;
        if (wanted?.kind === "host" && grantResult.grants.some((grant) => grant.id === wanted.id)) return wanted;
        if (folderResult.folders[0]) return { kind: "folder", id: folderResult.folders[0].id };
        if (grantResult.grants[0]) return { kind: "host", id: grantResult.grants[0].id };
        return null;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "دریافت فایل‌های اشتراکی ناموفق بود");
    } finally {
      setLoadingList(false);
    }
  }, []);

  React.useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadFolderFiles = React.useCallback(async (folderId: string) => {
    setLoadingContent(true);
    setError(null);
    try {
      const result = await getSharedFolderFiles(folderId);
      setFiles(result.files);
      setFolders((current) => current.map((folder) => (folder.id === result.folder.id ? result.folder : folder)));
      setLimits(result.limits);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "دریافت فایل‌های پوشه ناموفق بود");
    } finally {
      setLoadingContent(false);
    }
  }, []);

  const loadHostListing = React.useCallback(async (grantId: string, path: string) => {
    setLoadingContent(true);
    setError(null);
    try {
      const result = await getHostFolderEntries(grantId, path);
      setHostEntries(result.entries);
      setHostPath(result.path);
      setHostTruncated(result.truncated);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "دریافت پوشه‌های میزبان ناموفق بود");
    } finally {
      setLoadingContent(false);
    }
  }, []);

  React.useEffect(() => {
    setFiles([]);
    setHostEntries([]);
    setHostPath("");
    setPendingFiles([]);
    setPreview(null);
    if (selection?.kind === "folder") void loadFolderFiles(selection.id);
    else if (selection?.kind === "host") void loadHostListing(selection.id, "");
  }, [selection, loadFolderFiles, loadHostListing]);

  React.useEffect(() => {
    if (preview?.data.kind !== "image") return;
    const url = preview.data.url;
    return () => URL.revokeObjectURL(url);
  }, [preview]);

  const createFolder = async () => {
    if (!newFolderName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const result = await createSharedFolder({ name: newFolderName.trim(), visibility: newVisibility });
      setNewFolderName("");
      setCreateOpen(false);
      toast({ title: "پوشه ساخته شد", description: result.folder.name, variant: "success" });
      setSelection({ kind: "folder", id: result.folder.id });
      await loadList({ kind: "folder", id: result.folder.id });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "ساخت پوشه ناموفق بود");
    } finally {
      setCreating(false);
    }
  };

  const uploadFiles = async () => {
    if (!selectedFolder || pendingFiles.length === 0) return;
    if (readOnly) {
      toast({ title: "این پوشه فقط‌خواندنی است", variant: "error" });
      return;
    }
    setUploading(true);
    setError(null);
    let succeeded = 0;
    for (const file of pendingFiles) {
      if (maxBytes > 0 && file.size > maxBytes) {
        toast({ title: `حجم ${file.name} بیش از ${limits?.maxFileSizeMb} مگابایت است`, variant: "error" });
        continue;
      }
      setUploadProgress({ name: file.name, loaded: 0, total: file.size });
      try {
        await uploadSharedFile(selectedFolder.id, file, overwrite, (loaded, total) =>
          setUploadProgress({ name: file.name, loaded, total }),
        );
        succeeded += 1;
      } catch (cause) {
        const message = cause instanceof ApiError || cause instanceof Error ? cause.message : "خطای نامشخص";
        toast({ title: `ارسال ${file.name} ناموفق بود`, description: message, variant: "error" });
        if (cause instanceof ApiError && (cause.code === "SHARED_FOLDER_QUOTA" || cause.code === "SHARED_ORG_QUOTA")) break;
      }
    }
    setUploading(false);
    setUploadProgress(null);
    setPendingFiles([]);
    setOverwrite(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (succeeded > 0) {
      toast({ title: succeeded === 1 ? "فایل ارسال شد" : `${succeeded} فایل ارسال شد`, variant: "success" });
    }
    await loadFolderFiles(selectedFolder.id);
    await loadList({ kind: "folder", id: selectedFolder.id });
  };

  const removeFile = async (file: SharedFile) => {
    if (!selectedFolder) return;
    if (!window.confirm(`فایل «${file.name}» حذف شود؟`)) return;
    setBusyFileId(file.id);
    try {
      await deleteSharedFile(selectedFolder.id, file.id);
      toast({ title: "فایل حذف شد", variant: "success" });
      setPreview((current) => (current?.id === file.id ? null : current));
      await loadFolderFiles(selectedFolder.id);
      await loadList({ kind: "folder", id: selectedFolder.id });
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : "حذف فایل ناموفق بود", variant: "error" });
    } finally {
      setBusyFileId(null);
    }
  };

  const removeFolder = async (folder: SharedFolderSummary) => {
    if (!window.confirm(`پوشه «${folder.name}» و فایل‌های آن حذف شوند؟`)) return;
    setBusyFileId(`folder:${folder.id}`);
    try {
      await deleteSharedFolder(folder.id);
      toast({ title: "پوشه حذف شد", variant: "success" });
      if (selection?.kind === "folder" && selection.id === folder.id) setSelection(null);
      await loadList(null);
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : "حذف پوشه ناموفق بود", variant: "error" });
    } finally {
      setBusyFileId(null);
    }
  };

  const downloadFile = async (file: SharedFile) => {
    if (!selectedFolder) return;
    setBusyFileId(file.id);
    try {
      await downloadSharedFile(selectedFolder.id, file.id, file.name);
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : "دانلود ناموفق بود", variant: "error" });
    } finally {
      setBusyFileId(null);
    }
  };

  const togglePreview = async (file: SharedFile) => {
    if (!selectedFolder) return;
    if (preview?.id === file.id) {
      setPreview(null);
      return;
    }
    setBusyFileId(file.id);
    try {
      setPreview({ id: file.id, name: file.name, data: await previewSharedFile(selectedFolder.id, file.id) });
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : "پیش‌نمایش ناموفق بود", variant: "error" });
    } finally {
      setBusyFileId(null);
    }
  };

  const submitRename = async () => {
    if (!selectedFolder || !renaming) return;
    setRenamingBusy(true);
    try {
      await renameSharedFile(selectedFolder.id, renaming.id, renaming.name);
      toast({ title: "نام فایل تغییر کرد", variant: "success" });
      setRenaming(null);
      await loadFolderFiles(selectedFolder.id);
    } catch (cause) {
      toast({ title: cause instanceof Error ? cause.message : "تغییر نام ناموفق بود", variant: "error" });
    } finally {
      setRenamingBusy(false);
    }
  };

  const hostParts = hostPath ? hostPath.split("/") : [];

  return (
    <div className="np-enter">
      <PageHeader
        title="فایل‌های اشتراکی"
        description="پوشه‌های سازمانی و پوشه‌های مجاز رایانه‌ی شما در یک جا؛ همه‌ی دسترسی‌ها سمت سرور و بر اساس کاربر بررسی می‌شوند."
        actions={
          <Button variant="outline" size="sm" onClick={() => void loadList()} disabled={loadingList || loadingContent}>
            <RefreshCw className={loadingList ? "animate-spin" : undefined} /> به‌روزرسانی
          </Button>
        }
      />

      {error && (
        <div role="alert" className="mb-4 rounded-control border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <aside className="space-y-3">
          <Card className="overflow-hidden p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Folder className="size-4 text-brand" /> پوشه‌های سازمانی
              </h2>
              <Button variant="outline" size="sm" onClick={() => setCreateOpen(true)} data-testid="shared-create-open">
                <Plus className="size-4" /> جدید
              </Button>
            </div>
            {loadingList ? (
              <p className="p-2 text-xs text-muted-foreground">در حال بارگذاری…</p>
            ) : folders.length === 0 ? (
              <p className="p-2 text-xs text-muted-foreground">هنوز پوشه‌ای وجود ندارد؛ اولین پوشه را بسازید.</p>
            ) : (
              <ul className="space-y-1">
                {folders.map((folder) => {
                  const active = selection?.kind === "folder" && selection.id === folder.id;
                  return (
                    <li key={folder.id}>
                      <div
                        className={`flex items-center gap-1.5 rounded-control border text-xs transition-colors ${
                          active ? "border-brand/50 bg-brand/10" : "border-transparent hover:bg-accent/60"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelection({ kind: "folder", id: folder.id })}
                          aria-current={active ? "true" : undefined}
                          className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          <Folder className="size-4 shrink-0 text-brand" aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{folder.name}</span>
                            <span className="text-muted-foreground">
                              {digits(folder.fileCount)} فایل · {folder.role === "write" ? "خواندن/نوشتن" : "فقط خواندن"}
                            </span>
                          </span>
                        </button>
                        {(folder.role === "write" || can("files.manage")) && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="me-1 size-8"
                            aria-label={`حذف پوشه ${folder.name}`}
                            disabled={busyFileId !== null}
                            onClick={() => void removeFolder(folder)}
                          >
                            <Trash2 className="size-3.5 text-destructive" />
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card className="overflow-hidden p-3">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <FolderOpen className="size-4 text-brand" /> پوشه‌های رایانه‌ی من
            </h2>
            {loadingList ? (
              <p className="p-2 text-xs text-muted-foreground">در حال بارگذاری…</p>
            ) : hostGrants.length === 0 ? (
              <p className="p-2 text-xs leading-6 text-muted-foreground">
                هنوز پوشه‌ای از رایانه‌ی شما به اشتراک گذاشته نشده است؛ مدیر سامانه می‌تواند آن را از بخش «فایل‌های اشتراکی» مرکز مدیریت
                تخصیص دهد.
              </p>
            ) : (
              <ul className="space-y-1">
                {hostGrants.map((grant) => {
                  const active = selection?.kind === "host" && selection.id === grant.id;
                  return (
                    <li key={grant.id}>
                      <button
                        type="button"
                        onClick={() => setSelection({ kind: "host", id: grant.id })}
                        aria-current={active ? "true" : undefined}
                        className={`flex w-full min-w-0 items-center gap-2 rounded-control border px-2.5 py-2.5 text-start text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                          active ? "border-brand/50 bg-brand/10" : "border-transparent hover:bg-accent/60"
                        }`}
                      >
                        <FolderOpen className="size-4 shrink-0 text-brand" aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{grant.label}</span>
                          <span className="text-muted-foreground">{grant.access === "write" ? "خواندن/نوشتن" : "فقط خواندن"}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </aside>

        <section className="min-w-0">
          {!selection ? (
            loadingList ? (
              <LoadingPanel />
            ) : (
              <EmptyPanel
                title="فایل یا پوشه‌ای برای نمایش نیست"
                description="یک پوشه‌ی سازمانی بسازید یا از مدیر سامانه بخواهید پوشه‌ای از رایانه‌تان را برای شما تخصیص دهد."
                action={
                  <Button size="sm" onClick={() => setCreateOpen(true)}>
                    <Plus className="size-4" /> ساخت پوشه‌ی سازمانی
                  </Button>
                }
              />
            )
          ) : selectedFolder ? (
            <div className="space-y-4">
              <Card className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="flex items-center gap-2 text-base font-semibold">
                      <Folder className="size-5 shrink-0 text-brand" />
                      <span className="min-w-0 break-words">{selectedFolder.name}</span>
                    </h2>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {selectedFolder.visibility === "restricted" ? "محدود به کاربران مجاز" : "قابل مشاهده برای سازمان"} ·{" "}
                      {digits(selectedFolder.fileCount)} فایل
                    </p>
                  </div>
                  <Badge variant={readOnly ? "outline" : "brand"}>{readOnly ? "فقط خواندن" : "خواندن و نوشتن"}</Badge>
                </div>
                <div className="mt-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>مصرف سهمیه‌ی پوشه</span>
                    <span>
                      {faFileSize(selectedFolder.usedBytes)} از {faFileSize(selectedFolder.quotaBytes)}
                    </span>
                  </div>
                  <Progress value={quotaPercent} max={100} size="sm" />
                </div>
              </Card>

              {!readOnly && (
                <Card className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="flex items-center gap-2 text-sm font-semibold">
                        <Upload className="size-4 text-brand" /> ارسال فایل به پوشه
                      </h3>
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                        فایل‌های مجاز تا {limits?.maxFileSizeMb ?? "—"} مگابایت؛ فایل‌های اجرایی و اسکریپتی مسدودند.
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                      data-testid="shared-upload-pick"
                    >
                      <Upload className="size-4" /> انتخاب فایل
                    </Button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      className="sr-only"
                      aria-label="انتخاب فایل برای ارسال"
                      disabled={uploading}
                      onChange={(event) => setPendingFiles(Array.from(event.target.files ?? []))}
                    />
                  </div>
                  {pendingFiles.length > 0 && (
                    <div className="mt-3 space-y-2 rounded-control border border-border bg-muted/20 p-3">
                      <p className="text-xs font-medium">
                        {digits(pendingFiles.length)} فایل انتخاب شد ·{" "}
                        {faFileSize(pendingFiles.reduce((sum, file) => sum + file.size, 0))}
                      </p>
                      <ul className="scrollbar-thin max-h-28 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                        {pendingFiles.map((file) => (
                          <li key={`${file.name}-${file.size}`} className="flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate" dir="auto">{file.name}</span>
                            <span className="shrink-0">{faFileSize(file.size)}</span>
                          </li>
                        ))}
                      </ul>
                      <Checkbox
                        checked={overwrite}
                        onCheckedChange={setOverwrite}
                        disabled={uploading}
                        label="اجازه‌ی جایگزینی فایل هم‌نام"
                      />
                      {uploading && (
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground" aria-live="polite">
                            {uploadProgress
                              ? `${uploadProgress.name} · ${faFileSize(uploadProgress.loaded)} از ${faFileSize(uploadProgress.total)}`
                              : "در حال ارسال…"}
                          </p>
                          <Progress value={uploadPercent} max={100} size="sm" showValue />
                        </div>
                      )}
                      <div className="flex justify-end">
                        <Button size="sm" onClick={() => void uploadFiles()} disabled={uploading} data-testid="shared-upload-submit">
                          {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                          {uploading ? "در حال ارسال…" : "ارسال فایل‌ها"}
                        </Button>
                      </div>
                    </div>
                  )}
                </Card>
              )}

              <Card className="overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <FileText className="size-4 text-brand" /> فایل‌ها
                  </h3>
                  <Badge variant="secondary">{digits(files.length)}</Badge>
                </div>
                {loadingContent ? (
                  <div className="p-4"><LoadingPanel /></div>
                ) : files.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">هنوز فایلی در این پوشه نیست.</div>
                ) : (
                  <ul className="divide-y divide-border">
                    {files.map((file) => (
                      <li key={file.id} className="p-3 sm:p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-control border border-border bg-muted/30 text-brand">
                              <FileText className="size-4" aria-hidden="true" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="break-words text-sm font-medium" dir="auto">{file.name}</p>
                              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                <Badge variant={fileStatusVariant(file.status)}>{fileStatusLabel(file.status)}</Badge>
                                <span>{faFileSize(file.sizeBytes)}</span>
                                <span>{formatDate(file.createdAt, locale)}</span>
                              </p>
                              {file.error && <p className="mt-1 break-words text-xs text-destructive">{file.error}</p>}
                            </div>
                          </div>
                          {file.status === "ready" && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => void downloadFile(file)}
                                disabled={busyFileId === file.id}
                                aria-label={`دانلود ${file.name}`}
                              >
                                <Download className="size-4" /> دانلود
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => void togglePreview(file)}
                                disabled={busyFileId === file.id}
                                aria-expanded={preview?.id === file.id}
                                aria-label={`پیش‌نمایش ${file.name}`}
                              >
                                {preview?.id === file.id ? <Eye className="size-4 text-brand" /> : <Eye className="size-4" />}
                                پیش‌نمایش
                              </Button>
                              {!readOnly && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setRenaming({ id: file.id, name: file.name })}
                                    aria-label={`تغییر نام ${file.name}`}
                                  >
                                    <Pencil className="size-4" /> تغییر نام
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => void removeFile(file)}
                                    disabled={busyFileId === file.id}
                                    aria-label={`حذف ${file.name}`}
                                  >
                                    <Trash2 className="size-4 text-destructive" /> حذف
                                  </Button>
                                </>
                              )}
                            </div>
                          )}
                          {(file.status === "rejected" || file.status === "failed") && !readOnly && (
                            <Button variant="ghost" size="sm" onClick={() => void removeFile(file)} disabled={busyFileId === file.id}>
                              <Trash2 className="size-4 text-destructive" /> پاک کردن
                            </Button>
                          )}
                        </div>
                        {preview?.id === file.id && (
                          <div className="mt-3 rounded-control border border-border bg-background/70 p-3">
                            {preview.data.kind === "image" ? (
                              <img
                                src={preview.data.url}
                                alt={`پیش‌نمایش ${preview.name}`}
                                className="mx-auto max-h-72 max-w-full rounded-control object-contain"
                              />
                            ) : (
                              <pre
                                dir="ltr"
                                className="scrollbar-thin max-h-72 overflow-auto whitespace-pre-wrap break-all text-left font-mono text-xs leading-5"
                              >
                                {preview.data.text || "فایل خالی است."}
                              </pre>
                            )}
                            <p className="mt-2 text-xs text-muted-foreground">حداکثر ۵۱۲ کیلوبایت اول فایل نمایش داده می‌شود.</p>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          ) : selectedGrant ? (
            <div className="space-y-4">
              <Card className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="flex items-center gap-2 text-base font-semibold">
                      <FolderOpen className="size-5 shrink-0 text-brand" />
                      <span className="min-w-0 break-words">{selectedGrant.label}</span>
                    </h2>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      پوشه‌ی اشتراکی روی رایانه‌ی شما؛ فقط خواندن فایل‌ها از پرتال. برای دسترسی برنامه‌های RemoteApp، پوشه در پنجره‌ی
                      انتخاب فایل ویندوز به‌صورت درایو «NetPlus Shared» نمایش داده می‌شود.
                    </p>
                  </div>
                  <Badge variant={selectedGrant.access === "write" ? "brand" : "outline"}>
                    {selectedGrant.access === "write" ? "خواندن/نوشتن" : "فقط خواندن"}
                  </Badge>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void loadHostListing(selectedGrant.id, "")}
                    disabled={loadingContent || !hostPath}
                  >
                    <Home className="size-4" /> ریشه
                  </Button>
                  {hostParts.map((part, index) => {
                    const target = hostParts.slice(0, index + 1).join("/");
                    const last = index === hostParts.length - 1;
                    return (
                      <React.Fragment key={target}>
                        <span className="text-muted-foreground" aria-hidden="true">/</span>
                        <button
                          type="button"
                          onClick={() => !last && void loadHostListing(selectedGrant.id, target)}
                          disabled={loadingContent}
                          className={`max-w-40 truncate rounded-control px-2 py-1 transition-colors ${
                            last ? "font-medium text-foreground" : "text-muted-foreground hover:bg-accent"
                          }`}
                        >
                          {part || "ریشه"}
                        </button>
                      </React.Fragment>
                    );
                  })}
                  {hostPath && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="ms-auto"
                      onClick={() => {
                        const parent = hostParts.slice(0, -1).join("/");
                        void loadHostListing(selectedGrant.id, parent);
                      }}
                      disabled={loadingContent}
                    >
                      <ArrowUp className="size-4" /> بالا
                    </Button>
                  )}
                </div>
              </Card>

              <Card className="overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <FolderOpen className="size-4 text-brand" /> محتویات پوشه
                  </h3>
                  <Badge variant="secondary">{digits(hostEntries.length)}</Badge>
                </div>
                {loadingContent ? (
                  <div className="p-4"><LoadingPanel /></div>
                ) : hostEntries.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">این پوشه خالی است.</div>
                ) : (
                  <ul className="divide-y divide-border">
                    {hostEntries.map((entry) => {
                      const childPath = hostPath ? `${hostPath}/${entry.name}` : entry.name;
                      return (
                        <li key={`${entry.type}-${entry.name}`} className="flex flex-wrap items-center justify-between gap-2 p-3 sm:px-4">
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <span className="grid size-9 shrink-0 place-items-center rounded-control border border-border bg-muted/30 text-brand">
                              {entry.type === "directory" ? <Folder className="size-4" /> : <FileText className="size-4" />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="break-words text-sm font-medium" dir="auto">{entry.name}</p>
                              <p className="text-xs text-muted-foreground">
                                {entry.type === "directory" ? "پوشه" : entry.size !== null ? faFileSize(entry.size) : "فایل"} ·{" "}
                                {formatDate(entry.modifiedAt, locale)}
                              </p>
                            </div>
                          </div>
                          {entry.type === "directory" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void loadHostListing(selectedGrant.id, childPath)}
                              disabled={loadingContent}
                            >
                              <FolderOpen className="size-4" /> باز کردن
                            </Button>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                void downloadHostFolderFile(selectedGrant.id, childPath, entry.name).catch((cause: unknown) => {
                                  toast({ title: cause instanceof Error ? cause.message : "دانلود ناموفق بود", variant: "error" });
                                });
                              }}
                              aria-label={`دانلود ${entry.name}`}
                            >
                              <Download className="size-4" /> دانلود
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {hostTruncated && (
                  <p className="border-t border-border px-4 py-2 text-xs text-warning">
                    تعداد موارد بیش از حد نمایش است؛ فقط بخشی از این پوشه نمایش داده می‌شود.
                  </p>
                )}
              </Card>
            </div>
          ) : null}
        </section>
      </div>

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!creating) setCreateOpen(open);
        }}
        title="ساخت پوشه‌ی سازمانی"
        description="پوشه‌های سازمانی در فضای ذخیره‌سازی سرور ساخته می‌شوند و دسترسی آن‌ها بر اساس کاربر و گروه کنترل می‌شود."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)} disabled={creating}>انصراف</Button>
            <Button onClick={() => void createFolder()} disabled={creating || !newFolderName.trim()} data-testid="shared-create-submit">
              {creating ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} ساخت پوشه
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="نام پوشه" htmlFor="shared-new-name">
            <Input
              id="shared-new-name"
              value={newFolderName}
              maxLength={80}
              onChange={(event) => setNewFolderName(event.target.value)}
              placeholder="مثلاً اسناد تیم"
              data-testid="shared-new-name"
            />
          </Field>
          <Field label="سطح دسترسی" htmlFor="shared-new-visibility">
            <Select
              id="shared-new-visibility"
              value={newVisibility}
              onChange={(event) => setNewVisibility(event.target.value === "restricted" ? "restricted" : "org")}
              options={[
                { value: "org", label: "همه‌ی سازمان" },
                { value: "restricted", label: "محدود (فقط من)" },
              ]}
            />
          </Field>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(renaming)}
        onOpenChange={(open) => !open && !renamingBusy && setRenaming(null)}
        title="تغییر نام فایل"
        description={renaming?.name}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenaming(null)} disabled={renamingBusy}>انصراف</Button>
            <Button onClick={() => void submitRename()} disabled={renamingBusy || !renaming?.name.trim()}>
              {renamingBusy ? <Loader2 className="size-4 animate-spin" /> : null} ذخیره
            </Button>
          </>
        }
      >
        <Field label="نام جدید" htmlFor="shared-rename-input">
          <Input
            id="shared-rename-input"
            value={renaming?.name ?? ""}
            maxLength={180}
            onChange={(event) => setRenaming((current) => (current ? { ...current, name: event.target.value } : current))}
          />
        </Field>
      </Dialog>
    </div>
  );
}
