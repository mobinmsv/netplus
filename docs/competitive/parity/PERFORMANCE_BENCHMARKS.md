# Performance benchmarks

## Current measured (same host, 2026-12-09)

| Metric | Value | Evidence |
|---|---:|---|
| JPEG input→canvas P50 | 104 ms | `research/competitive/evidence/E-002-clean-jpeg.json` |
| H.264 input→canvas P50 | 385–397 ms | `E-002-clean-h264.json`, `E-002-trace-refresh.json` |
| H.264 P95 | 534.5 ms | `E-002-trace-summary-refresh.json` |
| First H.264 access unit | 147.9 ms | `E-002-encoder-sliced-after.json` |
| capture→push after cache | 0.2 ms | `E-002-trace-summary-cache.json` |
| Agent steady-state P50 | 24.3 ms | same |
| Browser decode | 1–3 ms | `E-002-decoder.json` |
| Agent send→canvas | 5–16 ms | `E-002-timing-h264.json` |
| WGC capture P50 | 6.5 ms | trace |
| Composited capture P50 | ~80 ms, unstable | trace/E-002 |

## TSplus comparison

**None.** No TSplus runtime measurement exists; host has 7.9 GB RAM and 2 physical cores. The matrix stays empty and no superiority claim is valid.

## 2026-12-10 desktop speed pass

Same host (Windows 11 22000, i5-3360M 2C/4T, 7.9 GB RAM, 1600×900, Radeon HD 7570M).

| Path | Result | Evidence |
|---|---:|---|
| GDI monitor capture + JPEG encode P50 | **65.6 ms** | `research/competitive/evidence/E-004-wgc-monitor-2026-12-10.log` |
| WGC monitor JPEG encode P50 | **15.5 ms** | same |
| WGC monitor helper ready | 287 ms | same |
| Live desktop session, GDI encodeMs | 69 ms | session metadata (previous run) |
| Live desktop session, WGC monitor encodeMs | **19 ms** | `E-004-wgc-monitor-live-2026-12-10.log` |
| Live desktop trace, capture P50 | 15.5 ms | same |
| Live desktop trace, frame interval P50/P95 | 96.7 / 460.6 ms | includes static-screen dedup |
| JPEG input→canvas P50 after input-path changes | **75.3 ms** | `E-006-input-latency-clean.json` |
| JPEG input→canvas P95 after input-path changes | **92.0 ms** | same (30 samples, 0 failures) |
| Previous JPEG baseline P50/P95 | 106.6 / 136.6 ms | `E-002-clean-jpeg.json` |
| H.264 libx264 first access unit | 141 ms | `E-005-h264-encoders-2026-12-10.log` |
| h264_amf / h264_qsv / h264_mf | unusable / no device / 4.8 fps | same |

Changes in this pass:

- Full desktop sessions now use Windows Graphics Capture `CreateForMonitor`
  (`captureSource: wgc-monitor`), with the GDI monitor path as fallback. The
  helper reuses its RGB row/frame buffers instead of allocating 4.3 MB per
  1600×900 frame.
- `focusWindow` no longer blocks the event loop for a fixed 70 ms; it polls
  every 2 ms and returns as soon as the target is foreground.
- The capture loop wakes immediately for 250 ms after a discrete key/click
  instead of waiting for the next 30 fps timer tick. Mouse-move streams do not
  keep the fast-poll window open.
- Measured input→canvas P50/P95: **75.3 / 92.0 ms** (30 samples, 0 failures)
  versus the 2026-12-09 baseline of 106.6 / 136.6 ms. A previous run under load
  was P50 89.1 ms with 4/20 failed toggles; the harness is environment-sensitive.
  Evidence: `research/competitive/evidence/E-006-input-latency-2026-12-10.log`.
- H.264 stdin EPIPE is handled; a failed hardware encoder falls back instead of
  crashing the agent.

Not used for speed, with reasons:

- **WebRTC:** the existing bridge decodes JPEG in the API and re-encodes VP8 at
  a 15 fps cap. On this LAN it adds a server hop; no native agent→browser
  WebRTC exists. Not a latency win without a rewrite.
- **Hardware encoders:** AMF runtime DLL is missing, there is no Intel QSV
  device, and Media Foundation is slower than software x264. libx264 remains
  bandwidth-optimal but latency-worse than JPEG.

Honest limits: the host was in active use, the browser check was headless, and
there is still no TSplus/RDP or WAN comparison. These are point measurements,
not a maintained benchmark.

## 2026-12-10 DXGI + adaptive probe

