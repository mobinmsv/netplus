#!/usr/bin/env node
/**
 * Real-browser audio-device acceptance for a NetPlus session.
 *
 * Exercises the shipping SessionPage: enumerate input/output devices, select a
 * non-default microphone and speaker, start host-audio playback and send
 * microphone PCM to the real host agent. Chromium is run with its fake audio
 * input so the browser/PCM/WebSocket path is deterministic in headless CI;
 * the host side (WASAPI loopback and render helper) is the real Windows helper.
 *
 * This proves the browser device-selection path and the host media state. It is
 * NOT a physical-microphone/acoustic measurement.
 *
 * Run:
 *   NETPLUS_BASE_URL=http://192.168.1.74:8080 NETPLUS_ADMIN_PASSWORD=admin \
 *     node scripts/bench/audio-devices.mjs
 */
import { chromium } from "@playwright/test";
import { existsSync } from "node:fs";
import os from "node:os";
import { resolve } from "node:path";

const baseUrl = (process.env.NETPLUS_BASE_URL ?? "").replace(/\/+$/, "");
const user = process.env.NETPLUS_ADMIN_USER ?? "admin";
const password = process.env.NETPLUS_ADMIN_PASSWORD;
if (!baseUrl || !password) {
  console.error("NETPLUS_BASE_URL and NETPLUS_ADMIN_PASSWORD are required");
  process.exit(2);
}

const realMic = process.env.NETPLUS_REAL_MIC === "1";
const toneFile = resolve(process.env.NETPLUS_FAKE_AUDIO_FILE ?? ".data/phase7-demo/audio-tone.wav");
const browser = await chromium.launch({
  channel: "chrome",
  headless: realMic ? false : process.env.NETPLUS_HEADLESS !== "0",
  args: [
    "--autoplay-policy=no-user-gesture-required",
    ...(realMic
      ? []
      : [
          "--use-fake-device-for-media-stream",
          "--use-fake-ui-for-media-stream",
          ...(existsSync(toneFile) ? [`--use-file-for-fake-audio-capture=${toneFile}`] : []),
        ]),
  ],
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  serviceWorkers: "block",
  permissions: ["microphone"],
  ignoreHTTPSErrors: process.env.NETPLUS_IGNORE_HTTPS === "1",
});
const page = await context.newPage();
const micMetrics = { chunks: 0, peakRms: 0, firstAt: 0, lastAt: 0 };
page.on("websocket", (socket) => {
  socket.on("framesent", (event) => {
    if (typeof event.payload !== "string") return;
    if (process.env.NETPLUS_DEBUG_WS === "1" && /mic\.|media\.|webrtc/.test(event.payload)) {
      console.error("WS>", event.payload.slice(0, 300));
    }
    if (!event.payload.startsWith('{"type":"mic.chunk"')) return;
    try {
      const message = JSON.parse(event.payload);
      const bytes = Buffer.from(message.data, "base64");
      const samples = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      micMetrics.chunks += 1;
      if (!micMetrics.firstAt) micMetrics.firstAt = Date.now();
      micMetrics.lastAt = Date.now();
      micMetrics.peakRms = Math.max(micMetrics.peakRms, Math.sqrt(sum / Math.max(1, samples.length)));
    } catch {
      /* ignore malformed benchmark traffic */
    }
  });
  socket.on("framereceived", (event) => {
    if (process.env.NETPLUS_DEBUG_WS === "1" && typeof event.payload === "string" && /mic\.|media\.|webrtc/.test(event.payload)) {
      console.error("WS<", event.payload.slice(0, 300));
    }
  });
});

const waitForState = async (testId, states, timeout = 25_000) => {
  await page.waitForFunction(
    ({ id, wanted }) => {
      const element = document.querySelector(`[data-testid="${id}"]`);
      return element instanceof HTMLElement && wanted.includes(element.dataset.state ?? "");
    },
    { id: testId, wanted: states },
    { timeout },
  );
  return page.evaluate((id) => document.querySelector(`[data-testid="${id}"]`)?.getAttribute("data-state") ?? null, testId);
};

