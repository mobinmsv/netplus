/**
 * Pure file-transfer validation shared by the control plane, the host agent
 * and (defensively) the browser. No Node or DOM APIs are used here so the same
 * rules run in every process.
 *
 * These helpers do not prove a path is safe inside a directory tree; the host
 * agent performs real-path containment and symlink checks before touching the
 * filesystem. They reject names and paths that have no legitimate place in a
 * transfer at all.
 */

export const FILE_TRANSFER_FILENAME_MAX = 180;
export const FILE_TRANSFER_PATH_MAX = 4096;
export const FILE_TRANSFER_SHA256_RE = /^[a-f0-9]{64}$/;

export type TransferFilenameResult =
  | { ok: true; filename: string }
  | { ok: false; code: "FILE_NAME_INVALID" | "FILE_NAME_RESERVED" };

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
// Control characters, path separators, Win32 reserved characters, and Unicode
// bidi/zero-width controls that can disguise an extension in a UI.
const UNSAFE_NAME = /[\u0000-\u001f\u007f<>:"/\\|?*\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/** Validates a user-supplied basename. Path components are rejected, not silently stripped. */
export function validateTransferFilename(input: string): TransferFilenameResult {
  if (typeof input !== "string") return { ok: false, code: "FILE_NAME_INVALID" };
  const filename = input.normalize("NFC");
  if (!filename || filename.length > FILE_TRANSFER_FILENAME_MAX) return { ok: false, code: "FILE_NAME_INVALID" };
  if (filename !== filename.trim()) return { ok: false, code: "FILE_NAME_INVALID" };
  if (filename === "." || filename === "..") return { ok: false, code: "FILE_NAME_INVALID" };
  if (UNSAFE_NAME.test(filename)) return { ok: false, code: "FILE_NAME_INVALID" };
  // Windows strips trailing dots and spaces, which can turn two different
  // requested names into the same on-disk file.
  if (/[. ]$/.test(filename)) return { ok: false, code: "FILE_NAME_INVALID" };
  if (WINDOWS_RESERVED.test(filename)) return { ok: false, code: "FILE_NAME_RESERVED" };
  return { ok: true, filename };
}

/** Extension allow-list entries may be written with or without a leading dot. */
export function normalizeExtension(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return "";
  return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}

export function fileExtension(filename: string): string {
  const index = filename.lastIndexOf(".");
  if (index <= 0 || index === filename.length - 1) return "";
  return filename.slice(index).toLowerCase();
}

/**
 * An empty allow-list means "no extension restriction" (matching the existing
 * application-policy semantics). The final extension is checked; a
 * double-extension file such as `report.pdf.exe` only passes when `.exe` is
 * allowed. This is not malware scanning.
 */
export function isAllowedFileExtension(filename: string, allowedExtensions: readonly string[]): boolean {
  if (allowedExtensions.length === 0) return true;
  const extension = fileExtension(filename);
  if (!extension) return false;
  return allowedExtensions.some((entry) => normalizeExtension(entry) === extension);
}

/**
 * Default deny-list for shared-folder uploads. This is not malware scanning:
 * it only stops executable/script types that have no place in a document
 * folder. Operators who need real scanning must configure the file scan hook.
 */
export const DANGEROUS_FILE_EXTENSIONS = [
  ".exe",
  ".dll",
  ".scr",
  ".com",
  ".pif",
  ".bat",
  ".cmd",
  ".msi",
  ".msp",
  ".cpl",
  ".ps1",
  ".psm1",
  ".vbs",
  ".vbe",
  ".jse",
  ".wsf",
  ".wsh",
  ".hta",
  ".lnk",
  ".reg",
  ".jar",
  ".gadget",
  ".application",
  ".appref-ms",
] as const;

export function isDangerousFileExtension(filename: string): boolean {
  const extension = fileExtension(filename);
  return (DANGEROUS_FILE_EXTENSIONS as readonly string[]).includes(extension);
}

export type RequestedPathResult =
  | { ok: true; path: string }
  | { ok: false; code: "FILE_PATH_INVALID" | "FILE_PATH_TRAVERSAL" };

/**
 * Validates the shape of a browser-requested host path. It deliberately does
 * not resolve the path: the agent is the only component that knows the host
 * filesystem, and it enforces the allowed-directory real-path boundary.
 */
export function validateRequestedHostPath(input: string): RequestedPathResult {
  if (typeof input !== "string") return { ok: false, code: "FILE_PATH_INVALID" };
  const path = input.normalize("NFC");
  if (!path || path.length > FILE_TRANSFER_PATH_MAX) return { ok: false, code: "FILE_PATH_INVALID" };
  if (path !== path.trim()) return { ok: false, code: "FILE_PATH_INVALID" };
  if (/[\u0000-\u001f\u007f]/.test(path)) return { ok: false, code: "FILE_PATH_INVALID" };
  if (path.endsWith("/") || path.endsWith("\\")) return { ok: false, code: "FILE_PATH_INVALID" };

  const drive = /^[A-Za-z]:[\\/]/.test(path);
  const unc = /^\\\\[^\\]+\\[^\\]+/.test(path);
  const posix = path.startsWith("/");
  if (!drive && !unc && !posix) return { ok: false, code: "FILE_PATH_INVALID" };
  // Reject Win32 device/namespace prefixes; they bypass normal path parsing.
  if (/^\\\\[?.]\\/.test(path) || path.startsWith("\\??\\")) return { ok: false, code: "FILE_PATH_INVALID" };

  // An alternate data stream is not a normal document path.
  const withoutDrive = drive ? path.slice(2) : path;
  if (withoutDrive.includes(":")) return { ok: false, code: "FILE_PATH_INVALID" };

  const segments = path.split(/[\\/]+/);
  if (segments.includes("..")) return { ok: false, code: "FILE_PATH_TRAVERSAL" };
  for (const segment of segments) {
    if (!segment || /^[A-Za-z]:$/.test(segment)) continue;
    // Windows strips trailing dots/spaces and still resolves reserved device
    // names (CON, NUL, COM1...). Neither is a legitimate document segment.
    if (/[. ]$/.test(segment)) return { ok: false, code: "FILE_PATH_INVALID" };
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(segment)) {
      return { ok: false, code: "FILE_PATH_INVALID" };
    }
  }
  return { ok: true, path };
}
