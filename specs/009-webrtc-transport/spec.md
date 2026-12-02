# Feature Specification: Native WebRTC Transport

**Feature Branch:** `009-webrtc-transport`  
**Status:** BLOCKED  
**Created:** 2026-12-02

## Summary

Low-latency native media transport with secure signaling, ICE/STUN/TURN, congestion control and adaptive encoding.

## Functional requirements

- DTLS-SRTP media and authenticated signaling
- H.264/VP8/VP9 evaluation with measured compatibility and CPU
- Adaptive bitrate/frame rate/resolution
- Input over data channel with sequencing
- Hardware/software encoder fallback
- No false end-to-end encryption claim through a terminating relay

## Security and constraints

- No vetted native media stack and no Windows test host/network matrix (B-03).
- WebSocket frame transport is the verified fallback and is not WebRTC.

## Acceptance evidence

- none — blocked

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
