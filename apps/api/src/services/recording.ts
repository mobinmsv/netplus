import { createReadStream } from "node:fs";
import { appendFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import type { RuntimeConfig } from "../config.js";
import { ApiError } from "../lib/errors.js";
import { patchWebmDuration } from "../lib/webm-duration.js";

export type RecordingConfig = Pick<RuntimeConfig, "recordingDir" | "recordingMaxMb" | "recordingFps">;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FRAME_RE = /^frame-(\d{6,})-(\d+)\.(jpg|webp)$/;
const VIDEO_CHUNK_RE = /^chunk-(\d{6,})\.webm$/;
const MAX_VIDEO_CHUNK_BYTES = 16 * 1024 * 1024;
const lastWrite = new Map<string, number>();
let lastPrune = 0;
let pruneRunning = false;

function root(config: RecordingConfig): string {
  return resolve(config.recordingDir);
}

function sessionDir(config: RecordingConfig, sessionId: string): string {
  if (!UUID_RE.test(sessionId)) throw new Error("invalid session id");
  return join(root(config), sessionId);
}

export interface RecordingFrame {
  seq: number;
  at: string;
  bytes: number;
  url: string;
}

/**
 * Authorized frame recording. Only sessions whose effective policy has
 * `sessionRecording=true` are ever written. Frames are throttled to a small
 * evidence rate instead of every display frame; this keeps disk usage bounded
 * without pretending to be a full-motion recorder.
 */
export async function recordFrame(
  config: RecordingConfig,
  header: { sessionId: string; seq: number; format: "jpeg" | "webp" | "h264"; capturedAt: number },
  bytes: Uint8Array,
): Promise<void> {
  if (!UUID_RE.test(header.sessionId)) return;
  // Recording stores browser-viewable stills. H.264 is an inter-frame stream
  // and cannot be written as a .jpg; the browser keeps JPEG when recording is
  // enabled, and this guard keeps a crafted client from corrupting the archive.
  if (header.format !== "jpeg" && header.format !== "webp") return;
  const now = Date.now();
  const minGap = Math.max(100, Math.floor(1000 / Math.max(1, config.recordingFps)));
  if (now - (lastWrite.get(header.sessionId) ?? 0) < minGap) return;
  lastWrite.set(header.sessionId, now);

  const dir = sessionDir(config, header.sessionId);
  await mkdir(dir, { recursive: true });
  const ext = header.format === "webp" ? "webp" : "jpg";
  const name = `frame-${String(header.seq).padStart(6, "0")}-${now}.${ext}`;
  await writeFile(join(dir, name), bytes);
  await appendFile(
    join(dir, "frames.jsonl"),
    `${JSON.stringify({ seq: header.seq, capturedAt: header.capturedAt, storedAt: new Date(now).toISOString(), bytes: bytes.byteLength, format: ext })}\n`,
    "utf8",
  );
  void pruneIfNeeded(config).catch(() => undefined);
}

async function pruneIfNeeded(config: RecordingConfig): Promise<void> {
  if (pruneRunning || Date.now() - lastPrune < 60_000) return;
  pruneRunning = true;
  lastPrune = Date.now();
  try {
    const base = root(config);
    const entries = await readdir(base, { withFileTypes: true }).catch(() => []);
    const dirs = entries.filter((entry) => entry.isDirectory() && UUID_RE.test(entry.name));
    const sizes: { name: string; bytes: number; mtimeMs: number }[] = [];
    for (const dir of dirs) {
      const files = await readdir(join(base, dir.name)).catch(() => []);
      let total = 0;
      let newest = 0;
      for (const file of files) {
        const info = await stat(join(base, dir.name, file)).catch(() => null);
        if (!info) continue;
        total += info.size;
        newest = Math.max(newest, info.mtimeMs);
      }
      sizes.push({ name: dir.name, bytes: total, mtimeMs: newest });
    }
    const maxBytes = Math.max(64, config.recordingMaxMb) * 1024 * 1024;
    let total = sizes.reduce((sum, item) => sum + item.bytes, 0);
    sizes.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const item of sizes) {
      if (total <= maxBytes) break;
      await rm(join(base, item.name), { recursive: true, force: true });
      total -= item.bytes;
    }
  } finally {
    pruneRunning = false;
  }
}

