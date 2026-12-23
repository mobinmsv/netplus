import {
  fetchBinary,
  getHostFolderEntries,
  getHostFolderGrants,
  getSharedFolderFiles,
  getSharedFolders,
} from "./api";
import type { DriveReply, DriveRequest, DriveStat } from "../vendor/ironrdp-master/index";

const STATUS_SUCCESS = 0;
const STATUS_ACCESS_DENIED = 0xc0000022;
const STATUS_OBJECT_NAME_NOT_FOUND = 0xc0000034;
const STATUS_NOT_SUPPORTED = 0xc00000bb;
const MAX_READ_BYTES = 32 * 1024 * 1024;
const DRIVE_TOTAL_BYTES = 10 * 1024 * 1024 * 1024;

type SharedRoot = { kind: "shared"; name: string; folderId: string; role: "read" | "write" };
type HostRoot = { kind: "host"; name: string; grantId: string; access: "read" | "write" };
type VirtualRoot = SharedRoot | HostRoot;

interface OpenHandle {
  directory: boolean;
  stat: DriveStat;
  sharedFile?: { folderId: string; fileId: string };
  hostFile?: { grantId: string; path: string };
  bytes?: Uint8Array | null;
}

function nowMs(): number {
  return Date.now();
}

function dirStat(name: string, modified = nowMs()): DriveStat {
  return {
    name,
    dir: true,
    size: 0,
    created: modified,
    accessed: modified,
    written: modified,
    changed: modified,
    attributes: 0x10,
  };
}

function fileStat(name: string, size: number, created: number, modified: number): DriveStat {
  return {
    name,
    dir: false,
    size,
    created,
    accessed: modified,
    written: modified,
    changed: modified,
    attributes: 0x80,
  };
}

