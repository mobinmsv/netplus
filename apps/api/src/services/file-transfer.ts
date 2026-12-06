import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, stat, readdir } from "node:fs/promises";
import { once } from "node:events";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import { normalizeExtension, type ApplicationPolicy } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentToServer, ServerToAgent } from "@netplus/shared";
import type { AgentHub } from "./agent-hub.js";
import type { SessionRow } from "./sessions.js";
import { evaluateAccessForUser } from "./authorization.js";
import { loadSessionPolicy } from "./session-policy.js";
import { recordAudit } from "../lib/audit.js";
import { ApiError } from "../lib/errors.js";
import {
  signFileTransferToken,
  verifyFileTransferToken,
  type FileTransferTokenClaims,
} from "./file-transfer-tokens.js";

export type FileTransferDirection = "upload" | "download";
export type FileTransferStatus = "pending" | "in_progress" | "completed" | "failed" | "cancelled";

export interface FileTransferRow {
  id: string;
  org_id: string;
  session_id: string | null;
  user_id: string;
  host_id: string | null;
  direction: FileTransferDirection;
  filename: string;
  size_bytes: string | number;
  status: FileTransferStatus;
  sha256: string | null;
  error: string | null;
  overwrite: boolean;
  claimed_at: Date | null;
  created_at: Date;
  completed_at: Date | null;
  detail: Record<string, unknown>;
}

export const TRANSFER_COLUMNS =
  "id, org_id, session_id, user_id, host_id, direction, filename, size_bytes, status, sha256, error, overwrite, claimed_at, created_at, completed_at, detail";

const MAX_ACTIVE_PER_SESSION = 5;
const AGENT_TOKEN_TTL_SECONDS = 600;
const STALE_PENDING_MINUTES = 20;

/**
 * Intersects two transfer modes by direction. Enums are not a total order:
 * taking the "lower rank" would let a download-only session become upload-only
 * after a policy edit, which is a widening. Each direction survives only when
 * both policies allow it.
 */
export function intersectTransferModes(
  a: ApplicationPolicy["fileTransfer"],
  b: ApplicationPolicy["fileTransfer"],
): ApplicationPolicy["fileTransfer"] {
  const aUpload = a === "upload" || a === "both";
  const bUpload = b === "upload" || b === "both";
  const aDownload = a === "download" || a === "both";
  const bDownload = b === "download" || b === "both";
  const upload = aUpload && bUpload;
  const download = aDownload && bDownload;
  if (upload && download) return "both";
  if (upload) return "upload";
  if (download) return "download";
  return "disabled";
}

export interface EffectiveFilePolicy {
  mode: ApplicationPolicy["fileTransfer"];
  allowedDirectories: string[];
  allowedExtensions: string[];
  fileSizeLimitMb: number;
}

export type TransferPolicyDecision =
  | { allowed: true; policy: EffectiveFilePolicy }
  | { allowed: false; code: string; reason: string };

function normalizeDir(value: string): string {
  return value.trim().replace(/[\\/]+$/, "").toLowerCase();
}

function intersectDirectories(a: readonly string[], b: readonly string[]): string[] {
  // Empty means "no host directory is allowed" for downloads. The per-session
  // agent directory remains available separately for files uploaded in-session.
  if (a.length === 0 || b.length === 0) return [];
  const allowed = new Set(b.map(normalizeDir));
  return a.filter((entry) => allowed.has(normalizeDir(entry)));
}

function intersectExtensions(a: readonly string[], b: readonly string[]): string[] {
  // Empty means "no extension restriction" for this policy field; when one side
  // restricts, that restriction survives.
  if (a.length === 0) return [...b];
  if (b.length === 0) return [...a];
  const allowed = new Set(b.map(normalizeExtension));
  return a.filter((entry) => allowed.has(normalizeExtension(entry)));
}

/**
 * Re-evaluates access at transfer time and intersects the launch-time policy
 * snapshot with the current assignment policy. Only tightening is possible;
 * an admin cannot widen a live session by editing the base application.
 */