export async function listRecordings(config: RecordingConfig, sessionId: string): Promise<RecordingFrame[]> {
  const dir = sessionDir(config, sessionId);
  const files = await readdir(dir).catch(() => []);
  const frames: RecordingFrame[] = [];
  for (const file of files) {
    const match = FRAME_RE.exec(file);
    if (!match) continue;
    const info = await stat(join(dir, file)).catch(() => null);
    if (!info) continue;
    frames.push({
      seq: Number(match[1]),
      at: new Date(info.mtimeMs).toISOString(),
      bytes: info.size,
      url: `/api/v1/admin/sessions/${sessionId}/recordings/${Number(match[1])}`,
    });
  }
  frames.sort((a, b) => a.seq - b.seq);
  return frames;
}

export async function openRecordingFrame(
  config: RecordingConfig,
  sessionId: string,
  seq: number,
): Promise<{ stream: ReturnType<typeof createReadStream>; contentType: string } | null> {
  const dir = sessionDir(config, sessionId);
  const files = await readdir(dir).catch(() => []);
  const file = files.find((name) => {
    const match = FRAME_RE.exec(name);
    return match ? Number(match[1]) === seq : false;
  });
  if (!file) return null;
  return {
    stream: createReadStream(join(dir, file)),
    contentType: file.endsWith(".webp") ? "image/webp" : "image/jpeg",
  };
}

// ---------------------------------------------------------------------------
// Video recording (RDP browser capture). Chunks are MediaRecorder WebM pieces
// uploaded in sequence; playback concatenates them in order and supports HTTP
// Range so the admin page can use a native <video> player.
// ---------------------------------------------------------------------------

interface VideoChunk {
  name: string;
  path: string;
  seq: number;
  size: number;
}

async function listVideoChunks(config: RecordingConfig, sessionId: string): Promise<VideoChunk[]> {
  const dir = sessionDir(config, sessionId);
  const files = await readdir(dir).catch(() => []);
  const chunks: VideoChunk[] = [];
  for (const file of files) {
    const match = VIDEO_CHUNK_RE.exec(file);
    if (!match) continue;
    const info = await stat(join(dir, file)).catch(() => null);
    if (!info?.isFile()) continue;
    chunks.push({ name: file, path: join(dir, file), seq: Number(match[1]), size: info.size });
  }
  chunks.sort((a, b) => a.seq - b.seq);
  return chunks;
}

export interface RecordingVideoInfo {
  readonly chunks: number;
  readonly bytes: number;
  readonly contentType: "video/webm";
  readonly url: string;
  readonly finalized?: boolean;
  readonly durationMs?: number;
}

const SEALED_VIDEO_NAME = "recording.webm";
const SEALED_META_NAME = "recording.json";

interface SealedVideoMeta {
  durationMs: number;
  bytes: number;
  createdAt: string;
}

async function readSealedMeta(config: RecordingConfig, sessionId: string): Promise<SealedVideoMeta | null> {
  try {
    const raw = await readFile(join(sessionDir(config, sessionId), SEALED_META_NAME), "utf8");
    const parsed = JSON.parse(raw) as Partial<SealedVideoMeta>;
    if (typeof parsed.durationMs !== "number" || typeof parsed.bytes !== "number") return null;
    return { durationMs: parsed.durationMs, bytes: parsed.bytes, createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : "" };
  } catch {
    return null;
  }
}

async function sealedVideoStat(config: RecordingConfig, sessionId: string): Promise<{ bytes: number; durationMs?: number } | null> {
  const dir = sessionDir(config, sessionId);
  const info = await stat(join(dir, SEALED_VIDEO_NAME)).catch(() => null);
  if (!info?.isFile() || info.size <= 0) return null;
  const meta = await readSealedMeta(config, sessionId);
  return {
    bytes: info.size,
    ...(meta && meta.durationMs > 0 ? { durationMs: meta.durationMs } : {}),
  };
}

