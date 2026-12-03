import {
  CLIPBOARD_FILES_MAX,
  isAllowedFileExtension,
  validateRequestedHostPath,
  validateTransferFilename,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import { recordAudit } from "../lib/audit.js";

/**
 * Control-plane half of the file clipboard.
 *
 * Browser → remote paste never receives a host path from the browser. It
 * receives the ids of uploads that already passed the existing policy-checked
 * transfer path, re-authorizes them against the current policy, and derives the
 * absolute host paths from the agent's recorded result. The agent performs the
 * final real-path confinement before setting CF_HDROP.
 */

export interface ClipboardTransferRow {
  id: string;
  user_id: string;
  session_id: string | null;
  host_id: string | null;
  direction: string;
  status: string;
  filename: string;
  detail: Record<string, unknown> | null;
}

export interface ResolveClipboardPasteInput {
  sessionId: string;
  userId: string;
  hostId: string;
  transferIds: readonly string[];
  /** Rows fetched in the same order as `transferIds`; a null slot is a missing row. */
  rows: readonly (ClipboardTransferRow | null | undefined)[];
  allowedExtensions: readonly string[];
}

export type ClipboardPasteFailure =
  | "CLIPBOARD_TRANSFER_IDS_INVALID"
  | "CLIPBOARD_TRANSFER_NOT_FOUND"
  | "CLIPBOARD_TRANSFER_FORBIDDEN"
  | "CLIPBOARD_TRANSFER_NOT_READY"
  | "CLIPBOARD_TRANSFER_PATH_INVALID"
  | "CLIPBOARD_EXTENSION_DENIED";

export type ResolveClipboardPasteResult =
  | { ok: true; files: { transferId: string; path: string; filename: string }[] }
  | { ok: false; code: ClipboardPasteFailure; reason: string };

function basename(value: string): string {
  return value.split(/[\\/]/).pop() ?? "";
}

export function resolveClipboardPaste(input: ResolveClipboardPasteInput): ResolveClipboardPasteResult {
  const ids = input.transferIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > CLIPBOARD_FILES_MAX) {
    return { ok: false, code: "CLIPBOARD_TRANSFER_IDS_INVALID", reason: "count" };
  }
  const seenIds = new Set<string>();
  for (const id of ids) {
    if (typeof id !== "string" || id.length === 0 || id.length > 128 || seenIds.has(id)) {
      return { ok: false, code: "CLIPBOARD_TRANSFER_IDS_INVALID", reason: "id" };
    }
    seenIds.add(id);
  }
  if (input.rows.length !== ids.length) {
    return { ok: false, code: "CLIPBOARD_TRANSFER_NOT_FOUND", reason: "rows" };
  }

  const seenPaths = new Set<string>();
  const files: { transferId: string; path: string; filename: string }[] = [];
  for (let index = 0; index < ids.length; index += 1) {
    const id = ids[index]!;
    const row = input.rows[index];
    if (!row || row.id !== id) {
      return { ok: false, code: "CLIPBOARD_TRANSFER_NOT_FOUND", reason: id };
    }
    if (row.user_id !== input.userId || row.session_id !== input.sessionId || row.host_id !== input.hostId) {
      return { ok: false, code: "CLIPBOARD_TRANSFER_FORBIDDEN", reason: "binding" };
    }
    if (row.direction !== "upload") {
      return { ok: false, code: "CLIPBOARD_TRANSFER_FORBIDDEN", reason: "direction" };
    }
    if (row.status !== "completed") {
      return { ok: false, code: "CLIPBOARD_TRANSFER_NOT_READY", reason: row.status };
    }
    const name = validateTransferFilename(row.filename);
    if (!name.ok) {
      return { ok: false, code: "CLIPBOARD_TRANSFER_PATH_INVALID", reason: "filename" };
    }
    if (!isAllowedFileExtension(name.filename, input.allowedExtensions)) {
      return { ok: false, code: "CLIPBOARD_EXTENSION_DENIED", reason: "extension" };
    }
    const remotePath = row.detail?.remotePath;
    if (typeof remotePath !== "string") {
      return { ok: false, code: "CLIPBOARD_TRANSFER_PATH_INVALID", reason: "missing" };
    }
    const shape = validateRequestedHostPath(remotePath);
    if (!shape.ok) {
      return { ok: false, code: "CLIPBOARD_TRANSFER_PATH_INVALID", reason: "path" };
    }
    // The agent reported the path it actually wrote. Still require the basename
    // to match the transfer row, so a corrupted or tampered row cannot point the
    // clipboard at an unrelated file under the same session directory.
    if (basename(shape.path).toLowerCase() !== name.filename.toLowerCase()) {
      return { ok: false, code: "CLIPBOARD_TRANSFER_PATH_INVALID", reason: "basename" };
    }
    const key = shape.path.toLowerCase();
    if (seenPaths.has(key)) {
      return { ok: false, code: "CLIPBOARD_TRANSFER_IDS_INVALID", reason: "duplicate_path" };
    }
    seenPaths.add(key);
    files.push({ transferId: id, path: shape.path, filename: name.filename });
  }
  return { ok: true, files };
}

export async function auditClipboardFiles(
  db: Db,
  input: {
    orgId: string;
    sessionId: string;
    userId: string;
    userLabel: string;
    action: "clipboard.files_paste" | "clipboard.files_read" | "clipboard.files_denied";
    severity?: "info" | "warning";
    detail?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await recordAudit(db, {
      orgId: input.orgId,
      category: "file",
      severity: input.severity ?? "info",
      actorType: "user",
      actorId: input.userId,
      actorLabel: input.userLabel,
      action: input.action,
      objectType: "session",
      objectId: input.sessionId,
      detail: input.detail ?? {},
    });
  } catch (error) {
    // Authorization is already decided before this point. A failed audit must
    // be visible to operators but must not turn a denial into an allow.
    console.warn("[clipboard-files] audit write failed:", (error as Error).message);
  }
}
