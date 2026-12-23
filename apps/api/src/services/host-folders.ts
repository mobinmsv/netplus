import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { join, basename } from "node:path";
import {
  HOST_FOLDER_MAX_ENTRIES,
  HOST_FOLDER_READ_MAX_BYTES,
  isPathInsideRoot,
  normalizeHostFolderPathForComparison,
  validateHostFolderRelativePath,
  validateHostFolderRootPath,
  type HostFolderAccess,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import { ApiError, badRequest, forbidden, notFound } from "../lib/errors.js";

export interface HostFolderGrantRow {
  id: string;
  org_id: string;
  user_id: string;
  label: string;
  root_path: string;
  access: HostFolderAccess;
  created_by: string | null;
  created_at: Date;
  revoked_at: Date | null;
}

export interface AdminHostFolderGrantRow extends HostFolderGrantRow {
  user_username: string;
  user_display_name: string;
}

export interface HostFolderEntry {
  name: string;
  type: "file" | "directory";
  size: number | null;
  modifiedAt: string;
}

export interface HostFolderTarget {
  root: string;
  absolutePath: string;
  relativePath: string;
}

const GRANT_COLUMNS =
  "id, org_id, user_id, label, root_path, access, created_by, created_at, revoked_at";
const ADMIN_GRANT_COLUMNS =
  "g.id, g.org_id, g.user_id, g.label, g.root_path, g.access, g.created_by, g.created_at, g.revoked_at";

function unavailable(): ApiError {
  return new ApiError(409, "HOST_FOLDER_UNAVAILABLE", "پوشه‌ی میزبان دیگر در دسترس نیست");
}

/**
 * Resolves the stored root again on every access. If the directory was moved,
 * deleted or replaced by a junction pointing elsewhere, the grant fails closed
 * instead of exposing whatever now sits at that path.
 */
async function currentGrantRoot(grant: HostFolderGrantRow): Promise<string> {
  const resolved = await realpath(grant.root_path).catch(() => null);
  if (!resolved) throw unavailable();
  if (normalizeHostFolderPathForComparison(resolved) !== normalizeHostFolderPathForComparison(grant.root_path)) {
    throw unavailable();
  }
  const info = await stat(resolved).catch(() => null);
  if (!info?.isDirectory()) throw unavailable();
  return resolved;
}

/** Validates and canonicalizes an admin-supplied Windows directory path. */
export async function canonicalizeHostFolderRoot(input: string): Promise<string> {
  const validated = validateHostFolderRootPath(input);
  if (!validated.ok) {
    throw new ApiError(
      400,
      validated.code,
      validated.code === "HOST_ROOT_NOT_ABSOLUTE"
        ? "مسیر باید یک مسیر مطلق ویندوز مانند C:\\Folder باشد"
        : "مسیر پوشه معتبر نیست",
    );
  }
  const resolved = await realpath(validated.path).catch(() => null);
  if (!resolved) throw badRequest("پوشه‌ی میزبان وجود ندارد", { code: "HOST_ROOT_MISSING" });
  const info = await stat(resolved).catch(() => null);
  if (!info?.isDirectory()) throw badRequest("مسیر انتخاب‌شده پوشه نیست", { code: "HOST_ROOT_NOT_DIRECTORY" });
  return resolved;
}

export async function createHostFolderGrant(
  db: Db,
  input: {
    orgId: string;
    userId: string;
    label: string;
    rootPath: string;
    access: HostFolderAccess;
    createdBy: string;
  },
): Promise<AdminHostFolderGrantRow> {
  const user = await db.query<{ username: string; display_name: string }>(
    "SELECT username, display_name FROM users WHERE id = $1 AND org_id = $2",
    [input.userId, input.orgId],
  );
  if (!user.rows[0]) throw notFound("کاربر یافت نشد");
  const rootPath = await canonicalizeHostFolderRoot(input.rootPath);
  const result = await db.query<HostFolderGrantRow>(
    `INSERT INTO host_folder_grants (org_id, user_id, label, root_path, access, created_by)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${GRANT_COLUMNS}`,
    [input.orgId, input.userId, input.label, rootPath, input.access, input.createdBy],
  );
  return {
    ...result.rows[0]!,
    user_username: user.rows[0].username,
    user_display_name: user.rows[0].display_name,
  };
}

export async function listAdminHostFolderGrants(db: Db, orgId: string): Promise<AdminHostFolderGrantRow[]> {
  const result = await db.query<AdminHostFolderGrantRow>(
    `SELECT ${ADMIN_GRANT_COLUMNS},
            u.username AS user_username, u.display_name AS user_display_name
       FROM host_folder_grants g
       JOIN users u ON u.id = g.user_id
      WHERE g.org_id = $1 AND g.revoked_at IS NULL
      ORDER BY g.created_at DESC`,
    [orgId],
  );
  return result.rows;
}

export async function revokeHostFolderGrant(db: Db, orgId: string, grantId: string): Promise<HostFolderGrantRow> {
  const result = await db.query<HostFolderGrantRow>(
    `UPDATE host_folder_grants SET revoked_at = now()
      WHERE id = $1 AND org_id = $2 AND revoked_at IS NULL
      RETURNING ${GRANT_COLUMNS}`,
    [grantId, orgId],
  );
  if (!result.rows[0]) throw notFound("دسترسی پوشه یافت نشد");
  return result.rows[0];
}

export async function listUserHostFolderGrants(
  db: Db,
  orgId: string,
  userId: string,
): Promise<HostFolderGrantRow[]> {
  const result = await db.query<HostFolderGrantRow>(
    `SELECT ${GRANT_COLUMNS} FROM host_folder_grants
      WHERE org_id = $1 AND user_id = $2 AND revoked_at IS NULL
      ORDER BY created_at DESC`,
    [orgId, userId],
  );
  return result.rows;
}

/** Cross-user and cross-org probes are indistinguishable from a missing grant. */
export async function requireUserHostFolderGrant(
  db: Db,
  orgId: string,
  userId: string,
  grantId: string,
): Promise<HostFolderGrantRow> {
  const result = await db.query<HostFolderGrantRow>(
    `SELECT ${GRANT_COLUMNS} FROM host_folder_grants
      WHERE id = $1 AND org_id = $2 AND user_id = $3 AND revoked_at IS NULL`,
    [grantId, orgId, userId],
  );
  if (!result.rows[0]) throw notFound("دسترسی پوشه یافت نشد");
  return result.rows[0];
}

/**
 * Joins a client-supplied relative path onto the stored root, then resolves it
 * with `realpath` and refuses anything that lands outside the root. A final
 * component that is a symlink/junction is refused even when it points inward.
 */
export async function resolveHostFolderTarget(
  grant: HostFolderGrantRow,
  rawRelativePath: unknown,
): Promise<HostFolderTarget> {
  const relative = validateHostFolderRelativePath(rawRelativePath);
  if (!relative.ok) {
    throw new ApiError(
      400,
      relative.code,
      relative.code === "HOST_PATH_ESCAPE" ? "مسیر خارج از پوشه‌ی مجاز است" : "مسیر معتبر نیست",
    );
  }
  const root = await currentGrantRoot(grant);
  const candidate = join(root, ...relative.segments);
  const resolved = await realpath(candidate).catch(() => null);
  if (!resolved) throw notFound("مسیر یافت نشد");
  if (!isPathInsideRoot(root, resolved)) {
    throw forbidden("مسیر خارج از پوشه‌ی مجاز است", "HOST_PATH_ESCAPE");
  }
  const info = await lstat(candidate).catch(() => null);
  if (!info) throw notFound("مسیر یافت نشد");
  if (info.isSymbolicLink()) throw forbidden("دنبال‌کردن پیوند در این پوشه مجاز نیست", "HOST_PATH_ESCAPE");
  return { root, absolutePath: resolved, relativePath: relative.path };
}

export async function listHostFolderEntries(
  grant: HostFolderGrantRow,
  rawRelativePath: unknown,
): Promise<{ path: string; entries: HostFolderEntry[]; truncated: boolean }> {
  const target = await resolveHostFolderTarget(grant, rawRelativePath);
  const info = await lstat(target.absolutePath);
  if (!info.isDirectory()) throw badRequest("مسیر انتخاب‌شده پوشه نیست", { code: "HOST_FOLDER_NOT_DIRECTORY" });

  const dirents = await readdir(target.absolutePath, { withFileTypes: true });
  const entries: HostFolderEntry[] = [];
  let truncated = false;
  let scanned = 0;
  for (const dirent of dirents) {
    if (entries.length >= HOST_FOLDER_MAX_ENTRIES) {
      truncated = true;
      break;
    }
    // Bound work on pathological directories; the flag tells the client so.
    if (++scanned > HOST_FOLDER_MAX_ENTRIES * 4) {
      truncated = true;
      break;
    }
    // Links are neither listed nor followed: a junction inside the root can
    // still be a path to a volume the grant never intended to expose.
    if (dirent.isSymbolicLink()) continue;
    const full = join(target.absolutePath, dirent.name);
    const entryInfo = await lstat(full).catch(() => null);
    if (!entryInfo || entryInfo.isSymbolicLink()) continue;
    if (entryInfo.isDirectory()) {
      entries.push({ name: dirent.name, type: "directory", size: null, modifiedAt: entryInfo.mtime.toISOString() });
    } else if (entryInfo.isFile()) {
      entries.push({ name: dirent.name, type: "file", size: entryInfo.size, modifiedAt: entryInfo.mtime.toISOString() });
    }
  }
  entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "directory" ? -1 : 1));
  return { path: target.relativePath, entries, truncated };
}

