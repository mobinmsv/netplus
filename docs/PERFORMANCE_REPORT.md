# Performance report

Date: 2026-12-02  
Transport measured: authenticated WebSocket JPEG frames (secure fallback; **not RDP/WebRTC**).  
Raw data: `docs/benchmarks/websocket-local-static.json` (current), `docs/benchmarks/websocket-local-pre-idle.json` (pre-optimization). `websocket-local.json` is byte-identical to the static run (same `measuredAt`), not a separate latest run.

## Measured result

Environment: Windows 11 Pro build 22000, Intel i5-3360M (2C/4T), 7.9 GB RAM, 1600×900, loopback 127.0.0.1, real Windows host agent, App_A Character Map window 474×381, default agent quality (20 fps target, JPEG 70, scale 1). Client was a Node WebSocket receiving the same binary protocol; browser canvas decode is excluded.

### Static-screen run with frame deduplication (current agent)

| Metric | Value |
|---|---|
| Duration | 9.33 s |
| Frames (keyframes; unchanged screen skipped) | 11 |
| Client-observed FPS | **1.18** (11 frames / 9.33 s; P50 460 ms, P95 2,061 ms) |
| Median frame size | **43,632 bytes** |
| Bandwidth | **51,438 B/s** (~0.4 Mbps) |
| Frame interval P50 | 460 ms |
| Frame interval P95 | 2,061 ms |
| WS ping RTT P50/P95 | 1.0 / 2.1 ms |

### Pre-optimization static run (same screen, before dedup)

| Metric | Value |
|---|---|
| Duration | 11.21 s |
| Frames | 172 |
| Client-observed FPS | 15.35 |
| Median frame size | 43,633 bytes |
| Bandwidth | 669,446 B/s (~5.4 Mbps) |
| Frame interval P50/P95/P99 | 66.1 / 85.0 / 148.5 ms |
| WS ping RTT P50/P95 | 1.1 / 2.3 ms |

Browser observation in a Chrome session with balanced preset showed ~13–17 FPS and ~2.0 MB/s on this hardware. This is an **informal observation, not a benchmark**: no date, raw file, trial count or input-to-display measurement is attached. The measured client above was Node and excluded browser decode, so the difference is consistent with quality preset/encoder load and decode but is not a controlled result.

## Interpretation

- On an old dual-core CPU, software JPEG capture/encode is the dominant cost. Loopback network RTT is negligible.
- Static-frame dedup reduced measured static bandwidth from ~669 KB/s to ~51 KB/s (about 92% lower) while the observed frame count fell from 172 to 11. The 2 s unchanged-screen floor is a ceiling, not the observed cadence (P50 460 ms, P95 2,061 ms); do not attribute the whole drop to the 2 s policy alone. This is a real optimization on this run, but it does not measure active/motion workloads.
- The pre-optimization **static** run showed ~15 FPS; active workloads after dedup still need controlled measurement. Quality/scale can be lowered for slow networks.
- This is **not** a low-latency WebRTC result. It does not show a 20% improvement over RDP; no RDP baseline was measured.
- No input-to-photon **or input-to-software-display** latency was measured; ping RTT is network only. Only frame delivery/FPS is reported here.

## Missing / blocked

- RDP baseline (Microsoft RDP), TSplus HTML5 baseline, and NetPlus RDP/WebRTC modes: **BLOCKED**. A Server 2022 Evaluation VM with RDS in grace now exists, but it is a ~1–1.5 GiB dynamic guest with no authorized TSplus runtime, no CALs/broker and no agent session; the transports are not implemented. See `docs/PHASE4_COMPATIBILITY_BENCHMARK.md`.
- Network shaping (latency/loss/bandwidth) and browser decode instrumentation.
- Multi-user/load and long-duration tests.
- Hardware encoder, WebRTC congestion control.
- A NetPlus-only input-to-**software-display** harness is designed (browser input → canvas draw; not photon, not WAN, not a comparison) but not implemented or run. No new latency numbers exist.

## Next measurements (after dependencies exist)

1. Instrument input event timestamp → frame display acknowledgement and measure P50/P95/P99.
2. Run an identical VM/network matrix from `docs/BENCHMARK_METHODOLOGY.md`.
3. Compare RDP vs WebSocket vs WebRTC on the same workloads and hardware.
4. Profile capture/encode/transport/decode separately (Perfetto/tracing, CPU flamegraphs).
5. Report RDP wins honestly if they occur; use intelligent transport selection.

No performance superiority claim is made.
