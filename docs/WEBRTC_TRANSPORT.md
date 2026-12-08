# Product WebRTC bridge (Phase 5)

**Status:** lab-verified vertical slice, **default off**. Real host-app frames
reach a real Chromium `RTCPeerConnection` as a VP8 track. WAN/TURN and
multi-session media remain BLOCKED.

## Architecture

```
host agent (real WGC/GDI JPEG frames, authenticated WS)
        │
        ▼
API gateway ── decode screen frame ──► WebRtcBridge (optional)
        │                                   │ sharp JPEG → I420
        │                                   ▼
        │                            @roamhq/wrtc RTCVideoSource
        │                                   │ VP8 / RTP / DTLS
        │                                   ▼
        └──────── session WS signaling ──► Chromium <video>
```

- Signaling rides the existing **owner-only** `/ws/session/:id` WebSocket using
  the same `npv1.<token>` auth. No unauthenticated `/signal` endpoint and no new
  ticket type.
- `webrtc.offer`, `webrtc.ice`, `webrtc.stop` are accepted from the owner; the
  server answers and trickles ICE. SDP is bounded to 32 KB; candidates to 1 KB.
- The bridge taps **screen frames only** (not webcam/audio), repeats the last
  I420 frame at 15 fps so a static app still produces a live track, caps output
  at 960×540, and keeps the existing WS canvas as the fallback.
- Input, clipboard and policy remain on the existing WS path. There is **no**
  data-channel input in this slice.
- The browser pins VP8 via `setCodecPreferences`; the server adopts VP8. No
  H.264/audio track is negotiated.
- `WEBRTC_ENABLED=1` (default false) enables the availability advertisement and
  bridge. `WEBRTC_ICE_SERVERS` accepts a JSON array or comma-separated
  `stun:`/`turn:` URLs. No paid TURN, no hardcoded public server.
- `TURN_URLS` + `TURN_SHARED_SECRET` enable short-lived coturn REST credentials
  (`expiry:nonce` + HMAC-SHA1), with `TURN_TTL_SECONDS` clamped to 300–86400.
  The shared secret stays server-side; the API sends only derived credentials.
  Deployment and verification: `docs/TURN_DEPLOYMENT.md`. No TURN/TLS/WAN run
  has been performed on this host, so WAN NAT traversal remains BLOCKED.

## Evidence

`docs/evidence/phase5-media-2026-12-07/`:

- `result.json` — real disposable API + real Windows agent + real app session,
  plus Chromium probe result (`framesDecoded`, `bytesReceived`, `videoWidth`).
- `webrtc-browser.png` — Chromium screenshot of the received video.
- The Node/libwebrtc smoke also decoded `framesDecoded=11`, `bytes=14,562`;
  Chromium decoded 5 frames / 15,794 bytes / 412px in the combined product path (an earlier run decoded 4 frames / 14,250 bytes).

## Limits / blockers

- **LAN/same-host only.** No coturn/TURN deployment, no TURN/TLS, no WAN NAT
  traversal, no bandwidth/RTT impairment matrix. The POC's STUN evidence is
  localhost only.
- **One bridge per session, max 2**, software VP8 on a 4-thread host; no
  per-session media budget, no GPU/hardware encoder, no multi-session load or
  benchmark. `PERF-003` stays BLOCKED.
- The API bridge re-encodes JPEG→VP8; the host agent still sends JPEG over WS
  for fallback, so host→server bandwidth is not reduced in this slice.
- No audio/mic/webcam over WebRTC, no recording over media, no observer media,
  no data-channel input, no Chromium/Firefox/Safari matrix beyond Chromium.
- `@roamhq/wrtc` is an optional native dependency (BSD-2-Clause); a missing
  module or failure makes WebRTC unavailable and the WS canvas remains. The
  in-process native crash blast radius is an accepted lab risk.

## Non-claims

Do not call this RDP parity, WAN-capable, multi-user, low-latency vs RDP/TSplus,
or a replacement for the WS fallback. It is a real VP8 media path for a LAN/lab
with one owner and real app frames.
