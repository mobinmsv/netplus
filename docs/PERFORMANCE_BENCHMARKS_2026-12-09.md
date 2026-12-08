# Input-to-display and codec benchmarks — 2026-12-09

**Scope:** NetPlus-only, same-host lab. This is **not** a camera/photon
measurement and **not** an RDP/TSplus comparison.

## Method

- Deterministic WinForms marker (`apps/host-agent/native/latency-marker/LatencyMarker.cs`):
  black/white client, global F9 hotkey (F9 is forwarded by the session page).
- Real Chromium (headless) session through the real API/agent.
- Clock starts in a canvas `keydown` capture listener and stops when the canvas
  center pixel changes by more than 80 RGB points after the decoded frame.
- 3 warm-up toggles; 20 measured toggles; 500 ms between toggles.
- Same host: Windows 11 22000, Intel i5-3360M, software x264, headless Chrome.
- JPEG: `http://192.168.1.74:8080`; H.264: `https://192.168.1.74:8443`
  (self-signed demo TLS).

Reproduce:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/bench/build-latency-marker.ps1
$env:NETPLUS_BASE_URL="http://192.168.1.74:8080"; $env:NETPLUS_ADMIN_PASSWORD="<demo>"
$env:NETPLUS_BENCH_ITERATIONS="20"; $env:NETPLUS_BENCH_INTERVAL_MS="500"
node scripts/bench/input-latency.mjs
```

## Results

| Codec | Samples / failures | P50 | P95 | P99 | Min | Max | Mean |
|---|---:|---:|---:|---:|---:|---:|---:|
| JPEG (HTTP, WS) | 20 / 0 | **106.6 ms** | **136.6 ms** | 137.6 ms | 60.0 | 137.6 | 107.5 |
| H.264/WebCodecs (HTTPS, WS) | 19 / 1 timeout | **448.9 ms** | **595.9 ms** | 595.9 ms | 371.9 | 595.9 | 446.3 |

Canvas dimensions were ~929×523 (JPEG) and ~930×558 (H.264) after native-window
fit. The H.264 sample includes one 4 s measurement timeout; the JPEG sample had
none. P99 with 20 samples is effectively the maximum; treat it as indicative.

A separate same-app mouse-sweep transport sample measured H.264 at ~33 KB/s vs
JPEG at ~210 KB/s. H.264 is the bandwidth winner; JPEG is the latency winner on
this host.

## Interpretation

- The H.264 path is **not** a low-latency win here. Access-unit batching, the
  ffmpeg image2pipe/raw-H.264 buffering, software x264 and the static-screen
  keepalive add roughly 300–450 ms over JPEG for single input events.
- JPEG remains the responsive default for interactive use on this host. H.264
  is useful for bandwidth-constrained links; product defaulting should be
  decided with these numbers, not the codec label.
- These numbers are single-host, single-session, no network shaping, no packet
  loss and no multi-user load. They do not predict WAN or RDP behavior.
- WebRTC VP8 is **not** benchmarked: the product bridge has not demonstrated
  decodable frames in a real Chrome run and there is no TURN/WAN path. See
  `docs/WEBRTC_TRANSPORT.md`.

## Honest limits

- Input→software display, not input→photon; camera/display latency is excluded.
- One hardware/OS profile, one browser, headless, same host.
- H.264 sample has one failure; the distribution is small.
- No RDP/TSplus baseline, no shaped network, no concurrent sessions.
- The marker fixture is a benchmark helper, not a product feature.
