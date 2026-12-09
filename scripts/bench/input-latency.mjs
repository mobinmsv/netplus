#!/usr/bin/env node
/**
 * Real input-to-software-display latency sample for a NetPlus session.
 *
 * A deterministic WinForms marker toggles black/white on Space. The browser
 * sends Space through the real session socket, then samples the canvas center
 * until the decoded frame changes. The clock is page-side from the captured
 * keydown to the canvas change.
 *
 * This is input -> capture -> encode -> transport -> decode -> canvas. It is
 * NOT a camera/photon measurement and not an RDP/TSplus comparison.
 *
 * Prerequisites:
 *   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/bench/build-latency-marker.ps1
 *   a running API + Windows host agent and an admin account with applications.write
 *
 * Run:
 *   NETPLUS_BASE_URL=http://192.168.1.74:8080 NETPLUS_ADMIN_PASSWORD=admin node scripts/bench/input-latency.mjs
 *   NETPLUS_BASE_URL=https://192.168.1.74:8443 NETPLUS_IGNORE_HTTPS=1 ... node scripts/bench/input-latency.mjs
 */
import { chromium } from "@playwright/test";
import { existsSync } from "node:fs";
import os from "node:os";

const baseUrl = (process.env.NETPLUS_BASE_URL ?? "").replace(/\/+$/, "");
const user = process.env.NETPLUS_ADMIN_USER ?? "admin";
const password = process.env.NETPLUS_ADMIN_PASSWORD;
const markerExe = process.env.NETPLUS_MARKER_EXE ?? ".data/phase7-demo/latency-marker/LatencyMarker.exe";
const iterations = Math.min(100, Math.max(5, Number(process.env.NETPLUS_BENCH_ITERATIONS ?? "20")));
const betweenMs = Math.min(2000, Math.max(100, Number(process.env.NETPLUS_BENCH_INTERVAL_MS ?? "350")));
if (!baseUrl || !password) {
  console.error("NETPLUS_BASE_URL and NETPLUS_ADMIN_PASSWORD are required");
  process.exit(2);
}
if (!existsSync(markerExe)) {
  console.error(`Latency marker not found at ${markerExe}; run scripts/bench/build-latency-marker.ps1`);
  process.exit(2);
}

const browser = await chromium.launch({ channel: "chrome", headless: process.env.NETPLUS_BENCH_HEADLESS !== "0" });
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  serviceWorkers: "block",
  ignoreHTTPSErrors: process.env.NETPLUS_IGNORE_HTTPS === "1",
});
const page = await context.newPage();

const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
};

