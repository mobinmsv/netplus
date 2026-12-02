# Implementation Plan: Native WebRTC Transport

**Spec:** `specs/009-webrtc-transport/spec.md`  
**Status:** BLOCKED (native WebRTC); POC verified, transport unavailable

## Technical context

- TypeScript/Node.js control plane, React/Vite frontend, PostgreSQL, Windows Node host agent where applicable.
- Security invariants from `.specify/memory/constitution.md` and `AGENTS.md`.
- External host/TLS/identity dependencies are documented; no mocked production path.

## Phase 4 groundwork

`tools/webrtc-poc` proves Chromium↔Node ICE/STUN/DTLS, a video track, a data channel and reconnect. `apps/api/src/transport/webrtc/webrtc-transport.ts` refuses to serve sessions because the agent has no encoder/RTP path and the API has no media bridge or TURN. The WebSocket frame transport remains the verified fallback and is not WebRTC.

## Approach

1. Do not add UI claims or placeholder APIs.
2. Record the external dependency and required lab.
3. Keep the POC unregistered and fail-closed until the media path is integrated and reviewed.
4. Produce real acceptance evidence before changing the matrix status from BLOCKED.

## Verification

- Typecheck, unit/integration tests where applicable, manual acceptance where required.
- Update `.project-state/` and `docs/FEATURE_MATRIX.*`.
