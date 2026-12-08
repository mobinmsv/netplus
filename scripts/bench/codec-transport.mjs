#!/usr/bin/env node
/**
 * Real-browser codec transport sample for a NetPlus session.
 *
 * Env:
 *   NETPLUS_BASE_URL          e.g. https://192.168.1.74:8443
 *   NETPLUS_ADMIN_USER        default "admin"
 *   NETPLUS_ADMIN_PASSWORD    required; never printed
 *   NETPLUS_IGNORE_HTTPS=1    accept the self-signed demo certificate
 *   NETPLUS_BENCH_APP_ID      optional; default is the first assigned app
 *   NETPLUS_BENCH_SECONDS     default 8
 *
 * This counts real WebSocket frames (format, bytes, key/delta), not synthetic
 * frames and not input-to-photon latency. It requires a running control plane
 * and an online host with at least one assigned application. It is not a CI
 * test and does not assert a speed claim.
 */
import { chromium } from "@playwright/test";

const baseUrl = process.env.NETPLUS_BASE_URL?.replace(/\/+$/, "");
const user = process.env.NETPLUS_ADMIN_USER ?? "admin";
const password = process.env.NETPLUS_ADMIN_PASSWORD;
const seconds = Math.max(2, Number(process.env.NETPLUS_BENCH_SECONDS ?? "12"));
const appId = process.env.NETPLUS_BENCH_APP_ID;
if (!baseUrl || !password) {
  console.error("NETPLUS_BASE_URL and NETPLUS_ADMIN_PASSWORD are required");
  process.exit(2);
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  serviceWorkers: "block",
  ignoreHTTPSErrors: process.env.NETPLUS_IGNORE_HTTPS === "1",
});
const page = await context.newPage();

const frames = [];
const startedAt = Date.now();
const debug = process.env.NETPLUS_BENCH_DEBUG === "1";
page.on("websocket", (socket) => {
  if (debug) console.error("ws", socket.url());
  if (!socket.url().includes("/ws/session/")) return;
  socket.on("framereceived", (event) => {
    if (debug) console.error("frame", typeof event.payload, event.payload?.byteLength ?? event.payload?.length);
    if (typeof event.payload === "string") return;
    const buffer = Buffer.from(event.payload);
    if (buffer.length < 8) return;
    const headerLength = buffer.readUInt32BE(0);
    if (debug) console.error("bin", buffer.length, "headerLength", headerLength);
    if (headerLength < 2 || headerLength > 4096 || 4 + headerLength > buffer.length) return;
    try {
      const header = JSON.parse(buffer.subarray(4, 4 + headerLength).toString("utf8"));
      if (debug) console.error("header", header.type, header.format, header.width, header.height);
      if (header.type !== "frame") return;
      frames.push({
        format: header.format,
        key: Boolean(header.key),
        bytes: buffer.length - 4 - headerLength,
        at: Date.now() - startedAt,
      });
    } catch {
      /* ignore non-frame binary messages */
    }
  });
});

try {
  await page.goto(`${baseUrl}/login`);
  await page.locator("#identifier").fill(user);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20_000 });
  await page.goto(`${baseUrl}/`);

  const launch = await page.evaluate(async (requestedAppId) => {
    const apps = await fetch("/api/v1/portal/applications", { credentials: "include" }).then((response) => response.json());
    const app = requestedAppId ? apps.applications.find((item) => item.id === requestedAppId) : apps.applications[0];
    if (!app) throw new Error("no assigned application");
    const csrf = decodeURIComponent(document.cookie.match(/(?:^|; )np_csrf=([^;]+)/)?.[1] ?? "");
    const response = await fetch(`/api/v1/portal/applications/${app.id}/launch`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", "x-csrf-token": csrf },
      body: "{}",
    });
    const body = await response.json();
    if (!response.ok) throw new Error(`${response.status} ${body.error ?? "launch_failed"}`);
    return { id: body.sessionId, appId: app.id, name: app.name };
  }, appId);

  await page.goto(`${baseUrl}/session/${launch.id}?title=${encodeURIComponent(launch.name)}&kind=application&app=${launch.appId}`);
  await page.getByTestId("remoteapp-desktop").waitFor({ timeout: 30_000 });
  // WGC + the first H.264 AU can take several seconds on a cold app. Wait for
  // the first real frame, then measure a clean window instead of reporting a
  // startup zero.
  const firstFrameDeadline = Date.now() + 20_000;
  while (frames.length === 0 && Date.now() < firstFrameDeadline) {
    await page.waitForTimeout(250);
  }
  const sampleStart = frames.length;
  const sampleStartedAt = Date.now();
  await page.waitForTimeout(seconds * 1000);
  const sample = frames.slice(sampleStart);

  if (debug) console.error("page-url", page.url());
  const secureContext = await page.evaluate(() => window.isSecureContext);
  const codecBadge = await page.evaluate(() => document.querySelector('[data-testid="session-codec"]')?.textContent?.trim() ?? null);
  const totalBytes = sample.reduce((sum, frame) => sum + frame.bytes, 0);
  const byFormat = sample.reduce((counts, frame) => {
    counts[frame.format] = (counts[frame.format] ?? 0) + 1;
    return counts;
  }, {});
  const keyframes = sample.filter((frame) => frame.key).length;
  const elapsedSeconds = Math.max(1, (Date.now() - sampleStartedAt) / 1000);

  console.log(JSON.stringify({
    baseUrl,
    secureContext,
    codecBadge,
    session: launch.id,
    app: launch.name,
    frames: sample.length,
    byFormat,
    keyframes,
    firstFrameMs: sample.length ? sample[0].at : null,
    elapsedSeconds: Math.round(elapsedSeconds * 10) / 10,
    fps: Math.round((sample.length / elapsedSeconds) * 10) / 10,
    bytes: totalBytes,
    kbps: Math.round((totalBytes / elapsedSeconds / 1024) * 10) / 10,
    note: "Real WebSocket transport sample. Not input-to-photon and not an RDP/TSplus comparison.",
  }, null, 2));

  await page.evaluate(async (sessionId) => {
    const csrf = decodeURIComponent(document.cookie.match(/(?:^|; )np_csrf=([^;]+)/)?.[1] ?? "");
    await fetch(`/api/v1/portal/sessions/${sessionId}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "x-csrf-token": csrf },
      keepalive: true,
    });
  }, launch.id).catch(() => undefined);
} finally {
  await browser.close();
}
