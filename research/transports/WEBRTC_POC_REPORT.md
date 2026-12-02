# WebRTC POC report — verified transport, honest limits

Date: 2026-12-03 · Host: Windows 11 21H2 (10.0.22000), Intel Core i5-3360M
(4 threads @ 2.8 GHz), 9 GB RAM
Node: v22.20.0 · Chromium: 159.0.8154.6 (Playwright `chromium_headless_shell-1255`)

Scope: prove a real `RTCPeerConnection` between Chromium and Node on this host,
measure it, and state exactly what is missing before the Windows host agent can
use it. No product transport claim is made.

## 1. Exact commands

```powershell
# one-time install (isolated from the pnpm workspace; lockfile untouched)
cd tools/webrtc-poc
$env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD="1"
npm install --no-audit --no-fund @roamhq/wrtc@0.10.0 werift@0.29.3 ws@8.23.1 @playwright/test@1.65.2
npx playwright install chromium-headless-shell   # repo cache only had build 1234

# node-level proofs: barcode, STUN, werift ICE+DTLS+SCTP
npm test

# video + data channel, 640x360 @15 fps (the test defaults, recommended baseline)
npm run test:e2e

# video + data channel, 1280x720 @30 fps (encoder-limited on this CPU)
$env:POC_WIDTH="1280"; $env:POC_HEIGHT="720"; $env:POC_FPS="30"; $env:POC_PORT="8900"
npm run test:e2e

# data-channel-only engine, no encoder
$env:WEBRTC_POC_ENGINE="werift"; $env:POC_PORT="8901"; npm run test:e2e
```

Each run writes `tools/webrtc-poc/results/e2e-<engine>-<timestamp>.json` plus a
full-page PNG. A failed run also writes `failureState` and a `fail-*.png`.

## 2. Engine versions

| Component | Version | Role |
| --- | --- | --- |
| Node | v22.20.0 | host runtime |
| @roamhq/wrtc | 0.10.0 | native libwebrtc; real VP8 video track from `RTCVideoSource` |
| werift | 0.29.3 | pure-TS ICE/DTLS/SRTP/SCTP; data channel verified; no encoder |
| ws | 8.23.1 | WebSocket signaling |
| @playwright/test | 1.65.2 | Chromium driver |
| Chromium | 159.0.8154.6 | browser peer |

Install result: 19 packages, no node-gyp, no native build step. `@roamhq/wrtc`
ships a prebuilt `win32-x64` N-API binary; it loaded on Node 22 without
compilation.

**Engine choice.** `@roamhq/wrtc` is required for a video track today: it links
libwebrtc's encoder. `werift` is pure TypeScript (easier packaging, no native
binary) and its ICE/DTLS/SCTP path is verified against Chromium, but it has no
encoder — it can only send pre-encoded H.264/VP8 RTP. So: use werift for
signaling/data or once an external encoder exists; use @roamhq/wrtc for the
current video proof.

## 3. Results (all PASS, measured on this host)

| Run | Engine | Input | Decoded in 6 s | Bitrate | Glass latency p50 / p95 / max | DC RTT | Reconnect |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `20-46-19` | wrtc | 640×360 @15 (defaults, final) | 81 (13.5 fps) | 769 kbps | **44 / 79 / 371 ms** | 29 ms | 1, +23 frames |
| `20-33-06` | wrtc | 640×360 @15 | 89 (14.8 fps) | 697 kbps | **43 / 58 / 79 ms** | 6 ms | 1, +26 frames |
| `20-13-13` | wrtc | 640×360 @15 | 93 (14.8 fps) | 724 kbps | 63 / 83 / 169 ms | 1 ms | 1, +29 frames |
| `20-32-16` | wrtc | 1280×720 @30 | 104 (17.3 fps) | 1793 kbps | **989 / 1386 / 1413 ms** | 47 ms | 1, +12 frames |
| `20-33-43` | werift | data only | — | — | — | 4 ms | 1 |