| Probe | Result | Evidence |
|---|---:|---|
| DXGI DuplicateOutput | supported (1600×900, BGRA8, identity) | `E-007-dxgi-adaptive-2026-12-10.log` |
| DXGI helper ready | 890 ms | same |
| DXGI raw frame | 4,320,000 bytes | same |
| DXGI static desktop | ~1 fps (changes + 2 s keepalive) | same |
| DXGI live encodeMs | 412 ms | same |
| WGC live encodeMs (previous) | 19–70 ms | `E-004-wgc-monitor-live-2026-12-10.log` |
| Adaptive desktop frame (1440×900 viewport) | 1414×795 (~0.884) | session page + same log |
| Adaptive expected on 929×523 canvas | ~928×522 (~0.58) | arithmetic from the same formula |

Verdicts:

- **Full-frame DXGI is not the winner on this host.** The raw readback/pipe
  cost plus the 2C/4T CPU made it slower than WGC. WGC remains the default;
  DXGI is opt-in (`NETPLUS_ENABLE_DXGI=1`) until dirty-rect readback/partial
  frames are implemented and measured. The agent falls back to WGC on any
  DXGI failure, and display switches restart the native capture.
- **Adaptive client scale works.** The client sends a pixel budget derived
  from the actual canvas and DPR; the desktop frame was 1414×795 instead of
  1600×900 for a 1440×900 viewport, with the source aspect and pointer mapping
  intact. The current host load made a clean full-vs-adaptive FPS A/B
  unreliable; the next run must be on a quiet host.
- **Idle capture governor added** (10 Hz after 1.5 s quiet) but not separately
  benchmarked.
- **Native WebRTC is BLOCKED for full desktop** on this host; see
  `docs/competitive/parity/WEBRTC_NATIVE_BLOCKED.md`.

The input-latency baseline remains **P50 75.3 ms / P95 92.0 ms** (`E-006`);
this cycle does not claim a lower baseline or a completed FPS objective.

## 2026-12-10 DXGI dirty/move-rect extraction (Slice 5a)

Lab probe: `apps/host-agent/native/dxgi/PartialProbe.cs`; same acquired frame
compared full `CopyResource` + full RGB conversion vs union dirty-rect
`CopySubresourceRegion` + union conversion. Host was active; absolute ms are
contaminated, the ratio is the measured signal.

| Workload | Full avg | Partial avg | Speedup | Dirty rects | Move rects |
|---|---:|---:|---:|---:|---:|
| Animation run 1 | 728.22 ms | 393.14 ms | **1.85×** | 281 | 0 |
| Animation run 2 | 602.58 ms | 348.50 ms | **1.73×** | 111 | 0 |
| Animation run 3 | 603.98 ms | 360.41 ms | **1.68×** | 229 | 0 |
| Window move 1 | 641.54 ms | 268.26 ms | **2.39×** | 233 | 0 |
| Window move 2 | 588.75 ms | 249.71 ms | **2.36×** | 232 | 0 |

- A caret-sized 32×33 union measured 6.35×; a moving-window union was 840×699
  (~58% of the screen), so full-frame fallback remains necessary.
- `GetFrameMoveRects` returned 0 on this host/driver even while a window moved;
  the change arrived through dirty rects. The code unions move source+dest when
  present, but move-rect emission is **not verified** on this hardware.
- 5a is positive; **5b (partial wire + browser compositor) is not implemented**.
  No default change; no end-to-end FPS claim.
- Evidence: `research/competitive/evidence/E-008-dxgi-dirty-rects-2026-12-10.log`.

## 2026-12-10 DXGI partial end-to-end (Slice 5b)

Real partial path: DXGI dirty-rect union crop → partial metadata → agent
JPEG crop → browser persistent canvas. Host active; **not a clean benchmark**.

| Metric | Result | Caveat |
|---|---:|---|
| Live page rendered FPS | **14 FPS** | one session, browser page, host busy |
| Live page bandwidth | 111.1 KB/s | partial JPEG crops |
| Live agent fps / encodeMs | 10.2 / 7 ms | agent counter, partial crops |
| Live canvas | 1414×795 | adaptive scale; full source 1600×900 |
| Harness rendered FPS | 2.73 FPS | 30 fps motion fixture, CPU-bound |
| Harness draw P50/P95 | 248.6 / 714.7 ms | contaminated |
| Harness frame age P50/P95 | 11 / 34 ms | capture→display debug |
| Harness CPU / working set | ~97% of one core / 2.1 GB | 32 processes |
| WGC fallback observed | 1–2 FPS | different run/load; not A/B |

