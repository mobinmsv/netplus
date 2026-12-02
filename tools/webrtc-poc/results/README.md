# Canonical WebRTC POC results

Authoritative summary: `research/transports/WEBRTC_POC_REPORT.md`.
Every JSON here is a full Playwright run that asserted connection, media path,
data channel and a forced reconnect. `archive/` holds earlier runs, including
harness failures and the first slow-encoder run; they are kept so the trail is
honest, not as evidence.

## Kept runs (all `ok: true`)

| File (UTC, 2026-12-02) | Engine | Input | Decoded / 6 s | Bitrate | Glass p50 / p95 | DC RTT | Reconnect |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `…20-46-19…` | wrtc | 640×360 @15 (defaults, final) | 81 (13.5 fps) | 769 kbps | **44 / 79 ms** | 29 ms | 1, +23 frames |
| `…20-33-06…` | wrtc | 640×360 @15 | 89 (14.8 fps) | 697 kbps | **43 / 58 ms** | 6 ms | 1, +26 frames |
| `…20-13-13…` | wrtc | 640×360 @15 | 93 (14.8 fps) | 724 kbps | 63 / 83 ms | 1 ms | 1, +29 frames |
| `…20-32-16…` | wrtc | 1280×720 @30 | 104 (17.3 fps) | 1793 kbps | **989 / 1386 ms** | 47 ms | 1, +12 frames |
| `…20-33-43…` | werift | data only | — | — | — | 4 ms | 1 |

Every kept run: DTLS connected, ICE connected, nominated UDP pair, `host` +
`srflx` candidates, STUN server answered 2–6 binding requests.

The 720p run passes the documented floor but is classified `usable-low-fps` with
`latencyVerdict: high` (~1 s p50). Do not use it as a product baseline; the
software VP8 encoder on this i5-3360M buffers frames. 640×360 @15 is the
measured usable configuration.

## Assertion floor

10 decoded frames per 6 s, fps > 0 and ≤ 65, bitrate ≥ 50 kbps, ≥ 5 latency
samples with p50 < 1500 ms and p95 < 3000 ms, exact resolution, srflx > 0,
Node `framesWritten > 10`, and > 2 fresh frames after reconnect. Rationale and
classification are in `test/e2e.playwright.mjs` and the report.

Screenshots (`e2e-*.png`) are full-page captures of the POC UI at test time.