export async function resolveTransferPolicy(
  db: Db,
  config: RuntimeConfig,
  session: SessionRow,
): Promise<TransferPolicyDecision> {
  let current: ApplicationPolicy;
  try {
    const access = await evaluateAccessForUser(db, session.org_id, session.user_id, session.application_id);
    if (!access.decision.allowed) {
      return { allowed: false, code: "APPLICATION_ACCESS_REVOKED", reason: access.decision.reason };
    }
    current = access.decision.policy;
  } catch {
    return { allowed: false, code: "APPLICATION_ACCESS_REVOKED", reason: "application_unavailable" };
  }
  const snapshot = await loadSessionPolicy(db, session.id);
  const modeA = (snapshot?.fileTransfer ?? "disabled") as ApplicationPolicy["fileTransfer"];
  const modeB = current.fileTransfer;
  const mode = intersectTransferModes(modeA, modeB);
  const dirs = intersectDirectories(snapshot?.allowedDirectories ?? [], current.allowedDirectories);
  const extensions = intersectExtensions(snapshot?.allowedExtensions ?? [], current.allowedExtensions);
  const fileSizeLimitMb = Math.max(
    1,
    Math.min(snapshot?.fileSizeLimitMb ?? current.fileSizeLimitMb, current.fileSizeLimitMb, config.fileTransferMaxMb),
  );
  return {
    allowed: true,
    policy: { mode, allowedDirectories: dirs, allowedExtensions: extensions, fileSizeLimitMb },
  };
}

export function transferModeAllows(mode: ApplicationPolicy["fileTransfer"], direction: FileTransferDirection): boolean {
  return mode === "both" || mode === direction;
}

export function transferMaxBytes(policy: EffectiveFilePolicy): number {
  return Math.max(1, policy.fileSizeLimitMb) * 1024 * 1024;
}

export function transferTokenExpiry(now = Date.now()): { seconds: number; expiresAt: Date } {
  const expiresAt = new Date(now + AGENT_TOKEN_TTL_SECONDS * 1000);
  return { seconds: Math.floor(expiresAt.getTime() / 1000), expiresAt };
}

export function buildTransferToken(
  config: RuntimeConfig,
  transfer: Pick<FileTransferRow, "id" | "session_id" | "host_id" | "direction">,
  expiresAt: Date,
): string {
  if (!transfer.session_id || !transfer.host_id) throw new ApiError(400, "TRANSFER_NOT_BOUND", "انتقال فایل به نشست متصل نیست");
  return signFileTransferToken(config.SESSION_SECRET, {
    tid: transfer.id,
    sid: transfer.session_id,
    dir: transfer.direction,
    host: transfer.host_id,
    exp: Math.floor(expiresAt.getTime() / 1000),
  });
}

export function transferAgentUrl(transferId: string, token: string): string {
  // Relative on purpose. The agent resolves it against its pinned control-plane
  // origin; an absolute URL would let a forged Host header redirect the token.
  return `/api/v1/agent/file-transfers/${encodeURIComponent(transferId)}/content?token=${encodeURIComponent(token)}`;
}

export function verifyTransferToken(
  config: RuntimeConfig,
  token: string,
  transfer: FileTransferRow,
): { ok: true; claims: FileTransferTokenClaims } | { ok: false; error: string } {
  const verified = verifyFileTransferToken(config.SESSION_SECRET, token);
  if (!verified.valid) return { ok: false, error: verified.error };
  const claims = verified.claims;
  if (
    claims.tid !== transfer.id ||
    claims.sid !== transfer.session_id ||
    claims.dir !== transfer.direction ||
    claims.host !== transfer.host_id
  ) {
    return { ok: false, error: "claim_mismatch" };
  }
  return { ok: true, claims };
}

export function transferSpoolDir(config: RuntimeConfig): string {
  return config.fileTransferDir;
}

export function transferSpoolPath(config: RuntimeConfig, transferId: string): string {
  return join(transferSpoolDir(config), `${transferId}.bin`);
}

export async function ensureTransferSpool(config: RuntimeConfig): Promise<void> {
  await mkdir(transferSpoolDir(config), { recursive: true, mode: 0o700 });
}

export async function removeSpoolFile(config: RuntimeConfig, transferId: string): Promise<void> {
  await rm(transferSpoolPath(config, transferId), { force: true }).catch(() => undefined);
}