- `GetFrameMoveRects` returned 0 on the acceptance driver while a window moved;
  dirty rects covered the change. Move-rect emission is NOT VERIFIED.
- The partial path is a union crop, not a tile grid; large unions fall back to
  full frames. H.264, recording and server WebRTC force full frames.
- **No default change.** WGC remains default; DXGI partial is opt-in
  (`NETPLUS_DXGI_PARTIAL=1`) and needs a session with recording/H.264 off.
- **No FPS objective is claimed as verified**; the three-run same-workload
  matrix remains the next gate. Evidence: `E-009-dxgi-partial-2026-12-10.log`,
  `E-008-dxgi-dirty-rects-2026-12-10.log`.

## 2026-12-10 DXGI partial with recording (option 2)

- The desktop app keeps `sessionRecording=true`. The agent now allows partial
  DXGI frames, and the helper sends a **full keyframe every 2 s**; the gateway
  records only full frames and forwards partials to the browser.
- Live session `5da47a31-...`: `captureSource=dxgi-monitor`, partial active,
  agent fps 1.8, encodeMs 47, browser page **6 FPS / 102.2 KB/s** at
  1414×795 while the operator's desktop was active.
- The recording directory contains **50 full JPEGs** for the session, about one
  per second; partial crops were not recorded.
- Trade-off: recording is an audit-rate ~1 fps stream, not the previous 30 fps.
  H.264 and server WebRTC remain full-only.
- The dirty union was 1093×706 on the active full-screen desktop, so partial
  savings are small for large changes; the earlier 14 FPS was a small-change
  test. **No clean FPS claim; WGC remains default.**
- Evidence: `E-010-dxgi-partial-recording-2026-12-10.log`.

## 2026-12-10 DXGI tile atlas (option 3)

| Path | Live page | Notes |
|---|---:|---|
| WGC full | ~2 FPS | active host |
| union partial | ~6 FPS | active host; 1093×706 union |
| **tile atlas** | **10 FPS** | 3 tiles, atlas 256×256, encodeMs 4, 60.3 KB/s |

- 128×128 tiles; max 64; full fallback for >60% area; full resync every 2 s.
- Helper tile test: 36 tiles / 768×768 atlas, 26 partial + 3 full in 6.3 s.
- Recording app `sessionRecording=true`: 272 complete frames recorded while
  tile frames were skipped; full keyframes at 2 s (plus fallbacks).
- Host active; **not a clean 3-run matrix**; no default change. WGC remains
  default/fallback; tile path is `NETPLUS_DXGI_PARTIAL=1`.
- Evidence: `E-011-dxgi-tile-atlas-2026-12-10.log`.

## 2026-12-10 tile ordering correctness

- Fixed the owner/observer binary-frame ordering: one bounded ordered queue;
  a full frame resets the canvas in order; later partials are not cleared.
- Real tile session (12 tiles, 512×384 atlas): screenshot correct; no stale
  tile regions observed. FPS 1 in the active host run (10 earlier), so this is
  a **correctness fix**, not a new FPS baseline.
- Evidence: `E-012-tile-ordering-fix-2026-12-10.log`.

## 2026-12-10 WGC helper readback fix (default path)

The WGC helper read the mapped D3D11 staging surface byte-by-byte; that memory
is uncached on this driver and the helper alone limited the product to
~1.5 fps. It now bulk-copies into a reused cacheable buffer, then hashes and
converts from RAM.

| Measurement | Before | After |
|---|---:|---:|
| Helper-only motion (1600x900) | 1.16-1.49 fps | 3.49 fps incl. cold start; ~110 ms steady |
| `copy+hash` on changed frames | 394-714 ms | 59-73 ms |
| End-to-end motion bench (browser) | 1.28-1.42 fps | **6.36 fps** |
| End-to-end motion bench (agent) | 1.4 fps | **8.2 fps** |
| Frame age P50 / P95 | 27 / 76 ms | **20 / 40 ms** |
| Encode | 21-37 ms | 21 ms |

- Canvas 1414x795, JPEG, WebSocket, WGC monitor, recording on.
- Host at bench start: 17% CPU, 0.8 GB free; at end: 80% CPU, 0.76 GB free.
  One motion run, not a three-run matrix; results are contaminated.
- The agent now matches the helper ceiling (~8-9 fps). The remaining cost is
  the 4.3 MB/frame readback plus pipe (bottleneck B-1), not JPEG or the
  browser.
- Tile partial is **off** for default use: correctness not accepted.
- Evidence: `research/competitive/evidence/E-013-wgc-staging-readback-2026-12-10.log`.
