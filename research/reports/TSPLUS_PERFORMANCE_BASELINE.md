# TSplus performance baseline

**Status:** BLOCKED — no TSplus runtime baseline was measured. No invented numbers.

## Why

- TSplus trial was downloaded only as signed bootstrappers and not installed.
- **2026-12-07 update:** an isolated Windows Server 2022 Evaluation VM
  (`NP-LAB-BASE`) now exists with RDS in evaluation grace, but the TSplus trial
  is still not installed, downloaded or activated in this pass (policy). A
  meaningful comparison also requires equivalent hardware, OS build, resolution,
  network shaping, workload and security settings.
- REA toolchain check (updated 2026-12-02): skill v42 and CLI 6.7.0 are present; the OpenCode MCP connection was repaired and is connected with 207 tools. No native analysis provider is configured. No TSplus runtime measurement was made. See `research/REA_SETUP_REPORT.md`.

## What was measured locally instead (NetPlus WebSocket fallback)

On this Windows 11 host (Intel i5-3360M, 4 logical CPUs, 8 GB RAM), 1600×900 display, 127.0.0.1 loopback:

- App-only Character Map window: ~13–17 FPS at balanced preset, ~2.0 MB/s reported egress/bandwidth.
- Input: mouse click and keyboard events delivered to the real app; no formal input-to-photon measurement.
- This is not RDP and not WebRTC. It is the authenticated WebSocket JPEG frame fallback. Localhost numbers do not predict WAN performance.

## Required comparative methodology (to execute in the lab)

- Workloads: office editing, text entry, spreadsheet scroll, app startup, window movement, static, high-motion, video, multi-user.
- Network: LAN, 20/50/100/150 ms RTT, 1%/3% loss, 5/10/20 Mbps, variable, interruption/recovery.
- Metrics: P50/P95/P99 input-to-display latency, FPS, consistency, quality/readability, bandwidth, encoder/decoder latency, server/client CPU/RAM, GPU, launch/connection/reconnect, concurrent capacity.
- Baselines: Microsoft RDP, TSplus HTML5, NetPlus RDP compatibility (once implemented), NetPlus WebRTC (once implemented).
- Store raw measurements; report the actual result, including RDP wins.

## Current claim

No performance superiority over RDP or TSplus is claimed. The engineering target (≥20% lower P95 latency in selected interactive workloads) remains a target, not a measured result.

See `docs/PERFORMANCE_REPORT.md`, `docs/BENCHMARK_METHODOLOGY.md`.
