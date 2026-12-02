# Tasks: Production Hardening

**Input:** `specs/024-production-hardening/spec.md` and `plan.md`

**Organization:** Tasks are grouped by user story. Checked tasks have real test/document evidence; unchecked tasks are blocked or unimplemented.

## Phase 1: Setup

- [x] T024-01 Confirm Helmet/CSP, cookie flags, CSRF and route registration in `apps/api/src/app.ts` and auth helpers.
- [x] T024-02 Confirm no default production administrator password in seed/bootstrap.
- [x] T024-03 Confirm health/metrics read live DB/hub state in `apps/api/src/routes/system.ts`.

## Phase 2: Foundational

- [x] T024-04 [P] Audit helper and redaction baseline.
- [x] T024-05 [P] Login rate limiting and account lockout.
- [x] T024-06 [P] Session revocation and CSRF enforcement.
- [x] T024-07 [P] Backup/restore scripts and throwaway-DB verification.

## Phase 3: User Story 1 - Secure defaults/session protection (Priority: P1)

- [x] T024-08 [US1] Production HTTPS/secure-cookie requirement and loopback default.
- [x] T024-09 [US1] CSRF/cookie/security tests in `tests/integration/auth-security.test.ts` and `acceptance.test.ts`.
- [x] T024-10 [US1] SQLi/IDOR/cross-user/CSRF regression coverage.
- [x] T024-11 [US1] Structured audit for login, denial, mutation and revocation.
- [ ] T024-12 [US1] Full CSP review and independent XSS/security review.

## Phase 4: User Story 2 - Phase 4 surface hardening (Priority: P1)

- [x] T024-13 [US2] WebAuthn challenge/credential redaction and rate limits.
- [x] T024-14 [US2] OIDC transaction binding, token-leak checks and fail-closed config.
- [x] T024-15 [US2] File-transfer streaming cap, one-time HMAC tokens, path confinement and audit redaction.
- [x] T024-16 [US2] Recording opt-in, `sessions.read` access and view audit.
- [x] T024-17 [US2] Negative/security tests for WebAuthn, OIDC, file transfer and recording.
- [ ] T024-18 [US2] Automated browser E2E for the file dialog and recording admin UI.
- [ ] T024-19 [US2] External penetration test of the new surfaces.

## Phase 5: User Story 3 - Installer/deployment hardening (Priority: P2)

- [x] T024-20 [US3] ACL-restricted server `.env` and random 48-byte session secret.
- [x] T024-21 [US3] WinSW XML/service definitions and optional firewall/CA steps.
- [x] T024-22 [US3] Host-agent DPAPI config and token removal from service XML.
- [x] T024-23 [US3] Delete temporary wizard config containing the admin password.
- [x] T024-24 [US3] Record dry-run/bootstrap evidence in `installer/windows/BUILD_EVIDENCE.md`.
- [ ] T024-25 [US3] Clean-VM install/service lifecycle acceptance.
- [ ] T024-26 [US3] Authenticode signing/timestamping and upgrade/rollback.
- [ ] T024-27 [US3] Dedicated low-privilege service accounts.

## Phase 6: User Story 4 - External assurance and HA (Priority: P3) — BLOCKED

- [ ] T024-28 [US4] Independent penetration test.
- [ ] T024-29 [US4] Maintained dependency/CVE scanning in CI.
- [ ] T024-30 [US4] HA/multi-instance broker, shared spool and gateway redundancy.
- [ ] T024-31 [US4] Backup encryption, scheduling and retention automation.
- [ ] T024-32 [US4] Physical authenticator and commercial IdP acceptance.

## Phase 7: Polish

- [x] T024-33 [P] Update `docs/FEATURE_MATRIX.json`/CSV with SEC-009/SEC-011/SEC-013 and Phase 4 evidence where changed.
- [x] T024-34 [P] Record Phase 4 hardening in `docs/SPECKIT_PHASE4_AUDIT.md`.
- [ ] T024-35 [P] Reconcile stale SBOM/installer wording in `docs/KNOWN_LIMITATIONS.md`, `docs/TEST_REPORT.md` and `.project-state/QUALITY_GATES.json`.

## Evidence rule

A checked task needs a test result, a dated evidence document or a dry-run/build log. A point-in-time audit is not continuous CVE monitoring. An unsigned build is not signed-installer acceptance.
