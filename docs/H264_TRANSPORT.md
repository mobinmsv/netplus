# H.264 / WebCodecs session transport

**Status:** implemented and verified in a real Chromium session on 2026-12-08.
This is a transport improvement, not an input-to-photon or RDP/TSplus comparison.

## Why

The default session path is authenticated WebSocket frames. JPEG is robust but
spends a lot of bandwidth on every frame. H.264 sends inter-frame deltas after
the first keyframe, which is a large bandwidth reduction for remote desktop and
application windows. The browser decodes it with WebCodecs, so no MSE/fMP4
muxing or plugin is involved.

## Architecture

```
Windows capture (JPEG) -> host agent -> ffmpeg/x264 -> Annex B access units
  -> authenticated session WebSocket -> browser WebCodecs VideoDecoder
  -> existing canvas (JPEG fallback remains available)
```

- One ffmpeg process per session, started lazily when the browser asks for
  H.264.
- x264 `ultrafast` + `zerolatency`, baseline profile, level 4.0, no B-frames,
  IDR every 30 frames.
- The input JPEG is scaled to even dimensions before x264; the frame header
  advertises the same even dimensions.
- ffmpeg writes Annex B with an access-unit delimiter (AUD) before every
  picture; the agent batches complete access units and marks IDR units as key.
- A static Windows window does not produce WGC frames. The agent re-feeds the
  last JPEG at 8–12.5 Hz (capped by the quality preset) so the image2pipe
  demuxer flushes the pending access unit and a late/reconnected decoder
  receives a fresh picture. A static picture becomes a tiny P-frame.
- A resize recreates the encoder; its first output is an IDR, which lets the
  browser reconfigure the decoder at the new resolution.
- The browser configures `VideoDecoder` with `avc: { format: "annexb" }`.
  It drops delta frames until a keyframe arrives and falls back to JPEG on a
  decoder or configuration error.

## Negotiation and fallbacks

The browser sends `session.quality.preferredFormat: "h264"` only when:

- `VideoDecoder` and `EncodedVideoChunk` exist (a secure context), and
- the effective session policy does not enable recording.

The agent falls back to JPEG when ffmpeg is not installed, the encoder fails,
or the browser asks for JPEG. The browser falls back to JPEG when the decoder
fails. The status bar reads the real codec from agent metrics; it does not
assume H.264.

**Recording is JPEG-only.** If recording is enabled at session start, the
browser keeps JPEG. If recording is turned on mid-session, H.264 frames are not
archived; reconnect after changing the policy. This is a known limitation, not
a claim that recording covers H.264.

## Install / configure ffmpeg

ffmpeg is **not bundled** in this repository or the installers. Install a build
that contains `libx264` (for example the gyan.dev essentials build) and either
put `ffmpeg.exe` on `PATH` or set:

```powershell
$env:NETPLUS_FFMPEG_PATH = "C:\path\to\ffmpeg.exe"
```

The agent logs `H.264 requested but ffmpeg was not found; using JPEG` and keeps
working when the binary is absent. The operator is responsible for the ffmpeg
build's licence: a libx264 build is GPL; `h264_mf`/`h264_nvenc`/`h264_qsv`/
`h264_amf` builds have different terms. NetPlus invokes the binary as a separate
process and does not link or redistribute it.

### Encoder selection

`libx264` remains the default. Optional:

```powershell
$env:NETPLUS_H264_ENCODER = "libx264"   # default, measured fastest here
$env:NETPLUS_H264_ENCODER = "h264_mf"   # Media Foundation, experimental
$env:NETPLUS_H264_ENCODER = "auto"      # first compiled-in encoder, experimental
```

`ffmpeg -encoders` is a **compile-time** list: `h264_nvenc`/`h264_qsv`/`h264_amf`
may be listed even when the host has no usable device. `auto` is therefore
experimental; a runtime encoder failure falls back to JPEG. Use `h264_mf` or a
hardware encoder only after a local benchmark and real-session test.

### Encoder benchmark (2026-12-08)

`scripts/bench/h264-encoders.ts`, 1280×752, 60 JPEG frames on this host:

| Encoder | Frames emitted | First AU | Encode time | FPS | Bitrate |
|---|---:|---:|---:|---:|---:|
| libx264 ultrafast/zerolatency | 58 | 173 ms | 1.19 s | 48.7 | 22.2 KB/s |
| h264_mf (Media Foundation) | 54 | 252 ms | ~11.1 s (timeout) | 4.9 | 2.3 KB/s |

