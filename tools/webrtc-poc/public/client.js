/**
 * Browser side of the WebRTC POC.
 *
 * Responsibilities:
 *  - open the signaling WebSocket and negotiate a real RTCPeerConnection
 *  - receive the Node video track (libwebrtc engine) and decode the barcode
 *    timestamp out of the *decoded pixels* to measure end-to-end latency
 *  - exchange data-channel telemetry to measure one-way delay and RTT
 *  - sample getStats() for ICE/DTLS/candidate-pair/bitrate truth
 *  - detect connection loss and reconnect with backoff
 *
 * Everything is exposed on window.__poc so Playwright can assert on real state.
 */
import { decodeBits, unwrapLatency } from "/testpattern.mjs";

const params = new URLSearchParams(location.search);
const useVideo = params.get("video") !== "0";
const stunUrl = params.get("stun") ?? "stun:127.0.0.1:3478";
const iceServers = stunUrl === "none" ? [] : [{ urls: stunUrl }];
const MAX_RECONNECTS = Number(params.get("maxReconnects") ?? 25);
const RECONNECT_BASE_MS = Number(params.get("reconnectBaseMs") ?? 250);

const video = document.getElementById("video");
const canvas = document.createElement("canvas");
const ctx = canvas.getContext("2d", { willReadFrequently: true });

const state = {
  engine: null,
  useVideo,
  stunUrl,
  state: "idle",
  pcState: "new",
  iceState: "new",
  iceGatheringState: "new",
  dtlsState: null,
  everConnected: false,
  connectedAt: null,
  reconnects: 0,
  lastDisconnectReason: null,
  totalFramesPresented: 0,
  framesPresented: 0,
  frameTimes: [],
  fps: 0,
  bitrateKbps: 0,
  bytesReceived: 0,
  framesDecoded: 0,
  framesReceived: 0,
  packetsLost: 0,
  jitterMs: 0,
  frameWidth: 0,
  frameHeight: 0,
  latencySamples: [],
  lastLatencyMs: null,
  lastBarcodeStamp: null,
  barcodeDecodes: 0,
  barcodeFailures: 0,
  candidateTypes: { host: 0, srflx: 0, prflx: 0, relay: 0 },
  candidateLines: [],
  selectedPair: null,
  stunServerSeen: false,
  dc: { state: "closed", rttMs: null, oneWayMs: null, messages: 0, lastSeq: null },
  transport: {},
  errors: [],
  log: [],
  latencySummary() {
    const s = [...state.latencySamples].sort((a, b) => a - b);
    if (!s.length) return null;
    const q = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
    return { n: s.length, min: s[0], p50: q(0.5), p95: q(0.95), max: s[s.length - 1] };
  },
};
window.__poc = state;

function log(event, detail = "") {
  const entry = { at: new Date().toISOString(), t: Date.now(), event, detail };
  state.log.push(entry);
  if (state.log.length > 300) state.log.shift();
  const ol = document.getElementById("log");
  if (ol) {
    const li = document.createElement("li");
    li.textContent = `${new Date(entry.t).toLocaleTimeString()} ${event}${detail ? " — " + detail : ""}`;
    ol.prepend(li);
    while (ol.children.length > 40) ol.lastChild.remove();
  }
}

function fail(message) {
  state.errors.push({ at: Date.now(), message });
  log("error", message);
}

let pc = null;
let ws = null;
let dc = null;
let reconnectTimer = null;
let watchdog = null;
let statsTimer = null;
let rttTimer = null;
let uiTimer = null;
let generation = 0;
let stopped = false;
let disconnectedAt = null;

