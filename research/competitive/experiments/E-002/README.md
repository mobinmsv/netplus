# E-002 — H.264 pipeline latency

**Date:** 2026-12-09
**Question:** Why is H.264 input-to-display P50 ~449 ms while JPEG is ~107 ms?

## Stage evidence

| Stage | Method | Before | After |
|---|---|---|---|
| ffmpeg first access unit, 641×481, 20 frames @33 ms | `H264Encoder` microbenchmark | ~695 ms | ~165 ms (1280×800) |
| 1280×800, 20 frames | same | **no access unit at all** within 500 ms after the last push | 17 units; first at ~165 ms |
| Input flags alone (`-fflags nobuffer -avioflags direct`) | ffmpeg variant matrix | 695 ms | 154 ms |
| x264 `threads=1` + sliced threads alone | ffmpeg variant matrix | 695 ms | 155 ms |
| Both | ffmpeg variant matrix | 695 ms | 139.5 ms |
| Browser WebCodecs decode-to-output | Playwright + real H.264 units | — | 27/27 outputs; first at ~103 ms; ~1–3 ms decode-to-output |
| End-to-end session, old demo stack | `scripts/bench/input-latency.mjs` | 448.9 ms P50 | 375–496 ms P50 (noisy; 8/20 failures) |

## Root cause

The ffmpeg MJPEG demuxer/AVIO queue and x264 frame threading buffered roughly
10–20 frames before emitting the first access unit. On a live pipe this is pure
latency: the browser has nothing to decode. The 1280×800 case produced no unit
at all in the test window. `-fflags nobuffer -avioflags direct` removed the
demuxer queue; `sliced-threads=1:rc-lookahead=0:sync-lookahead=0:threads=1`
removed the frame-thread queue.

## Change

`apps/host-agent/src/h264.ts`:

- shared `h264InputArgs()` adds `-fflags nobuffer -avioflags direct`;
- libx264 params add `sliced-threads=1:rc-lookahead=0:sync-lookahead=0:threads=1`.

Tests: `tests/unit/h264-encoder.test.ts` asserts the low-latency arguments and
still passes against real ffmpeg (8/8 with `NETPLUS_FFMPEG_PATH`).

## What is not proven

- End-to-end session latency improvement on a quiet, current stack. The demo API
  was an older process and the session had 8/20 failures; the number is not a
  clean comparison.
- CPU cost of `threads=1` at high resolution/motion.
- The remaining ~300–400 ms in the noisy session needs capture/transport
  timestamps (`capturedAt` is already in the frame header).

## Decision

Keep the low-latency arguments. E-002 is **VERIFIED at the encoder stage**;
end-to-end acceptance is a follow-up on a clean current API/agent pair.

Evidence:

- `research/competitive/evidence/E-002-encoder.json` (before, 1280×800, no units)
- `research/competitive/evidence/E-002-encoder-641.json` (before, 641×481, 695 ms)
- `research/competitive/evidence/E-002-variants.jsonl` (variant matrix)
- `research/competitive/evidence/E-002-encoder-after.json` (after, 165 ms)
- `research/competitive/evidence/E-002-decoder.json` (decoder stage)
- `research/competitive/evidence/E-002-jpeg.json`, `E-002-h264.json` (session, noisy)

## Stage isolation (2026-12-09, current API/agent)

The frame header `capturedAt` is set in `sendFrame` (agent send time), not at
capture. With `npLatencyDebug=1`, the session page records the value at receive
and at canvas paint:

| Path | P50 input-to-canvas | Agent-send → canvas | Receive → canvas |
|---|---:|---:|---:|
| JPEG (HTTP) | 104 ms | — | — |
| H.264 (HTTPS) | 385–464 ms | **5–16 ms** | 3–4 ms |

The browser and WebSocket transport are therefore **not** the remaining
bottleneck. The ~350–450 ms is upstream of `sendFrame`: input → Windows app →
capture → ffmpeg encode/queue. The next experiment must timestamp capture and
encoder output inside the agent (WGC vs composited capture, capture FPS,
`push()` acceptance), not the browser.

The WGC-disabled test was inconclusive: the agent did not stay connected with
the invalid helper path, so no comparison was recorded.

## Cycle 02 instrumentation (2026-12-09)

`NETPLUS_FRAME_TRACE=1` now emits JSON lines at capture start, capture end,
encoder push, encoder output and send. `summarize-trace.mjs` reports the stages.

| Stage (H.264, WGC, default path) | P50 | P95 |
|---|---:|---:|
| input (agent receive) → capture start | 81.2 ms | 220.3 ms |
| capture (WGC) | 6.5 ms | 136.8 ms |
| capture end → encoder push | **0.2 ms** | 13.4 ms |
| encoder push → output | **5.6 ms** | 635.7 ms |
| output → send | 0.4 ms | 1.3 ms |
| agent total (capture start → send) | **24.3 ms** | 696.4 ms |
| end-to-end input→canvas | 397.1 ms | 534.5 ms |

Root cause of the earlier 200–600 ms stalls: `availableH264Encoders()` ran
`ffmpeg -encoders` synchronously on every encoder creation/resize. After caching
the capability probes, capture→push fell from ~234 ms to 0.2 ms and end-to-end
P95 fell from 897/1291 ms to 534.5 ms (failures 6→3). The remaining ~300 ms is
before `captureStart` (input/capture scheduling or WGC frame acquisition), not
in capture, encode, socket or browser.

Limits:
- `inputToCaptureMs` is the time from the last agent input, not a paired
  keydown-to-frame measurement; it can be 0–350 ms depending on the F9 cadence.
- WGC-off (composited-screen) flapped between capture sources and was unstable;
  it was not adopted.
- A continuous-motion workload is needed to measure input→capture without the
  F9 quantization.

Encoder after removing `threads=1` (keeping sliced threads/zero lookahead):
first access unit 147.9 ms, 17 units, no failures.