export function transferToJson(row: FileTransferRow): Record<string, unknown> {
  return {
    id: row.id,
    direction: row.direction,
    filename: row.filename,
    sizeBytes: Number(row.size_bytes),
    status: row.status,
    sha256: row.sha256,
    error: row.error,
    overwrite: row.overwrite,
    remotePath: typeof row.detail?.remotePath === "string" ? row.detail.remotePath : null,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

export async function getTransfer(db: Db, transferId: string): Promise<FileTransferRow | null> {
  const result = await db.query<FileTransferRow>(`SELECT ${TRANSFER_COLUMNS} FROM file_transfers WHERE id=$1`, [transferId]);
  return result.rows[0] ?? null;
}

export async function listTransfers(db: Db, sessionId: string, userId: string): Promise<FileTransferRow[]> {
  const result = await db.query<FileTransferRow>(
    `SELECT ${TRANSFER_COLUMNS} FROM file_transfers
      WHERE session_id=$1 AND user_id=$2
      ORDER BY created_at DESC LIMIT 50`,
    [sessionId, userId],
  );
  return result.rows;
}

export async function checkTransferQuota(
  db: Db,
  sessionId: string,
  incomingBytes: number,
  config: RuntimeConfig,
): Promise<{ ok: true } | { ok: false; reason: "active_limit" | "session_quota" }> {
  const usage = await db.query<{ active: string; total: string }>(
    `SELECT count(*) FILTER (WHERE status IN ('pending','in_progress'))::text AS active,
            coalesce(sum(size_bytes) FILTER (WHERE status IN ('pending','in_progress','completed')),0)::text AS total
       FROM file_transfers WHERE session_id=$1`,
    [sessionId],
  );
  const active = Number(usage.rows[0]?.active ?? 0);
  if (active >= MAX_ACTIVE_PER_SESSION) return { ok: false, reason: "active_limit" };
  const total = Number(usage.rows[0]?.total ?? 0);
  if (total + Math.max(0, incomingBytes) > config.fileTransferSessionQuotaMb * 1024 * 1024) {
    return { ok: false, reason: "session_quota" };
  }
  return { ok: true };
}

export async function createTransferRow(
  db: Db,
  input: {
    orgId: string;
    sessionId: string;
    userId: string;
    hostId: string;
    direction: FileTransferDirection;
    filename: string;
    overwrite: boolean;
    status: FileTransferStatus;
  },
): Promise<FileTransferRow> {
  const result = await db.query<FileTransferRow>(
    `INSERT INTO file_transfers
       (org_id, session_id, user_id, host_id, direction, filename, size_bytes, status, overwrite)
     VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8)
     RETURNING ${TRANSFER_COLUMNS}`,
    [input.orgId, input.sessionId, input.userId, input.hostId, input.direction, input.filename, input.status, input.overwrite],
  );
  return result.rows[0]!;
}

/** Streams an untrusted HTTP body into the spool with a hard byte cap and hash. */
export async function receiveBodyToSpool(
  stream: Readable,
  targetPath: string,
  maxBytes: number,
): Promise<{ sizeBytes: number; sha256: string }> {
  await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
  const hash = createHash("sha256");
  let sizeBytes = 0;
  const output = createWriteStream(targetPath, { flags: "wx", mode: 0o600 });
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      sizeBytes += bytes.length;
      if (sizeBytes > maxBytes) {
        stream.destroy();
        throw Object.assign(new Error("file too large"), { code: "FILE_TOO_LARGE" });
      }
      hash.update(bytes);
      if (!output.write(bytes)) await once(output, "drain");
    }
    output.end();
    await once(output, "finish");
  } catch (error) {
    output.destroy();
    await rm(targetPath, { force: true }).catch(() => undefined);
    throw error;
  }
  return { sizeBytes, sha256: hash.digest("hex") };
}

export async function markTransferReady(
  db: Db,
  transferId: string,
  sizeBytes: number,
  sha256: string,
): Promise<FileTransferRow | null> {
  const result = await db.query<FileTransferRow>(
    `UPDATE file_transfers
        SET status='pending', size_bytes=$2, sha256=$3, error=NULL
      WHERE id=$1 AND status='in_progress' AND direction='upload'
      RETURNING ${TRANSFER_COLUMNS}`,
    [transferId, sizeBytes, sha256],
  );
  return result.rows[0] ?? null;
}

export class SpoolOffsetError extends Error {
  readonly code = "FILE_OFFSET_MISMATCH";
  constructor(readonly receivedBytes: number) {
    super("Spool offset mismatch");
  }
}