function wsUrl() {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${location.host}/signal`;
}

function teardown() {
  clearInterval(statsTimer);
  clearInterval(rttTimer);
  statsTimer = rttTimer = null;
  if (dc) {
    try {
      dc.close();
    } catch {
      /* ignore */
    }
    dc = null;
  }
  if (pc) {
    try {
      pc.close();
    } catch {
      /* ignore */
    }
    pc = null;
  }
  if (ws) {
    try {
      ws.onclose = null;
      ws.close();
    } catch {
      /* ignore */
    }
    ws = null;
  }
}

function scheduleReconnect(reason) {
  if (stopped || reconnectTimer) return;
  if (state.reconnects >= MAX_RECONNECTS) {
    state.state = "gave-up";
    fail(`reconnect limit reached (${MAX_RECONNECTS})`);
    return;
  }
  state.reconnects += 1;
  state.lastDisconnectReason = reason;
  const delay = Math.min(2000, RECONNECT_BASE_MS * 2 ** (state.reconnects - 1));
  log("reconnect-scheduled", `${reason} in ${delay}ms (attempt ${state.reconnects})`);
  teardown();
  state.state = "reconnecting";
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

async function connect() {
  if (stopped) return;
  const gen = ++generation;
  teardown();
  state.state = "connecting";
  state.pcState = "new";
  state.iceState = "new";
  state.iceGatheringState = "new";
  state.dtlsState = null;
  state.framesPresented = 0;
  state.frameTimes = [];
  state.fps = 0;
  state.bytesReceived = 0;
  state.framesDecoded = 0;
  state.framesReceived = 0;
  state.packetsLost = 0;
  state.bitrateKbps = 0;
  state.selectedPair = null;
  state.dc = { state: "closed", rttMs: null, oneWayMs: null, messages: 0, lastSeq: null };

  log("connect", `generation ${gen}`);

  ws = new WebSocket(wsUrl());
  ws.onopen = async () => {
    if (gen !== generation) return;
    try {
      await negotiate(gen);
    } catch (err) {
      fail(`negotiate: ${String(err?.stack || err)}`);
      scheduleReconnect("negotiate-failed");
    }
  };
  ws.onmessage = (event) => onSignal(JSON.parse(event.data), gen);
  ws.onerror = () => fail("signaling socket error");
  ws.onclose = (event) => {
    if (gen !== generation || stopped) return;
    log("ws-closed", `code=${event.code}`);
    scheduleReconnect(`ws-closed:${event.code}`);
  };
}

async function negotiate(gen) {
  const peer = new RTCPeerConnection({ iceServers, bundlePolicy: "max-bundle" });
  pc = peer;

  peer.onicecandidate = (event) => {
    if (!event.candidate || gen !== generation) return;
    const line = event.candidate.candidate;
    const type = /typ (\w+)/.exec(line)?.[1];
    if (type) {
      state.candidateTypes[type] = (state.candidateTypes[type] || 0) + 1;
      state.candidateLines.push(line);
      if (type === "srflx") state.stunServerSeen = true;
      log("ice-candidate", type);
    }
    ws?.send(JSON.stringify({ type: "candidate", candidate: event.candidate.toJSON?.() ?? event.candidate }));
  };
  peer.onicecandidateerror = (event) => fail(`ice-candidate-error ${event.errorCode}: ${event.errorText}`);
  peer.onicegatheringstatechange = () => {
    state.iceGatheringState = peer.iceGatheringState;
    log("ice-gathering", peer.iceGatheringState);
  };
  peer.oniceconnectionstatechange = () => {
    state.iceState = peer.iceConnectionState;
    log("ice-state", peer.iceConnectionState);
  };
  peer.onconnectionstatechange = () => {
    state.pcState = peer.connectionState;
    log("pc-state", peer.connectionState);
    if (peer.connectionState === "connected") {
      state.everConnected = true;
      state.connectedAt = Date.now();
      state.state = "connected";
      disconnectedAt = null;
    }
    if (peer.connectionState === "failed") scheduleReconnect("pc-failed");
    if (peer.connectionState === "disconnected") disconnectedAt = Date.now();
  };
  peer.ontrack = (event) => {
    const [stream] = event.streams;
    video.srcObject = stream ?? new MediaStream([event.track]);
    video.play().catch((err) => fail(`video.play: ${String(err)}`));
    log("track", `${event.track.kind} ${event.track.id}`);
    // Low-latency hint: shrink Chrome's playout buffer when the API exists.
    try {
      for (const receiver of peer.getReceivers()) {
        if ("jitterBufferTarget" in receiver) {
          receiver.jitterBufferTarget = 0;
          state.jitterBufferTarget = "set:0";
        }
      }
    } catch (err) {
      state.jitterBufferTarget = `unavailable: ${String(err)}`;
    }
    log("jitter-buffer", state.jitterBufferTarget ?? "not-applied");
    startFrameObserver(gen);
  };

  if (useVideo) peer.addTransceiver("video", { direction: "recvonly" });

  dc = peer.createDataChannel("telemetry", { ordered: true });
  setupDataChannel(dc);

  const offer = await peer.createOffer();
  await peer.setLocalDescription(offer);
  ws.send(JSON.stringify({ type: "offer", sdp: peer.localDescription.sdp, video: useVideo }));
  log("offer-sent", `${peer.localDescription.sdp.length} bytes`);

  startStats(peer);
  startRtt();
  startWatchdog(gen);
}

function onSignal(msg, gen) {
  if (gen !== generation) return;
  switch (msg.type) {
    case "hello":
      state.engine = msg.engine;
      state.versions = msg.versions;
      log("hello", `${msg.engine} node=${msg.versions?.node}`);
      break;
    case "answer":
      if (!pc) return;
      pc.setRemoteDescription({ type: "answer", sdp: msg.sdp })
        .then(() => log("answer-applied"))
        .catch((err) => fail(`setRemoteDescription: ${String(err)}`));
      break;
    case "candidate":
      if (!pc) return;
      pc.addIceCandidate(msg.candidate).catch((err) => fail(`addIceCandidate: ${String(err)}`));
      break;
    case "state":
      if (msg.kind === "connection") state.pcState = msg.state;
      if (msg.kind === "ice") state.iceState = msg.state;
      log(`node-${msg.kind}`, msg.state);
      break;
    case "dc":
      log("node-dc", msg.state);
      break;
    case "iceError":
      fail(`node-ice-error: ${msg.message}`);
      break;
    case "error":
      fail(`node: ${msg.message}`);
      break;
  }
}

function setupDataChannel(channel) {
  channel.onopen = () => {
    state.dc.state = "open";
    log("dc-open");
  };
  channel.onclose = () => {
    state.dc.state = "closed";
    log("dc-closed");
  };
  channel.onmessage = (event) => {
    state.dc.messages++;
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (msg.type === "telemetry") {
      state.dc.lastSeq = msg.seq;
      state.dc.oneWayMs = Date.now() - msg.ts;
      channel.send(JSON.stringify({ type: "ack", seq: msg.seq, nodeTs: msg.ts }));
    } else if (msg.type === "pong") {
      state.dc.rttMs = Date.now() - msg.t;
      try {
        ws?.send(JSON.stringify({ type: "rtt", rttMs: state.dc.rttMs }));
      } catch {
        /* ignore */
      }
    }
  };
}

function startRtt() {
  clearInterval(rttTimer);
  let seq = 0;
  rttTimer = setInterval(() => {
    if (dc?.readyState === "open") {
      dc.send(JSON.stringify({ type: "ping", seq: ++seq, t: Date.now() }));
    }
  }, 500);
}

function startStats(peer) {
  clearInterval(statsTimer);
  let prevBytes = 0;
  let prevAt = Date.now();
  statsTimer = setInterval(async () => {
    if (peer.connectionState === "closed") return;
    let report;
    try {
      report = await peer.getStats();
    } catch {
      return;
    }
    const localCandidates = new Map();
    const remoteCandidates = new Map();
    report.forEach((entry) => {
      if (entry.type === "inbound-rtp" && entry.kind === "video") {
        state.bytesReceived = entry.bytesReceived ?? state.bytesReceived;
        state.framesDecoded = entry.framesDecoded ?? 0;
        state.framesReceived = entry.framesReceived ?? 0;
        state.packetsLost = entry.packetsLost ?? 0;
        state.jitterMs = Math.round((entry.jitter ?? 0) * 1000);
        state.frameWidth = entry.frameWidth ?? 0;
        state.frameHeight = entry.frameHeight ?? 0;
        const now = Date.now();
        const dt = (now - prevAt) / 1000;
        if (dt > 0 && prevBytes > 0) {
          state.bitrateKbps = Math.round(((entry.bytesReceived - prevBytes) * 8) / dt / 1000);
        }
        prevBytes = entry.bytesReceived;
        prevAt = now;
      }
      if (entry.type === "transport") {
        state.dtlsState = entry.dtlsState ?? state.dtlsState;
        state.transport = {
          dtlsState: entry.dtlsState ?? null,
          iceState: entry.iceState ?? null,
          bytesSent: entry.bytesSent ?? null,
          bytesReceived: entry.bytesReceived ?? null,
          selectedCandidatePairId: entry.selectedCandidatePairId ?? null,
        };
        state.selectedPairId = entry.selectedCandidatePairId ?? null;
      }
      if (entry.type === "candidate-pair" && entry.nominated && entry.state === "succeeded") {
        state.selectedPair = {
          state: entry.state,
          currentRoundTripTime: entry.currentRoundTripTime ?? null,
          availableOutgoingBitrate: entry.availableOutgoingBitrate ?? null,
          bytesReceived: entry.bytesReceived ?? null,
          bytesSent: entry.bytesSent ?? null,
          localCandidateId: entry.localCandidateId,
          remoteCandidateId: entry.remoteCandidateId,
        };
      }
      if (entry.type === "local-candidate") {
        localCandidates.set(entry.id, {
          id: entry.id,
          candidateType: entry.candidateType,
          protocol: entry.protocol,
          address: entry.address,
          port: entry.port,
          networkType: entry.networkType ?? null,
        });
      }
      if (entry.type === "remote-candidate") {
        remoteCandidates.set(entry.id, {
          id: entry.id,
          candidateType: entry.candidateType,
          protocol: entry.protocol,
          address: entry.address,
          port: entry.port,
        });
      }
    });

    if (state.selectedPair) {
      state.localCandidate = localCandidates.get(state.selectedPair.localCandidateId) ?? null;
      state.remoteCandidate = remoteCandidates.get(state.selectedPair.remoteCandidateId) ?? null;
    }
  }, 1000);
}

function startFrameObserver(gen) {
  if (!useVideo) return;
  const onFrame = (now) => {
    if (gen !== generation) return;
    state.totalFramesPresented++;
    state.framesPresented++;
    state.frameTimes.push(now);
    if (state.frameTimes.length > 180) state.frameTimes.shift();
    const span = state.frameTimes.length > 1 ? now - state.frameTimes[0] : 0;
    if (span > 0) state.fps = Math.round(((state.frameTimes.length - 1) * 10000) / span) / 10;
    decodeLatency();
    video.requestVideoFrameCallback(onFrame);
  };
  video.requestVideoFrameCallback(onFrame);
}

/**
 * Pull the barcode out of the decoded frame. This is the only latency number
 * we trust: it is read from pixels that actually reached the browser.
 */
function decodeLatency() {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return;
  const stripH = 56;
  const stripY = 8;
  if (canvas.width !== w) {
    canvas.width = w;
    canvas.height = stripH;
  }
  try {
    ctx.drawImage(video, 0, stripY, w, stripH, 0, 0, w, stripH);
  } catch {
    return;
  }
  const pixels = ctx.getImageData(0, 0, w, stripH).data;
  const luma = (x, y) => {
    const i = (y * w + x) * 4;
    return 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
  };
  const blockW = Math.floor(w / 16);
  if (blockW < 4) return;
  const stamp = decodeBits(luma, { width: w, blockW, stripY: 0, stripH });
  state.lastBarcodeStamp = stamp;
  state.barcodeDecodes++;
  const delta = unwrapLatency(stamp, Date.now() % 65536);
  if (delta >= 0 && delta < 5000) {
    state.lastLatencyMs = delta;
    state.latencySamples.push(delta);
    if (state.latencySamples.length > 3000) state.latencySamples.shift();
  } else {
    state.barcodeFailures++;
  }
}

function startWatchdog(gen) {
  clearInterval(watchdog);
  watchdog = setInterval(() => {
    if (gen !== generation) return;
    if (!pc) return;
    if (pc.connectionState === "disconnected" && disconnectedAt && Date.now() - disconnectedAt > 2500) {
      scheduleReconnect("pc-disconnected");
    }
  }, 500);
}

function render() {
  const set = (id, text, cls) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.className = "v" + (cls ? " " + cls : "");
  };
  set("m-state", state.state, state.state === "connected" ? "ok" : state.state === "gave-up" ? "bad" : "warn");
  set("m-ice", state.iceState, state.iceState === "connected" ? "ok" : "");
  set("m-dtls", state.dtlsState ?? "—", state.dtlsState === "connected" ? "ok" : "");
  set("m-fps", state.fps ? state.fps.toFixed(1) : "—");
  set("m-kbps", state.bitrateKbps ? `${state.bitrateKbps} kbps` : "—");
  set("m-frames", `${state.framesDecoded} / ${state.totalFramesPresented} shown`);
  const lat = state.latencySummary();
  set("m-lat", lat ? `${lat.p50} ms` : "—", lat && lat.p50 < 200 ? "ok" : "");
  set("m-rtt", state.dc.rttMs != null ? `${state.dc.rttMs} ms` : "—");
  set("m-stun", state.candidateTypes.srflx ? `yes (${state.candidateTypes.srflx})` : "no", state.candidateTypes.srflx ? "ok" : "warn");
  set("m-recon", String(state.reconnects), state.reconnects ? "warn" : "");

  const rows = [
    ["engine", state.engine ?? "—"],
    ["candidates", Object.entries(state.candidateTypes).filter(([, n]) => n).map(([k, n]) => `${k}:${n}`).join(" ") || "—"],
    ["selected pair", state.selectedPair ? `${state.selectedPair.localCandidateId} ⇄ ${state.selectedPair.remoteCandidateId}` : "—"],
    ["pair RTT", state.selectedPair?.currentRoundTripTime != null ? `${(state.selectedPair.currentRoundTripTime * 1000).toFixed(1)} ms` : "—"],
    ["packets lost", String(state.packetsLost)],
    ["jitter", `${state.jitterMs} ms`],
    ["decoded size", state.frameWidth ? `${state.frameWidth}×${state.frameHeight}` : "—"],
    ["dc one-way", state.dc.oneWayMs != null ? `${state.dc.oneWayMs} ms` : "—"],
    ["barcode decodes", `${state.barcodeDecodes} (fail ${state.barcodeFailures})`],
    ["latency samples", String(state.latencySamples.length)],
    ["reconnects", String(state.reconnects)],
    ["last disconnect", state.lastDisconnectReason ?? "—"],
  ];
  const table = document.getElementById("details");
  if (table) {
    table.innerHTML = rows
      .map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`)
      .join("");
  }
}

uiTimer = setInterval(render, 500);
window.addEventListener("beforeunload", () => {
  stopped = true;
  teardown();
  clearInterval(uiTimer);
});

connect();
