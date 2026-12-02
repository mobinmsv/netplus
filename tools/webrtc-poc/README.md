# WebRTC POC — Chromium ⇄ Node, real peer connection

This package is deliberately outside the pnpm workspace (`pnpm-workspace.yaml`
only matches `apps/*` and `packages/*`). Installing here does not touch the
workspace lockfile: use `npm install --prefix tools/webrtc-poc`.

It answers one question with evidence: **can NetPlus put a real WebRTC media
session in front of a browser, from Node, on Windows?** Short answer: yes for
the transport (ICE/STUN/DTLS/SRTP + video track + data channel), no for the
product integration (the host agent has no encoder/RTP path yet).

## Verified stack

| Component | Version | Install |
| --- | --- | --- |
| Node | v22.20.0 | host |
| @roamhq/wrtc | 0.10.0 | prebuilt `win32-x64` N-API binary, no compiler needed |
| werift | 0.29.3 | pure TypeScript, no native build (engines: node >= 22) |
| ws | 8.23.1 | signaling |
| @playwright/test | 1.65.2 | browser driver (`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`) |
| Chromium (Chrome for Testing) | 159.0.8154.6 | Playwright build `chromium_headless_shell-1255` |

Install command used:

```powershell
cd tools/webrtc-poc
$env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD="1"
npm install --no-audit --no-fund @roamhq/wrtc@0.10.0 werift@0.29.3 ws@8.23.1 @playwright/test@1.65.2
```

Result: `added 19 packages in 3m`, no build errors, no node-gyp. `@roamhq/wrtc`
loaded its native binding on Node 22 / Windows x64; `require` exposes
`nonstandard.RTCVideoSource` and `RTCDataChannel`.

Playwright note: the repo's `@playwright/test@1.65.2` expects browser build
`chromium_headless_shell-1255`, but only `-1234` was present in the shared cache,
so `npx playwright install chromium-headless-shell` was run once (user cache,
outside the repo).

## Run it

```powershell
cd tools/webrtc-poc
npm test          # 3 node-level proofs: barcode, STUN, werift ↔ werift DTLS
npm run test:e2e  # Chromium ↔ Node, 640x360 @15 by default, video + data + reconnect

# data-channel-only engine (no encoder)
$env:WEBRTC_POC_ENGINE="werift"; npm run test:e2e

# 720p sweep (encoder-limited on this CPU: ~1 s p50 latency)
$env:POC_WIDTH="1280"; $env:POC_HEIGHT="720"; $env:POC_FPS="30"; npm run test:e2e
```

`npm run test:e2e` defaults to 640×360 @15 fps because that is the only
configuration measured as *usable* on this host. The test asserts a documented
floor (≥10 decoded frames in 6 s, ≥50 kbps, ≥5 latency samples,
p50 < 1500 ms, p95 < 3000 ms, exact resolution, srflx candidate, reconnect)
and records the real numbers with a `throughput.classification` and
`latencyVerdict` instead of pretending 30 fps. Full data:
`research/transports/WEBRTC_POC_REPORT.md`.

Or run the lab by hand and open `http://127.0.0.1:8899/`:

```powershell
npm run server
```

## How the proof works

- **Signaling**: browser opens `/signal` over WebSocket, sends an SDP offer,
  Node answers. ICE candidates trickle both ways.
- **STUN**: `src/stun-server.mjs` is a small RFC 5389 binding server on
  `127.0.0.1:3478`, so ICE gathers a server-reflexive candidate offline. It
  counts requests/responses; the browser test asserts the server was used.
- **Media**: Node generates a 1280×720 (or 640×360) I420 test pattern with a
  moving disc, and pushes it through `RTCVideoSource` — libwebrtc's real VP8
  encoder. Chromium decodes it into a `<video>`.
- **Latency is measured from pixels, not promises**: every frame carries a
  16-block black/white barcode encoding `Date.now() % 65536`. The browser draws
  the received video into a canvas, reads the blocks back with `getImageData`,
  and computes `now - encoded`. That is generate → encode → network → decode →
  present, on one machine's clock.
- **Data channel**: Node sends telemetry every 100 ms; the browser measures
  one-way delay and RTT, and echoes acknowledgements so Node can measure the
  reverse direction too.
- **Reconnect**: `POST /control/kill` closes the peer and the socket server-side.
  The client sees `ws-closed:1011`, backs off, renegotiates, and the test waits
  for fresh decoded frames on the new connection.

## Files

```
src/server.mjs              HTTP + WS signaling, frame pump, /stats, /control/kill
src/stun-server.mjs         RFC 5389 binding server (lab only, no auth)
src/testpattern.mjs         I420 pattern + timestamp barcode encode/decode
src/peers/wrtc-peer.mjs     @roamhq/wrtc backend: real video track + data channel
src/peers/werift-peer.mjs   werift backend: data channel only (no encoder)
public/client.js            browser peer, stats, latency decode, reconnect
test/e2e.playwright.mjs     Chromium ⇄ Node assertions + JSON evidence
test/transport.node.test.mjs barcode, STUN and werift DTLS proofs
results/                    canonical run JSON + screenshots (archive/ has early runs)
```

## Honest limits

- It is **localhost only**: host/prflx candidates. No TURN, no NAT traversal
  testing, no network impairment (loss/jitter), no bandwidth estimation study.
- Video is a **software VP8 encode on a 2012 i5-3360M**. 640×360 @15 fps keeps
  up (12–15 fps decoded, 42–63 ms p50 latency); 1280×720 does not: it decodes at
  ~17 fps but buffers ~1 s of latency. Numbers are in
  `research/transports/WEBRTC_POC_REPORT.md`.
- The browser is **headless Chromium**; Safari/Firefox/mobile are untested.
- The agent's real capture is GDI/JPEG at 13–17 fps. Feeding that into WebRTC
  needs an encoder and a media bridge that do not exist yet.
- No audio, no file transfer, no multi-monitor, no recording, no TURN, no
  authentication of the media path beyond this lab's open localhost signaling.

Nothing here changes the product's transport claims: the shipping transport is
still the authenticated WebSocket JPEG/WebP frame stream.
