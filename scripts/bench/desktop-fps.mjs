#!/usr/bin/env node
/**
 * Desktop FPS probe for the real NetPlus desktop path.
 *
 * Attaches to a running desktop session, runs a deterministic 60 fps WinForms
 * motion fixture on the host, and records canvas draw timestamps, frame age,
 * agent metrics and host CPU/RAM. It is a lab harness, not a product feature.
 *
 * Run:
 *   node scripts/bench/desktop-fps.mjs <sessionId>
 *   NETPLUS_BENCH_ADAPTIVE=0 node scripts/bench/desktop-fps.mjs <sessionId>
 */
import { chromium } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pg = require("pg");
const sessionId = process.argv[2] ?? process.env.NETPLUS_SESSION_ID;
const baseUrl = (process.env.NETPLUS_BASE_URL ?? "http://127.0.0.1:8080").replace(/\/+$/, "");
const password = process.env.NETPLUS_ADMIN_PASSWORD ?? "admin";
const identifier = process.env.NETPLUS_ADMIN_USER ?? "admin@netplus.local";
const adaptive = process.env.NETPLUS_BENCH_ADAPTIVE !== "0";
const fixturePath = process.env.NETPLUS_MOTION_FIXTURE ?? ".data/bench/NetPlusMotionFixture.exe";
const dbUrl = process.env.NETPLUS_DATABASE_URL ?? "postgres://postgres@localhost:5432/netplus_demo";
if (!sessionId) throw new Error("sessionId required");
if (!existsSync(fixturePath)) throw new Error(`motion fixture missing: ${fixturePath} (run scripts/bench/build-motion-fixture.ps1)`);

const { rows } = await (async () => {
  const client = new pg.Client(dbUrl);
  await client.connect();
  try {
    const result = await client.query("SELECT application_id FROM sessions WHERE id=$1", [sessionId]);
    return result;
  } finally {
    await client.end();
  }
})();
const appId = rows[0]?.application_id;
if (!appId) throw new Error("session not found");

const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
};
const summarize = (values) => ({
  n: values.length,
  p50: percentile(values, 50),
  p95: percentile(values, 95),
  p99: percentile(values, 99),
  min: values.length ? Math.min(...values) : null,
  max: values.length ? Math.max(...values) : null,
});

function processSample() {
  const script = "$p = @(Get-Process -Name node,chrome,NetPlusWgcCapture,NetPlusMotionFixture -ErrorAction SilentlyContinue); [pscustomobject]@{ count = $p.Count; cpu = [double](($p | Measure-Object -Property CPU -Sum).Sum); mem = [double](($p | Measure-Object -Property WorkingSet64 -Sum).Sum) } | ConvertTo-Json -Compress";
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8", windowsHide: true });
    const parsed = JSON.parse(out);
    return { processes: Number(parsed.count ?? 0), cpuSeconds: Number(parsed.cpu ?? 0), memBytes: Number(parsed.mem ?? 0) };
  } catch {
    return { processes: 0, cpuSeconds: 0, memBytes: 0 };
  }
}

const fixture = spawn(fixturePath, [], { detached: true, stdio: "ignore" });
fixture.unref();
await new Promise((resolve) => setTimeout(resolve, 1800));

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
await context.addInitScript(() => {
  window.__npPerfFrames = [];
  const original = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function (...args) {
    try {
      if (this.canvas && this.canvas.classList && this.canvas.classList.contains("remote-canvas")) {
        window.__npPerfFrames.push(performance.now());
        if (window.__npPerfFrames.length > 20000) window.__npPerfFrames.shift();
      }
    } catch {
      /* instrumentation only */
    }
    return original.apply(this, args);
  };
});
const page = await context.newPage();
const results = [];
let db;
try {
  await page.goto(`${baseUrl}/login`);
  await page.locator("#identifier").fill(identifier);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20_000 });
  const url = `${baseUrl}/session/${sessionId}?title=Desktop&kind=desktop&app=${appId}&npLatencyDebug=1${adaptive ? "" : "&npNoAdaptiveScale=1"}`;
  await page.goto(url);
  await page.waitForFunction(() => {
    const canvas = document.querySelector("canvas.remote-canvas");
    return canvas instanceof HTMLCanvasElement && canvas.width > 0 && canvas.height > 0;
  }, undefined, { timeout: 30_000 });
  await page.waitForTimeout(5000);

  const before = processSample();
  const started = Date.now();
  // Deterministic motion is already on the host; keep the page idle for 10 s.
  await page.evaluate(() => {
    window.__npPerfFrames = [];
    window.__npFrameTimingHistory = [];
  });
  await page.waitForTimeout(10_000);
  const frames = await page.evaluate(() => window.__npPerfFrames.slice());
  const timings = await page.evaluate(() => window.__npFrameTimingHistory ?? []);
  const dims = await page.evaluate(() => {
    const canvas = document.querySelector("canvas.remote-canvas");
    if (!(canvas instanceof HTMLCanvasElement)) return null;
    const rect = canvas.getBoundingClientRect();
    return { width: canvas.width, height: canvas.height, cssWidth: rect.width, cssHeight: rect.height };
  });
  const after = processSample();
  const elapsed = (Date.now() - started) / 1000;
  const intervals = frames.slice(1).map((value, index) => value - frames[index]);
  const ages = timings.map((entry) => entry.transportAndDecodeMs).filter((value) => typeof value === "number");
  results.push({
    adaptive,
    elapsed,
    renderedFrames: frames.length,
    renderedFps: frames.length / elapsed,
    drawIntervalMs: summarize(intervals),
    frameAgeMs: summarize(ages),
    dimensions: dims,
    cpuPercentOfOneCore: ((after.cpuSeconds - before.cpuSeconds) / elapsed) * 100,
    memBytes: after.memBytes,
    processes: after.processes,
  });

  db = new pg.Client(dbUrl);
  await db.connect();
  const meta = (await db.query("SELECT metadata FROM sessions WHERE id=$1", [sessionId])).rows[0]?.metadata ?? null;
  console.log(JSON.stringify({
    baseUrl,
    sessionId,
    adaptive,
    results,
    agent: meta,
    note: "Rendered FPS is canvas drawImage calls in headless Chrome. Agent fps is frames sent, not captured. Frame age is capture->display from the debug history. Not a camera/photon or RDP/TSplus comparison.",
  }, null, 2));
} finally {
  await db?.end().catch(() => undefined);
  await browser.close();
  try {
    fixture.kill();
  } catch {
    /* already gone */
  }
}
