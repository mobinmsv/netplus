import { performance } from "node:perf_hooks";
import sharp from "sharp";
import { chromium } from "@playwright/test";
import { H264Encoder, findFfmpeg } from "../../../../apps/host-agent/src/h264.js";

const ffmpeg = process.env.NETPLUS_FFMPEG_PATH;
if (!ffmpeg) throw new Error("NETPLUS_FFMPEG_PATH is required");
const jpeg = await sharp({ create: { width: 928, height: 522, channels: 3, background: { r: 30, g: 60, b: 90 } } }).jpeg({ quality: 70 }).toBuffer();
const units: { data: string; key: boolean; at: number }[] = [];
const failures: string[] = [];
const started = performance.now();
const encoder = new H264Encoder({
  ffmpegPath: ffmpeg,
  onAccessUnit: (u) => units.push({ data: u.data.toString("base64"), key: u.key, at: performance.now() - started }),
  onFailure: (r) => failures.push(r),
});
for (let i = 0; i < 30; i++) { encoder.push(jpeg); await new Promise((r) => setTimeout(r, 33)); }
await new Promise((r) => setTimeout(r, 800));
encoder.close();
if (units.length === 0) throw new Error(`no units: ${failures.join("; ")}`);

const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await context.newPage();
await page.goto("https://192.168.1.74:8443/login", { waitUntil: "domcontentloaded" });
const framesJson = JSON.stringify(units.map((u, seq) => ({ data: u.data, key: u.key, seq })));
const result = await page.evaluate(`(async () => {
  const frames = ${framesJson};
  const out = [];
  const errors = [];
  const decoder = new VideoDecoder({
    output: (frame) => { out.push(performance.now()); frame.close(); },
    error: (error) => errors.push(String(error)),
  });
  decoder.configure({ codec: "avc1.420028", optimizeForLatency: true, avc: { format: "annexb" } });
  const startedAt = performance.now();
  for (const frame of frames) {
    const bin = atob(frame.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    decoder.decode(new EncodedVideoChunk({ type: frame.key ? "key" : "delta", timestamp: frame.seq * 1000, data: bytes }));
    await new Promise((resolve) => setTimeout(resolve, 33));
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  return { start: startedAt, out, errors };
})()`);
await browser.close();
const latencies = result.out.map((t) => +(t - result.start).toFixed(1));
console.log(JSON.stringify({
  codec: "H.264/WebCodecs (avc1.420028, annexb)",
  units: units.length,
  outputs: result.out.length,
  errors: result.errors,
  firstOutputMs: latencies[0] ?? null,
  outputTimelineMs: latencies.slice(0, 12),
  note: "Decoder-only microbenchmark; not an end-to-end session measurement.",
}, null, 2));
