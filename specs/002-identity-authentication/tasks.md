# Tasks: Identity and Authentication

**Input:** `specs/002-identity-authentication/spec.md` and `plan.md`

**Organization:** Tasks are grouped by user story. `[P]` means different files and no ordering dependency. Checked tasks have evidence in the repository; unchecked tasks are gaps, not implied work.

## Phase 1: Setup (Shared Infrastructure)

- [x] T002-01 Add `@simplewebauthn/server`/`@simplewebauthn/browser` dependencies in `apps/api/package.json` and `apps/web/package.json`.
- [x] T002-02 Add `apps/api/migrations/002_webauthn.sql` for credentials and challenges.
- [x] T002-03 Add `apps/api/migrations/004_oidc.sql` for external identities and OIDC transactions.
- [x] T002-04 Add WebAuthn RP/origin/challenge-TTL config in `apps/api/src/config.ts` and OIDC issuer/client/redirect/policy config in the same module.
- [ ] T002-05 Add an installed Spec Kit workflow artifact (`.specify/feature.json`, research/data-model/contracts) for this group; the current profile is lightweight.

## Phase 2: Foundational (Blocking Prerequisites)

- [x] T002-06 [P] Export/reuse the password-login session issuance path in `apps/api/src/auth/service.ts` and `apps/api/src/routes/auth.ts`.
- [x] T002-07 [P] Preserve HttpOnly/SameSite cookie and CSRF double-submit behavior across all login methods.
- [x] T002-08 [P] Add audit actions for passkey and OIDC success/failure/provisioning/linking/unlinking.
- [x] T002-09 [P] Add redaction for `*.challenge`, `*.credential`, `*.credentialID` and `*.publicKey` in `apps/api/src/app.ts`.
- [x] T002-10 [P] Add startup fail-closed validation for partial OIDC configuration.

**Checkpoint:** Shared session, cookie, CSRF, audit and redaction paths are ready for both new identity mechanisms.

## Phase 3: User Story 1 - Password, TOTP and recovery login (Priority: P1)

**Goal:** Preserve the verified local authentication baseline.

**Independent Test:** `tests/integration/auth-security.test.ts`, `tests/unit/crypto.test.ts`.

- [x] T002-11 [US1] Password login, scrypt hashing, lockout and rate limiting in `apps/api/src/auth/service.ts`.
- [x] T002-12 [US1] TOTP enrollment/login/replay rejection in `apps/api/src/lib/totp.ts` and `apps/api/src/routes/auth.ts`.
- [x] T002-13 [US1] Recovery-code generation/storage path in `apps/api/src/auth/service.ts`.
- [x] T002-14 [US1] Session revocation on suspend/password reset in `apps/api/src/auth/service.ts` and admin routes.
- [x] T002-15 [US1] Integration/security regression tests in `tests/integration/auth-security.test.ts`.
- [ ] T002-16 [US1] Add an automated test for recovery-code login (currently only generation is unit-tested).

**Checkpoint:** Local password/TOTP/recovery path remains the tested baseline.

## Phase 4: User Story 2 - WebAuthn / passkeys (Priority: P1)

**Goal:** Enroll and use passkeys with server-side ceremony state and the same session path as password login.

**Independent Test:** `tests/unit/webauthn-config.test.ts`, `tests/integration/webauthn.test.ts`, `tests/e2e/webauthn.spec.ts`.

- [x] T002-17 [US2] Credential/challenge schema in `apps/api/migrations/002_webauthn.sql`.
- [x] T002-18 [US2] Registration options/verify with browser-binding challenge and CSRF in `apps/api/src/auth/webauthn.ts` and `apps/api/src/routes/auth-webauthn.ts`.
- [x] T002-19 [US2] Login options/verify with origin/RP-ID validation and atomic counter update.
- [x] T002-20 [US2] Self-service list/remove scoped by user ID in `apps/api/src/routes/auth-webauthn.ts`.
- [x] T002-21 [US2] Login-page passkey button and profile manage section in `apps/web/src/pages/LoginPage.tsx`, `apps/web/src/pages/ProfilePage.tsx` and `apps/web/src/lib/webauthn.ts`.
- [x] T002-22 [US2] Real ES256 soft-authenticator integration tests in `tests/integration/webauthn.test.ts` (9 passed).
- [x] T002-23 [US2] Config unit tests in `tests/unit/webauthn-config.test.ts` (5 passed).
- [x] T002-24 [US2] Chromium CDP virtual-authenticator E2E in `tests/e2e/webauthn.spec.ts` (1 passed).
- [x] T002-25 [US2] Document configuration, rollback and residual limits in `docs/WEBAUTHN.md`.
- [ ] T002-26 [US2] Physical hardware/platform-authenticator acceptance (Windows Hello, Touch ID, Android/Chrome passkeys, hardware key).
- [ ] T002-27 [US2] Attestation/MDS trust policy or authenticator allow/deny list.
- [ ] T002-28 [US2] Admin visibility/revocation of another user's passkeys.
- [ ] T002-29 [US2] Conditional UI/autofill and a passkey-required account policy.

