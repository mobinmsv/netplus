# Tasks: Administration Center

Spec: `specs/012-admin-center/spec.md`

## Phase 4: evidence reconciliation

- [x] T012-01 [P] Axe/mobile accessibility E2E in `tests/e2e/accessibility.spec.ts` (5 passed, 1 skipped; supplemental admin-route sweep passed).
- [x] T012-02 [P] Recording list/playback in `apps/web/src/pages/admin/AdminSessionsPage.tsx`, traced to `SES-008`.
- [x] T012-03 [P] Electron source shell exists (`apps/electron-client`), but remains a partial shell with unsigned packaging.
- [ ] T012-04 Live admin/session Playwright E2E and session-file dialog E2E.
- [ ] T012-05 Full Electron admin/native parity and screen-reader audit.

## Evidence rule

Checked tasks point to real tests/code. The Electron shell is not full admin parity, and API-level recording tests are not admin UI E2E.