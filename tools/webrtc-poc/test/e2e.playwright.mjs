/**
 * End-to-end proof: real RTCPeerConnection between Chromium and Node.
 *
 * Run:
 *   npm run test:e2e                 # video + data channel (libwebrtc engine)
 *   WEBRTC_POC_ENGINE=werift npm run test:e2e   # data-channel only
 *
 * What is asserted (not simulated):
 *   - signaling over a real WebSocket
 *   - ICE connected, DTLS connected, nominated UDP candidate pair
 *   - video frames arrive and are decoded by Chromium
 *   - bitrate > 0 measured from inbound-rtp stats
 *   - end-to-end latency decoded from the pixels of the received frame
 *   - data channel RTT
 *   - forced disconnect (server-side peer close) followed by automatic reconnect
 *     and fresh frames on the new connection
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RESULTS = path.join(ROOT, "results");
const ENGINE = process.env.WEBRTC_POC_ENGINE || "wrtc";
const PORT = Number(process.env.POC_PORT || (ENGINE === "werift" ? 8901 : 8900));
const STUN_PORT = Number(process.env.POC_STUN_PORT || 3478);
// Defaults are the measured usable configuration on this host. 720p is
// available but encoder-limited (see research/transports/WEBRTC_POC_REPORT.md).
const POC_WIDTH = Number(process.env.POC_WIDTH || 640);
const POC_HEIGHT = Number(process.env.POC_HEIGHT || 360);
const POC_FPS = Number(process.env.POC_FPS || 15);
const RUN_ID = new Date().toISOString().replace(/[:.]/g, "-");
const runLabel = process.env.POC_LABEL || ENGINE;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHealth(base, timeoutMs = 60000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${base}/healthz`);
      if (res.ok) return await res.json();
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error(`server on ${base} did not become healthy`);
}

const result = {
  runLabel,
  engine: ENGINE,
  runId: RUN_ID,
  startedAt: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  config: { width: POC_WIDTH, height: POC_HEIGHT, fps: POC_FPS },
  samples: {},
  assertions: {},
  console: [],
  pageErrors: [],
  ok: false,
  error: null,
};

let server = null;
let browser = null;
let page = null;
let serverLog = "";

try {
  server = spawn(process.execPath, ["src/server.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      WEBRTC_POC_ENGINE: ENGINE,
      PORT: String(PORT),
      POC_STUN_PORT: String(STUN_PORT),
      POC_WIDTH: String(POC_WIDTH),
      POC_HEIGHT: String(POC_HEIGHT),
      POC_FPS: String(POC_FPS),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  server.stdout.on("data", (d) => {
    serverLog = (serverLog + d.toString()).slice(-8000);
    process.stdout.write(`[server] ${d}`);
  });
  server.stderr.on("data", (d) => {
    serverLog = (serverLog + d.toString()).slice(-8000);
    process.stderr.write(`[server:err] ${d}`);
  });
  server.on("error", (err) => {
    serverLog += `\nspawn error: ${String(err)}`;
    console.error(`[server] spawn error: ${String(err)}`);
  });

  const base = `http://127.0.0.1:${PORT}`;
  const health = await waitForHealth(base);
  result.health = health;
  result.engine = health.engine;

  browser = await chromium.launch({
    headless: true,
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--no-sandbox",
    ],
  });
  result.browserVersion = browser.version();

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") result.console.push(msg.text());
  });
  page.on("pageerror", (err) => result.pageErrors.push(String(err)));

  const query = new URLSearchParams({
    video: ENGINE === "wrtc" ? "1" : "0",
    stun: `stun:127.0.0.1:${STUN_PORT}`,
  });
  await page.goto(`${base}/?${query}`, { waitUntil: "domcontentloaded" });

  // Wait for the transport first, then for frames, so a slow software encoder
  // is reported as a throughput issue instead of a connection failure.
  await page.waitForFunction(
    `(() => { const p = window.__poc; return !!p && p.state === 'connected' && p.pcState === 'connected'; })()`,
    null,
    { timeout: 30000 },
  );
  if (ENGINE === "wrtc") {
    await page.waitForFunction(`!!window.__poc && window.__poc.totalFramesPresented >= 3`, null, { timeout: 60000 });
  } else {
    await page.waitForFunction(`!!window.__poc && window.__poc.dc.state === 'open'`, null, { timeout: 30000 });
  }

  const snapshot = () =>
    page.evaluate(() => {
      const p = window.__poc;
      return {
        state: p.state,
        pcState: p.pcState,
        iceState: p.iceState,
        iceGatheringState: p.iceGatheringState,
        dtlsState: p.dtlsState,
        candidateTypes: p.candidateTypes,
        selectedPair: p.selectedPair,
        transport: p.transport,
        localCandidate: p.localCandidate,
        remoteCandidate: p.remoteCandidate,
        framesDecoded: p.framesDecoded,
        framesReceived: p.framesReceived,
        framesPresented: p.framesPresented,
        totalFramesPresented: p.totalFramesPresented,
        fps: p.fps,
        bitrateKbps: p.bitrateKbps,
        bytesReceived: p.bytesReceived,
        packetsLost: p.packetsLost,
        jitterMs: p.jitterMs,
        frameSize: [p.frameWidth, p.frameHeight],
        latency: p.latencySummary(),
        barcodeDecodes: p.barcodeDecodes,
        barcodeFailures: p.barcodeFailures,
        dc: { ...p.dc },
        reconnects: p.reconnects,
        lastDisconnectReason: p.lastDisconnectReason,
        engine: p.engine,
        versions: p.versions,
        errors: p.errors.slice(-5),
      };
    });

  const t0 = await snapshot();
  await sleep(6000);
  const t1 = await snapshot();

  const elapsed = 6;
  const decodedDelta = t1.framesDecoded - t0.framesDecoded;
  const bytesDelta = t1.bytesReceived - t0.bytesReceived;
  const measuredFps = decodedDelta / elapsed;
  const measuredKbps = Math.round((bytesDelta * 8) / elapsed / 1000);

  result.samples.initial = t0;
  result.samples.after6s = t1;
  result.measured = {
    elapsedSeconds: elapsed,
    decodedFramesDelta: decodedDelta,
    measuredFps,
    measuredKbps,
    latency: t1.latency,
  };

  await page.screenshot({ path: path.join(RESULTS, `e2e-${ENGINE}-${RUN_ID}.png`), fullPage: true });

  const serverStatsBeforeKill = await (await fetch(`${base}/stats`)).json();
  result.serverStats = serverStatsBeforeKill;

  const assertOk = (name, fn) => {
    try {
      fn();
      result.assertions[name] = "PASS";
    } catch (err) {
      result.assertions[name] = `FAIL: ${err.message}`;
      throw err;
    }
  };

  // Documented minimums, not aspirational targets. The Node side uses a
  // software VP8 encoder on a 4-thread i5-3360M; 720p often cannot sustain
  // 30 fps. Assertions therefore prove "a live video path with measurable
  // throughput", and the measured numbers are recorded verbatim.
  const MIN_DECODED_FRAMES_6S = 10; // ~1.7 fps floor
  const MAX_REASONABLE_FPS = 65;
  const MIN_KBPS = 50;
  const MAX_P50_MS = 1500;
  const MAX_P95_MS = 3000;

  result.throughput = {
    windowSeconds: elapsed,
    decodedFramesDelta: decodedDelta,
    measuredFps: Math.round(measuredFps * 10) / 10,
    measuredKbps,
    classification:
      measuredFps >= 20
        ? "realtime"
        : measuredFps >= 8
          ? "usable-low-fps"
          : measuredFps >= MIN_DECODED_FRAMES_6S / elapsed
            ? "throughput-limited"
            : "stalled",
    note:
      "Software VP8 encode on this host; 640x360@15 sustains ~12-15 fps, 1280x720 is encoder/CPU limited.",
  };
  result.latencyVerdict = !t1.latency
    ? "no-samples"
    : t1.latency.p50 <= 150
      ? "good"
      : t1.latency.p50 <= 400
        ? "acceptable"
        : "high";

  assertOk("pc-connected", () => assert.equal(t1.pcState, "connected"));
  assertOk("ice-connected", () => assert.ok(["connected", "completed"].includes(t1.iceState), t1.iceState));
  assertOk("dtls-connected", () => assert.equal(t1.dtlsState, "connected"));
  assertOk("nominated-udp-pair", () => {
    assert.ok(t1.selectedPair, "no nominated candidate pair");
    assert.equal(t1.selectedPair.state, "succeeded");
    assert.equal(t1.localCandidate?.protocol, "udp", JSON.stringify(t1.localCandidate));
    assert.ok(
      ["host", "srflx", "prflx"].includes(t1.localCandidate?.candidateType),
      `unexpected local candidate ${JSON.stringify(t1.localCandidate)}`,
    );
    assert.equal(t1.remoteCandidate?.protocol, "udp");
  });
  assertOk("data-channel-rtt", () => {
    assert.equal(t1.dc.state, "open");
    assert.ok(t1.dc.rttMs != null && t1.dc.rttMs >= 0, "no RTT");
  });

  if (ENGINE === "wrtc") {
    assertOk("video-flowing", () =>
      assert.ok(decodedDelta >= MIN_DECODED_FRAMES_6S, `decoded ${decodedDelta} frames in ${elapsed}s (min ${MIN_DECODED_FRAMES_6S})`),
    );
    assertOk("video-fps-recordable", () =>
      assert.ok(measuredFps > 0 && measuredFps <= MAX_REASONABLE_FPS, `fps=${measuredFps}`),
    );
    assertOk("video-bitrate", () => assert.ok(measuredKbps >= MIN_KBPS, `kbps=${measuredKbps} (min ${MIN_KBPS})`));
    assertOk("video-resolution", () => {
      assert.deepEqual(t1.frameSize, [POC_WIDTH, POC_HEIGHT]);
    });
    assertOk("frame-latency", () => {
      assert.ok(t1.latency && t1.latency.n >= 5, `latency samples=${t1.latency?.n}`);
      assert.ok(t1.latency.p50 >= 0 && t1.latency.p50 < MAX_P50_MS, `p50=${t1.latency.p50}ms (max ${MAX_P50_MS})`);
      assert.ok(t1.latency.p95 < MAX_P95_MS, `p95=${t1.latency.p95}ms (max ${MAX_P95_MS})`);
    });
    assertOk("stun-candidate", () => assert.ok(t1.candidateTypes.srflx > 0, "no srflx candidate gathered"));
  }

  if (ENGINE === "wrtc") {
    assertOk("node-sent-video", () => {
      const s = serverStatsBeforeKill.sessions?.[0];
      assert.ok(s, "no node session");
      assert.ok(s.metrics.framesWritten > 10, `framesWritten=${s.metrics.framesWritten}`);
    });
  }

  // ---- forced disconnect + reconnect ----
  const before = await snapshot();
  const kill = await (await fetch(`${base}/control/kill`, { method: "POST" })).json();
  result.kill = kill;

  await page.waitForFunction(`window.__poc.reconnects >= 1`, null, { timeout: 15000 });

  const frameTarget = before.totalFramesPresented + (ENGINE === "wrtc" ? 3 : 0);
  await page.waitForFunction(
    `(() => { const p = window.__poc; return !!p && p.state === 'connected' && p.pcState === 'connected'; })()`,
    null,
    { timeout: 30000 },
  );
  if (ENGINE === "wrtc") {
    await page.waitForFunction(`window.__poc.totalFramesPresented >= ${frameTarget}`, null, { timeout: 45000 });
  }
  await sleep(1500);
  const afterReconnect = await snapshot();

  result.samples.afterReconnect = afterReconnect;
  result.reconnect = {
    disconnectReason: afterReconnect.lastDisconnectReason,
    reconnects: afterReconnect.reconnects,
    framesAfterReconnect: afterReconnect.totalFramesPresented - before.totalFramesPresented,
  };

  assertOk("reconnect-happened", () => assert.ok(afterReconnect.reconnects >= 1));
  assertOk("reconnect-connected", () => assert.equal(afterReconnect.state, "connected"));
  if (ENGINE === "wrtc") {
    assertOk("frames-after-reconnect", () =>
      assert.ok(
        afterReconnect.totalFramesPresented > before.totalFramesPresented + 2,
        `frames ${before.totalFramesPresented} -> ${afterReconnect.totalFramesPresented}`,
      ),
    );
  }

  result.serverStatsFinal = await (await fetch(`${base}/stats`)).json();
  assertOk("stun-server-served", () => {
    if (!result.serverStatsFinal.stun) return; // STUN disabled
    assert.ok(result.serverStatsFinal.stun.requests > 0, "STUN server received no binding requests");
    assert.ok(result.serverStatsFinal.stun.responses > 0, "STUN server sent no responses");
  });

  result.ok = true;
  console.log("\n=== RESULT ===");
  console.log(JSON.stringify(result.assertions, null, 2));
  console.log(JSON.stringify(result.measured, null, 2));
  console.log(JSON.stringify(result.reconnect, null, 2));
} catch (err) {
  result.error = String(err?.stack || err);
  try {
    await page?.screenshot({ path: path.join(RESULTS, `fail-${ENGINE}-${RUN_ID}.png`), fullPage: true });
  } catch {
    /* page may be gone */
  }
  try {
    result.failureState = await page?.evaluate(() => {
      const p = window.__poc;
      if (!p) return null;
      return {
        state: p.state,
        pcState: p.pcState,
        iceState: p.iceState,
        dtlsState: p.dtlsState,
        candidateTypes: p.candidateTypes,
        totalFramesPresented: p.totalFramesPresented,
        framesDecoded: p.framesDecoded,
        fps: p.fps,
        bitrateKbps: p.bitrateKbps,
        latency: p.latencySummary(),
        dc: { ...p.dc },
        reconnects: p.reconnects,
        errors: p.errors.slice(-5),
        log: p.log.slice(-12),
      };
    });
  } catch {
    /* page may be gone */
  }
  console.error("\nE2E FAILED:", result.error);
  process.exitCode = 1;
} finally {
  await fs.mkdir(RESULTS, { recursive: true });
  result.serverLog = serverLog.slice(-8000);
  const outFile = path.join(RESULTS, `e2e-${ENGINE}-${RUN_ID}.json`);
  await fs.writeFile(outFile, JSON.stringify(result, null, 2));
  console.log(`\nwrote ${path.relative(ROOT, outFile)}`);
  try {
    await browser?.close();
  } catch {
    /* ignore */
  }
  if (server) {
    server.kill();
    await sleep(300);
  }
}