This is why `libx264` stays the default. The benchmark is encoder-only and not
input-to-photon. Run it with:

```powershell
$env:NETPLUS_FFMPEG_PATH = "C:\path	ofmpeg.exe"
$env:NETPLUS_BENCH_ENCODERS = "libx264,h264_mf"
pnpm exec tsx scripts/bench/h264-encoders.ts
```

## TLS / secure context

`VideoDecoder` is only exposed in a secure context. On plain
`http://<LAN-IP>` the browser stays on JPEG even with ffmpeg installed. The
production deployment must terminate TLS at a reverse proxy (IIS/Apache/nginx/
Caddy) and set `PUBLIC_ORIGIN` to the HTTPS origin. The local demo also runs a
self-signed TLS terminator on `:8443`; it is a demo helper, not a product
certificate manager.

## Measure it

Reproducible transport sample (real browser, no synthetic frames):

```powershell
$env:NETPLUS_BASE_URL = "https://192.168.1.74:8443"
$env:NETPLUS_ADMIN_PASSWORD = "<demo password>"
$env:NETPLUS_IGNORE_HTTPS = "1"   # self-signed demo only
node scripts/bench/codec-transport.mjs
```

The script logs in, launches the first assigned app, counts real WebSocket
frames by format/bytes/keyframes for 8 seconds, and prints JSON. It requires a
running control plane and host agent; it is not a CI test.

Agent-reported P50/P95 metrics:

```powershell
$env:DATABASE_URL = "postgres://postgres@localhost:5432/netplus"
node scripts/perf/session-metrics.mjs 200
```

These are agent-side FPS/encode/bandwidth and codec distribution, **not**
input-to-photon latency. A camera/marker harness is a separate task (PERF-002).

## Verified evidence (2026-12-08)

Real Chromium over the HTTPS demo:

- 81 H.264 frames received; first frame key, delta frames as small as ~50 bytes.
- Status bar codec `H.264` (HTTP session showed `JPEG`, as expected).
- Same-app scripted mouse sweep:
  - H.264: 42 frames / 206,886 bytes in 6.2 s (~33 KB/s)
  - JPEG: 25 frames / 1,462,051 bytes in 6.8 s (~210 KB/s)
- The H.264 sample includes static-screen keepalives and is not a
  responsiveness comparison.

Reproducible transport harness (`scripts/bench/codec-transport.mjs`) over HTTPS,
sampling a clean 8 s window after the first frame:

- first frame: **10.5 s** on a cold Character Map launch (WGC + encoder startup)
- 60 H.264 frames / **233,566 bytes** in 8 s (~**28.5 KB/s**), 2 keyframes
- codec badge `H.264`; the sample starts after the cold-start frame, so the
  10.5 s is not part of the 8 s rate.

Automated tests:

- `tests/unit/h264-encoder.test.ts` — access-unit splitting and a real
  ffmpeg/x264 keyframe encode (skipped when ffmpeg is absent).
- `tests/unit/agent-control-validation.test.ts` — `preferredFormat: "h264"`
  accepted and clamped.
- Full suite: 761 passed + 2 skipped across 93 files (Phase 0, 2026-12-08, with ffmpeg); the S1.1 encoder-selection tests add 3 focused cases (7/7 in `tests/unit/h264-encoder.test.ts`).

## Known limits

- Software x264 by default. Hardware encoders may be compiled into ffmpeg but
  are not runtime-validated; `h264_mf` was slower than libx264 on this host and
  `auto` is experimental. A failed hardware encoder falls back to JPEG.
- Level 4.0 covers practical window sizes up to 1920×1080; larger sessions may
  fail and fall back to JPEG.
- The source frame is a captured JPEG, so the host pays JPEG encode plus an
  ffmpeg JPEG decode. A raw-frame path is a follow-up (S1.1).
- The WebSocket is TCP; H.264 reduces bytes but does not remove head-of-line
  blocking. WebRTC/TURN is a separate path and remains opt-in/unproven.
- No input-to-photon or RDP/TSplus comparison is claimed. A 2026-12-09 input-to-software-display sample found JPEG P50 106.6 ms/P95 136.6 ms vs H.264 P50 448.9 ms/P95 595.9 ms on this host: H.264 is bandwidth-optimized, not a latency win here. See `docs/PERFORMANCE_BENCHMARKS_2026-12-09.md`.
- The demo TLS certificate is self-signed and local; production must use a
  trusted certificate and reverse proxy.
