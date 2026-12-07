import * as React from "react";
import { FileManager, type FileItem, type Permissions } from "@cubone/react-file-manager";
import "@cubone/react-file-manager/dist/style.css";
import { FolderOpen, Loader2, X } from "lucide-react";
import { Button, useToast } from "@netplus/ui";
import {
  createSharedFolder,
  deleteSharedFile,
  deleteSharedFolder,
  downloadSharedFile,
  getSharedFolderFiles,
  getSharedFolders,
  renameSharedFile,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import type { SharedFile, SharedFolderSummary } from "../lib/types";

interface DesktopFileExplorerProps {
  open: boolean;
  onClose: () => void;
  onOpenTransfers?: () => void;
  fixed?: boolean;
}

function folderItem(folder: SharedFolderSummary): FileItem {
  return {
    name: folder.name,
    isDirectory: true,
    path: `/${folder.name}`,
    updatedAt: folder.createdAt,
    size: folder.usedBytes,
    role: folder.role,
    visibility: folder.visibility,
  } as FileItem;
}

function fileItem(folder: SharedFolderSummary, file: SharedFile): FileItem {
  return {
    name: file.name,
    isDirectory: false,
    path: `/${folder.name}/${file.name}`,
    updatedAt: file.updatedAt,
    size: file.sizeBytes,
    fileId: file.id,
    status: file.status,
  } as FileItem;
}

function pathParts(path: string): string[] {
  return path.split("/").filter(Boolean);
}

export function DesktopFileExplorer({ open, onClose, onOpenTransfers, fixed = false }: DesktopFileExplorerProps): React.ReactElement | null {
  const { locale } = useI18n();
  const { toast } = useToast();
  const [folders, setFolders] = React.useState<SharedFolderSummary[]>([]);
  const [files, setFiles] = React.useState<SharedFile[]>([]);
  const [currentPath, setCurrentPath] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const request = React.useRef(0);

  const folderName = decodeURIComponent(pathParts(currentPath)[0] ?? "");
  const currentFolder = folders.find((folder) => folder.name === folderName) ?? null;
  const folderId = currentFolder?.id ?? "";
  const canWrite = !currentFolder || currentFolder.role === "write";

  const refresh = React.useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const result = await getSharedFolders();
      if (id !== request.current) return;
      setFolders(result.folders);
      if (folderId) {
        const current = result.folders.find((folder) => folder.id === folderId);
        if (!current) {
          setCurrentPath("");
          setFiles([]);
          return;
        }
        const contents = await getSharedFolderFiles(folderId);
        if (id !== request.current) return;
        setFiles(contents.files);
      } else {
        setFiles([]);
      }
    } catch (cause) {
      if (id === request.current) setError(cause instanceof Error ? cause.message : "دریافت فایل‌ها ناموفق بود");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [folderId]);

  React.useEffect(() => {
    if (!open) return;
    setCurrentPath("");
    setFiles([]);
    void refresh();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const changeFolder = React.useCallback(
    async (path: string) => {
      const nextFolderName = decodeURIComponent(pathParts(path)[0] ?? "");
      const nextFolder = folders.find((folder) => folder.name === nextFolderName) ?? null;
      setCurrentPath(nextFolder ? `/${nextFolder.name}` : "");
      if (!nextFolder) {
        setFiles([]);
        return;
      }
      const nextFolderId = nextFolder.id;
      const id = ++request.current;
      setLoading(true);
      setError(null);
      try {
        const result = await getSharedFolderFiles(nextFolderId);
        if (id !== request.current) return;
        setFiles(result.files);
        setFolders((current) => current.map((folder) => (folder.id === result.folder.id ? result.folder : folder)));
      } catch (cause) {
        if (id === request.current) setError(cause instanceof Error ? cause.message : "دریافت فایل‌ها ناموفق بود");
      } finally {
        if (id === request.current) setLoading(false);
      }
    },
    [],
  );

  const items = React.useMemo(() => {
    const root = folders.map(folderItem);
    return currentFolder ? [...root, ...files.map((file) => fileItem(currentFolder, file))] : root;
  }, [files, folderId, folders]);

  const permissions: Permissions = {
    create: canWrite && !folderId,
    upload: false,
    move: false,
    copy: false,
    rename: canWrite,
    download: true,
    delete: canWrite,
  };

  if (!open) return null;

  return (
    <section className={fixed ? "desktop-explorer desktop-explorer--fixed" : "desktop-explorer"} role="dialog" aria-label="File Explorer" data-testid="desktop-file-explorer">
      <div className="desktop-explorer__titlebar">
        <span className="flex items-center gap-2 text-xs font-semibold">
          <FolderOpen className="size-4" aria-hidden="true" /> File Explorer
        </span>
        <div className="flex items-center gap-1">
          {loading && <Loader2 className="size-3.5 animate-spin" aria-label="در حال بارگذاری" />}
          {onOpenTransfers && (
            <Button variant="ghost" size="sm" onClick={onOpenTransfers} aria-label="انتقال فایل‌های نشست">
              انتقال‌ها
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="بستن File Explorer">
            <X className="size-4" />
          </Button>
        </div>
      </div>
      {error && (
        <div role="alert" className="desktop-explorer__error">
          {error}
        </div>
      )}
      <div className="desktop-explorer__body">
        <FileManager
          files={items}
          initialPath={currentPath || "/"}
          onFolderChange={(path) => void changeFolder(path)}
          language={locale === "fa" ? "fa-IR" : "en-US"}
          width="100%"
          height="100%"
          layout="grid"
          primaryColor="#4f8ef7"
          fontFamily="Vazirmatn, sans-serif"
          permissions={permissions}
          enableFilePreview={false}
          onRefresh={() => void refresh()}
          onError={(cause) => toast({ title: cause.message || "عملیات فایل ناموفق بود", variant: "error" })}
          onFileOpen={(file) => {
            if (!file.isDirectory && folderId) {
              const fileId = String((file as FileItem & { fileId?: string }).fileId ?? "");
              if (fileId) void downloadSharedFile(folderId, fileId, file.name);
            }
          }}
          onDownload={(selected) => {
            if (!folderId) return;
            for (const file of selected) {
              if (file.isDirectory) continue;
              const fileId = String((file as FileItem & { fileId?: string }).fileId ?? "");
              if (fileId) void downloadSharedFile(folderId, fileId, file.name);
            }
          }}
          onRename={(file, newName) => {
            if (!folderId || file.isDirectory) {
              toast({ title: "تغییر نام پوشه از این پنجره پشتیبانی نمی‌شود", variant: "default" });
              return;
            }
            const fileId = String((file as FileItem & { fileId?: string }).fileId ?? "");
            if (!fileId) return;
            void renameSharedFile(folderId, fileId, newName).then(() => void refresh()).catch((cause: unknown) => {
              toast({ title: cause instanceof Error ? cause.message : "تغییر نام ناموفق بود", variant: "error" });
            });
          }}
          onDelete={(selected) => {
            const confirmed = window.confirm("فایل‌های انتخاب‌شده حذف شوند؟");
            if (!confirmed) return;
            for (const file of selected) {
              if (file.isDirectory) {
                const name = decodeURIComponent(pathParts(file.path)[0] ?? "");
                const folder = folders.find((item) => item.name === name);
                if (folder) void deleteSharedFolder(folder.id).then(() => void refresh());
              } else if (folderId) {
                const fileId = String((file as FileItem & { fileId?: string }).fileId ?? "");
                if (fileId) void deleteSharedFile(folderId, fileId).then(() => void refresh());
              }
            }
          }}
          onCreateFolder={(name) => {
            if (folderId) {
              toast({ title: "ساخت پوشهٔ تودرتو در این نسخه پشتیبانی نمی‌شود", variant: "default" });
              throw new Error("nested folders are not supported");
            }
            return createSharedFolder({ name, visibility: "org" })
              .then((result) => {
                setFolders((current) => [...current, result.folder]);
                return folderItem(result.folder);
              })
              .catch((cause: unknown) => {
                toast({ title: cause instanceof Error ? cause.message : "ساخت پوشه ناموفق بود", variant: "error" });
                throw cause;
              });
          }}
        />
      </div>
    </section>
  );
}
