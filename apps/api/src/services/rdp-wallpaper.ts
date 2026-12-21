/**
 * Authorized RAIL wallpaper proxy.
 *
 * The launch record binds the request to a specific portal user/auth session
 * and host account. The browser never supplies a path: the elevated host agent
 * reads the linked Windows profile's TranscodedWallpaper (or the host default
 * wallpaper) with size/type limits. Images are cached in memory per host/SID
 * with a short TTL and returned with private cache headers + ETag.
 */
import { createHash } from "node:crypto";
import type { Db } from "../db/index.js";
import type { AgentHub } from "./agent-hub.js";

const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_WALLPAPER_BYTES = 8 * 1024 * 1024;
const MAX_BASE64_LENGTH = Math.ceil((MAX_WALLPAPER_BYTES * 4) / 3) + 16;
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX_ENTRIES = 32;
const SHA256_PATTERN = /^[A-Fa-f0-9]{64}$/;

export interface WallpaperImage {
  readonly mimeType: string;
  readonly data: Buffer;
  readonly sha256: string;
  readonly etag: string;
}

interface CacheEntry {
  readonly image: WallpaperImage;
  readonly cachedAt: number;
}

const cache = new Map<string, CacheEntry>();

export function clearWallpaperCache(): void {
  cache.clear();
}

interface LaunchWallpaperRow {
  id: string;
  mode: string;
  host_id: string;
  windows_username: string;
  windows_sid: string | null;
  session_status: string;
}

async function loadLaunch(
  db: Db,
  input: { orgId: string; userId: string; authSessionId: string; launchId: string },
): Promise<LaunchWallpaperRow | null> {
  const result = await db.query<LaunchWallpaperRow>(
    `SELECT l.id, l.mode, l.host_id, l.windows_username, s.windows_sid, s.status AS session_status
       FROM rdp_launches l
       JOIN sessions s ON s.id = l.session_id
      WHERE l.id=$1 AND l.org_id=$2 AND l.user_id=$3 AND l.auth_session_id=$4`,
    [input.launchId, input.orgId, input.userId, input.authSessionId],
  );
  return result.rows[0] ?? null;
}

export async function loadLaunchWallpaper(
  db: Db,
  hub: AgentHub,
  input: { orgId: string; userId: string; authSessionId: string; launchId: string },
): Promise<WallpaperImage | null> {
  const launch = await loadLaunch(db, input);
  if (!launch || launch.mode !== "remoteapp") return null;
  if (!["launching", "running", "disconnected"].includes(launch.session_status)) return null;
  let sid = launch.windows_sid?.trim() ?? "";
  let username = launch.windows_username;
  if (!sid) {
    const account = (
      await db.query<{ sid: string; windows_username: string }>(
        "SELECT sid, windows_username FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2 LIMIT 1",
        [input.userId, launch.host_id],
      )
    ).rows[0];
    if (!account) return null;
    sid = account.sid;
    username = account.windows_username;
  }
  const now = Date.now();
  const cacheKey = `${launch.host_id}:${sid}`;
  const cached = cache.get(cacheKey);
  if (cached && now - cached.cachedAt < CACHE_TTL_MS) {
    cache.delete(cacheKey);
    cache.set(cacheKey, cached);
    return cached.image;
  }
  let result: Awaited<ReturnType<AgentHub["requestHostWallpaper"]>>;
  try {
    result = await hub.requestHostWallpaper(launch.host_id, { sid, username });
  } catch {
    return null;
  }
  if (!result.result.ok) return null;
  const { mimeType, dataBase64, sha256 } = result.result;
  if (!mimeType || !ALLOWED_MIME_TYPES.has(mimeType)) return null;
  if (typeof dataBase64 !== "string" || dataBase64.length === 0 || dataBase64.length > MAX_BASE64_LENGTH) {
    return null;
  }
  const data = Buffer.from(dataBase64, "base64");
  if (data.length <= 0 || data.length > MAX_WALLPAPER_BYTES) return null;
  const actualSha = createHash("sha256").update(data).digest("hex");
  if (typeof sha256 === "string" && sha256.length > 0) {
    if (!SHA256_PATTERN.test(sha256) || sha256.toLowerCase() !== actualSha) return null;
  }
  const image: WallpaperImage = {
    mimeType,
    data,
    sha256: actualSha,
    etag: `"${actualSha}"`,
  };
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(cacheKey, { image, cachedAt: now });
  return image;
}