try {
  await page.goto(`${baseUrl}/login`);
  await page.locator("#identifier").fill(user);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20_000 });
  await page.goto(`${baseUrl}/`);

  const marker = await page.evaluate(async ({ exe }) => {
    const csrf = () => decodeURIComponent(document.cookie.match(/(?:^|; )np_csrf=([^;]+)/)?.[1] ?? "");
    const headers = () => ({ "content-type": "application/json", "x-csrf-token": csrf() });
    const me = await fetch("/api/v1/auth/me", { credentials: "include" }).then((response) => response.json());
    const userId = me.user.id;
    const listed = await fetch("/api/v1/admin/applications?pageSize=100", { credentials: "include" }).then((response) => response.json());
    let application = listed.applications.find((app) => app.name === "NetPlus Latency Marker");
    if (!application) {
      const response = await fetch("/api/v1/admin/applications", {
        method: "POST",
        credentials: "include",
        headers: headers(),
        body: JSON.stringify({
          name: "NetPlus Latency Marker",
          description: "Deterministic input-to-display benchmark fixture",
          kind: "application",
          executablePath: exe,
          arguments: "",
          workingDirectory: "",
          environment: {},
          icon: "",
          category: "Benchmark",
          enabled: true,
          instanceLimit: 2,
          sessionTimeoutSeconds: 3600,
          idleTimeoutSeconds: 1800,
          reuseSessions: false,
          policy: { clipboard: "disabled", fileTransfer: "disabled", printing: false, audio: false, microphone: false, webcam: false },
          schedule: null,
        }),
      });
      if (!response.ok) throw new Error(`application create failed: ${response.status} ${await response.text()}`);
      const created = await response.json();
      application = { id: created.id, name: "NetPlus Latency Marker" };
    }
    const assign = await fetch(`/api/v1/admin/applications/${application.id}/assignments`, {
      method: "POST",
      credentials: "include",
      headers: headers(),
      body: JSON.stringify({ applicationId: application.id, principalType: "user", principalId: userId, effect: "allow", policyOverrides: {} }),
    });
    if (!assign.ok && assign.status !== 409) throw new Error(`assignment failed: ${assign.status} ${await assign.text()}`);
    // Terminate stale benchmark sessions so the instance limit cannot block the run.
    const sessions = await fetch("/api/v1/admin/sessions?pageSize=100&status=running", { credentials: "include" }).then((response) => response.json());
    for (const session of sessions.sessions ?? []) {
      if (session.application_name !== "NetPlus Latency Marker") continue;
      await fetch(`/api/v1/admin/sessions/${session.id}/terminate`, {
        method: "POST",
        credentials: "include",
        headers: headers(),
        body: JSON.stringify({ reason: "latency_benchmark_cleanup" }),
      }).catch(() => undefined);
    }
    return { id: application.id, userId };
  }, { exe: markerExe });

  const launch = await page.evaluate(async (applicationId) => {
    const csrf = decodeURIComponent(document.cookie.match(/(?:^|; )np_csrf=([^;]+)/)?.[1] ?? "");
    const response = await fetch(`/api/v1/portal/applications/${applicationId}/launch`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", "x-csrf-token": csrf },
      body: "{}",
    });
    const body = await response.json();
    if (!response.ok) throw new Error(`launch failed: ${response.status} ${body.error ?? body.code ?? ""}`);
    return { sessionId: body.sessionId, appId: applicationId };
  }, marker.id);

  await page.goto(`${baseUrl}/session/${launch.sessionId}?title=${encodeURIComponent("NetPlus Latency Marker")}&kind=application&app=${launch.appId}&npLatencyDebug=1`);
  await page.getByTestId("remoteapp-desktop").waitFor({ timeout: 30_000 });
  await page.waitForFunction(
    () => {
      const canvas = document.querySelector("canvas.remote-canvas");
      return canvas instanceof HTMLCanvasElement && canvas.width > 0 && canvas.height > 0;
    },
    undefined,
    { timeout: 20_000 },
  );
  // Let the marker window settle and the first decoded frame arrive.
  await page.waitForTimeout(1500);

  const samples = [];
  const timings = [];
  const failures = [];
  for (let index = 0; index < iterations + 3; index++) {
    const baseline = await page.evaluate(() => {
      const canvas = document.querySelector("canvas.remote-canvas");
      if (!(canvas instanceof HTMLCanvasElement)) throw new Error("canvas missing");
      canvas.focus();
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) throw new Error("2d context missing");
      const data = ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data;
      const value = data[0] + data[1] + data[2];
      window.__npLatencyStart = 0;
      const onKey = () => {
        window.__npLatencyStart = performance.now();
      };
      canvas.addEventListener("keydown", onKey, { capture: true, once: true });
      return value;
    });
    await page.keyboard.press("F9");
    const latencyMs = await page.evaluate(async (baselineValue) => {
      const started = window.__npLatencyStart;
      if (!started) return null;
      const canvas = document.querySelector("canvas.remote-canvas");
      if (!(canvas instanceof HTMLCanvasElement)) return null;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return null;
      const x = Math.floor(canvas.width / 2);
      const y = Math.floor(canvas.height / 2);
      const deadline = performance.now() + 4_000;
      return await new Promise((resolve) => {
        const tick = () => {
          const data = ctx.getImageData(x, y, 1, 1).data;
          const value = data[0] + data[1] + data[2];
          if (Math.abs(value - baselineValue) > 80) {
            resolve(performance.now() - started);
            return;
          }
          if (performance.now() > deadline) {
            resolve(null);
            return;
          }
          requestAnimationFrame(tick);
        };
        tick();
      });
    }, baseline);
    if (index >= 3) {
      if (typeof latencyMs === "number") samples.push(latencyMs);
      else failures.push(index);
      const timing = await page.evaluate(() => window.__npFrameTiming ?? null).catch(() => null);
      if (timing) timings.push(timing);
    }
    await page.waitForTimeout(betweenMs);
  }

  const codec = await page.evaluate(() => document.querySelector('[data-testid="session-codec"]')?.textContent?.trim() ?? null);
  const dims = await page.evaluate(() => {
    const canvas = document.querySelector("canvas.remote-canvas");
    return canvas instanceof HTMLCanvasElement ? { width: canvas.width, height: canvas.height } : null;
  });
  const secure = await page.evaluate(() => window.isSecureContext);
  const sorted = [...samples].sort((a, b) => a - b);
  console.log(JSON.stringify({
    baseUrl,
    secureContext: secure,
    codec,
    canvas: dims,
    iterations: samples.length,
    failures: failures.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    min: sorted[0] ?? null,
    max: sorted.at(-1) ?? null,
    mean: sorted.length ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length : null,
    samples,
    timings,
    host: { platform: os.platform(), release: os.release(), arch: os.arch(), cpu: os.cpus()[0]?.model ?? "unknown" },
    note: "Input -> software display (canvas) only. Not camera/photon and not an RDP/TSplus comparison.",
  }, null, 2));

  await page.evaluate(async (sessionId) => {
    const csrf = decodeURIComponent(document.cookie.match(/(?:^|; )np_csrf=([^;]+)/)?.[1] ?? "");
    await fetch(`/api/v1/portal/sessions/${sessionId}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "x-csrf-token": csrf },
      keepalive: true,
    });
  }, launch.sessionId).catch(() => undefined);
} finally {
  await browser.close();
}
