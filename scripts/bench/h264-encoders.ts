#!/usr/bin/env node
/**
 * Encoder micro-benchmark for the H.264 session transport.
 *
 * Generates a real JPEG frame, feeds it through the same H264Encoder used by
 * the host agent, and reports bytes/frames/latency for each available ffmpeg
 * encoder. This is an encoder-only sample; it is not input-to-photon and not an
 * RDP/TSplus comparison.
 *
 * Run:
 *   NETPLUS_FFMPEG_PATH=C:\path\to\ffmpeg.exe pnpm exec tsx scripts/bench/h264-encoders.ts
 *   NETPLUS_BENCH_ENCODERS=libx264,h264_mf ... (optional)
 */
import sharp from "sharp";
import {
  H264_ENCODER_NAMES,
  availableH264Encoders,
  findFfmpeg,
  H264Encoder,
  type H264AccessUnit,
  type H264EncoderName,
} from "../../apps/host-agent/src/h264.js";

const ffmpeg = findFfmpeg();
if (!ffmpeg) {
  console.error("ffmpeg not found; set NETPLUS_FFMPEG_PATH or put ffmpeg on PATH");
  process.exit(2);
}

const width = Number(process.env.NETPLUS_BENCH_WIDTH ?? "1280");
const height = Number(process.env.NETPLUS_BENCH_HEIGHT ?? "752");
const frameCount = Math.max(10, Math.min(240, Number(process.env.NETPLUS_BENCH_FRAMES ?? "60")));
const requested = (process.env.NETPLUS_BENCH_ENCODERS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter((value): value is H264EncoderName => (H264_ENCODER_NAMES as readonly string[]).includes(value));
const available = availableH264Encoders(ffmpeg);
const encoders = requested.length ? requested.filter((name) => available.includes(name)) : available;
if (!encoders.length) {
  console.error(`No requested H.264 encoder is available. ffmpeg reports: ${available.join(", ") || "none"}`);
  process.exit(2);
}

const jpeg = await sharp({
  create: { width, height, channels: 3, background: { r: 24, g: 48, b: 96 } },
})
  .composite([
    {
      input: Buffer.from(
        `<svg width="${width}" height="${height}"><rect x="80" y="80" width="${Math.round(width / 2)}" height="${Math.round(height / 3)}" fill="#e8eefc"/><text x="100" y="220" font-size="48" fill="#172554">NetPlus H.264</text></svg>`,
      ),
    },
  ])
  .jpeg({ quality: 70 })
  .toBuffer();

const results = [];
for (const encoder of encoders) {
  const units: H264AccessUnit[] = [];
  const failure: string[] = [];
  const started = performance.now();
  let firstUnitAt = 0;
  const instance = new H264Encoder({
    ffmpegPath: ffmpeg,
    encoder,
    onAccessUnit: (unit) => {
      if (!firstUnitAt) firstUnitAt = performance.now() - started;
      units.push(unit);
    },
    onFailure: (reason) => failure.push(reason),
  });
  try {
    for (let index = 0; index < frameCount; index += 1) {
      instance.push(jpeg);
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    const deadline = performance.now() + 10_000;
    while (units.length < frameCount - 2 && !failure.length && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } finally {
    instance.close();
  }
  const elapsedMs = Math.max(1, performance.now() - started);
  const bytes = units.reduce((sum, unit) => sum + unit.data.length, 0);
  results.push({
    encoder,
    frames: units.length,
    keyframes: units.filter((unit) => unit.key).length,
    bytes,
    firstUnitMs: Math.round(firstUnitAt),
    elapsedMs: Math.round(elapsedMs),
    fps: Math.round((units.length / (elapsedMs / 1000)) * 10) / 10,
    kbps: Math.round((bytes / (elapsedMs / 1000) / 1024) * 10) / 10,
    failure: failure.length ? failure.join(" | ").slice(0, 300) : null,
  });
}

console.log(JSON.stringify({
  ffmpeg,
  width,
  height,
  frameCount,
  available,
  results,
  note: "Encoder-only micro-benchmark; not input-to-photon and not an RDP/TSplus comparison.",
}, null, 2));
