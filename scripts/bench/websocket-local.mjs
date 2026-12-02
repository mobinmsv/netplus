/**
 * Local WebSocket transport measurement against the real Windows agent.
 * This measures frame delivery + WS ping RTT on loopback. It is NOT an
 * input-to-photon or RDP/WebRTC comparison.
 */
import { mkdir, writeFile } from "node:fs/promises";

const BASE = "http://127.0.0.1:8080";
let cookie = "";
let csrf = "";
let csrfCookie = "";
function absorb(response) {
  for (const raw of response.headers.getSetCookie?.() ?? []) {
    const [pair] = raw.split(";");
    const [name, ...rest] = pair.split("=");
    const value = rest.join("=");
    if (name === "np_session") cookie = `np_session=${value}`;
    if (name === "np_csrf") {
      csrf = value;
      csrfCookie = `np_csrf=${value}`;
    }
  }
}
async function request(path, { method = "GET", body } = {}) {
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = [cookie, csrfCookie].filter(Boolean).join("; ");
  if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
  const response = await fetch(`${BASE}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  absorb(response);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

const password = process.env.USER_PASSWORD;
if (!password) throw new Error("Set USER_PASSWORD for the local benchmark fixture");
await request("/auth/login", { method: "POST", body: { identifier: process.env.USER_EMAIL ?? "user.a@netplus.local", password } });
const apps = await request("/portal/applications");
const app = apps.applications.find((item) => item.name === "App_A");
if (!app) throw new Error("App_A is not assigned to user.a in the dev fixture");
const launch = await request(`/portal/applications/${app.id}/launch`, { method: "POST" });
const sessionId = launch.sessionId;
const ws = new WebSocket(`ws://127.0.0.1:8080/ws/session/${sessionId}?token=${encodeURIComponent(launch.wsToken)}`);
ws.binaryType = "arraybuffer";
const received = [];
const pings = [];
let firstFrameAt = null;
let lastFrameAt = null;
await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error("no frames received")), 15000);
  ws.onmessage = (event) => {
    if (event.data instanceof ArrayBuffer) {
      const now = performance.now();
      if (firstFrameAt === null) {
        firstFrameAt = now;
        clearTimeout(timeout);
        resolve();
      }
      lastFrameAt = now;
      received.push({ at: now, bytes: event.data.byteLength });
    }
  };
  ws.onerror = () => reject(new Error("websocket error"));
});
// collect 10 seconds of frames
const start = performance.now();
const pingTimer = setInterval(() => {
  const at = performance.now();
  pings.push(at);
  ws.send(JSON.stringify({ type: "ping", ts: Date.now() }));
}, 1000);
ws.onmessage = (event) => {
  if (event.data instanceof ArrayBuffer) {
    received.push({ at: performance.now(), bytes: event.data.byteLength });
  } else {
    try {
      const message = JSON.parse(event.data);
      if (message.type === "pong" && pings.length) {
        pings[pings.length - 1] = performance.now() - pings[pings.length - 1];
      }
    } catch {
      /* ignore */
    }
  }
};
await new Promise((resolve) => setTimeout(resolve, 10_000));
clearInterval(pingTimer);
// Wait up to 1.2s for the final pong.
await new Promise((resolve) => setTimeout(resolve, 1200));
ws.close();
await request(`/portal/sessions/${sessionId}`, { method: "DELETE" }).catch(() => undefined);

const frames = received;
const duration = (frames[frames.length - 1].at - frames[0].at) / 1000;
const bytes = frames.reduce((sum, frame) => sum + frame.bytes, 0);
const intervals = frames.slice(1).map((frame, index) => frame.at - frames[index].at).sort((a, b) => a - b);
const pct = (values, p) => (values.length ? values[Math.min(values.length - 1, Math.floor(values.length * p))] : null);
const rtts = pings.filter((value) => typeof value === "number" && value < 5000);
const report = {
  measuredAt: new Date().toISOString(),
  environment: { host: "Windows 11 Pro build 22000", cpu: "Intel i5-3360M 4 logical", transport: "WSS loopback (127.0.0.1)", agent: "real Windows Node agent", browser: "Node WebSocket client (same frame protocol)" },
  sessionId,
  durationSeconds: Number(duration.toFixed(2)),
  frames: frames.length,
  fps: Number((frames.length / duration).toFixed(2)),
  bytes,
  bandwidthBytesPerSecond: Math.round(bytes / duration),
  frameBytesMedian: pct(frames.map((f) => f.bytes).sort((a, b) => a - b), 0.5),
  frameIntervalMs: { p50: Number((pct(intervals, 0.5) ?? 0).toFixed(1)), p95: Number((pct(intervals, 0.95) ?? 0).toFixed(1)), p99: Number((pct(intervals, 0.99) ?? 0).toFixed(1)) },
  wsPingRttMs: { samples: rtts.length, p50: Number((pct(rtts.sort((a, b) => a - b), 0.5) ?? 0).toFixed(1)), p95: Number((pct(rtts.sort((a, b) => a - b), 0.95) ?? 0).toFixed(1)) },
  caveats: [
    "Loopback only; no WAN/latency/loss shaping.",
    "Client is a Node WebSocket; browser canvas decode time is not included.",
    "No RDP or TSplus comparison; no input-to-photon measurement.",
    "Default agent quality (20 fps/JPEG 70/scale 1) because this client did not send a quality preset.",
  ],
};
await mkdir("docs/benchmarks", { recursive: true });
await writeFile("docs/benchmarks/websocket-local.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
