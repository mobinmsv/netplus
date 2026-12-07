import { createReadStream } from "node:fs";
import { appendFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { RuntimeConfig } from "../config.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FRAME_RE = /^frame-(\d{6,})-(\d+)\.(jpg|webp)$/;
const lastWrite = new Map<string, number>();
let lastPrune = 0;
let pruneRunning = false;

function root(config: RuntimeConfig): string {
  return resolve(config.recordingDir);
}

function sessionDir(config: RuntimeConfig, sessionId: string): string {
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
  config: RuntimeConfig,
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

async function pruneIfNeeded(config: RuntimeConfig): Promise<void> {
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

export async function listRecordings(config: RuntimeConfig, sessionId: string): Promise<RecordingFrame[]> {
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
  config: RuntimeConfig,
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
