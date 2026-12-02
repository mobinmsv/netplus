# Feature Specification: Session Broker

**Feature Branch:** `007-session-broker`  
**Status:** IMPLEMENTED/TESTED (single control plane)  
**Created:** 2026-12-02

## Summary

Authenticated session creation, host routing, signed tickets, lifecycle, revocation and reconnect.

## Functional requirements

- Server-side re-evaluation of access at launch
- Least-sessions/weight host selection with pinned host support
- One-time signed launch ticket
- Owner-bound browser WS token
- Running/disconnected/ended state machine
- Admin termination and revoke-on-policy-change
- Idle/max duration sweeper
- Audit and session events

## Security and constraints

- Multi-instance broker coordination (Redis/NATS) and gateway failover are not implemented.

## Acceptance evidence

- tests/integration/acceptance.test.ts
- tests/unit/broker.test.ts

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
