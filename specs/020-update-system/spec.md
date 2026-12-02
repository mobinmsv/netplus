# Feature Specification: Update System

**Feature Branch:** `020-update-system`  
**Status:** BLOCKED  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 installer build: unsigned server EXE and host-agent MSI under `021-installers`. The update system itself (signed channels, verification, rollback) remains unimplemented.

## Summary

Signed release/update channels with rollback and verification.

## Phase 4 traceability

- `REF-018` (installers / signed updates / rollback) is **IN_PROGRESS** only because `021-installers` produced unsigned build-only artifacts. That is not this feature.
- No signed update manifest, update channel, signature verification, service-safe update procedure or rollback path exists. `SEC-012` remains **BLOCKED** (B-07).

## Functional requirements

- Signed artifacts
- Update verification/rollback
- Service-safe update procedure

## Security and constraints

- No signing key/update infrastructure (B-07).

## Acceptance evidence

- none for the update system — blocked
- unsigned installer build evidence belongs to `021-installers` and does not satisfy this spec.

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
