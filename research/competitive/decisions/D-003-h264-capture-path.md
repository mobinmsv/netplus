# DECISION D-003 — H.264 next step: remove the JPEG intermediate

**Date:** 2026-12-09
**State:** `RESEARCH_COMPLETE`, implementation `NOT_STARTED`

## Finding

The H.264 path is JPEG encode → ffmpeg MJPEG decode → H.264 encode. Capture
research and the trace show:

- WGC per-window is the expected lowest capture-to-CPU path for one window
  (window-sized texture, no app round-trip, QPC timestamp) compared with GDI
  desktop BitBlt, PrintWindow and Desktop Duplication.
- The current `composited-screen` fallback is GDI BitBlt + GetDIBits, not a DWM
  shared surface.
- `refreshWindow` (full `Window.all()` enumeration) was outside the trace; after
  moving the trace it measures ~2.6 ms P50, so it is not the 350 ms.
- With the encoder cache, steady-state agent work is ~24 ms P50; the remaining
  end-to-end time is input→captureStart/WGC frame acquisition and occasional
  encoder startup/resize stalls.
- The JPEG intermediate is still an avoidable full encode/decode. Removing it is
  the largest codec-side win available without changing capture APIs.

## Decision

1. Run **Experiment 1** first: a continuous-motion workload with paired
   input→paint→capture→encode→send timestamps over ≥300 frames; acceptance is
   that the named stages explain ≥90% of P50 and the top stage reproduces
   within ±15% across two runs.
2. Run the capture-only A/B (WGC vs GDI, encode disabled) with a proper backend
   flag, not an invalid helper path. WGC target: capture-to-CPU P50 ≤16.7 ms,
   P95 ≤33 ms at 929×523/60 Hz.
3. Only then implement the H.264 direct-raw path (WGC BGRA/raw or a hardware
   encoder input) and keep JPEG as the interactive fallback. Acceptance:
   H.264 P50 ≤250 ms, P95 ≤350 ms, zero timeouts, ≥30% lower P50 than 385 ms.
4. Do not force H.264 as default if JPEG wins for a workload; keep adaptive
   fallback.

## Rejected

- Optimizing WGC frame-pool size first: the 2-buffer pool cannot explain
  350 ms, and a larger pool can add latency if not drained.
- Chasing `refreshWindow` after it measured 2.6 ms.
- Using `MinUpdateInterval`/`DirtyRegionMode` on build 22000: 24H2+ only.

## Evidence

- `research/competitive/experiments/E-002/README.md`
- `research/competitive/evidence/E-002-trace-summary-refresh.json`
- Read-only Windows capture research (2026-12-09), primary-source citations in
  the cycle report.