export async function listRecordingVideo(config: RecordingConfig, sessionId: string): Promise<RecordingVideoInfo | null> {
  const sealed = await sealedVideoStat(config, sessionId);
  const chunks = await listVideoChunks(config, sessionId);
  if (sealed) {
    return {
      chunks: chunks.length,
      bytes: sealed.bytes,
      contentType: "video/webm",
      url: `/api/v1/admin/sessions/${sessionId}/recording.webm`,
      finalized: true,
      ...(sealed.durationMs !== undefined ? { durationMs: sealed.durationMs } : {}),
    };
  }
  if (chunks.length === 0) return null;
  return {
    chunks: chunks.length,
    bytes: chunks.reduce((sum, chunk) => sum + chunk.size, 0),
    contentType: "video/webm",
    url: `/api/v1/admin/sessions/${sessionId}/recording.webm`,
    finalized: false,
  };
}

export async function finalizeRecordingVideo(
  config: RecordingConfig,
  sessionId: string,
  durationMs: number,
): Promise<RecordingVideoInfo & { finalized: true; durationMs: number }> {
  if (!UUID_RE.test(sessionId)) throw new ApiError(400, "INVALID_SESSION", "شناسه نشست معتبر نیست");
  if (!Number.isFinite(durationMs) || durationMs < 100 || durationMs > 7 * 24 * 60 * 60 * 1000) {
    throw new ApiError(400, "RECORDING_DURATION_INVALID", "مدت‌زمان ضبط معتبر نیست");
  }
  const chunks = await listVideoChunks(config, sessionId);
  if (chunks.length === 0) throw new ApiError(400, "RECORDING_EMPTY", "قطعه‌ی ضبطی برای نهایی‌سازی وجود ندارد");
  const total = chunks.reduce((sum, chunk) => sum + chunk.size, 0);
  const limit = Math.max(64, config.recordingMaxMb) * 1024 * 1024;
  if (total > limit) throw new ApiError(413, "RECORDING_LIMIT_EXCEEDED", "حجم ضبط این نشست از سقف مجاز بیشتر شد");
  const buffers: Buffer[] = [];
  for (const chunk of chunks) buffers.push(await readFile(chunk.path));
  const combined = Buffer.concat(buffers);
  let sealed: Buffer;
  try {
    sealed = Buffer.from(patchWebmDuration(new Uint8Array(combined), Math.round(durationMs)));
  } catch (error) {
    const code = error instanceof Error ? error.message : "WEBM_INVALID";
    throw new ApiError(422, "RECORDING_UNSUPPORTED", `نهایی‌سازی ویدئوی ضبط ممکن نشد (${code})`);
  }
  const dir = sessionDir(config, sessionId);
  const sealedPath = join(dir, SEALED_VIDEO_NAME);
  const tmpPath = `${sealedPath}.tmp`;
  await writeFile(tmpPath, sealed);
  await rename(tmpPath, sealedPath);
  const meta: SealedVideoMeta = {
    durationMs: Math.round(durationMs),
    bytes: sealed.byteLength,
    createdAt: new Date().toISOString(),
  };
  await writeFile(join(dir, SEALED_META_NAME), JSON.stringify(meta), "utf8");
  return {
    chunks: chunks.length,
    bytes: sealed.byteLength,
    contentType: "video/webm",
    url: `/api/v1/admin/sessions/${sessionId}/recording.webm`,
    finalized: true,
    durationMs: meta.durationMs,
  };
}