/** Appends one resumable-upload chunk at the exact confirmed offset. */
export async function appendChunkToSpool(
  targetPath: string,
  offset: number,
  stream: Readable,
  maxBytes: number,
): Promise<{ receivedBytes: number }> {
  // shortcut: the offset check is stat-then-open, so two concurrent appends at
  // the same offset could interleave. The final SHA-256 check rejects the
  // result; add a per-transfer lock if parallel appends are ever allowed.
  let current = 0;
  try {
    current = (await stat(targetPath)).size;
  } catch {
    current = 0;
  }
  if (offset !== current) throw new SpoolOffsetError(current);
  await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
  const output = createWriteStream(targetPath, { flags: offset === 0 ? "w" : "r+", start: offset, mode: 0o600 });
  let received = offset;
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      received += bytes.length;
      if (received > maxBytes) {
        stream.destroy();
        throw Object.assign(new Error("file too large"), { code: "FILE_TOO_LARGE" });
      }
      if (!output.write(bytes)) await once(output, "drain");
    }
    output.end();
    await once(output, "finish");
  } catch (error) {
    output.destroy();
    throw error;
  }
  return { receivedBytes: received };
}

/** Hashes the completed spool; the upload is only dispatched after this matches. */
export async function hashSpoolFile(targetPath: string): Promise<{ sizeBytes: number; sha256: string }> {
  const hash = createHash("sha256");
  let sizeBytes = 0;
  try {
    for await (const chunk of createReadStream(targetPath)) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      sizeBytes += bytes.length;
      hash.update(bytes);
    }
  } catch (error) {
    // An empty upload never writes a spool file; hashing zero bytes is correct.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return { sizeBytes, sha256: hash.digest("hex") };
}

/** Bytes already accepted for a resumable upload (0 when nothing was written). */
export async function spoolSize(config: RuntimeConfig, transferId: string): Promise<number> {
  const info = await stat(transferSpoolPath(config, transferId)).catch(() => null);
  return info?.isFile() ? info.size : 0;
}

/**
 * Finds an interrupted upload of the same file so the browser can continue at
 * the server-confirmed offset instead of resending every byte.
 */
export async function findResumableUpload(
  db: Db,
  sessionId: string,
  userId: string,
  filename: string,
  sha256: string,
): Promise<FileTransferRow | null> {
  const result = await db.query<FileTransferRow>(
    `SELECT ${TRANSFER_COLUMNS} FROM file_transfers
      WHERE session_id=$1 AND user_id=$2 AND direction='upload' AND status='in_progress'
        AND filename=$3 AND detail->>'uploadSha256'=$4
      ORDER BY created_at DESC LIMIT 1`,
    [sessionId, userId, filename, sha256],
  );
  return result.rows[0] ?? null;
}

export async function cancelTransfer(
  db: Db,
  transferId: string,
  sessionId: string,
  userId: string,
): Promise<FileTransferRow | null> {
  const result = await db.query<FileTransferRow>(
    `UPDATE file_transfers
        SET status='cancelled', error='CANCELLED_BY_USER', completed_at=now()
      WHERE id=$1 AND session_id=$2 AND user_id=$3 AND status IN ('pending','in_progress')
      RETURNING ${TRANSFER_COLUMNS}`,
    [transferId, sessionId, userId],
  );
  return result.rows[0] ?? null;
}

export async function markTransferFailed(
  db: Db,
  transferId: string,
  error: string,
  from: readonly FileTransferStatus[] = ["pending", "in_progress"],
): Promise<FileTransferRow | null> {
  const result = await db.query<FileTransferRow>(
    `UPDATE file_transfers
        SET status='failed', error=$2, completed_at=now()
      WHERE id=$1 AND status = ANY($3::text[])
      RETURNING ${TRANSFER_COLUMNS}`,
    [transferId, error.slice(0, 200), from],
  );
  return result.rows[0] ?? null;
}

export async function claimTransfer(
  db: Db,
  transferId: string,
  direction: FileTransferDirection,
): Promise<FileTransferRow | null> {
  const result = await db.query<FileTransferRow>(
    `UPDATE file_transfers
        SET status='in_progress', claimed_at=coalesce(claimed_at, now())
      WHERE id=$1 AND direction=$2 AND status='pending'
      RETURNING ${TRANSFER_COLUMNS}`,
    [transferId, direction],
  );
  return result.rows[0] ?? null;
}