try {
  await page.goto(`${baseUrl}/login`);
  await page.locator("#identifier").fill(user);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20_000 });
  await page.goto(`${baseUrl}/`);

  const marker = await page.evaluate(async () => {
    const csrf = () => decodeURIComponent(document.cookie.match(/(?:^|; )np_csrf=([^;]+)/)?.[1] ?? "");
    const headers = () => ({ "content-type": "application/json", "x-csrf-token": csrf() });
    const me = await fetch("/api/v1/auth/me", { credentials: "include" }).then((response) => response.json());
    const userId = me.user.id;
    const listed = await fetch("/api/v1/admin/applications?pageSize=100", { credentials: "include" }).then((response) => response.json());
    let application = listed.applications.find((app) => app.name === "NetPlus Audio Desktop Probe");
    if (!application) {
      const response = await fetch("/api/v1/admin/applications", {
        method: "POST",
        credentials: "include",
        headers: headers(),
        body: JSON.stringify({
          name: "NetPlus Audio Desktop Probe",
          description: "Audio device acceptance fixture",
          kind: "desktop",
          executablePath: "",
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
          policy: {
            clipboard: "disabled",
            fileTransfer: "disabled",
            printing: false,
            audio: true,
            microphone: true,
            webcam: false,
          },
          schedule: null,
        }),
      });
      if (!response.ok) throw new Error(`application create failed: ${response.status} ${await response.text()}`);
      const created = await response.json();
      application = { id: created.id, name: "NetPlus Audio Desktop Probe" };
    } else {
      const patch = await fetch(`/api/v1/admin/applications/${application.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: headers(),
        body: JSON.stringify({
          policy: {
            clipboard: "disabled",
            fileTransfer: "disabled",
            printing: false,
            audio: true,
            microphone: true,
            webcam: false,
          },
        }),
      });
      if (!patch.ok) throw new Error(`application policy update failed: ${patch.status} ${await patch.text()}`);
    }
    const assign = await fetch(`/api/v1/admin/applications/${application.id}/assignments`, {
      method: "POST",
      credentials: "include",
      headers: headers(),
      body: JSON.stringify({ applicationId: application.id, principalType: "user", principalId: userId, effect: "allow", policyOverrides: {} }),
    });
    if (!assign.ok && assign.status !== 409) throw new Error(`assignment failed: ${assign.status} ${await assign.text()}`);
    const sessions = await fetch("/api/v1/admin/sessions?pageSize=100&status=running", { credentials: "include" }).then((response) => response.json());
    for (const session of sessions.sessions ?? []) {
      if (session.application_name !== "NetPlus Audio Desktop Probe") continue;
      await fetch(`/api/v1/admin/sessions/${session.id}/terminate`, {
        method: "POST",
        credentials: "include",
        headers: headers(),
        body: JSON.stringify({ reason: "audio_device_acceptance_cleanup" }),
      }).catch(() => undefined);
    }
    return { id: application.id, userId };
  });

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

  await page.goto(`${baseUrl}/session/${launch.sessionId}?title=${encodeURIComponent("NetPlus Audio Desktop Probe")}&kind=desktop&app=${launch.appId}`);
  await page.waitForFunction(
    () => {
      const canvas = document.querySelector("canvas.remote-canvas");
      return canvas instanceof HTMLCanvasElement && canvas.width > 0 && canvas.height > 0;
    },
    undefined,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(1_500);

  await page.getByLabel("تنظیمات دستگاه‌های صوتی").click();
  const permissionButton = page.getByRole("button", { name: "درخواست دسترسی" });
  if (await permissionButton.count()) await permissionButton.click();
  await page.waitForTimeout(1_000);
  const devices = await page.evaluate(() => {
    const read = (label) => {
      const select = document.querySelector(`select[aria-label="${label}"]`);
      if (!(select instanceof HTMLSelectElement)) return [];
      return Array.from(select.options).map((option) => ({ value: option.value, label: option.textContent?.trim() ?? "" }));
    };
    return { inputs: read("انتخاب میکروفون"), outputs: read("انتخاب خروجی صدا") };
  });

  const selectedInput = devices.inputs.find((device) => device.value !== "default" && device.value !== "communications")?.value ?? "default";
  const selectedOutput = devices.outputs.find((device) => device.value !== "default" && device.value !== "communications")?.value ?? "default";
  if (devices.inputs.length > 0) await page.selectOption('select[aria-label="انتخاب میکروفون"]', selectedInput);
  if (devices.outputs.length > 0) await page.selectOption('select[aria-label="انتخاب خروجی صدا"]', selectedOutput);
  await page.getByRole("button", { name: "بستن" }).last().click();

  await page.getByTestId("session-audio").click();
  const audioState = await waitForState("session-audio", ["active", "failed"]).catch(() => "timeout");

  await page.getByTestId("session-mic").click();
  const micState = await waitForState("session-mic", ["active", "failed"], 30_000).catch(() => "timeout");
  await page.waitForTimeout(1_500);

  const errors = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[role="alert"]')).map((element) => element.textContent?.trim()).filter(Boolean),
  );

  console.log(JSON.stringify({
    baseUrl,
    secureContext: await page.evaluate(() => window.isSecureContext),
    outputSelectionApi: await page.evaluate(() => typeof AudioContext.prototype.setSinkId),
    devices,
    selectedInput,
    selectedOutput,
    audioState,
    micState,
    mic: {
      chunks: micMetrics.chunks,
      peakRms: Number(micMetrics.peakRms.toFixed(5)),
      windowMs: micMetrics.firstAt && micMetrics.lastAt ? micMetrics.lastAt - micMetrics.firstAt : null,
      chunksPerSecond: micMetrics.firstAt && micMetrics.lastAt && micMetrics.lastAt > micMetrics.firstAt
        ? Number((((micMetrics.chunks - 1) * 1000) / (micMetrics.lastAt - micMetrics.firstAt)).toFixed(2))
        : null,
    },
    fakeAudioFile: realMic ? null : existsSync(toneFile) ? toneFile : null,
    errors,
    host: { platform: os.platform(), release: os.release(), arch: os.arch(), cpu: os.cpus()[0]?.model ?? "unknown" },
    note: realMic
      ? "Real Chromium microphone device + real Windows WASAPI loopback/render helpers. Silent input is reported as RMS 0; not an acoustic measurement."
      : "Chromium fake audio input (tone file) + real Windows WASAPI loopback/render helpers. Not a physical-microphone or acoustic measurement.",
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
