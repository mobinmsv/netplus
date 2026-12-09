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