export async function completeTransfer(
  db: Db,
  transferId: string,
  sizeBytes: number,
  sha256: string,
  detail: Record<string, unknown> = {},
): Promise<FileTransferRow | null> {
  const result = await db.query<FileTransferRow>(
    `UPDATE file_transfers
        SET status='completed', size_bytes=$2, sha256=$3, error=NULL,
            completed_at=now(), detail = detail || $4::jsonb
      WHERE id=$1 AND status IN ('pending','in_progress')
      RETURNING ${TRANSFER_COLUMNS}`,
    [transferId, sizeBytes, sha256, JSON.stringify(detail)],
  );
  return result.rows[0] ?? null;
}

export function sendFileRequest(
  hub: AgentHub,
  hostId: string,
  message: Extract<ServerToAgent, { type: "session.file" }>,
): boolean {
  try {
    return hub.sendToAgent(hostId, message);
  } catch {
    // A close race must become a failed transfer, not an unhandled throw after
    // the pending row was created.
    return false;
  }
}

export async function auditFileDenied(
  db: Db,
  input: {
    orgId: string;
    userId: string;
    userLabel: string;
    sessionId: string;
    direction: FileTransferDirection;
    code: string;
    reason: string;
    ip: string;
    userAgent: string;
  },
): Promise<void> {
  try {
    await recordAudit(db, {
      orgId: input.orgId,
      category: "file",
      severity: "warning",
      actorType: "user",
      actorId: input.userId,
      actorLabel: input.userLabel,
      action: "file.denied",
      objectType: "session",
      objectId: input.sessionId,
      ip: input.ip,
      userAgent: input.userAgent,
      detail: { direction: input.direction, code: input.code, reason: input.reason },
    });
  } catch (error) {
    // The denial itself must still fail closed if the audit insert is
    // unavailable; record the diagnostic without leaking file content.
    console.warn("[file-transfer] denied-action audit failed:", (error as Error).message);
  }
}

export async function auditFileRequested(
  db: Db,
  row: FileTransferRow,
  actor: { id: string; label: string },
  ip: string,
  userAgent: string,
): Promise<void> {
  await recordAudit(db, {
    orgId: row.org_id,
    category: "file",
    actorType: "user",
    actorId: actor.id,
    actorLabel: actor.label,
    action: row.direction === "upload" ? "file.upload_requested" : "file.download_requested",
    objectType: "file_transfer",
    objectId: row.id,
    ip,
    userAgent,
    detail: {
      sessionId: row.session_id,
      direction: row.direction,
      filename: row.filename,
      sizeBytes: Number(row.size_bytes),
      sha256: row.sha256,
      overwrite: row.overwrite,
    },
  });
}

export async function applyAgentFileResult(
  db: Db,
  config: RuntimeConfig,
  hostId: string,
  message: Extract<AgentToServer, { type: "session.file.result" }>,
): Promise<void> {
  const transfer = await getTransfer(db, message.transferId);
  if (!transfer || transfer.host_id !== hostId || !transfer.session_id) return;
  const errorCode =
    typeof message.error === "string" && /^[A-Za-z0-9_:.-]{1,120}$/.test(message.error) ? message.error : "AGENT_TRANSFER_FAILED";
  if (!message.ok) {
    const failed = await markTransferFailed(db, transfer.id, errorCode);
    await removeSpoolFile(config, transfer.id);
    if (failed) {
      await recordAudit(db, {
        orgId: failed.org_id,
        category: "file",
        severity: "warning",
        actorType: "agent",
        actorId: hostId,
        action: "file.failed",
        objectType: "file_transfer",
        objectId: failed.id,
        detail: { sessionId: failed.session_id, direction: failed.direction, code: errorCode },
      });
    }
    return;
  }
  if (transfer.direction === "upload") {
    if (message.sha256 && transfer.sha256 && message.sha256.toLowerCase() !== transfer.sha256.toLowerCase()) {
      const failed = await markTransferFailed(db, transfer.id, "FILE_HASH_MISMATCH");
      await removeSpoolFile(config, transfer.id);
      if (failed) {
        await recordAudit(db, {
          orgId: failed.org_id,
          category: "file",
          severity: "warning",
          actorType: "agent",
          actorId: hostId,
          action: "file.failed",
          objectType: "file_transfer",
          objectId: failed.id,
          detail: { sessionId: failed.session_id, direction: failed.direction, code: "FILE_HASH_MISMATCH" },
        });
      }
      return;
    }
    const remotePath =
      typeof message.path === "string" && message.path.length <= 4096 ? message.path : null;
    const completed = await completeTransfer(
      db,
      transfer.id,
      Number(transfer.size_bytes),
      transfer.sha256 ?? "",
      remotePath ? { remotePath } : {},
    );
    await removeSpoolFile(config, transfer.id);
    if (completed) {
      await recordAudit(db, {
        orgId: completed.org_id,
        category: "file",
        actorType: "agent",
        actorId: hostId,
        action: "file.completed",
        objectType: "file_transfer",
        objectId: completed.id,
        detail: {
          sessionId: completed.session_id,
          direction: completed.direction,
          filename: completed.filename,
          sizeBytes: Number(completed.size_bytes),
          sha256: completed.sha256,
        },
      });
    }
    return;
  }
  // Download completion is recorded by the authenticated callback that stored
  // the bytes. An "ok" result without a completed row means the callback never
  // arrived; fail closed instead of pretending the browser can download it.
  if (transfer.status === "completed") return;
  const failed = await markTransferFailed(db, transfer.id, "DOWNLOAD_CALLBACK_MISSING");
  if (failed) {
    await recordAudit(db, {
      orgId: failed.org_id,
      category: "file",
      severity: "warning",
      actorType: "agent",
      actorId: hostId,
      action: "file.failed",
      objectType: "file_transfer",
      objectId: failed.id,
      detail: { sessionId: failed.session_id, direction: "download", code: "DOWNLOAD_CALLBACK_MISSING" },
    });
  }
}

