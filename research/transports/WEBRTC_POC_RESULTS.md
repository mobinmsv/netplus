# WebRTC transport proof — results and gaps

> **Superseded by `research/transports/WEBRTC_POC_REPORT.md` (2026-12-03).**
> That report has the final assertion policy, the 720p latency finding and the
> latest runs. This file is kept for the earlier measurement narrative.

Status: **POC VERIFIED (transport), NOT INTEGRATED (product)**
Date: 2026-12-02 · Host: Windows 11 21H2, Intel Core i5-3360M (4 threads, 2.8 GHz), 9 GB RAM
Node: v22.20.0 · Chromium: 159.0.8154.6 (Playwright headless shell build 1255)

This document is evidence, not a roadmap promise. Every number below comes from
a run in `tools/webrtc-poc/results/`, and every assertion is reproducible with
the commands in `tools/webrtc-poc/README.md`.

## 1. Library evaluation

| Library | Version | Result on Windows / Node 22 | Notes |
| --- | --- | --- | --- |
| `@roamhq/wrtc` | 0.10.0 | **Installed and working** | Native libwebrtc via prebuilt `win32-x64` N-API binary; no compiler, no node-gyp. Exposes `RTCPeerConnection`, `RTCDataChannel` and `nonstandard.RTCVideoSource`, which is what makes a real Node→browser video track possible. |
| `werift` | 0.29.3 | **Installed and working** | Pure TypeScript ICE/DTLS/SRTP/SCTP. Node `>=22` engines. Works as answerer against Chromium and peer-to-peer between two Node processes. No video encoder: media requires pre-encoded H.264/VP8 from an external source. |
| `ws` | 8.23.1 | working | Signaling only. |
| `@playwright/test` | 1.65.2 | working | Browser driver; `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`. Needed `npx playwright install chromium-headless-shell` once because the shared cache only had build 1234. |

Install was deliberately isolated from the pnpm workspace:

```
cd tools/webrtc-poc
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --no-audit --no-fund \
  @roamhq/wrtc@0.10.0 werift@0.29.3 ws@8.23.1 @playwright/test@1.65.2
# added 19 packages in 3m — no install errors
```

`pnpm-lock.yaml`, `package.json` at the repo root and the workspace packages
were not modified.

## 2. What was built

```
Chromium (offerer)                         Node 22 (answerer)
  |  WS /signal: offer / answer / candidate   |
  |------------------------------------------->|
  |  ICE (host + srflx via local STUN server)  |
  |  DTLS handshake                            |
  |<== VP8 RTP video track ====================|  @roamhq/wrtc RTCVideoSource
  |<== SCTP data channel (telemetry, ping) ====|  30 fps I420 test pattern
```

- Signaling: WebSocket, JSON, trickle ICE both directions.
- STUN: a real RFC 5389 binding server (`src/stun-server.mjs`) on
  `127.0.0.1:3478`, so srflx gathering is exercised offline and counted.
- Media: I420 frames generated in Node with a moving disc and a 16-block
  black/white barcode encoding `Date.now() % 65536`. libwebrtc encodes VP8.
- Latency: the browser decodes the barcode from **decoded pixels** with
  `canvas.getImageData`, so it measures generate → encode → network → decode →
  present, not an SDP timestamp.
- Reconnect: `POST /control/kill` closes the server peer and socket; the client
  detects it, backs off and renegotiates.

## 3. Measured results

| Run | Engine | Size @ input | Decoded | Bitrate | Latency p50 / p95 | DC RTT | Reconnect |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `20-13-13` | wrtc | 640×360 @15 + JB hint (final) | 14.8 fps | 724 kbps | **63 / 83 ms** | 28 ms | 1, frames resumed |
| `19-40-02` | wrtc | 640×360 @15 + JB hint | 14.7 fps | 849 kbps | **46 / 60 ms** | 3 ms | 1, frames resumed |
| `19-40-23` | wrtc | 640×360 @15 + JB hint | 12.0 fps | 603 kbps | **61 / 89 ms** | 71 ms | 1, frames resumed |
| `19-38-58` | wrtc | 640×360 @15 | 13.7 fps | 957 kbps | 83 / 108 ms | 14 ms | 1, frames resumed |
| `19-33-43` | wrtc | 1280×720 @30 | 27.8 fps | 1.90 Mbps | 434 / 709 ms | 1 ms | 1, frames resumed |
| `19-41-28` | wrtc | 1280×720 @15 + JB hint | 7.8 fps | 1.30 Mbps | 356 / 414 ms | 4 ms | 1, frames resumed |
| `20-03-43` | werift | data only | — | — | — | 28 ms | 1, channel resumed |

