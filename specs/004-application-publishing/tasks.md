# Tasks: Application Publishing

**Input:** `specs/004-application-publishing/spec.md` and `plan.md`

**Organization:** Tasks are grouped by user story. Checked tasks have real tests/documents; unchecked tasks are open gaps.

## Phase 1: Setup

- [x] T004-01 Add application/assignment schema and migrations under `apps/api/migrations`.
- [x] T004-02 Add `file_transfers` migration and shared file validation types in `apps/api/migrations/003_file_transfers_host.sql` and `packages/shared/src/files.ts`.
- [x] T004-03 Add file-transfer configuration (`FILE_TRANSFER_DIR`, size/quota/retention/rate settings) in `apps/api/src/config.ts`.

## Phase 2: Foundational

- [x] T004-04 [P] Server-side effective access evaluation in `packages/shared/src/access.ts`.
- [x] T004-05 [P] Effective policy snapshot and assignment-override intersection in `apps/api/src/services/session-policy.ts`.
- [x] T004-06 [P] Audit helper coverage for publish/assign/launch/deny/revoke and file events.
- [x] T004-07 [P] CSRF and admin authorization on publishing and transfer routes.

## Phase 3: User Story 1 - Publish and assign (Priority: P1)

- [x] T004-08 [US1] Application CRUD with absolute executable path and fixed args/env in `apps/api/src/routes/admin-applications.ts`.
- [x] T004-09 [US1] User/group allow and explicit deny assignments with deny precedence in `packages/shared/src/access.ts`.
- [x] T004-10 [US1] Portal catalog shows only assigned apps; direct API launch is denied in `tests/integration/acceptance.test.ts`.
- [x] T004-11 [US1] PATCH preservation of omitted security fields in `tests/integration/application-patch.test.ts`.
- [x] T004-12 [US1] Effective-access preview API/UI in `apps/api/src/routes/admin-applications.ts` and the editor.
- [ ] T004-13 [US1] Signed application package format and executable hash/signature pinning.

## Phase 4: User Story 2 - Schedules, policy and revocation (Priority: P1)

- [x] T004-14 [US2] Timezone-aware schedule evaluation in `packages/shared/src/access.ts`.
- [x] T004-15 [US2] Schedule re-evaluation on reconnect and live-session termination in `apps/api/src/services/sessions.ts`.
- [x] T004-16 [US2] Per-assignment policy tightening in `apps/api/src/services/session-policy.ts`.
- [x] T004-17 [US2] Instance limits serialized per user+app with a PostgreSQL advisory lock in `tests/integration/instance-limit.test.ts`.
- [x] T004-18 [US2] Revoke active sessions on assignment/app/policy change in `apps/api/src/services/sessions.ts`.
- [ ] T004-19 [US2] Schedule-editor browser E2E (current coverage is API/integration).

## Phase 5: User Story 3 - Server-mediated file transfer (Priority: P2)

- [x] T004-20 [US3] Policy/ownership/status/host/quota/rate validation in `apps/api/src/services/file-transfer.ts` and `apps/api/src/routes/file-transfers.ts`.
- [x] T004-21 [US3] Streaming upload spool with byte cap and SHA-256 verification.
- [x] T004-22 [US3] One-time HMAC token creation/verification in `apps/api/src/services/file-transfer-tokens.ts`.
- [x] T004-23 [US3] Atomic one-time token claim and transfer state machine.
- [x] T004-24 [US3] Agent path confinement, symlink rejection, extension/size checks and pinned-origin fetch in `apps/host-agent/src/file-transfer.ts`.
- [x] T004-25 [US3] VibeFarsi session file dialog in `apps/web/src/components/SessionFilesDialog.tsx`.
- [x] T004-26 [US3] Audit events without content/token material.
- [x] T004-27 [US3] Integration tests in `tests/integration/file-transfer.test.ts` (6 passed).
- [x] T004-28 [US3] Unit tests for confinement/tokens/validation/policy (12 passed across four suites).
- [x] T004-29 [US3] Opt-in real-Windows filesystem smoke in `tests/windows/file-transfer.test.ts` (1 passed).
- [x] T004-30 [US3] Document flow, policy table, token design, threat model and gaps in `docs/FILE_TRANSFER.md`.
- [ ] T004-31 [US3] Drive redirection/virtual drive letters and Open/Save dialog integration.
- [ ] T004-32 [US3] Antivirus/content disarm/DLP and file-type sniffing.
- [ ] T004-33 [US3] Preview, resumable/parallel chunks, cancellation UI and admin transfer history. (2026-12-06: chunked resume, cancellation UI and a capped inert preview are delivered and tested; parallel chunks and admin transfer history remain.)
- [ ] T004-34 [US3] Per-org disk quota and shared spool/HA for multi-instance control planes.
- [ ] T004-35 [US3] Real-application file-dialog acceptance and browser/physical-device E2E.

## Phase 6: Polish

- [x] T004-36 [P] Update `docs/FEATURE_MATRIX.json`/CSV with file-transfer evidence and B-12 limitations.
- [x] T004-37 [P] Record the Phase 4 publishing/file-transfer changes in `docs/SPECKIT_PHASE4_AUDIT.md`.
- [ ] T004-38 [P] Reconcile `docs/BLOCKER_RESOLUTION_MATRIX.md` B-12, which still labels the whole capability `IMPLEMENTATION_REQUIRED` despite the tested slice.

## Evidence rule

Do not mark a task checked because a route or dialog exists. The check requires a test (with result), a real-host smoke, or a dated evidence document. File transfer is not drive redirection; keep that distinction in every task and status.
