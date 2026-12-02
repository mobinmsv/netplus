/**
 * WebRTC POC signaling + media server (Node 22, Windows).
 *
 * HTTP:  static client, /healthz, /stats, /control/kill
 * WS:    /signal  (offer/answer/candidate trickle; browser is the offerer)
 *
 * The Node side is the answerer. It generates an I420 test pattern, encodes it
 * with libwebrtc (@roamhq/wrtc) or, for the werift engine, runs data-channel
 * only. Nothing here touches NetPlus application code.
 */
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

import { createStunServer } from "./stun-server.mjs";
import { createTestPattern } from "./testpattern.mjs";
import * as wrtcEngine from "./peers/wrtc-peer.mjs";
import * as weriftEngine from "./peers/werift-peer.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const PUBLIC_DIR = path.join(ROOT, "public");

const ENGINES = { wrtc: wrtcEngine, werift: weriftEngine };
const ENGINE_NAME = process.env.WEBRTC_POC_ENGINE || "wrtc";
const ENGINE = ENGINES[ENGINE_NAME];

if (!ENGINE) {
  console.error(`Unknown WEBRTC_POC_ENGINE='${ENGINE_NAME}'. Use one of: ${Object.keys(ENGINES).join(", ")}`);
  process.exit(1);
}

const PORT = Number(process.env.PORT || 8899);
const HOST = process.env.HOST || "127.0.0.1";
const FPS = Number(process.env.POC_FPS || 30);
const STUN_PORT = Number(process.env.POC_STUN_PORT || 3478);
const STUN_ENABLED = process.env.POC_STUN !== "0";

const pattern = createTestPattern({
  width: Number(process.env.POC_WIDTH || 1280),
  height: Number(process.env.POC_HEIGHT || 720),
});
const sessions = new Map();
const stun = STUN_ENABLED ? createStunServer({ port: STUN_PORT, host: HOST }) : null;

async function packageVersion(pkg) {
  try {
    const raw = await fs.readFile(path.join(ROOT, "node_modules", pkg, "package.json"), "utf8");
    return JSON.parse(raw).version;
  } catch {
    return null;
  }
}

const versions = {
  node: process.version,
  engine: ENGINE_NAME,
  wrtc: await packageVersion("@roamhq/wrtc"),
  werift: await packageVersion("werift"),
  ws: await packageVersion("ws"),
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);

  if (url.pathname === "/healthz") {
    return json(res, 200, { ok: true, engine: ENGINE_NAME, versions, stun: stun?.stats ?? null });
  }

  if (url.pathname === "/stats") {
    return json(res, 200, {
      engine: ENGINE_NAME,
      versions,
      stun: stun?.stats ?? null,
      sessions: [...sessions.values()].map((s) => ({
        id: s.id,
        createdAt: s.createdAt,
        candidateTypes: s.candidateTypes,
        lastConnectionState: s.lastState,
        metrics: s.peer.metrics,
        dataChannel: {
          received: s.dcReceived,
          sent: s.dcSent,
          lastRttMs: s.lastRttMs,
          lastOneWayMs: s.lastOneWayMs,
        },
        transportStats: s.transportStats,
      })),
    });
  }

  if (url.pathname === "/control/kill" && req.method === "POST") {
    let closed = 0;
    for (const session of sessions.values()) {
      closed++;
      session.peer.close();
      try {
        session.ws.close(1011, "poc: forced disconnect");
      } catch {
        /* ignore */
      }
    }
    sessions.clear();
    return json(res, 200, { closed });
  }

  if (url.pathname === "/" || url.pathname === "/index.html") {
    const html = await fs.readFile(path.join(PUBLIC_DIR, "index.html"), "utf8");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    return res.end(html);
  }

  if (url.pathname === "/client.js") {
    const js = await fs.readFile(path.join(PUBLIC_DIR, "client.js"), "utf8");
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
    return res.end(js);
  }

  if (url.pathname === "/testpattern.mjs") {
    const js = await fs.readFile(path.join(HERE, "testpattern.mjs"), "utf8");
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
    return res.end(js);
  }

  if (url.pathname === "/favicon.ico") {
    res.writeHead(204);
    return res.end();
  }

  json(res, 404, { error: "not found" });
});

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

const wss = new WebSocketServer({ server, path: "/signal", maxPayload: 1 << 20 });