Every kept run also asserted: `pc.connectionState=connected`,
`iceConnectionState=connected`, `dtlsState=connected`, a nominated **UDP**
candidate pair, `host` and `srflx` candidates gathered, the local STUN server
answering binding requests, and the Node side writing frames
(`framesWritten > 10`).

`RTCRtpReceiver.jitterBufferTarget = 0` (set from `public/client.js` when
available) is what moved 640×360 p50 from ~83 ms to ~46–61 ms. Without it Chrome
buffers more for smoothness.

720p is **not** comfortable on this CPU: across four runs it decoded between
5.8 and 27.8 fps and p50 latency between 307 and 434 ms, and a 30 fps input run
fell to 2.3 fps (that run is kept in `results/archive/`). The bottleneck is the
software VP8 encoder competing with the 4-thread CPU, not the network.

## 4. Node-level proofs (`npm test`, 3/3 pass)

1. The I420 barcode round-trips: a frame rendered for timestamp `X` decodes to
   `X % 65536`, and `unwrapLatency` returns the injected 42 ms.
2. The STUN server answers a raw RFC 5389 binding request with a correct
   `XOR-MAPPED-ADDRESS` (transaction id preserved, 127.0.0.1 decoded).
3. Two werift peers complete ICE + DTLS + SCTP, open a data channel, and deliver
   a message; both sides report `connectionState=connected` and DTLS
   `connected`.

## 5. Product integration gaps (what would still be needed)

1. **Encoder path in the host agent.** Today the agent captures GDI windows and
   sends JPEG/WebP stills (13–17 fps measured). WebRTC needs a continuous
   H.264/VP8/AV1 stream. Options: Media Foundation H.264 hardware encode on the
   host, or x264/openh264 software encode; plus RTP packetization
   (`werift` has packetizers, `@roamhq/wrtc` has a full sender).
2. **Media bridge in the API.** A per-session SFU/peer that terminates the
   agent's media and republishes it to the browser, with authorization tied to
   the existing launch ticket, not a new bypass. Today no such service exists.
3. **TURN and network reality.** The POC is loopback only. Enterprise access
   needs TURN/TLS 443, NAT traversal testing, loss/jitter impairment and a
   bandwidth budget per host.
4. **Security review.** DTLS fingerprints are self-signed in the POC; identity
   binding to the agent's Ed25519 key, replay protection and an audit trail for
   media sessions are not designed yet.
5. **Input fidelity.** The POC data channel carries telemetry only. Mouse/key
   injection must reuse the existing validated control messages, not a parallel
   unvalidated path.
6. **Fallback and observability.** A transport switch (WebRTC → frame stream),
   per-session stats, and a kill switch are product work, not POC work.

## 6. What this proves and what it does not

**Proven:** on this Windows host, Node 22 can terminate a real WebRTC session
with Chromium — ICE with STUN, DTLS, a live VP8 video track at 640×360/15 fps
with 46–61 ms p50 glass-to-glass latency, a data channel in single-digit
milliseconds, and automatic recovery after a forced disconnect.

**Not proven:** browser support beyond headless Chromium, WAN/NAT behaviour,
TURN, audio, hardware encoding, multi-session load, security of a media path,
or any integration with the NetPlus agent/API. The product's verified transport
remains the authenticated WebSocket frame stream.

## 7. Artifacts

- `tools/webrtc-poc/` — source, `npm test`, `npm run test:e2e`
- `tools/webrtc-poc/results/*.json` — full assertion + stats evidence
- `tools/webrtc-poc/results/*.png` — UI screenshots from the runs
- `apps/api/src/transport/` — transport contracts; `WebRtcTransport` refuses to
  start until the gaps above are closed
