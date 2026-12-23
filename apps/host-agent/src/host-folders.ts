import { existsSync } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  HOST_FOLDER_PICKER_MAX_ENTRIES,
  validateHostFolderRootPath,
  type HostFolderListing,
} from "@netplus/shared";

/**
 * Lists directories on the host for the administrator's folder picker.
 * Returns drive roots for an empty path and only real directories (never
 * symlinks or junctions) below it. This is read-only browsing; the path is
 * re-validated when a grant is created.
 */
export async function listHostDirectories(rawPath: string | undefined): Promise<HostFolderListing> {
  if (!rawPath) {
    const entries: HostFolderListing["entries"] = [];
    if (process.platform === "win32") {
      for (let code = 65; code <= 90; code++) {
        const letter = String.fromCharCode(code);
        const drive = `${letter}:\\`;
        if (existsSync(drive)) entries.push({ name: `درایو ${letter}:`, path: drive });
      }
    } else {
      entries.push({ name: "/", path: "/" });
    }
    return { path: "", parent: null, entries, truncated: false };
  }
  const valid = validateHostFolderRootPath(rawPath);
  if (!valid.ok) throw new Error("HOST_FOLDER_PATH_INVALID");
  const resolved = await realpath(valid.path).catch(() => null);
  if (!resolved) throw new Error("HOST_FOLDER_MISSING");
  const info = await stat(resolved).catch(() => null);
  if (!info?.isDirectory()) throw new Error("HOST_FOLDER_NOT_DIRECTORY");
  const dirents = await readdir(resolved, { withFileTypes: true });
  const entries: HostFolderListing["entries"] = [];
  let truncated = false;
  for (const dirent of dirents) {
    if (entries.length >= HOST_FOLDER_PICKER_MAX_ENTRIES) {
      truncated = true;
      break;
    }
    if (!dirent.isDirectory()) continue;
    const full = path.join(resolved, dirent.name);
    const entryInfo = await lstat(full).catch(() => null);
    if (!entryInfo || entryInfo.isSymbolicLink() || !entryInfo.isDirectory()) continue;
    entries.push({ name: dirent.name, path: full });
  }
  entries.sort((left, right) => left.name.localeCompare(right.name));
  const parent = path.dirname(resolved);
  return {
    path: resolved,
    parent: parent !== resolved ? parent : null,
    entries,
    truncated,
  };
}
