# Tasks: Electron Client and Admin Shell

**Input:** `specs/011-electron-client/spec.md` and `plan.md`

**Organization:** Tasks are grouped by user story. Checked tasks have source/test/artifact evidence; unchecked tasks are gaps.

## Phase 1: Setup

- [x] T011-01 Electron workspace under `apps/electron-client/`.
- [x] T011-02 Main/preload/renderer entry points.
- [x] T011-03 Packaging configuration for NSIS/portable Windows artifacts.

## Phase 2: Foundational

- [x] T011-04 [P] Enable `contextIsolation`, sandbox where compatible and `nodeIntegration: false`.
- [x] T011-05 [P] Minimal preload IPC surface.
- [x] T011-06 [P] Restrict navigation/window creation and apply CSP.
- [x] T011-07 [P] Server profile save/open path.

## Phase 3: User Story 1 - Sandboxed shell (Priority: P1)

- [x] T011-08 [US1] Source shell opens the portal and persists the server profile.
- [x] T011-09 [US1] E2E verifies no `require`/`process` in renderer and profile/portal behavior in `tests/e2e/electron.spec.ts`.
- [x] T011-10 [US1] `node --check` passes for `main.mjs`, `preload.cjs` and `setup.js`.
- [ ] T011-11 [US1] Screen-reader/keyboard accessibility audit of the native setup shell.

## Phase 4: User Story 2 - Unsigned installers (Priority: P2)

- [x] T011-12 [US2] Build NSIS setup and portable EXEs.
- [x] T011-13 [US2] Record artifact hashes and `NotSigned` status in `installer/windows/README.md` and `installer-manifest.json`.
- [x] T011-14 [US2] Packaged `win-unpacked` smoke reaches the server-setup window.
- [ ] T011-15 [US2] Clean install/uninstall/upgrade acceptance.
- [ ] T011-16 [US2] Authenticode signing/timestamping.

## Phase 5: User Story 3 - Full parity (Priority: P3) — BLOCKED

- [ ] T011-17 [US3] Signed auto-update with manifest verification and rollback.
- [ ] T011-18 [US3] Multi-window/tray/shortcuts/deep links.
- [ ] T011-19 [US3] Local printing and file-dialog integration.
- [ ] T011-20 [US3] Full admin-center parity and native performance/accessibility acceptance.

## Phase 6: Polish

- [x] T011-21 [P] Reconcile the stale `plan.md` status (it previously said `NOT IMPLEMENTED / BLOCKED` while unsigned artifacts existed).
- [x] T011-22 [P] Update `docs/FEATURE_MATRIX.json`/CSV REF-017 evidence.
- [x] T011-23 [P] Record Phase 4 Electron reconciliation in `docs/SPECKIT_PHASE4_AUDIT.md`.
- [ ] T011-24 [P] Reconcile `.project-state/BLOCKERS.md` B-07 wording with the unsigned installer artifacts.

## Evidence rule

A checked task needs a source/test artifact or a built file with hash. Unsigned packaging is not a signed release; a packaged smoke is not clean-install acceptance; the shell is not full client parity.
