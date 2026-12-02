# Feature Specification: Administration Center

**Feature Branch:** `012-admin-center`  
**Status:** IMPLEMENTED (functional beta)  
**Created:** 2026-12-02

## Summary

Real API-backed administration UI for users, groups, apps, assignments, hosts, sessions, audit, security, reports, settings and monitoring.

## Functional requirements

- Every action calls a persisted backend
- Server-side permission checks and CSRF
- Effective access preview
- Host enrollment and inventory scan
- Session termination and message
- Audit/report views and CSV export
- Branding settings
- Explicit capability/limitation display

## Security and constraints

- Role editor UI is limited; Electron admin not built; accessibility/mobile pending.
- Some pages are Persian-first with partial English copy.

## Acceptance evidence

- manual browser verification
- API integration tests

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
