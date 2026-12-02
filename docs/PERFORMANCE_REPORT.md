# Performance report

Date: 2026-12-02  
Transport measured: authenticated WebSocket JPEG frames (secure fallback; **not RDP/WebRTC**).  
Raw data: `docs/benchmarks/websocket-local.json`.

## Measured result

Environment: Windows 11 Pro build 22000, Intel i5-3360M (2C/4T), 7.9 GB RAM, 1600×900, loopback 127.0.0.1, real Windows host agent, App_A Character Map window 474×381, default agent quality (20 fps target, JPEG 70, scale 1). Client was a Node WebSocket receiving the same binary protocol; browser canvas decode is excluded.

| Metric | Value |
|---|---|
| Duration | 11.21 s |
| Frames | 172 |
| Client-observed FPS | **15.35** |
| Median frame size | **43,633 bytes** |
| Bandwidth | **669,446 B/s** (~5.4 Mbps) |
| Frame interval P50 | 66.1 ms |
| Frame interval P95 | 85.0 ms |
| Frame interval P99 | 148.5 ms |
| WS ping RTT P50 | **1.1 ms** |
| WS ping RTT P95 | 2.3 ms |
| WS RTT samples | 9 |

Browser observation in a Chrome session with balanced preset showed ~13–17 FPS and ~2.0 MB/s on this hardware; the difference is consistent with quality preset/encoder load and client decode.

## Interpretation

- On an old dual-core CPU, software JPEG capture/encode is the dominant cost. Loopback network RTT is negligible.
- This is **not** a low-latency WebRTC result. It does not show a 20% improvement over RDP; no RDP baseline was measured.
- The frame intervals show mostly ~15 FPS with occasional stalls; quality/scale can be lowered for slow networks.
- No input-to-photon latency was measured; ping RTT is network only.

## Missing / blocked

- RDP baseline (Microsoft RDP), TSplus HTML5 baseline, and NetPlus RDP/WebRTC modes: **BLOCKED** (no isolated host/VM; transports not implemented).
- Network shaping (latency/loss/bandwidth) and browser decode instrumentation.
- Multi-user/load and long-duration tests.
- Hardware encoder, WebRTC congestion control.

## Next measurements (after dependencies exist)

1. Instrument input event timestamp → frame display acknowledgement and measure P50/P95/P99.
2. Run an identical VM/network matrix from `docs/BENCHMARK_METHODOLOGY.md`.
3. Compare RDP vs WebSocket vs WebRTC on the same workloads and hardware.
4. Profile capture/encode/transport/decode separately (Perfetto/tracing, CPU flamegraphs).
5. Report RDP wins honestly if they occur; use intelligent transport selection.

No performance superiority claim is made.