export async function appendRecordingVideoChunk(
  config: RecordingConfig,
  sessionId: string,
  seq: number,
  stream: NodeJS.ReadableStream,
  maxChunkBytes = MAX_VIDEO_CHUNK_BYTES,
): Promise<{ chunks: number; bytes: number; receivedBytes: number }> {
  if (!UUID_RE.test(sessionId)) throw new ApiError(400, "INVALID_SESSION", "شناسه نشست معتبر نیست");
  if (!Number.isInteger(seq) || seq < 0 || seq > 1_000_000) {
    throw new ApiError(400, "RECORDING_SEQ_INVALID", "شماره قطعه ضبط معتبر نیست");
  }
  const buffers: Buffer[] = [];
  let received = 0;
  for await (const piece of stream) {
    const buffer = Buffer.isBuffer(piece)
      ? piece
      : typeof piece === "string"
        ? Buffer.from(piece)
        : Buffer.from(piece as unknown as Uint8Array);
    received += buffer.byteLength;
    if (received > maxChunkBytes) {
      throw new ApiError(413, "RECORDING_CHUNK_TOO_LARGE", "قطعه ویدئوی ضبط بیش از حد مجاز است");
    }
    buffers.push(buffer);
  }
  const bytes = Buffer.concat(buffers);
  const dir = sessionDir(config, sessionId);
  await mkdir(dir, { recursive: true });
  const existing = await listVideoChunks(config, sessionId);
  const current = existing.reduce((sum, chunk) => sum + chunk.size, 0);
  const finalName = `chunk-${String(seq).padStart(6, "0")}.webm`;
  const already = existing.find((chunk) => chunk.seq === seq);
  const nextTotal = current - (already?.size ?? 0) + bytes.byteLength;
  const limit = Math.max(64, config.recordingMaxMb) * 1024 * 1024;
  if (nextTotal > limit) {
    throw new ApiError(413, "RECORDING_LIMIT_EXCEEDED", "حجم ضبط این نشست از سقف مجاز بیشتر شد");
  }
  if (bytes.byteLength > 0) {
    const finalPath = join(dir, finalName);
    const tmpPath = join(dir, `${finalName}.tmp`);
    await writeFile(tmpPath, bytes);
    await rename(tmpPath, finalPath);
    // A new chunk invalidates any previous sealed video so it can be finalized again.
    await rm(join(dir, SEALED_VIDEO_NAME), { force: true }).catch(() => undefined);
    await rm(join(dir, SEALED_META_NAME), { force: true }).catch(() => undefined);
  }
  const updated = await listVideoChunks(config, sessionId);
  return {
    chunks: updated.length,
    bytes: updated.reduce((sum, chunk) => sum + chunk.size, 0),
    receivedBytes: bytes.byteLength,
  };
}

function parseVideoRange(header: string | undefined, total: number): { start: number; end: number } | "invalid" | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return "invalid";
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return "invalid";
  let start: number;
  let end: number;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isInteger(suffix) || suffix <= 0) return "invalid";
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(rawStart);
    if (!Number.isInteger(start) || start < 0 || start >= total) return "invalid";
    end = rawEnd ? Number(rawEnd) : total - 1;
    if (!Number.isInteger(end) || end < start) return "invalid";
    end = Math.min(end, total - 1);
  }
  return { start, end };
}

export interface RecordingVideoStream {
  readonly stream: Readable;
  readonly start: number;
  readonly end: number;
  readonly total: number;
  readonly partial: boolean;
  readonly contentType: "video/webm";
}

export async function openRecordingVideo(
  config: RecordingConfig,
  sessionId: string,
  rangeHeader?: string,
): Promise<RecordingVideoStream | "invalid-range" | null> {
  const sealed = await sealedVideoStat(config, sessionId);
  if (sealed) {
    const total = sealed.bytes;
    const parsed = parseVideoRange(rangeHeader, total);
    if (parsed === "invalid") return "invalid-range";
    const start = parsed?.start ?? 0;
    const end = parsed?.end ?? total - 1;
    return {
      stream: createReadStream(join(sessionDir(config, sessionId), SEALED_VIDEO_NAME), { start, end }),
      start,
      end,
      total,
      partial: parsed !== null,
      contentType: "video/webm",
    };
  }
  const chunks = await listVideoChunks(config, sessionId);
  if (chunks.length === 0) return null;
  const total = chunks.reduce((sum, chunk) => sum + chunk.size, 0);
  if (total <= 0) return null;
  const parsed = parseVideoRange(rangeHeader, total);
  if (parsed === "invalid") return "invalid-range";
  const start = parsed?.start ?? 0;
  const end = parsed?.end ?? total - 1;
  const partial = parsed !== null;
  async function* readRange(): AsyncGenerator<Buffer> {
    let offset = 0;
    for (const chunk of chunks) {
      const chunkStart = offset;
      const chunkEnd = offset + chunk.size - 1;
      offset += chunk.size;
      if (chunkEnd < start) continue;
      if (chunkStart > end) break;
      const localStart = Math.max(0, start - chunkStart);
      const localEnd = Math.min(chunk.size - 1, end - chunkStart);
      if (localEnd < localStart) continue;
      const fileStream = createReadStream(chunk.path, { start: localStart, end: localEnd });
      for await (const piece of fileStream) {
        yield Buffer.isBuffer(piece) ? piece : Buffer.from(piece as Uint8Array);
      }
    }
  }
  return {
    stream: Readable.from(readRange()),
    start,
    end,
    total,
    partial,
    contentType: "video/webm",
  };
}
