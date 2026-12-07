# Performance measurement and current limits

**Date:** 2026-12-08  
**Scope:** NetPlus-only. This is not an RDP/TSplus comparison.

## Current transport

The default session transport is **JPEG frames over the authenticated WebSocket**.
The API also has an optional LAN WebRTC VP8 bridge (`WEBRTC_ENABLED=1`,
960×540/30 fps, max 2 bridges, 4 Mbps, browser playout delay target 0) with WS
fallback. It is remains opt-in until a browser matrix proves frame delivery; the measured default
is JPEG/WS. The bridge is not enabled by
default because the browser/firewall matrix and TURN/WAN path are incomplete.

## What was optimized

- WGC/native frames are delivered without a synthetic titlebar or extra chrome;
  the shell now matches the captured frame dimensions, removing an unnecessary
  compositing/layout layer.
- Agent JPEG encoding disables `optimiseCoding`; it costs CPU on every frame and
  saves few bytes at these frame sizes. Latency is favored over small file-size
  gains.
- WebRTC now targets 30 fps (was 15) with a zero playout-delay hint and a 4 Mbps cap; the browser hides the JPEG canvas only after the video track is live.
- V1 static-frame deduplication and the adaptive quality ladder remain active:
  a backed-up browser queue steps FPS/quality/scale down and recovers after two
  clean windows.

## Measure it

```powershell
$env:DATABASE_URL = "postgres://postgres@localhost:5432/netplus"
node scripts/perf/session-metrics.mjs 200
```

The script reports P50/P95 of agent-reported FPS, encode time and bytes/second
from `sessions.metadata`. It is **not** input-to-photon latency: capture and
browser clocks are separate. A real input-to-photon harness needs a marker
injected into the host app and read by a camera/high-speed capture or a
single-clock localhost setup.

## Honest limits

- No RDP/TSplus runtime benchmark exists (`PERF-002` remains blocked).
- WebRTC is opt-in and limited to LAN/same-host; no TURN/WAN.
- JPEG is self-contained and robust on poor links, but H.264/WebCodecs with
  hardware encode is the path to higher frame rates at lower bandwidth.
- No claim that NetPlus is faster than RDP/TSplus is supported.
