# Performance measurement and current limits

**Date:** 2026-12-08  
**Scope:** NetPlus-only. This is not an RDP/TSplus comparison.

## Transports

- **H.264 over the authenticated WebSocket (preferred when available).** The
  browser asks for it only when `VideoDecoder` exists and the session is not
  being recorded. The host agent starts one ffmpeg process per session and
  feeds it the same captured JPEG frames; ffmpeg encodes H.264 Annex B with
  x264 `ultrafast` + `zerolatency`, baseline profile, no B-frames and an IDR
  every 30 frames. The browser decodes with WebCodecs and draws the resulting
  `VideoFrame` to the existing canvas.
- **JPEG over the authenticated WebSocket (fallback and default).** When the
  browser has no WebCodecs, the session is recorded, ffmpeg is not installed,
  or the decoder reports an error, the agent keeps sending JPEG. A session can
  switch format mid-stream; the browser handles either frame type.
- **Optional LAN WebRTC VP8 bridge.** `WEBRTC_ENABLED=1` enables a VP8 bridge
  capped at 960×540/30 fps/4 Mbps. It remains opt-in because a real Chrome
  negotiation reported `connected` while delivering no decodable frames; the
  measured path is H.264/JPEG over WebSocket. No TURN/WAN support.

## ffmpeg requirement

ffmpeg is **not bundled**. Install an ffmpeg build that contains `libx264`
(gyan.dev builds are one option) and point the agent at it:

```powershell
$env:NETPLUS_FFMPEG_PATH = "C:\path\to\ffmpeg.exe"
# or simply put ffmpeg.exe on PATH
```

The agent falls back to JPEG with a log line when no encoder is found. The
operator is responsible for the ffmpeg build's license: a build with libx264 is
GPL, while `h264_mf`/`h264_nvenc` builds have different terms. NetPlus invokes
the binary as a separate process and does not link or redistribute it.

## What was optimized

- WGC/native frames are delivered without a synthetic titlebar or extra chrome;
  the shell now matches the captured frame dimensions, removing an unnecessary
  compositing/layout layer.
- JPEG encoding disables `optimiseCoding`; it costs CPU on every frame and
  saves few bytes at these frame sizes.
- H.264 removes per-frame JPEG decoding in the browser and sends only
  inter-frame deltas after the first IDR. Static screens produce very small
  P-frames.
- The WebRTC bridge targets 30 fps with a zero playout-delay hint and a 4 Mbps
  cap, but stays opt-in.
- The adaptive quality ladder still steps FPS/quality/scale down when the
  browser queue backs up and recovers after two clean windows.

## Secure-context requirement

`VideoDecoder` (WebCodecs) is only exposed in a secure context. On a plain
`http://` LAN address the browser keeps the JPEG path, even if the agent has
ffmpeg. The demo therefore also serves the same control plane through a local
TLS terminator on `https://192.168.1.74:8443` (self-signed certificate). The
`netplus` HTTP endpoint on `:8080` remains available as the JPEG fallback.
Production deployments should terminate TLS in a supported reverse proxy and
set `PUBLIC_ORIGIN` to that HTTPS origin; the AgentHub is in-process, so do not
run two API instances against one database and expect sessions to route between
them.

## Measured on this host (2026-12-08)

A local 60-frame, 1280×752 MJPEG sequence encoded through the same arguments:

- libx264 `ultrafast`/`zerolatency`: ~349 ms total (~5.8 ms/frame).
- These are encoder timings, not end-to-end latency, and are not an RDP/TSplus
  comparison.

A same-host transport sample with the real Character Map session and a scripted
mouse sweep:

| Path | Frames received | Bytes | Transport FPS | Bandwidth |
| --- | ---: | ---: | ---: | ---: |
| H.264 / WebCodecs over WSS (:8443) | 42 in 6.2 s | 206,886 | 6.8 | ~33 KB/s |
| JPEG over WS (:8080) | 25 in 6.8 s | 1,462,051 | 3.7 | ~210 KB/s |

The frame counts include the static-screen H.264 keepalive, and the two runs are
not clock-synchronized, so this is not an input-to-photon or responsiveness
comparison. It does show the bandwidth direction: in this sample H.264 used
about 14% of the JPEG bytes for the same app and input pattern.

## Measure it

```powershell
$env:DATABASE_URL = "postgres://postgres@localhost:5432/netplus"
node scripts/perf/session-metrics.mjs 200
```

The script reports P50/P95 of agent-reported FPS, encode time, bytes/second and
the codec distribution from `sessions.metadata`. It is **not** input-to-photon
latency: capture and browser clocks are separate. A real input-to-photon
harness needs a marker injected into the host app and read by a camera or a
single-clock localhost setup.

## Honest limits

- No RDP/TSplus runtime benchmark exists (`PERF-002` remains blocked).
- H.264 currently uses a software x264 encoder by default. Hardware encoders
  (`h264_mf`, `h264_nvenc`, `h264_qsv`, `h264_amf`) are available in some
  ffmpeg builds but have not been validated here; use them only after testing.
- The H.264 source is the captured JPEG, so the host pays JPEG encode plus an
  ffmpeg JPEG decode. Feeding raw pixels straight to ffmpeg is future work and
  would remove that double step.
- The access-unit batch waits for the next AUD, which adds about one frame of
  encode-to-send latency. The WebSocket is still TCP, so it has head-of-line
  blocking that a UDP media transport would avoid.
- Session recording remains JPEG-only by design; the browser selects JPEG when
  recording is enabled.
- No claim that NetPlus is faster than RDP/TSplus is supported.

## NetPlus input-to-display sample (2026-12-09)

A deterministic marker (F9) and real Chromium session measured keydown → canvas
change, 20 samples, same host, no network shaping:

| Codec | Samples/failures | P50 | P95 | P99 |
|---|---:|---:|---:|---:|
| JPEG (HTTP WS) | 20 / 0 | 106.6 ms | 136.6 ms | 137.6 ms |
| H.264/WebCodecs (HTTPS WS) | 19 / 1 | 448.9 ms | 595.9 ms | 595.9 ms |

H.264 uses much less bandwidth (~33 KB/s vs ~210 KB/s in the transport sample)
but was slower for single input events on this host. This is input→software
display, not photon, and not an RDP/TSplus comparison. Harness:
`scripts/bench/input-latency.mjs` + `apps/host-agent/native/latency-marker/`.

