import { lstat, realpath, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import {
  CLIPBOARD_FILES_MAX,
  isAllowedFileExtension,
  validateRequestedHostPath,
  validateTransferFilename,
} from "@netplus/shared";
import { FileTransferError, ensureTransferRoots, isPathInside } from "./file-transfer.js";

/**
 * Host-side file-clipboard policy.
 *
 * The browser cannot name a host path. For browser → remote paste the control
 * plane sends paths recorded from completed uploads; here they are re-resolved
 * and confined to the agent-managed per-session transfer directory. For
 * remote → browser the Windows CF_HDROP list is filtered against the same
 * policy roots used by file download. Setting or reading the actual clipboard
 * is isolated in win32.ts so these rules stay pure and testable.
 */

export interface ClipboardHostFile {
  path: string;
  name: string;
  sizeBytes: number;
}

const WINDOWS_ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+|\/)/;

/**
 * Normalizes a JSON-decoded clipboard list. Entries that are not absolute
 * document paths are dropped rather than repaired. The list is bounded and
 * de-duplicated case-insensitively (Windows paths).
 */
export function normalizeClipboardFilePaths(input: unknown): string[] {
  const entries = typeof input === "string" ? [input] : Array.isArray(input) ? input : [];
  const output: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (typeof entry !== "string") continue;
    const shape = validateRequestedHostPath(entry);
    if (!shape.ok) continue;
    if (!WINDOWS_ABSOLUTE.test(shape.path)) continue;
    const key = shape.path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(shape.path);
    if (output.length >= CLIPBOARD_FILES_MAX) break;
  }
  return output;
}

/** Parses the JSON emitted by the PowerShell CF_HDROP reader. */
export function parseClipboardFileListOutput(raw: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  return normalizeClipboardFilePaths(parsed);
}

async function regularFileInfo(path: string, code: string): Promise<{ realPath: string; sizeBytes: number }> {
  const info = await lstat(path).catch(() => null);
  if (!info) throw new FileTransferError("FILE_NOT_FOUND", "Clipboard file does not exist");
  if (info.isSymbolicLink()) throw new FileTransferError("FILE_TARGET_SYMLINK", "Clipboard file is a symlink");
  if (!info.isFile()) throw new FileTransferError("FILE_NOT_REGULAR", "Clipboard entry is not a regular file");
  const realPath = await realpath(path);
  const realInfo = await stat(realPath);
  if (!realInfo.isFile()) throw new FileTransferError(code, "Clipboard entry is not a regular file");
  return { realPath, sizeBytes: realInfo.size };
}

/**
 * Browser → remote paste: every path must be a regular, non-symlink file inside
 * the per-session transfer directory and still satisfy the current extension
 * and size policy. One bad entry rejects the whole paste so the remote
 * clipboard is never left half-set.
 */
export async function resolveClipboardPasteFiles(input: {
  root: string;
  sessionId: string;
  paths: readonly string[];
  allowedExtensions: readonly string[];
  maxBytes: number;
}): Promise<ClipboardHostFile[]> {
  if (!Array.isArray(input.paths) || input.paths.length === 0 || input.paths.length > CLIPBOARD_FILES_MAX) {
    throw new FileTransferError("CLIPBOARD_FILES_INVALID", "Clipboard file list has an invalid length");
  }
  const sessionDirectory = await ensureTransferRoots(input.root, input.sessionId);
  const realSession = await realpath(sessionDirectory);
  const seen = new Set<string>();
  const files: ClipboardHostFile[] = [];

  for (const requested of input.paths) {
    const shape = validateRequestedHostPath(requested);
    if (!shape.ok) throw new FileTransferError(shape.code, "Clipboard path shape is not safe");
    const target = resolve(shape.path);
    if (!isPathInside(target, sessionDirectory)) {
      throw new FileTransferError("FILE_PATH_DENIED", "Clipboard path is outside the session transfer directory");
    }
    const key = target.toLowerCase();
    if (seen.has(key)) throw new FileTransferError("CLIPBOARD_FILES_INVALID", "Duplicate clipboard path");
    seen.add(key);

    const info = await regularFileInfo(target, "CLIPBOARD_FILE_INVALID");
    if (!isPathInside(info.realPath, realSession)) {
      throw new FileTransferError("FILE_PATH_DENIED", "Clipboard file resolves outside the session transfer directory");
    }
    const name = validateTransferFilename(basename(info.realPath));
    if (!name.ok) throw new FileTransferError(name.code, "Clipboard filename is not safe");
    if (!isAllowedFileExtension(name.filename, input.allowedExtensions)) {
      throw new FileTransferError("FILE_EXTENSION_DENIED", "Clipboard file extension is not in the allow-list");
    }
    if (info.sizeBytes > input.maxBytes) {
      throw new FileTransferError("FILE_TOO_LARGE", "Clipboard file exceeds the configured size limit");
    }
    files.push({ path: info.realPath, name: name.filename, sizeBytes: info.sizeBytes });
  }
  return files;
}

/**
 * Remote → browser: read CF_HDROP, keep only regular files that live under a
 * policy-allowed directory (or the session directory), and apply the same
 * extension policy as download. The actual download request re-checks all of
 * this server-side and in the agent.
 */
export async function filterClipboardFilesForDownload(input: {
  paths: readonly string[];
  allowedDirectories: readonly string[];
  sessionDirectory: string | null;
  allowedExtensions: readonly string[];
}): Promise<ClipboardHostFile[]> {
  const roots = [...input.allowedDirectories, ...(input.sessionDirectory ? [input.sessionDirectory] : [])]
    .filter((entry) => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => resolve(entry));
  const realRoots: string[] = [];
  for (const root of roots) {
    const info = await stat(root).catch(() => null);
    if (!info?.isDirectory()) continue;
    realRoots.push(await realpath(root).catch(() => root));
  }
  if (realRoots.length === 0) return [];

  const files: ClipboardHostFile[] = [];
  const seen = new Set<string>();
  for (const requested of normalizeClipboardFilePaths(input.paths)) {
    if (files.length >= CLIPBOARD_FILES_MAX) break;
    const shape = validateRequestedHostPath(requested);
    if (!shape.ok) continue;
    const target = resolve(shape.path);
    const name = validateTransferFilename(basename(target));
    if (!name.ok) continue;
    if (!isAllowedFileExtension(name.filename, input.allowedExtensions)) continue;
    const info = await lstat(target).catch(() => null);
    if (!info || info.isSymbolicLink() || !info.isFile()) continue;
    const realPath = await realpath(target).catch(() => null);
    if (!realPath || !realRoots.some((root) => isPathInside(realPath, root))) continue;
    const key = realPath.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    files.push({ path: realPath, name: name.filename, sizeBytes: info.size });
  }
  return files;
}
