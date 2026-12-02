# Feature Specification: Administration Center

**Feature Branch:** `012-admin-center`  
**Status:** IMPLEMENTED (functional beta)  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 evidence update: recording list/playback, Electron source shell and accessibility results. Full Electron admin parity and live admin E2E remain missing.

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

- Role editor UI is limited. The Electron admin app is a sandboxed source shell/unsigned build, not admin/native parity.
- The axe/mobile suite passed 5/1 with 0 serious/critical violations; the supplemental admin-route sweep passed separately. Live admin/session E2E and screen-reader testing remain pending.
- Session recording list/playback exists for authorized admins (`015-advanced-security`, `SES-008`); browser E2E is pending.
- Some pages are Persian-first with partial English copy.

## Acceptance evidence

- manual browser verification
- API integration tests; `tests/e2e/accessibility.spec.ts` (5 passed, 1 skipped)
- `tests/integration/recording.test.ts` (recording list/download API; admin UI E2E pending)

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