wss.on("connection", (ws) => {
  const id = randomUUID();
  let session = null;
  let pendingCandidates = [];

  const send = (msg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };

  const ensureSession = (video) => {
    const peer = ENGINE.createPeer({
      video,
      onIceCandidate: (candidate) => send({ type: "candidate", candidate }),
      onIceCandidateError: (err) => send({ type: "iceError", message: String(err?.errorText || err) }),
      onStateChange: (kind, state) => {
        if (session) session.lastState = { kind, state, at: Date.now() };
        send({ type: "state", kind, state });
      },
      onDataChannel: (dc) => {
        dc.onopen = () => send({ type: "dc", state: "open" });
        dc.onclose = () => send({ type: "dc", state: "closed" });
      },
      onData: (raw) => {
        if (!session) return;
        session.dcReceived++;
        let msg;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (msg.type === "ack") {
          const oneWay = Date.now() - msg.nodeTs;
          session.lastOneWayMs = oneWay;
          session.oneWaySamples.push(oneWay);
          if (session.oneWaySamples.length > 600) session.oneWaySamples.shift();
        }
        if (msg.type === "ping") {
          session.dcSent++;
          session.peer.sendData(JSON.stringify({ type: "pong", seq: msg.seq, t: msg.t }));
        }
      },
    });

    session = {
      id,
      peer,
      ws,
      createdAt: new Date().toISOString(),
      candidateTypes: { host: 0, srflx: 0, prflx: 0, relay: 0 },
      lastState: null,
      dcReceived: 0,
      dcSent: 0,
      lastRttMs: null,
      lastOneWayMs: null,
      oneWaySamples: [],
      transportStats: null,
      timer: null,
      statsTimer: null,
    };
    sessions.set(id, session);

    const frameMs = 1000 / FPS;
    let nextAt = Date.now() + frameMs;
    const pump = () => {
      const now = Date.now();
      // If we fell behind (slow encode), resync instead of queueing frames.
      if (now > nextAt + frameMs) nextAt = now;
      try {
        peer.sendFrame(pattern.render(now));
      } catch (err) {
        send({ type: "error", message: `sendFrame failed: ${String(err)}` });
      }
      nextAt += frameMs;
      session.timer = setTimeout(pump, Math.max(0, nextAt - Date.now()));
      session.timer.unref?.();
    };
    session.timer = setTimeout(pump, frameMs);
    session.timer.unref?.();

    let telemetrySeq = 0;
    session.telemetryTimer = setInterval(() => {
      session.dcSent++;
      peer.sendData(
        JSON.stringify({
          type: "telemetry",
          seq: ++telemetrySeq,
          ts: Date.now(),
          frames: peer.metrics.framesWritten,
          engine: ENGINE_NAME,
        }),
      );
    }, 100);
    session.telemetryTimer.unref?.();

    session.statsTimer = setInterval(async () => {
      const report = await peer.getStats();
      session.transportStats = summarizeStats(report);
    }, 1000);
    session.statsTimer.unref?.();
  };

  ws.on("message", async (data) => {
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return send({ type: "error", message: "invalid json" });
    }

    try {
      if (msg.type === "hello") {
        return send({ type: "hello", engine: ENGINE_NAME, versions, stun: stun?.stats ?? null });
      }

      if (msg.type === "offer") {
        if (session) return send({ type: "error", message: "offer already received" });
        ensureSession(Boolean(msg.video));
        const answer = await session.peer.acceptOffer({ type: "offer", sdp: msg.sdp });
        for (const candidate of pendingCandidates) {
          await session.peer.addIceCandidate(candidate).catch(() => {});
        }
        pendingCandidates = [];
        return send({ type: "answer", sdp: answer.sdp });
      }

      if (msg.type === "candidate" && msg.candidate) {
        const type = /typ (\w+)/.exec(msg.candidate.candidate || "")?.[1];
        if (type && session) session.candidateTypes[type] = (session.candidateTypes[type] || 0) + 1;
        if (!session) return pendingCandidates.push(msg.candidate);
        return await session.peer.addIceCandidate(msg.candidate).catch((err) =>
          send({ type: "error", message: `addIceCandidate: ${String(err)}` }),
        );
      }

      if (msg.type === "rtt") {
        if (session) session.lastRttMs = msg.rttMs;
        return;
      }

      if (msg.type === "bye") {
        return ws.close(1000, "bye");
      }
    } catch (err) {
      send({ type: "error", message: String(err?.stack || err) });
    }
  });

  ws.on("close", () => {
    if (!session) return;
    clearTimeout(session.timer);
    clearInterval(session.telemetryTimer);
    clearInterval(session.statsTimer);
    session.peer.close();
    sessions.delete(id);
  });
});

function summarizeStats(report) {
  if (!report) return null;
  const entries = typeof report.forEach === "function" ? [] : Object.values(report);
  if (typeof report.forEach === "function") report.forEach((v) => entries.push(v));

  const out = { at: Date.now(), outbound: null, transport: null };
  for (const entry of entries) {
    if (entry.type === "outbound-rtp" && entry.kind === "video") {
      out.outbound = {
        bytesSent: entry.bytesSent ?? null,
        packetsSent: entry.packetsSent ?? null,
        framesEncoded: entry.framesEncoded ?? null,
        qualityLimitationReason: entry.qualityLimitationReason ?? null,
        targetBitrate: entry.targetBitrate ?? null,
      };
    }
    if (entry.type === "transport") {
      out.transport = {
        dtlsState: entry.dtlsState ?? null,
        iceState: entry.iceState ?? null,
        bytesSent: entry.bytesSent ?? null,
        bytesReceived: entry.bytesReceived ?? null,
      };
    }
  }
  return out;
}

const stunInfo = stun ? await stun.start() : null;
server.listen(PORT, HOST, () => {
  console.log(
    JSON.stringify({
      event: "listening",
      url: `http://${HOST}:${PORT}/`,
      engine: ENGINE_NAME,
      versions,
      stun: stunInfo ? `stun:${HOST}:${STUN_PORT}` : "disabled",
      pid: process.pid,
    }),
  );
});

const shutdown = async () => {
  for (const session of sessions.values()) {
    clearTimeout(session.timer);
    clearInterval(session.telemetryTimer);
    clearInterval(session.statsTimer);
    session.peer.close();
  }
  sessions.clear();
  wss.close();
  await new Promise((resolve) => server.close(resolve));
  if (stun) await stun.close();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
