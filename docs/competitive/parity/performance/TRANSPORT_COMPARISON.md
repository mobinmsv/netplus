# Transport comparison

| Transport | Path | Measured / known | Verdict |
|---|---|---|---|
| WebSocket over TCP | agent -> API gateway -> browser, binary frames | Works end to end; local WS hop is small compared with capture/encode; gateway enforces policy, recording and backpressure (512 KB client backlog) | **Default** |
| WebRTC media track, server bridge | agent JPEG -> API decode -> VP8 -> browser | 640x360 43-63 ms P50; 720p 989 ms P50; capped 960x540, two bridges; default off | Lab only |
| WebRTC media track, native agent->browser | not implemented | No hardware encoder; UDP/firewall; TURN unverified; unsigned 64-bit addon; DTLS identity not designed | BLOCKED_EXTERNAL |
| WebRTC DataChannel | not used for video | Wrong tool for media; would reimplement congestion control | REJECTED |
| QUIC / HTTP/3 | not implemented | No measured benefit demonstrated; requires a new server/client stack | NOT_STARTED |
| RDP / graphics remoting | out of scope | Requires Windows RDS infrastructure and licensing; used only as an architecture reference | REJECTED for this product path |

## Transport selection rules (current)

1. Use WebSocket unless a measured, reproducible WAN problem justifies another
   transport.
2. WebRTC must ingest native video frames, not re-encode JPEG in the API.
3. Any new transport must preserve recording, observer shadowing, adaptive
   quality, authorization and session lifecycle, or explicitly document the
   feature loss.
4. Bounded queues and stale-frame drop are mandatory on every transport.

## Why WebSocket is still the measured path

On this LAN the end-to-end frame age P50 is 20-28 ms when frames arrive; the
arrival rate is limited by capture/encode and the browser, not by the WS hop.
Replacing WS with software WebRTC adds an encode/decode and loses product
features without evidence of a latency win. On a lossy WAN that conclusion can
change, but that scenario is untested.
