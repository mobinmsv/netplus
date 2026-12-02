# Feature Specification: RDP Compatibility Transport

**Feature Branch:** `008-rdp-transport`  
**Status:** BLOCKED (browser transport); BUILD-ONLY FreeRDP adapter/design  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 transport groundwork: a server-side FreeRDP process adapter and a browser-delivery design. No browser RDP transport or RDS acceptance is claimed.

## Summary

Browser-compatible RDP transport using a vetted adapter, without writing an incomplete proprietary protocol clone.

## Functional requirements

- Evaluate FreeRDP/Apache Guacamole-class solutions for license, maintenance, RemoteApp, clipboard, audio, printing, reconnect and security
- Authenticated gateway/broker integration
- No direct 3389 exposure by default
- Baseline against Microsoft RDP

## Phase 4 traceability

- `apps/api/src/transport/rdp/freerdp-adapter.ts` is a build-only, server-configured launcher for `sdl-freerdp.exe`: strict Zod validation, no browser-supplied binary/target, password over stdin only, no secrets in argv/logs, process-tree kill.
- `tests/transport/freerdp-adapter.test.ts` covers argument/credential safety and the missing-binary fail-closed path; `research/transports/RDP_FREERDP.md` and `apps/api/src/transport/rdp/DESIGN.md` record the design and threat model.
- This is **not** a browser transport: FreeRDP renders into its own native window, and there is no gateway, RDS host or end-to-end browser RDP session. `TR-003` remains **BLOCKED** (B-02). The verified WebSocket frame path (`TR-001`, `009-webrtc-transport`) is a different transport, not RDP.

## Security and constraints

- No isolated Windows/RDS host, vetted browser gateway or guacd/FreeRDP deployment (B-02).
- The build-only adapter is not user-reachable and must not be advertised as RDP.
- Not claimed by the product UI.

## Acceptance evidence

- `tests/transport/freerdp-adapter.test.ts` (build-only adapter safety)
- `research/transports/RDP_FREERDP.md`; `apps/api/src/transport/rdp/DESIGN.md`
- No browser/RDS RDP acceptance exists.

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