export async function readHostFolderFile(
  grant: HostFolderGrantRow,
  rawRelativePath: unknown,
): Promise<{
  name: string;
  path: string;
  size: number;
  modifiedAt: Date;
  stream: import("node:fs").ReadStream;
}> {
  const target = await resolveHostFolderTarget(grant, rawRelativePath);
  const info = await lstat(target.absolutePath);
  if (!info.isFile()) throw badRequest("مسیر انتخاب‌شده فایل نیست", { code: "HOST_FOLDER_NOT_FILE" });
  if (info.size > HOST_FOLDER_READ_MAX_BYTES) {
    throw new ApiError(413, "HOST_FOLDER_FILE_TOO_LARGE", "حجم فایل بیش از سقف ۱۰ مگابایت است");
  }
  const handle = await open(target.absolutePath, "r");
  try {
    // Re-resolve after opening: a path swapped for an escaping link between
    // the check and the open must not be served.
    const current = await realpath(target.absolutePath).catch(() => null);
    if (!current || !isPathInsideRoot(target.root, current)) {
      throw forbidden("مسیر خارج از پوشه‌ی مجاز است", "HOST_PATH_ESCAPE");
    }
    const opened = await handle.stat();
    if (!opened.isFile()) throw badRequest("مسیر انتخاب‌شده فایل نیست", { code: "HOST_FOLDER_NOT_FILE" });
    if (opened.size > HOST_FOLDER_READ_MAX_BYTES) {
      throw new ApiError(413, "HOST_FOLDER_FILE_TOO_LARGE", "حجم فایل بیش از سقف ۱۰ مگابایت است");
    }
    const stream = handle.createReadStream({ start: 0, end: Math.max(0, opened.size - 1) });
    return {
      name: basename(target.absolutePath),
      path: target.relativePath,
      size: opened.size,
      modifiedAt: opened.mtime,
      stream,
    };
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

export function hostFolderGrantToPortalJson(row: HostFolderGrantRow) {
  return {
    id: row.id,
    label: row.label,
    access: row.access,
    createdAt: row.created_at,
  };
}

export function hostFolderGrantToAdminJson(row: AdminHostFolderGrantRow) {
  return {
    id: row.id,
    userId: row.user_id,
    userUsername: row.user_username,
    userDisplayName: row.user_display_name,
    label: row.label,
    rootPath: row.root_path,
    access: row.access,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}