Common to every run: `pc.connectionState=connected`,
`iceConnectionState=connected`, `dtlsState=connected`, a nominated **UDP**
candidate pair, and a forced server-side disconnect (`POST /control/kill`)
followed by automatic renegotiation and fresh traffic.

### ICE / STUN detail

| Run | Gathered candidates | Selected local | Selected remote | STUN binding requests |
| --- | --- | --- | --- | --- |
| `20-46-19` | host 1, srflx 1 | **`srflx` udp** | `host` udp | 8 / 8 answered |
| `20-33-06` | host 1, srflx 1 | `prflx` udp | `host` udp 172.28.128.1 | 3 / 3 answered |
| `20-32-16` | host 1, srflx 1 | `host` udp | `host` udp 172.18.0.1 | 6 / 6 answered |
| `20-33-43` | host 1, srflx 1 | `prflx` udp | `host` udp IPv6 `2001::…` | 2 / 2 answered |

`srflx` candidates come from the local RFC 5389 STUN server
(`src/stun-server.mjs`, `127.0.0.1:3478`), so STUN is exercised offline. The
final 640×360 run even **used the srflx candidate for the nominated pair**
(`20-46-19`). On loopback Chrome sometimes nominates a peer-reflexive pair
instead; both are UDP and both complete DTLS. No TURN/relay candidate exists —
none was configured.

## 4. Assertion policy (why the test no longer fails on slow encodes)

The host uses a **software VP8 encoder** on a 4-thread 2012 CPU. A fixed
"30 fps" assertion would be a lie. The test asserts a documented floor and
records the real numbers:

| Assertion | Minimum | Rationale |
| --- | --- | --- |
| `video-flowing` | ≥ 10 decoded frames in 6 s (~1.7 fps) | proves a live media path, not a single still |
| `video-fps-recordable` | > 0 and ≤ 65 | no fabricated frame-rate claim |
| `video-bitrate` | ≥ 50 kbps | real RTP payload, not keepalive |
| `frame-latency` | ≥ 5 samples, p50 < 1500 ms, p95 < 3000 ms | catches a stalled pipeline without hiding a slow encoder |
| `video-resolution` | exact configured W×H | the decoded track matches the source |
| `stun-candidate` | ≥ 1 `srflx` | STUN actually ran |
| `frames-after-reconnect` | > 2 new frames | recovery is functional |

Results also carry `throughput.classification`
(`realtime` / `usable-low-fps` / `throughput-limited` / `stalled`) and
`latencyVerdict` (`good` ≤150 ms, `acceptable` ≤400 ms, `high`). The 720p run is
`usable-low-fps` with `high` latency — reported, not hidden.

**Interpretation:** 640×360 @15 is usable for a remote-desktop proof
(43–63 ms p50). 1280×720 on this CPU is *not*: it decodes at 17 fps but buffers
~1 s of glass-to-glass latency. Any product decision must use the 640×360
numbers until a hardware encoder exists.

## 5. How the measurement works

- Node renders an I420 frame with a 16-block black/white barcode encoding
  `Date.now() % 65536`, then encodes it with libwebrtc (VP8).
- Chromium draws the received `<video>` into a canvas, reads the barcode back
  with `getImageData`, and computes `now - encoded`. This is
  generate → encode → network → decode → present — not an SDP timestamp.
- `RTCRtpReceiver.jitterBufferTarget = 0` is applied when supported; it moved
  640×360 p50 from ~83 ms to ~43–63 ms.
- Data channel carries 100 ms telemetry plus ping/pong; RTT is measured by the
  browser, one-way delay by both sides.

## 6. Integration gap to the Windows host agent (concrete)

Today's shipping transport is JPEG/WebP stills over an authenticated WebSocket,
measured at 13–17 fps. WebRTC needs a continuous encoded stream. Missing pieces:

