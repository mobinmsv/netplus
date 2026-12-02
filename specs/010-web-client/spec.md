# Feature Specification: Web Client and Portal

**Feature Branch:** `010-web-client`  
**Status:** IMPLEMENTED / PARTIALLY VERIFIED  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 evidence update: portal/axe E2E, session file dialog and quality indicators. Live-session browser E2E remains pending.

## Summary

Persian-first responsive browser portal and real remote canvas, PWA shell, session reconnection and quality controls.

## Functional requirements

- Login/MFA, app catalog, categories, search, favorites
- Active sessions, reconnect and terminate
- Canvas renderer for the authenticated frame protocol
- Mouse/wheel/keyboard and mobile text input
- Clipboard policy enforcement and read/write requests
- Fullscreen, quality presets, FPS/latency/bandwidth metrics
- Persian RTL and English LTR, light/dark themes
- PWA manifest/service worker and offline shell

## Security and constraints

- Playwright portal E2E passed (1 test) and the axe/mobile suite passed 5/1 with 0 serious/critical violations; a supplemental 14-route sweep passed separately.
- Live-session, session-file-dialog and recording-playback browser E2E are not automated. Screen-reader and physical-device testing remain pending.
- Session file transfer is a server-mediated policy slice (`FILE-001`, owned by `004-application-publishing`); it is not drive redirection.
- Remote audio/microphone and WebRTC are not present.

## Acceptance evidence

- `pnpm --filter @netplus/web build`
- `tests/e2e/portal.spec.ts` (1 passed); `tests/e2e/accessibility.spec.ts` (5 passed, 1 skipped; supplemental 14-route sweep passed)
- real browser session evidence in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`
- file-transfer UI: `apps/web/src/components/SessionFilesDialog.tsx`; browser E2E pending

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
