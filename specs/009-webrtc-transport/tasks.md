# Tasks: Native WebRTC Transport

Spec: `specs/009-webrtc-transport/spec.md`

## Phase 4: WebRTC lab POC (not integrated)

- [x] T009-01 [P] Record the Chromium↔Node ICE/STUN/DTLS, video and data-channel POC in `research/transports/WEBRTC_POC_RESULTS.md`.
- [x] T009-02 [P] Keep `apps/api/src/transport/webrtc/webrtc-transport.ts` fail-closed with `webrtc_not_integrated`.
- [x] T009-03 [P] Keep `TR-005` BLOCKED and `TR-001` described as the WebSocket fallback, not WebRTC.
- [ ] T009-04 Add a Windows agent encoder/RTP packetizer and an API media bridge.
- [ ] T009-05 Add ICE/TURN, codec negotiation, congestion control and multi-session media budgeting.
- [ ] T009-06 Add security review, recording/statistics and a real network matrix; then update the matrix.

## Evidence rule

The POC is lab evidence only. It must not be registered as a session transport or counted as native WebRTC delivery.