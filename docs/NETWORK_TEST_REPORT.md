# Network test report

Date: 2026-12-02  
Scope: loopback only. No WAN shaping, no packet loss, no multi-region tests.

## Test performed
- Real Windows host agent and Chrome/Node client on the same machine.
- Transport: authenticated WebSocket, JPEG frames, app-only Character Map window.
- Measurement: 10s frame collection + 1s ping; raw `docs/benchmarks/websocket-local-static.json` and pre-optimization `websocket-local-pre-idle.json`.

## Results
- Pre-dedup static run: 15.35 FPS, 43.6 KB median frame, 669 KB/s, frame interval P95 85ms, WS RTT P95 2.3ms.
- Current static dedup run: 11 keyframes/9.33s (~1.18 FPS), 43.6 KB median, 51 KB/s, WS RTT P95 2.1ms.
- Browser session at balanced preset observed 13–17 FPS and ~2.0 MB/s before dedup.
- Static bandwidth is now ~92% lower; active/motion workloads after dedup are not yet measured.

## Not tested
- 20/50/100/150ms RTT, 1%/3% loss, 5/10/20 Mbps, variable bandwidth.
- Network interruption/recovery timing (reconnect code exists; not measured under controlled loss).
- TURN/STUN/WebRTC, audio, NAT traversal.
- Multi-host/gateway routing under load.
- Server/client CPU attribution per component.

## Risks
- Loopback results do not predict real WAN behavior.
- High bandwidth on static content is a real optimization gap.
- The Node gateway adds a proxy hop; direct media paths are not implemented.
- HTTPS/WSS reverse proxy performance is not measured.

## Next
Run the matrix in `BENCHMARK_METHODOLOGY.md` in an isolated lab with equivalent RDP and TSplus baselines once available.