**Checkpoint:** Passkeys are tested with a virtual authenticator only; physical acceptance remains open.

## Phase 5: User Story 3 - Generic OIDC SSO (Priority: P2)

**Goal:** Add Authorization Code + PKCE SSO without claiming SAML/LDAP/AD or commercial-IdP acceptance.

**Independent Test:** `tests/unit/oidc-config.test.ts`, `tests/integration/oidc.test.ts` against `tests/helpers/mock-oidc-provider.ts`.

- [x] T002-30 [US3] Discovery/JWKS/PKCE/token exchange in `apps/api/src/auth/oidc.ts`.
- [x] T002-31 [US3] Server-side transaction with hashed state, nonce, encrypted verifier and browser binding in `apps/api/src/auth/oidc.ts` and migration `004_oidc.sql`.
- [x] T002-32 [US3] Strict ID-token validation (issuer, audience, expiry, nonce, authorized party, signature) in `apps/api/src/auth/oidc.ts`.
- [x] T002-33 [US3] `(issuer, subject)` mapping, verified-email linking and optional provisioning.
- [x] T002-34 [US3] Unlink protection and cross-user isolation in `apps/api/src/routes/auth-oidc.ts`.
- [x] T002-35 [US3] Login/profile UI and admin auto-provision/link switches in `apps/web/src/pages/LoginPage.tsx`, `ProfilePage.tsx` and `SettingsPage.tsx`.
- [x] T002-36 [US3] Real loopback mock IdP in `tests/helpers/mock-oidc-provider.ts`.
- [x] T002-37 [US3] Integration tests in `tests/integration/oidc.test.ts` (10 passed) and config tests in `tests/unit/oidc-config.test.ts` (7 passed).
- [x] T002-38 [US3] Document configuration, mapping rules, rollback and residual gaps in `docs/OIDC_SSO.md`.
- [ ] T002-39 [US3] Commercial IdP acceptance (Entra ID, Keycloak, Okta, Auth0, Iranian enterprise IdP).
- [ ] T002-40 [US3] SAML and WS-Federation. (2026-12-06: LDAP/AD simple bind, admin config, group-to-role mapping and JIT provisioning delivered and tested against a fake directory; real AD/Entra, Kerberos/WIA and nested groups remain.)
- [ ] T002-41 [US3] Group/role claim mapping, IdP-initiated login, single logout and refresh tokens.
- [ ] T002-42 [US3] Multi-tenant issuer routing (current server resolves the first organization).

**Checkpoint:** Generic OIDC is tested against a real loopback mock provider and LDAP/AD against an injected fake directory client; no commercial-IdP, real-AD/Entra or SAML claim is made.

## Phase 6: Polish & Cross-Cutting Concerns

- [x] T002-43 [P] Record Phase 4 identity changes in `docs/SPECKIT_PHASE4_AUDIT.md`.
- [x] T002-44 [P] Update `docs/FEATURE_MATRIX.json`, `docs/REQUIREMENTS_TRACEABILITY.csv` and the master inventory with evidence-backed statuses.
- [x] T002-45 [P] Keep `docs/WEBAUTHN.md` and `docs/OIDC_SSO.md` limitation sections current.
- [ ] T002-46 [P] Reconcile `.project-state/BLOCKERS.md` B-08, which still says OIDC is not implemented; that wording is stale relative to `docs/OIDC_SSO.md`.
- [ ] T002-47 [P] Reconcile `docs/BLOCKER_RESOLUTION_MATRIX.md` B-08a test count (it says 7 integration tests; the current test file has 9).

## Evidence rule

A checked task must have a real file/test/document. Do not mark a task checked merely because a UI route exists. Virtual-authenticator and mock-IdP evidence must stay labelled as such.