function wildcardMatcher(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

function partsOf(path: string): string[] {
  return path
    .split("\\")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * Read-only virtual RDPDR drive ("NetPlus Shared"). It exposes the signed-in
 * portal user's shared folders and host-folder grants as a drive inside the
 * remote Windows session, so the real Windows Open/Save file picker and
 * Explorer in RAIL can browse them without exposing arbitrary host paths.
 */
export class RdpDriveProvider {
  private readonly handles = new Map<number, OpenHandle>();
  private nextHandle = 1;
  private roots: VirtualRoot[] | null = null;
  private sharedFiles = new Map<
    string,
    { id: string; name: string; sizeBytes: number; createdAt: string; updatedAt: string }[]
  >();

  constructor(private readonly reply: (reply: DriveReply) => void) {}

  handle(request: DriveRequest): void {
    void this.process(request).catch(() => {
      if (request.id && request.op !== "announced" && request.op !== "reset") {
        this.reply({ id: request.id, status: STATUS_ACCESS_DENIED });
      }
    });
  }

  private async loadRoots(): Promise<VirtualRoot[]> {
    if (this.roots) return this.roots;
    const [folders, grants] = await Promise.all([getSharedFolders(), getHostFolderGrants()]);
    const roots: VirtualRoot[] = [
      ...folders.folders.map((folder) => ({
        kind: "shared" as const,
        name: folder.name,
        folderId: folder.id,
        role: folder.role,
      })),
      ...grants.grants.map((grant) => ({
        kind: "host" as const,
        name: `${grant.label} (رایانه من)`,
        grantId: grant.id,
        access: grant.access,
      })),
    ];
    this.roots = roots;
    return roots;
  }

  private async sharedFolderEntries(folderId: string) {
    let entries = this.sharedFiles.get(folderId);
    if (!entries) {
      const result = await getSharedFolderFiles(folderId);
      entries = result.files
        .filter((file) => file.status === "ready")
        .map((file) => ({
          id: file.id,
          name: file.name,
          sizeBytes: file.sizeBytes,
          createdAt: file.createdAt,
          updatedAt: file.updatedAt,
        }));
      this.sharedFiles.set(folderId, entries);
    }
    return entries;
  }

  private rootStat(root: VirtualRoot): DriveStat {
    return dirStat(root.name);
  }

  private async findHostEntry(grantId: string, relativePath: string) {
    const parts = relativePath ? relativePath.split("/").filter(Boolean) : [];
    if (parts.length === 0) return null;
    const parent = parts.slice(0, -1).join("/");
    const name = parts.at(-1)!;
    const listing = await getHostFolderEntries(grantId, parent);
    return listing.entries.find((entry) => entry.name.toLowerCase() === name.toLowerCase()) ?? null;
  }

  private async resolveHandle(pathParts: string[]): Promise<{ status: number; handle?: OpenHandle }> {
    if (pathParts.length === 0) {
      return {
        status: STATUS_SUCCESS,
        handle: { directory: true, stat: dirStat("NetPlus Shared") },
      };
    }
    const roots = await this.loadRoots();
    const root = roots.find((entry) => entry.name.toLowerCase() === pathParts[0]!.toLowerCase());
    if (!root) return { status: STATUS_OBJECT_NAME_NOT_FOUND };
    if (root.kind === "shared") {
      if (pathParts.length === 1) {
        return { status: STATUS_SUCCESS, handle: { directory: true, stat: this.rootStat(root) } };
      }
      if (pathParts.length !== 2) return { status: STATUS_OBJECT_NAME_NOT_FOUND };
      const files = await this.sharedFolderEntries(root.folderId);
      const file = files.find((entry) => entry.name.toLowerCase() === pathParts[1]!.toLowerCase());
      if (!file) return { status: STATUS_OBJECT_NAME_NOT_FOUND };
      const created = Date.parse(file.createdAt) || nowMs();
      const updated = Date.parse(file.updatedAt) || created;
      return {
        status: STATUS_SUCCESS,
        handle: {
          directory: false,
          stat: fileStat(file.name, file.sizeBytes, created, updated),
          sharedFile: { folderId: root.folderId, fileId: file.id },
        },
      };
    }
    if (pathParts.length === 1) {
      return { status: STATUS_SUCCESS, handle: { directory: true, stat: this.rootStat(root) } };
    }
    const relative = pathParts.slice(1).join("/");
    const entry = await this.findHostEntry(root.grantId, relative);
    if (!entry) return { status: STATUS_OBJECT_NAME_NOT_FOUND };
    const modified = Date.parse(entry.modifiedAt) || nowMs();
    if (entry.type === "directory") {
      return { status: STATUS_SUCCESS, handle: { directory: true, stat: dirStat(entry.name, modified) } };
    }
    return {
      status: STATUS_SUCCESS,
      handle: {
        directory: false,
        stat: fileStat(entry.name, entry.size ?? 0, modified, modified),
        hostFile: { grantId: root.grantId, path: relative },
      },
    };
  }

  private async listPath(path: string[], pattern: string): Promise<{ status: number; entries?: DriveStat[] }> {
    const roots = await this.loadRoots();
    const matcher = wildcardMatcher(pattern || "*");
    if (path.length === 0) {
      return {
        status: STATUS_SUCCESS,
        entries: roots.map((root) => this.rootStat(root)).filter((entry) => matcher.test(entry.name ?? "")),
      };
    }
    const root = roots.find((entry) => entry.name.toLowerCase() === path[0]!.toLowerCase());
    if (!root) return { status: STATUS_OBJECT_NAME_NOT_FOUND };
    if (root.kind === "shared") {
      if (path.length !== 1) return { status: STATUS_SUCCESS, entries: [] };
      const files = await this.sharedFolderEntries(root.folderId);
      return {
        status: STATUS_SUCCESS,
        entries: files
          .map((file) => {
            const created = Date.parse(file.createdAt) || nowMs();
            const updated = Date.parse(file.updatedAt) || created;
            return fileStat(file.name, file.sizeBytes, created, updated);
          })
          .filter((entry) => matcher.test(entry.name ?? "")),
      };
    }
    const relative = path.slice(1).join("/");
    try {
      const listing = await getHostFolderEntries(root.grantId, relative);
      return {
        status: STATUS_SUCCESS,
        entries: listing.entries
          .map((entry) => {
            const modified = Date.parse(entry.modifiedAt) || nowMs();
            return entry.type === "directory"
              ? dirStat(entry.name, modified)
              : fileStat(entry.name, entry.size ?? 0, modified, modified);
          })
          .filter((entry) => matcher.test(entry.name ?? "")),
      };
    } catch {
      return { status: STATUS_OBJECT_NAME_NOT_FOUND };
    }
  }

  private async readHandle(handle: OpenHandle): Promise<Uint8Array | null> {
    if (handle.bytes !== undefined) return handle.bytes;
    if (handle.sharedFile) {
      const result = await fetchBinary(
        `/portal/shared-folders/${encodeURIComponent(handle.sharedFile.folderId)}/files/${encodeURIComponent(handle.sharedFile.fileId)}/content`,
      );
      if (result.bytes.byteLength > MAX_READ_BYTES) throw new Error("FILE_TOO_LARGE");
      handle.bytes = result.bytes;
      return handle.bytes;
    }
    if (handle.hostFile) {
      const result = await fetchBinary(
        `/portal/host-folders/${encodeURIComponent(handle.hostFile.grantId)}/file?path=${encodeURIComponent(handle.hostFile.path)}`,
      );
      if (result.bytes.byteLength > MAX_READ_BYTES) throw new Error("FILE_TOO_LARGE");
      handle.bytes = result.bytes;
      return handle.bytes;
    }
    return null;
  }

  private async process(request: DriveRequest): Promise<void> {
    const id = request.id;
    if (!id) return;
    switch (request.op) {
      case "reset":
        this.handles.clear();
        return;
      case "announced":
        return;
      case "volume":
        this.reply({ id, status: STATUS_SUCCESS, total: DRIVE_TOTAL_BYTES, free: DRIVE_TOTAL_BYTES / 2 });
        return;
      case "create": {
        const parts = partsOf(request.path ?? "");
        const resolved = await this.resolveHandle(parts);
        if (resolved.status !== STATUS_SUCCESS || !resolved.handle) {
          this.reply({ id, status: resolved.status || STATUS_OBJECT_NAME_NOT_FOUND });
          return;
        }
        if (!resolved.handle.directory && request.disposition !== 1) {
          // FILE_OPEN is the only supported disposition on this read-only drive.
          this.reply({ id, status: STATUS_ACCESS_DENIED });
          return;
        }
        const fileId = this.nextHandle++;
        this.handles.set(fileId, resolved.handle);
        this.reply({
          id,
          status: STATUS_SUCCESS,
          fileId,
          information: 1,
          stat: resolved.handle.stat,
        });
        return;
      }
      case "close": {
        this.handles.delete(request.fileId);
        this.reply({ id, status: STATUS_SUCCESS });
        return;
      }
      case "stat": {
        const handle = this.handles.get(request.fileId);
        if (!handle) {
          this.reply({ id, status: STATUS_OBJECT_NAME_NOT_FOUND });
          return;
        }
        this.reply({ id, status: STATUS_SUCCESS, stat: handle.stat });
        return;
      }
      case "read": {
        const handle = this.handles.get(request.fileId);
        if (!handle || handle.directory) {
          this.reply({ id, status: STATUS_ACCESS_DENIED });
          return;
        }
        const bytes = await this.readHandle(handle);
        if (!bytes) {
          this.reply({ id, status: STATUS_ACCESS_DENIED });
          return;
        }
        const offset = Math.max(0, Math.floor(request.offset));
        const length = Math.max(0, Math.min(Math.floor(request.length), 64 * 1024 * 1024));
        const slice = bytes.slice(offset, offset + length);
        this.reply({ id, status: STATUS_SUCCESS, data: slice, length: slice.byteLength });
        return;
      }
      case "list": {
        const raw = partsOf(request.path ?? "");
        let dirParts = raw;
        let pattern = "*";
        const last = raw.at(-1);
        if (last && /[*?]/.test(last)) {
          pattern = last;
          dirParts = raw.slice(0, -1);
        } else if (raw.length > 0) {
          // Some callers pass a concrete directory without a wildcard.
          const direct = await this.listPath(raw, "*");
          if (direct.status === STATUS_SUCCESS) {
            this.reply({ id, status: STATUS_SUCCESS, entries: direct.entries });
            return;
          }
          pattern = last ?? "*";
          dirParts = raw.slice(0, -1);
        }
        const listed = await this.listPath(dirParts, pattern);
        this.reply({ id, status: listed.status, entries: listed.entries ?? [] });
        return;
      }
      default:
        this.reply({ id, status: STATUS_NOT_SUPPORTED });
    }
  }
}
