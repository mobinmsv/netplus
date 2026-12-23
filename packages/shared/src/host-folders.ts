/**
 * Pure host-folder grant policy shared by the control plane, the portal and
 * tests. A grant exposes exactly one canonical directory on the control-plane
 * Windows host; the browser only ever supplies relative segments beneath it.
 * This is not agent-host filesystem browsing.
 */

export type HostFolderAccess = "read" | "write";

/** A listing returns at most this many entries and flags truncation. */
export const HOST_FOLDER_MAX_ENTRIES = 500;
export const HOST_FOLDER_PICKER_MAX_ENTRIES = 300;

export interface HostFolderDirectoryEntry {
  readonly name: string;
  readonly path: string;
}

export interface HostFolderListing {
  /** Queried absolute directory, or "" for the drive list. */
  readonly path: string;
  readonly parent: string | null;
  readonly entries: HostFolderDirectoryEntry[];
  readonly truncated: boolean;
}
/** Files larger than this are refused instead of buffered into the portal. */
export const HOST_FOLDER_READ_MAX_BYTES = 10 * 1024 * 1024;
export const HOST_FOLDER_RELATIVE_PATH_MAX = 2048;
export const HOST_FOLDER_ROOT_PATH_MAX = 4096;
export const HOST_FOLDER_LABEL_MAX = 120;

export type HostFolderRootResult =
  | { ok: true; path: string }
  | { ok: false; code: "HOST_ROOT_INVALID" | "HOST_ROOT_NOT_ABSOLUTE" };

export type HostFolderRelativePathResult =
  | { ok: true; path: string; segments: string[] }
  | { ok: false; code: "HOST_PATH_INVALID" | "HOST_PATH_ESCAPE" };

const DRIVE_ABSOLUTE = /^[A-Za-z]:[\\/]/;
const DRIVE_PREFIX = /^[A-Za-z]:/;
const INVALID_SEGMENT_CHARS = /[<>:"|?*\\\u0000-\u001f]/;
const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function validSegment(segment: string): boolean {
  if (!segment || segment === "." || segment === "..") return false;
  if (segment.length > 255) return false;
  if (INVALID_SEGMENT_CHARS.test(segment)) return false;
  // Windows silently trims these; a stored path must match the real entry.
  if (segment.endsWith(".") || segment.endsWith(" ")) return false;
  if (DEVICE_NAME.test(segment)) return false;
  return true;
}

/**
 * Accepts a drive-letter absolute Windows path only. UNC/device paths are
 * rejected so a grant cannot point at a network share or a namespace alias.
 */
export function validateHostFolderRootPath(input: unknown): HostFolderRootResult {
  if (typeof input !== "string") return { ok: false, code: "HOST_ROOT_INVALID" };
  const raw = input;
  if (raw.length === 0 || raw.length > HOST_FOLDER_ROOT_PATH_MAX) return { ok: false, code: "HOST_ROOT_INVALID" };
  if (raw !== raw.trim()) return { ok: false, code: "HOST_ROOT_INVALID" };
  if (raw.startsWith("\\\\") || raw.startsWith("//")) return { ok: false, code: "HOST_ROOT_NOT_ABSOLUTE" };
  if (!DRIVE_ABSOLUTE.test(raw)) return { ok: false, code: "HOST_ROOT_NOT_ABSOLUTE" };
  const segments = raw.slice(2).split(/[\\/]+/).filter(Boolean);
  if (!segments.every(validSegment)) return { ok: false, code: "HOST_ROOT_INVALID" };
  return { ok: true, path: raw };
}

/**
 * Accepts an optional `/`-separated relative path. `..`, `.`, absolute paths,
 * drive prefixes and backslashes are refused; the caller still canonicalizes
 * the joined path with `realpath` before touching the filesystem.
 */
export function validateHostFolderRelativePath(input: unknown): HostFolderRelativePathResult {
  if (input === undefined || input === null || input === "") {
    return { ok: true, path: "", segments: [] };
  }
  if (typeof input !== "string" || input.length > HOST_FOLDER_RELATIVE_PATH_MAX) {
    return { ok: false, code: "HOST_PATH_INVALID" };
  }
  if (input.startsWith("/") || input.startsWith("\\") || DRIVE_PREFIX.test(input)) {
    return { ok: false, code: "HOST_PATH_ESCAPE" };
  }
  const segments = input.split("/");
  for (const segment of segments) {
    if (segment === "." || segment === "..") return { ok: false, code: "HOST_PATH_ESCAPE" };
    if (!validSegment(segment)) return { ok: false, code: "HOST_PATH_INVALID" };
  }
  return { ok: true, path: segments.join("/"), segments };
}

/** Windows paths are case-insensitive and accept either separator. */
export function normalizeHostFolderPathForComparison(path: string): string {
  const unified = path.replace(/\//g, "\\").replace(/\\+$/, "");
  return (unified || "\\").toLowerCase();
}

/** True when `candidate` equals `root` or sits below it, never a sibling prefix. */
export function isPathInsideRoot(root: string, candidate: string): boolean {
  const normalizedRoot = normalizeHostFolderPathForComparison(root);
  const normalizedCandidate = normalizeHostFolderPathForComparison(candidate);
  return (
    normalizedCandidate === normalizedRoot ||
    normalizedCandidate.startsWith(`${normalizedRoot}\\`)
  );
}
