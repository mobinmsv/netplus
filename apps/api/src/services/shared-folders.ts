import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  FILE_TRANSFER_SHA256_RE,
  canDeleteSharedFolder,
  resolveSharedFolderAccess,
  sharedQuotaExceeded,
  type SharedFolderAccess,
  type SharedFolderGrant,
  type SharedFolderVisibility,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import { withTransaction } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import { recordAudit } from "../lib/audit.js";
import { ApiError, badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { scanFile } from "./file-scan.js";
import { appendChunkToSpool, hashSpoolFile } from "./file-transfer.js";

export interface SharedFolderRow {
  id: string;
  org_id: string;
  name: string;
  owner_id: string;
  visibility: SharedFolderVisibility;
  quota_bytes: string | number;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

export interface SharedFolderGrantRow {
  folder_id: string;
  principal_type: "user" | "group";
  principal_id: string;
  role: "read" | "write";
}

export type SharedFileStatus = "uploading" | "ready" | "rejected" | "failed";

export interface SharedFileRow {
  id: string;
  org_id: string;
  folder_id: string;
  uploader_id: string;
  name: string;
  size_bytes: string | number;
  sha256: string | null;
  status: SharedFileStatus;
  error: string | null;
  detail: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

export interface SharedFolderContext {
  folder: SharedFolderRow;
  access: SharedFolderAccess;
  canDelete: boolean;
}

export interface SharedFolderView {
  folder: SharedFolderRow;
  access: SharedFolderAccess;
  usedBytes: number;
  fileCount: number;
}

const FOLDER_COLUMNS =
  "id, org_id, name, owner_id, visibility, quota_bytes, created_at, updated_at, deleted_at";
const FILE_COLUMNS =
  "id, org_id, folder_id, uploader_id, name, size_bytes, sha256, status, error, detail, created_at, updated_at, deleted_at";
const MIB = 1024 * 1024;

export function sharedFolderQuotaBytes(config: RuntimeConfig): number {
  return config.sharedFolderQuotaMb * MIB;
}

export function sharedFileMaxBytes(config: RuntimeConfig): number {
  return config.sharedFileMaxMb * MIB;
}

export function sharedOrgQuotaBytes(config: RuntimeConfig): number {
  return config.sharedOrgQuotaMb * MIB;
}

export function sharedBlobPath(config: RuntimeConfig, sha256: string): string {
  if (!FILE_TRANSFER_SHA256_RE.test(sha256)) throw new Error("invalid sha256 for shared blob path");
  return join(config.sharedDir, "blobs", sha256.slice(0, 2), sha256);
}

/** The only temporary path is derived from the server-generated file id. */
export function sharedTempPath(config: RuntimeConfig, fileId: string): string {
  return join(config.sharedDir, "tmp", `${fileId}.part`);
}

export async function ensureSharedStorage(config: RuntimeConfig): Promise<void> {
  await mkdir(join(config.sharedDir, "tmp"), { recursive: true, mode: 0o700 });
  await mkdir(join(config.sharedDir, "blobs"), { recursive: true, mode: 0o700 });
}

export async function sharedTempSize(config: RuntimeConfig, fileId: string): Promise<number> {
  const info = await stat(sharedTempPath(config, fileId)).catch(() => null);
  return info?.isFile() ? info.size : 0;
}

export async function removeSharedTemp(config: RuntimeConfig, fileId: string): Promise<void> {
  await rm(sharedTempPath(config, fileId), { force: true }).catch(() => undefined);
}

async function loadGroupIds(db: Db, userId: string): Promise<string[]> {
  const result = await db.query<{ group_id: string }>("SELECT group_id FROM group_members WHERE user_id=$1", [userId]);
  return result.rows.map((row) => row.group_id);
}

async function loadGrants(db: Db, folderId: string): Promise<SharedFolderGrant[]> {
  const result = await db.query<SharedFolderGrantRow>(
    "SELECT folder_id, principal_type, principal_id, role FROM shared_folder_grants WHERE folder_id=$1",
    [folderId],
  );
  return result.rows.map((row) => ({
    principalType: row.principal_type,
    principalId: row.principal_id,
    role: row.role,
  }));
}

export async function loadSharedFolder(
  db: Db,
  folderId: string,
  auth: { id: string; orgId: string; permissions: readonly string[] },
): Promise<SharedFolderContext | null> {
  const row = (
    await db.query<SharedFolderRow>(
      `SELECT ${FOLDER_COLUMNS} FROM shared_folders WHERE id=$1 AND org_id=$2 AND deleted_at IS NULL`,
      [folderId, auth.orgId],
    )
  ).rows[0];
  if (!row) return null;
  const access = resolveSharedFolderAccess({
    userId: auth.id,
    groupIds: await loadGroupIds(db, auth.id),
    ownerId: row.owner_id,
    visibility: row.visibility,
    grants: await loadGrants(db, row.id),
    canManage: auth.permissions.includes("files.manage"),
  });
  if (access === "none") return null;
  return {
    folder: row,
    access,
    canDelete: canDeleteSharedFolder({
      userId: auth.id,
      ownerId: row.owner_id,
      canManage: auth.permissions.includes("files.manage"),
    }),
  };
}

export function requireSharedWrite(context: SharedFolderContext): void {
  if (context.access !== "write") {
    throw forbidden("این پوشه برای شما فقط‌خواندنی است", "SHARED_FOLDER_READ_ONLY");
  }
}

export async function listSharedFolders(
  db: Db,
  auth: { id: string; orgId: string; permissions: readonly string[] },
): Promise<SharedFolderView[]> {
  const rows = await db.query<SharedFolderRow & { used_bytes: string; file_count: string }>(
    `SELECT ${FOLDER_COLUMNS},
            coalesce((SELECT sum(size_bytes) FROM shared_files f
                       WHERE f.folder_id = shared_folders.id AND f.status='ready' AND f.deleted_at IS NULL),0)::text AS used_bytes,
            (SELECT count(*) FROM shared_files f
              WHERE f.folder_id = shared_folders.id AND f.status='ready' AND f.deleted_at IS NULL)::text AS file_count
       FROM shared_folders
      WHERE org_id=$1 AND deleted_at IS NULL
      ORDER BY created_at DESC`,
    [auth.orgId],
  );
  if (rows.rows.length === 0) return [];
  const folderIds = rows.rows.map((row) => row.id);
  const grants = await db.query<SharedFolderGrantRow>(
    "SELECT folder_id, principal_type, principal_id, role FROM shared_folder_grants WHERE folder_id = ANY($1::uuid[])",
    [folderIds],
  );
  const grantsByFolder = new Map<string, SharedFolderGrant[]>();
  for (const grant of grants.rows) {
    const list = grantsByFolder.get(grant.folder_id) ?? [];
    list.push({ principalType: grant.principal_type, principalId: grant.principal_id, role: grant.role });
    grantsByFolder.set(grant.folder_id, list);
  }
  const groupIds = await loadGroupIds(db, auth.id);
  const canManage = auth.permissions.includes("files.manage");
  const result: SharedFolderView[] = [];
  for (const folder of rows.rows) {
    const access = resolveSharedFolderAccess({
      userId: auth.id,
      groupIds,
      ownerId: folder.owner_id,
      visibility: folder.visibility,
      grants: grantsByFolder.get(folder.id) ?? [],
      canManage,
    });
    if (access === "none") continue;
    result.push({
      folder,
      access,
      usedBytes: Number(folder.used_bytes),
      fileCount: Number(folder.file_count),
    });
  }
  return result;
}

export function sharedFolderToJson(view: SharedFolderView): Record<string, unknown> {
  return {
    id: view.folder.id,
    name: view.folder.name,
    visibility: view.folder.visibility,
    ownerId: view.folder.owner_id,
    role: view.access,
    quotaBytes: Number(view.folder.quota_bytes),
    usedBytes: view.usedBytes,
    fileCount: view.fileCount,
    createdAt: view.folder.created_at,
  };
}

export function sharedFileToJson(row: SharedFileRow): Record<string, unknown> {
  return {
    id: row.id,
    name: row.name,
    sizeBytes: Number(row.size_bytes),
    sha256: row.sha256,
    status: row.status,
    error: row.error,
    uploaderId: row.uploader_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createSharedFolder(
  db: Db,
  config: RuntimeConfig,
  input: {
    orgId: string;
    ownerId: string;
    name: string;
    visibility: SharedFolderVisibility;
    grants: SharedFolderGrant[];
  },
): Promise<SharedFolderRow> {
  return withTransaction(db, async (client) => {
    const userIds = [...new Set(input.grants.filter((g) => g.principalType === "user").map((g) => g.principalId))];
    const groupIds = [...new Set(input.grants.filter((g) => g.principalType === "group").map((g) => g.principalId))];
    const valid = await client.query<{ kind: string; id: string }>(
      `SELECT 'user' AS kind, id FROM users WHERE org_id=$1 AND id = ANY($2::uuid[])
       UNION ALL
       SELECT 'group' AS kind, id FROM groups WHERE org_id=$1 AND id = ANY($3::uuid[])`,
      [input.orgId, userIds, groupIds],
    );
    if (valid.rows.length !== userIds.length + groupIds.length) {
      throw badRequest("یکی از کاربران یا گروه‌های مجاز معتبر نیست", "SHARED_FOLDER_GRANT_INVALID");
    }
    const folder = (
      await client.query<SharedFolderRow>(
        `INSERT INTO shared_folders (org_id, name, owner_id, visibility, quota_bytes)
         VALUES ($1,$2,$3,$4,$5) RETURNING ${FOLDER_COLUMNS}`,
        [input.orgId, input.name, input.ownerId, input.visibility, sharedFolderQuotaBytes(config)],
      )
    ).rows[0]!;
    for (const grant of input.grants) {
      await client.query(
        `INSERT INTO shared_folder_grants (folder_id, principal_type, principal_id, role)
         VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [folder.id, grant.principalType, grant.principalId, grant.role],
      );
    }
    return folder;
  }).catch((error: unknown) => {
    if ((error as { code?: string }).code === "23505") {
      throw conflict("پوشه‌ای با این نام از قبل وجود دارد", "SHARED_FOLDER_NAME_CONFLICT");
    }
    throw error;
  });
}

export async function deleteSharedFolder(db: Db, folderId: string): Promise<void> {
  await withTransaction(db, async (client) => {
    await client.query("UPDATE shared_folders SET deleted_at=now(), updated_at=now() WHERE id=$1 AND deleted_at IS NULL", [folderId]);
    await client.query("UPDATE shared_files SET deleted_at=now(), updated_at=now() WHERE folder_id=$1 AND deleted_at IS NULL", [folderId]);
  });
}

export async function getSharedFolderView(
  db: Db,
  folder: SharedFolderRow,
  access: SharedFolderAccess,
): Promise<SharedFolderView> {
  const usage = (
    await db.query<{ used_bytes: string; file_count: string }>(
      `SELECT coalesce(sum(size_bytes),0)::text AS used_bytes,
              count(*)::text AS file_count
         FROM shared_files
        WHERE folder_id=$1 AND status='ready' AND deleted_at IS NULL`,
      [folder.id],
    )
  ).rows[0];
  return {
    folder,
    access,
    usedBytes: Number(usage?.used_bytes ?? 0),
    fileCount: Number(usage?.file_count ?? 0),
  };
}

export async function listSharedFiles(db: Db, folderId: string): Promise<SharedFileRow[]> {
  const result = await db.query<SharedFileRow>(
    `SELECT ${FILE_COLUMNS} FROM shared_files
      WHERE folder_id=$1 AND deleted_at IS NULL
      ORDER BY created_at DESC LIMIT 200`,
    [folderId],
  );
  return result.rows;
}

export async function getSharedFile(db: Db, folderId: string, fileId: string): Promise<SharedFileRow | null> {
  const result = await db.query<SharedFileRow>(
    `SELECT ${FILE_COLUMNS} FROM shared_files WHERE id=$1 AND folder_id=$2 AND deleted_at IS NULL`,
    [fileId, folderId],
  );
  return result.rows[0] ?? null;
}

export async function getSharedFileIncludingDeleted(db: Db, folderId: string, fileId: string): Promise<SharedFileRow | null> {
  const result = await db.query<SharedFileRow>(
    `SELECT ${FILE_COLUMNS} FROM shared_files WHERE id=$1 AND folder_id=$2`,
    [fileId, folderId],
  );
  return result.rows[0] ?? null;
}

async function markSharedFile(
  db: Db,
  fileId: string,
  status: SharedFileStatus,
  error: string | null,
): Promise<void> {
  await db.query("UPDATE shared_files SET status=$2, error=$3, updated_at=now() WHERE id=$1", [fileId, status, error]);
}

async function folderUsage(client: { query: Db["query"] }, folderId: string, excludeFileId?: string): Promise<number> {
  const result = await client.query<{ total: string }>(
    `SELECT coalesce(sum(size_bytes),0)::text AS total
       FROM shared_files
      WHERE folder_id=$1 AND status IN ('uploading','ready') AND deleted_at IS NULL
        AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [folderId, excludeFileId ?? null],
  );
  return Number(result.rows[0]?.total ?? 0);
}

async function orgUsage(client: { query: Db["query"] }, orgId: string, excludeFileId?: string): Promise<number> {
  const result = await client.query<{ total: string }>(
    `SELECT coalesce(sum(size_bytes),0)::text AS total
       FROM shared_files
      WHERE org_id=$1 AND status IN ('uploading','ready') AND deleted_at IS NULL
        AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [orgId, excludeFileId ?? null],
  );
  return Number(result.rows[0]?.total ?? 0);
}

export async function startSharedUpload(
  db: Db,
  config: RuntimeConfig,
  input: {
    folderId: string;
    orgId: string;
    userId: string;
    filename: string;
    sizeBytes: number;
    overwrite: boolean;
  },
): Promise<{ file: SharedFileRow; uploadedBytes: number }> {
  return withTransaction(db, async (client) => {
    const folder = (
      await client.query<{ quota_bytes: string }>(
        "SELECT quota_bytes FROM shared_folders WHERE id=$1 AND org_id=$2 AND deleted_at IS NULL FOR UPDATE",
        [input.folderId, input.orgId],
      )
    ).rows[0];
    if (!folder) throw notFound("پوشه یافت نشد");

    const resumable = (
      await client.query<SharedFileRow>(
        `SELECT ${FILE_COLUMNS} FROM shared_files
          WHERE folder_id=$1 AND uploader_id=$2 AND name=$3 AND size_bytes=$4
            AND status='uploading' AND deleted_at IS NULL
          ORDER BY created_at DESC LIMIT 1`,
        [input.folderId, input.userId, input.filename, input.sizeBytes],
      )
    ).rows[0];
    if (resumable) {
      const uploaded = await sharedTempSize(config, resumable.id);
      if (uploaded <= input.sizeBytes) return { file: resumable, uploadedBytes: uploaded };
      await client.query("UPDATE shared_files SET status='failed', error='SPOOL_INCONSISTENT', updated_at=now() WHERE id=$1", [
        resumable.id,
      ]);
      await removeSharedTemp(config, resumable.id);
    }

    const used = await folderUsage(client, input.folderId);
    if (sharedQuotaExceeded(used, input.sizeBytes, Number(folder.quota_bytes))) {
      throw new ApiError(429, "SHARED_FOLDER_QUOTA", "سهمیه‌ی این پوشه تکمیل شده است");
    }
    const orgUsed = await orgUsage(client, input.orgId);
    if (sharedQuotaExceeded(orgUsed, input.sizeBytes, sharedOrgQuotaBytes(config))) {
      throw new ApiError(429, "SHARED_ORG_QUOTA", "سهمیه‌ی فایل‌های سازمان تکمیل شده است");
    }

    const file = (
      await client.query<SharedFileRow>(
        `INSERT INTO shared_files (org_id, folder_id, uploader_id, name, size_bytes, status, detail)
         VALUES ($1,$2,$3,$4,$5,'uploading',$6) RETURNING ${FILE_COLUMNS}`,
        [input.orgId, input.folderId, input.userId, input.filename, input.sizeBytes, JSON.stringify({ overwrite: input.overwrite })],
      )
    ).rows[0]!;
    return { file, uploadedBytes: 0 };
  });
}

export async function appendSharedChunk(
  config: RuntimeConfig,
  file: SharedFileRow,
  offset: number,
  body: import("node:stream").Readable,
): Promise<{ receivedBytes: number }> {
  return appendChunkToSpool(sharedTempPath(config, file.id), offset, body, Number(file.size_bytes));
}

export async function completeSharedUpload(
  db: Db,
  config: RuntimeConfig,
  input: { file: SharedFileRow; sha256: string; actor: { id: string; label: string } },
): Promise<SharedFileRow> {
  const file = input.file;
  const current = (
    await db.query<SharedFileRow>(`SELECT ${FILE_COLUMNS} FROM shared_files WHERE id=$1`, [file.id])
  ).rows[0];
  if (current?.status === "ready") {
    if (current.sha256 === input.sha256) return current;
    throw conflict("این فایل قبلاً با محتوای دیگری ثبت شده است", "FILE_STATE_INVALID");
  }
  const temp = sharedTempPath(config, file.id);
  const hashed = await hashSpoolFile(temp);
  if (hashed.sizeBytes !== Number(file.size_bytes)) {
    throw conflict("فایل کامل دریافت نشده است؛ ارسال را از سر بگیرید", "FILE_INCOMPLETE");
  }
  // A zero-byte upload never writes a temp file; create it before scanning so
  // the scanner and the content-addressed rename both see a real file.
  if (hashed.sizeBytes === 0) {
    await writeFile(temp, Buffer.alloc(0), { mode: 0o600 }).catch(() => undefined);
  }
  if (hashed.sha256 !== input.sha256) {
    await markSharedFile(db, file.id, "failed", "FILE_HASH_MISMATCH");
    await removeSharedTemp(config, file.id);
    await recordAudit(db, {
      orgId: file.org_id,
      category: "file",
      severity: "warning",
      actorType: "user",
      actorId: input.actor.id,
      actorLabel: input.actor.label,
      action: "shared_file.rejected",
      objectType: "shared_file",
      objectId: file.id,
      detail: { folderId: file.folder_id, filename: file.name, code: "FILE_HASH_MISMATCH" },
    });
    throw new ApiError(400, "FILE_HASH_MISMATCH", "چک‌سام فایل با محتوای دریافت‌شده مطابقت ندارد");
  }
  const scan = await scanFile(temp, {
    command: config.fileTransferScanCommand,
    args: config.fileTransferScanArgs,
    timeoutMs: config.fileTransferScanTimeoutMs,
  });
  if (!scan.ok) {
    await markSharedFile(db, file.id, "rejected", scan.code);
    await removeSharedTemp(config, file.id);
    await recordAudit(db, {
      orgId: file.org_id,
      category: "file",
      severity: "warning",
      actorType: "user",
      actorId: input.actor.id,
      actorLabel: input.actor.label,
      action: "shared_file.rejected",
      objectType: "shared_file",
      objectId: file.id,
      detail: { folderId: file.folder_id, filename: file.name, code: scan.code },
    });
    throw new ApiError(422, scan.code, "اسکن امنیتی فایل را رد کرد");
  }

  const sizeBytes = Number(file.size_bytes);
  try {
    return await withTransaction(db, async (client) => {
      const folder = (
        await client.query<{ quota_bytes: string }>(
          "SELECT quota_bytes FROM shared_folders WHERE id=$1 AND org_id=$2 AND deleted_at IS NULL FOR UPDATE",
          [file.folder_id, file.org_id],
        )
      ).rows[0];
      if (!folder) throw notFound("پوشه یافت نشد");
      const used = await folderUsage(client, file.folder_id, file.id);
      if (sharedQuotaExceeded(used, sizeBytes, Number(folder.quota_bytes))) {
        throw new ApiError(429, "SHARED_FOLDER_QUOTA", "سهمیه‌ی این پوشه تکمیل شده است");
      }
      const orgUsed = await orgUsage(client, file.org_id, file.id);
      if (sharedQuotaExceeded(orgUsed, sizeBytes, sharedOrgQuotaBytes(config))) {
        throw new ApiError(429, "SHARED_ORG_QUOTA", "سهمیه‌ی فایل‌های سازمان تکمیل شده است");
      }

      const overwrite = file.detail?.overwrite === true;
      const collision = (
        await client.query<{ id: string }>(
          `SELECT id FROM shared_files
            WHERE folder_id=$1 AND lower(name)=lower($2) AND id<>$3
              AND status='ready' AND deleted_at IS NULL LIMIT 1`,
          [file.folder_id, file.name, file.id],
        )
      ).rows[0];
      if (collision) {
        if (!overwrite) {
          throw conflict("فایلی با این نام در پوشه وجود دارد", "FILE_NAME_CONFLICT");
        }
        await client.query(
          "UPDATE shared_files SET deleted_at=now(), updated_at=now() WHERE folder_id=$1 AND lower(name)=lower($2) AND status='ready' AND deleted_at IS NULL",
          [file.folder_id, file.name],
        );
      }

      const blob = sharedBlobPath(config, hashed.sha256);
      await mkdir(dirname(blob), { recursive: true, mode: 0o700 });
      const existing = await stat(blob).catch(() => null);
      if (existing?.isFile()) {
        // Content-addressed dedupe: the bytes already exist for another row.
        await removeSharedTemp(config, file.id);
      } else {
        await rename(temp, blob);
      }
      const ready = (
        await client.query<SharedFileRow>(
          `UPDATE shared_files
              SET status='ready', sha256=$2, error=NULL, updated_at=now()
            WHERE id=$1 AND status='uploading'
            RETURNING ${FILE_COLUMNS}`,
          [file.id, hashed.sha256],
        )
      ).rows[0];
      if (ready) return ready;
      // A concurrent retry may already have committed the same upload; return
      // that row instead of turning a successful file into a rejected one.
      const current = (
        await client.query<SharedFileRow>(`SELECT ${FILE_COLUMNS} FROM shared_files WHERE id=$1`, [file.id])
      ).rows[0];
      if (current?.status === "ready") return current;
      throw conflict("وضعیت فایل معتبر نیست", "FILE_STATE_INVALID");
    });
  } catch (error) {
    if (
      error instanceof ApiError &&
      ["FILE_NAME_CONFLICT", "SHARED_FOLDER_QUOTA", "SHARED_ORG_QUOTA", "FILE_STATE_INVALID"].includes(error.code)
    ) {
      await markSharedFile(db, file.id, "rejected", error.code);
      await removeSharedTemp(config, file.id);
      await recordAudit(db, {
        orgId: file.org_id,
        category: "file",
        severity: "warning",
        actorType: "user",
        actorId: input.actor.id,
        actorLabel: input.actor.label,
        action: "shared_file.rejected",
        objectType: "shared_file",
        objectId: file.id,
        detail: { folderId: file.folder_id, filename: file.name, code: error.code },
      });
    }
    throw error;
  }
}

export async function renameSharedFile(
  db: Db,
  file: SharedFileRow,
  name: string,
): Promise<SharedFileRow | null> {
  try {
    const result = await db.query<SharedFileRow>(
      `UPDATE shared_files SET name=$3, updated_at=now()
        WHERE id=$1 AND folder_id=$2 AND status='ready' AND deleted_at IS NULL
        RETURNING ${FILE_COLUMNS}`,
      [file.id, file.folder_id, name],
    );
    return result.rows[0] ?? null;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw conflict("فایلی با این نام در پوشه وجود دارد", "FILE_NAME_CONFLICT");
    }
    throw error;
  }
}

export async function softDeleteSharedFile(db: Db, fileId: string): Promise<SharedFileRow | null> {
  const result = await db.query<SharedFileRow>(
    `UPDATE shared_files SET deleted_at=now(), updated_at=now()
      WHERE id=$1 AND deleted_at IS NULL AND status IN ('uploading','ready','rejected','failed')
      RETURNING ${FILE_COLUMNS}`,
    [fileId],
  );
  return result.rows[0] ?? null;
}

/**
 * Removes stale upload temp files and expired trash. A blob is deleted only
 * when no live row and no still-retained trashed row references the same
 * content hash, so deduped files never lose their bytes.
 */
export async function sweepSharedFolders(db: Db, config: RuntimeConfig): Promise<{ expiredUploads: number; blobs: number }> {
  const stale = await db.query<{ id: string }>(
    `UPDATE shared_files SET status='failed', error='UPLOAD_EXPIRED', updated_at=now()
      WHERE status='uploading' AND updated_at < now() - interval '24 hours'
      RETURNING id`,
  );
  for (const row of stale.rows) await removeSharedTemp(config, row.id);

  const cutoff = new Date(Date.now() - config.sharedTrashRetentionDays * 24 * 60 * 60 * 1000);
  const candidates = await db.query<{ sha256: string }>(
    `SELECT DISTINCT sha256 FROM shared_files
      WHERE deleted_at IS NOT NULL AND deleted_at < $1 AND sha256 IS NOT NULL`,
    [cutoff],
  );
  let blobs = 0;
  for (const candidate of candidates.rows) {
    const referenced = await db.query<{ id: string }>(
      `SELECT id FROM shared_files
        WHERE sha256=$1 AND (deleted_at IS NULL OR deleted_at >= $2)
        LIMIT 1`,
      [candidate.sha256, cutoff],
    );
    if (referenced.rows[0]) continue;
    await rm(sharedBlobPath(config, candidate.sha256), { force: true }).catch(() => undefined);
    await db.query("DELETE FROM shared_files WHERE sha256=$1 AND deleted_at < $2", [candidate.sha256, cutoff]);
    blobs += 1;
  }
  await db.query("DELETE FROM shared_files WHERE deleted_at < $1 AND sha256 IS NULL", [cutoff]);
  return { expiredUploads: stale.rows.length, blobs };
}

export function startSharedFolderSweeper(db: Db, config: RuntimeConfig): NodeJS.Timeout {
  const tick = async () => {
    await sweepSharedFolders(db, config).catch(() => undefined);
  };
  void tick();
  const timer = setInterval(() => void tick(), 6 * 60 * 60 * 1000);
  timer.unref();
  return timer;
}