/** Marks stale transfers failed and removes expired spool files. */
export function startFileTransferSweeper(db: Db, config: RuntimeConfig): NodeJS.Timeout {
  const tick = async () => {
    try {
      const stale = await db.query<{
        id: string;
        org_id: string;
        session_id: string | null;
        host_id: string | null;
        direction: FileTransferDirection;
        filename: string;
      }>(
        `UPDATE file_transfers
            SET status='failed', error='TRANSFER_EXPIRED', completed_at=now()
          WHERE status IN ('pending','in_progress')
            AND created_at < now() - ($1 || ' minutes')::interval
          RETURNING id, org_id, session_id, host_id, direction, filename`,
        [String(STALE_PENDING_MINUTES)],
      );
      for (const row of stale.rows) {
        await removeSpoolFile(config, row.id);
        await recordAudit(db, {
          orgId: row.org_id,
          category: "file",
          severity: "warning",
          actorType: "system",
          action: "file.failed",
          objectType: "file_transfer",
          objectId: row.id,
          detail: { sessionId: row.session_id, direction: row.direction, filename: row.filename, code: "TRANSFER_EXPIRED" },
        });
      }

      const ended = await db.query<{
        id: string;
        org_id: string;
        session_id: string | null;
        host_id: string | null;
        direction: FileTransferDirection;
        filename: string;
      }>(
        `UPDATE file_transfers f
            SET status='failed', error='SESSION_ENDED', completed_at=now()
           FROM sessions s
          WHERE f.session_id = s.id
            AND f.status IN ('pending','in_progress')
            AND s.status IN ('ended','failed')
          RETURNING f.id, f.org_id, f.session_id, f.host_id, f.direction, f.filename`,
      );
      for (const row of ended.rows) {
        await removeSpoolFile(config, row.id);
        await recordAudit(db, {
          orgId: row.org_id,
          category: "file",
          severity: "warning",
          actorType: "system",
          action: "file.failed",
          objectType: "file_transfer",
          objectId: row.id,
          detail: { sessionId: row.session_id, direction: row.direction, filename: row.filename, code: "SESSION_ENDED" },
        });
      }

      // Completed download spools are disposable after the retention window.
      const retentionMs = config.fileTransferRetentionMinutes * 60_000;
      const entries = await readdir(transferSpoolDir(config)).catch(() => []);
      for (const entry of entries) {
        if (!/^[0-9a-f-]{36}\.bin$/.test(entry)) continue;
        const path = join(transferSpoolDir(config), entry);
        const info = await stat(path).catch(() => null);
        if (info && Date.now() - info.mtimeMs > retentionMs) await rm(path, { force: true }).catch(() => undefined);
      }
    } catch (error) {
      console.warn("[file-transfer] sweeper error:", (error as Error).message);
    }
  };
  const timer = setInterval(() => void tick(), 300_000);
  timer.unref();
  return timer;
}

export type { FileTransferTokenClaims };
