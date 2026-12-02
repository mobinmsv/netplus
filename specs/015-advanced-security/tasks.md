# Tasks: Advanced Security

**Input:** `specs/015-advanced-security/spec.md` and `plan.md`

**Organization:** Tasks are grouped by user story. Checked tasks have real test/document evidence; unchecked tasks are blocked or unimplemented.

## Phase 1: Setup

- [x] T015-01 Confirm the existing lockout/CSRF/secure-cookie/session-revocation baseline in `apps/api/src/auth/service.ts` and `apps/api/src/app.ts`.
- [x] T015-02 Add recording configuration (`RECORDING_DIR`, `RECORDING_MAX_MB`, `RECORDING_FPS`) in `apps/api/src/config.ts`.
- [x] T015-03 Confirm WebAuthn migration/config from `002-identity-authentication`.

## Phase 2: Foundational

- [x] T015-04 [P] Effective policy snapshot includes `sessionRecording` in `apps/api/src/services/session-policy.ts`.
- [x] T015-05 [P] Audit helper supports passkey and recording events.
- [x] T015-06 [P] Admin session routes require `sessions.read` and org scoping.
- [x] T015-07 [P] Security center lists real implemented/blocked controls in `apps/web/src/pages/admin/SecurityPage.tsx`.

## Phase 3: User Story 1 - WebAuthn/passkeys (Priority: P1)

- [x] T015-08 [US1] Registration/login ceremonies in `apps/api/src/auth/webauthn.ts` and `apps/api/src/routes/auth-webauthn.ts`.
- [x] T015-09 [US1] Challenge browser binding, origin/RP validation and atomic counter.
- [x] T015-10 [US1] Login/profile UI in `apps/web/src/pages/LoginPage.tsx`, `ProfilePage.tsx` and `apps/web/src/lib/webauthn.ts`.
- [x] T015-11 [US1] Unit tests `tests/unit/webauthn-config.test.ts` (5 passed).
- [x] T015-12 [US1] Integration tests `tests/integration/webauthn.test.ts` (9 passed).
- [x] T015-13 [US1] Virtual-authenticator E2E `tests/e2e/webauthn.spec.ts` (1 passed).
- [x] T015-14 [US1] Document in `docs/WEBAUTHN.md`.
- [ ] T015-15 [US1] Physical authenticator/platform passkey acceptance.
- [ ] T015-16 [US1] Attestation/MDS trust policy and authenticator allow/deny list.
- [ ] T015-17 [US1] Admin revocation of another user's passkeys and conditional UI.

## Phase 4: User Story 2 - Authorized session recording (Priority: P2)

- [x] T015-18 [US2] Opt-in effective-policy check in `apps/api/src/services/recording.ts`.
- [x] T015-19 [US2] Throttled frame storage under a UUID directory and JSONL index.
- [x] T015-20 [US2] `RECORDING_MAX_MB` pruning of oldest session directories.
- [x] T015-21 [US2] Admin list/download endpoints with `sessions.read` and org scoping in `apps/api/src/routes/admin-sessions.ts`.
- [x] T015-22 [US2] Admin dialog previous/next/download in `apps/web/src/pages/admin/AdminSessionsPage.tsx`.
- [x] T015-23 [US2] `session.recording_viewed` audit event.
- [x] T015-24 [US2] Integration test `tests/integration/recording.test.ts` (1 passed).
- [x] T015-25 [US2] Document in `docs/SESSION_RECORDING.md`.
- [ ] T015-26 [US2] Admin recording UI browser E2E.
- [ ] T015-27 [US2] Privacy/consent/retention approval workflow.
- [ ] T015-28 [US2] HA/object-storage recording backend.

## Phase 5: User Story 3 - Advanced Security parity (Priority: P3) — BLOCKED

- [ ] T015-29 [US3] IP blocking/allowlist/denylist and geographic policies (B-09).
- [ ] T015-30 [US3] Trusted-device policies.
- [ ] T015-31 [US3] Ransomware/EDR integration.
- [ ] T015-32 [US3] Windows Firewall orchestration.
- [ ] T015-33 [US3] Session shadowing with consent/notification (B-11).
- [ ] T015-34 [US3] Signed update verification (B-07).
- [ ] T015-35 [US3] Security-center parity evidence for the above (must stay gaps until implemented).

## Phase 6: Polish

- [x] T015-36 [P] Update `docs/FEATURE_MATRIX.json`/CSV with AUTH-010/SES-008 evidence.
- [x] T015-37 [P] Record Phase 4 security changes in `docs/SPECKIT_PHASE4_AUDIT.md`.
- [ ] T015-38 [P] Reconcile `.project-state/BLOCKERS.md` B-11, which still says recording is not implemented.

## Evidence rule

A checked task needs a test result or dated document. Virtual-authenticator evidence is not physical-authenticator acceptance. Recording is not shadowing. Blocked Advanced Security parity must not be represented by a UI toggle.
