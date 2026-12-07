# Benchmark methodology

## Goal
Measure remote interaction objectively across transports and configurations, with reproducible raw data and no marketing claims.

## Controlled variables
- Host hardware and power profile.
- Windows build and updates.
- Display resolution/scale, capture target (app window vs desktop).
- Same application and workload script.
- Network conditions via `tc netem`, a hardware shaper, or a router emulator.
- Same security settings where comparable.
- Same client hardware/browser (or documented difference).

## Transports to compare
1. Microsoft RDP (mstsc baseline).
2. TSplus HTML5/RemoteApp (authorized trial, isolated VM).
3. NetPlus WebSocket fallback.
4. NetPlus RDP compatibility (only when implemented).
5. NetPlus WebRTC (only when implemented).

## Workloads
- Text entry (typing latency, key echo).
- Office document editing/scroll.
- Accounting grid interaction.
- App launch/session establishment/reconnect.
- Window drag/scroll/static screen.
- High-motion/video.
- Multi-user concurrency.

## Networks
LAN; RTT 20/50/100/150 ms; loss 1%/3%; bandwidth 5/10/20 Mbps; variable; interruption/recovery (30s). Record actual shaping.

## Metrics
- Input-to-display latency (instrumented, P50/P95/P99).
- Frame rate and frame delivery consistency (jitter, dropped frames).
- Visual quality (objective codec metrics + text readability checklist).
- Bandwidth (idle/static/interactive).
- Encoder/decoder latency and CPU/RAM/GPU.
- App launch, session establishment, reconnect time.
- Concurrent capacity and server CPU per session.

## Procedure
1. Snapshot/reset environment; record versions and hashes. **Never snapshot-reset an
   evaluation VM to rewind/extend licensing or grace; reset-based isolation needs a
   licensed disposable environment.**
2. Warm up 20 trials or 60s, whichever is longer; run each workload 3× ≥60s; randomize order if possible.
3. Capture logs and raw CSV/JSON; include packet captures only where allowed.
4. Compute distributions and confidence intervals; do not cherry-pick.
5. Store raw data under `docs/benchmarks/` with environment and script version.
6. Report negative/neutral results; document RDP-favored workloads.

## Input-to-display instrumentation
- Define the boundary: **input-to-software-display** = browser input event to the
  canvas draw that contains the changed pixels. It excludes the physical device,
  compositor scanout and photons. Do not call it input-to-photon.
- Tag each input event with a client timestamp.
- Host records receipt timestamp and frame capture timestamp.
- Encode frame header with capture time and input ack.
- Client records time the frame containing the visual result is drawn.
- Report end-to-end and component latencies separately.
- Ensure clock synchronization (same host or PTP/NTP with measured offset).
- Record the capture source (`wgc`/`composited-screen`) and invalidate mixed runs.

## Current status
Only a local WebSocket frame-delivery measurement exists (`docs/benchmarks/websocket-local-static.json`; `websocket-local.json` is an identical copy).
The full matrix and RDP/TSplus baselines are **BLOCKED** by environment (no authorized
TSplus runtime; no CALs) and missing transports. A NetPlus-only
input-to-software-display harness is designed in
`docs/PHASE4_COMPATIBILITY_BENCHMARK.md` but has not been implemented or run; no new
latency numbers were produced.
