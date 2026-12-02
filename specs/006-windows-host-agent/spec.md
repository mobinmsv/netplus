# Feature Specification: Windows Host Agent

**Feature Branch:** `006-windows-host-agent`  
**Status:** VERIFIED VERTICAL SLICE  
**Created:** 2026-12-02

## Summary

Windows agent that enrolls with Ed25519, receives signed launch tickets, launches approved apps, captures app/desktop surfaces and injects input.

## Functional requirements

- One-time enrollment token; server stores only public key
- Signed WS handshake and pinned control-plane key
- Ticket signature/host/session/app/expiry/JTI verification
- Process launch with fixed args and Job Object cleanup
- App-only window capture filtered by launched PID
- Desktop capture when explicitly authorized
- Mouse, wheel, keyboard/Unicode input
- Text clipboard bridge and inventory scan
- Reconnect with running-session reconciliation
- Heartbeat/pong and metrics

## Security and constraints

- Agent is a Node process, not a Windows service yet.
- Session worker split, restricted tokens and signed installer are blocked (B-05/B-07).
- Single-instance apps that reuse a process may fail window discovery; there is no arbitrary-window fallback.

## Acceptance evidence

- docs/WINDOWS_ACCEPTANCE_EVIDENCE.md
- tests/integration/acceptance.test.ts frame path

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
