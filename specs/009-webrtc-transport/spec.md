# Feature Specification: Native WebRTC Transport

**Feature Branch:** `009-webrtc-transport`  
**Status:** BLOCKED (native WebRTC); LAB POC VERIFIED, TRANSPORT UNAVAILABLE  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 transport groundwork: a Chromium↔Node WebRTC lab proof, plus the unchanged WebSocket frame fallback. No native media transport is integrated.

## Summary

Low-latency native media transport with secure signaling, ICE/STUN/TURN, congestion control and adaptive encoding.

## Functional requirements

- DTLS-SRTP media and authenticated signaling
- H.264/VP8/VP9 evaluation with measured compatibility and CPU
- Adaptive bitrate/frame rate/resolution
- Input over data channel with sequencing
- Hardware/software encoder fallback
- No false end-to-end encryption claim through a terminating relay

## Phase 4 traceability

- `tools/webrtc-poc` and `research/transports/WEBRTC_POC_RESULTS.md` record a real Chromium↔Node proof: ICE/STUN/DTLS, a 640×360 video track decoded at 12–15 fps, a data channel and reconnect. This is a lab proof, not an integrated transport.
- `apps/api/src/transport/webrtc/webrtc-transport.ts` deliberately refuses to start (`webrtc_not_integrated`): the Windows agent has no H.264/VP8 encoder or RTP packetizer, and the API has no media bridge, TURN path, codec negotiation, multi-session budget, recording or security review.
- `TR-005` remains **BLOCKED** (B-03). The verified WebSocket JPEG/WebP frame path (`TR-001`) is the secure fallback and is **not** WebRTC.

## Security and constraints

- No vetted native media stack and no Windows test host/network matrix (B-03).
- WebSocket frame transport is the verified fallback and is not WebRTC.
- The POC must not be registered, advertised or used as a session transport.

## Acceptance evidence

- `research/transports/WEBRTC_POC_RESULTS.md`; `tools/webrtc-poc/results`
- `apps/api/src/transport/webrtc/webrtc-transport.ts` (fail-closed placeholder)
- No native WebRTC session, TURN matrix or RDP comparison exists.

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
