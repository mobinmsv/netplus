# Tasks: Web Client and Portal

Spec: `specs/010-web-client/spec.md`

## Phase 4: browser and accessibility evidence

- [x] T010-01 [P] Portal Playwright E2E in `tests/e2e/portal.spec.ts` (1 passed).
- [x] T010-02 [P] Axe/mobile E2E in `tests/e2e/accessibility.spec.ts` (5 passed, 1 skipped; supplemental 14-route sweep passed).
- [x] T010-03 [P] Session file dialog UI in `apps/web/src/components/SessionFilesDialog.tsx`, cross-referenced to `FILE-001`.
- [ ] T010-04 Live-session, file-dialog and recording-playback browser E2E.
- [ ] T010-05 Screen-reader and physical-device touch audit.

## Evidence rule

Checked tasks point to real test output or code. A passing portal/axe suite does not prove live-session or file-dialog behavior.