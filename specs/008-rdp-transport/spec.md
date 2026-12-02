# Feature Specification: RDP Compatibility Transport

**Feature Branch:** `008-rdp-transport`  
**Status:** BLOCKED  
**Created:** 2026-12-02

## Summary

Browser-compatible RDP transport using a vetted adapter, without writing an incomplete proprietary protocol clone.

## Functional requirements

- Evaluate FreeRDP/Apache Guacamole-class solutions for license, maintenance, RemoteApp, clipboard, audio, printing, reconnect and security
- Authenticated gateway/broker integration
- No direct 3389 exposure by default
- Baseline against Microsoft RDP

## Security and constraints

- No isolated Windows/RDS host and no vetted guacd/FreeRDP deployment (B-02).
- Not claimed by the product UI.

## Acceptance evidence

- none — blocked

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