1. **Capture → encoder.** `apps/host-agent/src/win32.ts` captures GDI windows and
   encodes JPEG. WebRTC needs NV12/I420 input and H.264 (Media Foundation
   `MFT` hardware/software encoder, or openh264/x264) or VP8 (libvpx). The agent
   currently has neither.
2. **RTP path in the agent.** `@roamhq/wrtc` would add a native dependency to
   the agent installer (already unsigned, MSI/service work pending). `werift`
   avoids the native dependency and has `H264Packetizer`/`Vp8Packetizer`, but it
   needs pre-encoded frames.
3. **Media bridge / TURN.** The POC terminates media inside the signaling
   process over loopback. A product needs a per-session media service (agent →
   bridge → browser), short-lived TURN credentials, and NAT traversal. None
   exists.
4. **Authorization.** Media must be bound to the existing signed launch ticket
   and session id. The POC's open localhost WS signaling is not an auth model.
5. **Input.** Mouse/keyboard must reuse the already validated control messages
   (`packages/shared/src/protocol.ts`) over the data channel, not a parallel
   unvalidated path.
6. **Operations.** Per-session stats, bitrate caps, kill switch, recording
   policy, and fallback to the JPEG stream when WebRTC fails.

## 7. Adjacent RDP dependency (build-only)

Not part of the WebRTC proof, but landed in the same pass:

```
$ tools/freerdp/sdl-freerdp.exe -version
This is FreeRDP version 3.34.2-dev0 (n/a)
```

- Official FreeRDP 3.x releases ship **source only**; the Windows client
  (`sdl-freerdp.exe`, no `wfreerdp`) came from the project's own CI build #2140
  (2026-12-02), unsigned, hashes pinned in `tools/freerdp/VERSION.txt`.
- Raw `-version` and `-?` output: `tools/freerdp/evidence/version.txt` and
  `evidence/help.txt`.
- Process-isolated adapter: `apps/api/src/transport/rdp/freerdp-adapter.ts`
  (validated argv, password over stdin via `-from-stdin`, no shell, no logging,
  `taskkill /T /F` teardown). Design: `apps/api/src/transport/rdp/DESIGN.md`.
- Tests: `tests/transport` (10 default + 1 opt-in launch). The opt-in test
  proves the password is absent from argv/stderr and the client fails cleanly
  against a dead target.
- **Runtime acceptance is BLOCKED**: no licensed RDS/VM host exists here.
  FreeRDP renders into its own window, so this is not browser delivery. See
  `research/transports/RDP_FREERDP.md` for the Guacamole/FreeRDP analysis.

## 8. Artifacts

```
tools/webrtc-poc/                         source, npm test, npm run test:e2e
tools/webrtc-poc/results/*.json           canonical runs (archive/ = earlier)
tools/webrtc-poc/results/*.png            screenshots at test time
apps/api/src/transport/                   transport contracts + registry
apps/api/src/transport/webrtc/            WebRtcTransport refuses to start (honest)
apps/api/src/transport/rdp/               FreeRDP adapter + design
tests/transport/                          11 tests (10 default + 1 opt-in launch)
tools/freerdp/evidence/version.txt        "This is FreeRDP version 3.34.2-dev0 (n/a)"
tools/freerdp/evidence/help.txt           full `-?` output
research/transports/RDP_FREERDP.md        acquisition + browser-delivery analysis
```

## 9. What is proven / not proven

**Proven:** Chromium ↔ Node RTCPeerConnection with real ICE + STUN + DTLS, a
1280×720 and 640×360 VP8 video track, measured glass-to-glass latency from
decoded pixels, a data channel, and automatic reconnect. 640×360 @15 delivers
~15 fps at 43–63 ms p50 and <1 Mbps.

**Not proven:** WAN/NAT/TURN, audio, hardware encoding, Firefox/Safari/mobile,
multi-session load, security review of a media path, or integration with the
NetPlus agent/API. The product still ships the WebSocket frame stream.
