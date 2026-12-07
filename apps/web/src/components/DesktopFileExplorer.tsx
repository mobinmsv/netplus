import * as React from "react";
import { FileManager, type FileItem, type Permissions } from "@cubone/react-file-manager";
import "@cubone/react-file-manager/dist/style.css";
import { FolderOpen, Loader2, X } from "lucide-react";
import { Button, useToast } from "@netplus/ui";
import {
  createSharedFolder,
  deleteSharedFile,
  deleteSharedFolder,
  downloadHostFolderFile,
  downloadSharedFile,
  getHostFolderEntries,
  getHostFolderGrants,
  getSharedFolderFiles,
  getSharedFolders,
  renameSharedFile,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import type { HostFolderEntry, HostFolderGrant, SharedFile, SharedFolderSummary } from "../lib/types";

interface DesktopFileExplorerProps {
  open: boolean;
  onClose: () => void;
  onOpenTransfers?: () => void;
  fixed?: boolean;
}

type ExtraFile = FileItem & { fileId?: string; hostPath?: string };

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

function hostFolderItem(grant: HostFolderGrant): FileItem {
  return {
    name: grant.label,
    isDirectory: true,
    path: `/${grant.label}`,
    updatedAt: grant.createdAt,
    access: grant.access,
    hostGrantId: grant.id,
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

function hostEntryItem(grant: HostFolderGrant, relative: string, entry: HostFolderEntry): FileItem {
  const path = `/${grant.label}${relative ? `/${relative}` : ""}/${entry.name}`;
  return {
    name: entry.name,
    isDirectory: entry.type === "directory",
    path,
    updatedAt: entry.modifiedAt,
    size: entry.size ?? undefined,
    hostPath: relative ? `${relative}/${entry.name}` : entry.name,
    hostGrantId: grant.id,
  } as FileItem;
}

function pathParts(path: string): string[] {
  return path.split("/").filter(Boolean);
}

export function DesktopFileExplorer({ open, onClose, onOpenTransfers, fixed = false }: DesktopFileExplorerProps): React.ReactElement | null {
  const { locale } = useI18n();
  const { toast } = useToast();
  const [folders, setFolders] = React.useState<SharedFolderSummary[]>([]);
  const [grants, setGrants] = React.useState<HostFolderGrant[]>([]);
  const [files, setFiles] = React.useState<SharedFile[]>([]);
  const [hostEntries, setHostEntries] = React.useState<HostFolderEntry[]>([]);
  const [currentPath, setCurrentPath] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const request = React.useRef(0);

  const parts = pathParts(currentPath);
  const first = parts[0] ? decodeURIComponent(parts[0]) : "";
  const currentFolder = first ? folders.find((folder) => folder.name === first) ?? null : null;
  const currentGrant = !currentFolder && first ? grants.find((grant) => grant.label === first) ?? null : null;
  const hostRelative = currentGrant ? parts.slice(1).join("/") : "";
  const canWrite = currentFolder?.role === "write";
  const readOnly = Boolean(currentGrant);

  const refresh = React.useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const [folderResult, grantResult] = await Promise.all([getSharedFolders(), getHostFolderGrants()]);
      if (id !== request.current) return;
      setFolders(folderResult.folders);
      setGrants(grantResult.grants);
      if (currentFolder) {
        const contents = await getSharedFolderFiles(currentFolder.id);
        if (id !== request.current) return;
        setFiles(contents.files);
        setHostEntries([]);
      } else if (currentGrant) {
        const listing = await getHostFolderEntries(currentGrant.id, hostRelative);
        if (id !== request.current) return;
        setHostEntries(listing.entries);
        setFiles([]);
      } else {
        setFiles([]);
        setHostEntries([]);
      }
    } catch (cause) {
      if (id === request.current) setError(cause instanceof Error ? cause.message : "دریافت فایل‌ها ناموفق بود");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [currentFolder, currentGrant, hostRelative]);

  React.useEffect(() => {
    if (!open) return;
    setCurrentPath("");
    setFiles([]);
    setHostEntries([]);
    void refresh();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const changeFolder = React.useCallback(async (path: string) => {
    const nextParts = pathParts(path);
    const nextFirst = nextParts[0] ? decodeURIComponent(nextParts[0]) : "";
    const nextFolder = nextFirst ? folders.find((item) => item.name === nextFirst) ?? null : null;
    const nextGrant = !nextFolder && nextFirst ? grants.find((item) => item.label === nextFirst) ?? null : null;
    const nextRelative = nextGrant ? nextParts.slice(1).join("/") : "";
    setCurrentPath(nextFirst ? `/${nextFirst}${nextGrant && nextRelative ? `/${nextRelative}` : ""}` : "");
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      if (nextFolder) {
        const result = await getSharedFolderFiles(nextFolder.id);
        if (id !== request.current) return;
        setFiles(result.files);
        setHostEntries([]);
        setFolders((current) => current.map((item) => (item.id === result.folder.id ? result.folder : item)));
      } else if (nextGrant) {
        const listing = await getHostFolderEntries(nextGrant.id, nextRelative);
        if (id !== request.current) return;
        setHostEntries(listing.entries);
        setFiles([]);
      } else {
        setFiles([]);
        setHostEntries([]);
      }
    } catch (cause) {
      if (id === request.current) setError(cause instanceof Error ? cause.message : "دریافت فایل‌ها ناموفق بود");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [folders, grants]);

  const items = React.useMemo(() => {
    const root = [...folders.map(folderItem), ...grants.map(hostFolderItem)];
    if (currentFolder) return [...root, ...files.map((file) => fileItem(currentFolder, file))];
    if (currentGrant) {
      return [...root, ...hostEntries.map((entry) => hostEntryItem(currentGrant, hostRelative, entry))];
    }
    return root;
  }, [currentFolder, currentGrant, files, folders, grants, hostEntries, hostRelative]);

  const permissions: Permissions = {
    create: Boolean(canWrite) && !currentPath,
    upload: false,
    move: false,
    copy: false,
    rename: Boolean(canWrite) && !readOnly,
    download: true,
    delete: Boolean(canWrite) && !readOnly,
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
            if (file.isDirectory) return;
            const extra = file as ExtraFile;
            if (extra.hostPath && currentGrant) {
              void downloadHostFolderFile(currentGrant.id, extra.hostPath, file.name);
            } else if (extra.fileId && currentFolder) {
              void downloadSharedFile(currentFolder.id, extra.fileId, file.name);
            }
          }}
          onDownload={(selected) => {
            for (const file of selected) {
              if (file.isDirectory) continue;
              const extra = file as ExtraFile;
              if (extra.hostPath && currentGrant) void downloadHostFolderFile(currentGrant.id, extra.hostPath, file.name);
              else if (extra.fileId && currentFolder) void downloadSharedFile(currentFolder.id, extra.fileId, file.name);
            }
          }}
          onRename={(file, newName) => {
            if (!currentFolder || file.isDirectory) {
              toast({ title: "تغییر نام این مورد پشتیبانی نمی‌شود", variant: "default" });
              return;
            }
            const fileId = (file as ExtraFile).fileId;
            if (!fileId) return;
            void renameSharedFile(currentFolder.id, fileId, newName).then(() => void refresh()).catch((cause: unknown) => {
              toast({ title: cause instanceof Error ? cause.message : "تغییر نام ناموفق بود", variant: "error" });
            });
          }}
          onDelete={(selected) => {
            if (!window.confirm("فایل‌های انتخاب‌شده حذف شوند؟")) return;
            for (const file of selected) {
              if (file.isDirectory) {
                const name = pathParts(file.path)[1];
                const folder = folders.find((item) => item.name === decodeURIComponent(name ?? ""));
                if (folder) void deleteSharedFolder(folder.id).then(() => void refresh());
              } else if (currentFolder) {
                const fileId = (file as ExtraFile).fileId;
                if (fileId) void deleteSharedFile(currentFolder.id, fileId).then(() => void refresh());
              }
            }
          }}
          onCreateFolder={(name) => {
            if (currentPath) {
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
