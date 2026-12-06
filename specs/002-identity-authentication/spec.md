# Feature Specification: Identity and Authentication

**Feature Branch:** `002-identity-authentication`  
**Status:** LOCAL AUTH TESTED; WEBAUTHN TESTED WITH A VIRTUAL AUTHENTICATOR; GENERIC OIDC IN PROGRESS (MOCK IdP ONLY); LDAP/AD TESTED WITH A FAKE DIRECTORY CLIENT (NO REAL AD ACCEPTANCE); SAML BLOCKED  
**Created:** 2026-12-02  
**Updated:** 2026-12-06  
**Input:** Phase 4 identity work: WebAuthn/passkeys and generic OIDC SSO, additive to the existing password/TOTP/recovery authentication.

## Summary

Local password login, TOTP MFA, recovery codes, cookie sessions, CSRF, lockout and revocation, plus two additive identity paths:

- WebAuthn/passkeys for browser-based, phishing-resistant sign-in.
- Generic OpenID Connect 1.0 Authorization Code + PKCE SSO against a configured provider.

The additive paths reuse the same session-issuance, audit and cookie code as password login. LDAP/Active Directory simple bind (escaped search, explicit group-to-role mapping, optional JIT provisioning, admin config) is implemented and tested against a fake directory client. SAML, Kerberos/WIA, Entra-specific claim mapping, real-AD/commercial-IdP acceptance and physical-authenticator acceptance remain out of scope and visibly blocked.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Password, TOTP and recovery login (Priority: P1)

An administrator creates a local user. The user signs in with a password, enrolls TOTP, receives recovery codes, and can sign in with a TOTP code or a one-time recovery code.

**Why this priority:** This is the existing baseline; every other identity path depends on the same session and audit machinery.

**Independent Test:** `tests/integration/auth-security.test.ts` and `tests/unit/crypto.test.ts` exercise login, wrong password, lockout, TOTP replay and recovery-code generation. The real-host portal login has also been exercised manually.

**Acceptance Scenarios:**

1. **Given** a local user with a correct password, **When** the user submits the login form, **Then** an HttpOnly session and CSRF token are issued and `auth.login_success` is audited.
2. **Given** five consecutive wrong passwords, **When** the account reaches the lockout threshold, **Then** further attempts are refused and the event is audited.
3. **Given** an enrolled TOTP secret, **When** the same TOTP code is replayed, **Then** the second attempt is rejected.

---

### User Story 2 - Passkey enrolment and sign-in (Priority: P1)

A signed-in user opens their profile, adds a passkey, signs out, and signs in with the passkey without typing a password.

**Why this priority:** Passkeys are the phishing-resistant second path and were implemented and tested in Phase 4.

**Independent Test:** `tests/unit/webauthn-config.test.ts` (5 tests), `tests/integration/webauthn.test.ts` (9 tests, real ES256 soft authenticator) and `tests/e2e/webauthn.spec.ts` (Chromium CDP virtual authenticator, 1 test) cover enrollment, login, challenge replay, counter regression, CSRF, origin/RP binding and disabled accounts. No physical authenticator has been tested.

**Acceptance Scenarios:**

1. **Given** a signed-in user and a WebAuthn-capable browser, **When** the user completes the registration ceremony, **Then** only the credential ID, COSE public key, counter and safe metadata are stored, and `auth.passkey_registered` is audited.
2. **Given** a registered passkey, **When** the user signs in with a valid assertion, **Then** the same HttpOnly/CSRF session path as password login is used and `auth.login_success` records `method=passkey`.
3. **Given** a challenge that was already consumed or belongs to another browser binding, **When** the assertion is submitted, **Then** the request fails closed and is audited.
4. **Given** a suspended or locked account, **When** a valid assertion is presented, **Then** no session is issued.

---

### User Story 3 - Generic OIDC SSO (Priority: P2)

A user clicks the SSO button on the login page, authenticates at a configured OpenID Provider, and returns to the portal with a local session.

**Why this priority:** Generic OIDC is implemented and tested against a real loopback mock provider; it is not yet accepted against a commercial IdP.

**Independent Test:** `tests/unit/oidc-config.test.ts` (7 tests) and `tests/integration/oidc.test.ts` (10 tests) exercise discovery, PKCE, state/nonce binding, provisioning, linking, unlink safety, issuer/audience/expiry/signature rejection and token-leak checks against `tests/helpers/mock-oidc-provider.ts`.

**Acceptance Scenarios:**

1. **Given** a configured issuer/client/redirect URI, **When** the user starts SSO, **Then** the server creates a single-use transaction with hashed state, nonce, encrypted PKCE verifier and an HttpOnly browser binding.
2. **Given** a valid callback, **When** the ID token passes issuer, audience, expiry, nonce and signature checks, **Then** the server maps `(issuer, subject)` to a local user and issues the normal session.
3. **Given** an unverified email or an existing local account without explicit linking enabled, **When** the provider returns a new subject, **Then** login fails closed with a stable error code.
4. **Given** a replayed, expired or cross-browser callback, **When** the transaction is claimed, **Then** it cannot be consumed twice and no session is issued.

### Edge Cases

- A WebAuthn challenge is consumed concurrently by two requests; the atomic update must let exactly one succeed.
- A synced passkey reports counter `0`; this is accepted and cannot be clone-detected via the counter.
- A WebAuthn credential is removed while other sessions remain active; existing sessions are not revoked by removal.
- OIDC is partially configured; startup must fail closed rather than enabling half of SSO.
- The OIDC callback arrives in a different browser than the one that started the transaction; the binding cookie check must reject it.
- The IdP returns `email_verified` as the string `"true"`; this is accepted only after an exact-value check.
- A user tries to unlink the last sign-in method; the unlink must be refused with `OIDC_LAST_AUTH_METHOD`.
- A suspended user completes an OIDC login; the local account state must still block session issuance.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST authenticate local users with a memory-hard password KDF and MUST NOT store plaintext passwords.
- **FR-002**: System MUST support TOTP enrollment, verification, replay rejection and encrypted secret storage.
- **FR-003**: System MUST issue HttpOnly, SameSite=Lax cookie sessions with a CSRF double-submit token for cookie-authenticated mutations.
- **FR-004**: System MUST lock an account after the configured failure threshold and MUST rate-limit login attempts.
- **FR-005**: System MUST revoke active sessions on suspension, password reset and administrator action.
- **FR-006**: System MUST audit login success/failure, MFA events, passkey events, OIDC provisioning/linking/unlinking and revocation events without logging secrets.
- **FR-007**: System MUST support one-time recovery codes for MFA.
- **FR-008**: System MUST support WebAuthn registration and authentication with server-side challenge state, browser-binding cookie, origin/RP-ID validation, user-verification requirement and atomic counter handling.
- **FR-009**: System MUST expose passkey list/remove endpoints scoped to the signed-in user; another user's credential MUST return `404`.
- **FR-010**: System MUST support generic OpenID Connect Authorization Code + PKCE with discovery, JWKS signature validation, issuer/audience/expiry/nonce checks and a configured redirect URI.
- **FR-011**: System MUST store OIDC transactions server-side with hashed state, nonce, encrypted PKCE verifier, browser binding, expiry and atomic single-use claim.
- **FR-012**: System MUST link external identities by `(issuer, subject)`, MUST NOT trust an email unless it is explicitly verified, and MUST fail closed when provisioning/linking is disabled.
- **FR-013**: System MUST NOT store authorization codes, access tokens, refresh tokens, ID tokens or client secrets in the database, API responses or audit details.
- **FR-014**: System MUST fail startup when OIDC configuration is partial.
- **FR-015**: SAML, WS-Federation, SCIM, IdP-initiated login, single logout and group/role claim mapping MUST remain visibly unimplemented until real acceptance evidence exists. LDAP/AD simple bind, admin configuration, group-to-role mapping and JIT provisioning ARE delivered and tested against a fake directory (FR-016).
- **FR-016**: Directory login MUST escape the login value with RFC 4515, require exactly one search result, bind separately with the user password, fail closed on local suspension/lockout/TOTP, and never return or audit the bind password, DN, group values or LDAP error text.

### Key Entities

- **auth_sessions**: local browser session, hashed token, CSRF binding, revocation state.
- **webauthn_credentials**: one row per credential; credential ID, user, COSE public key, counter, transports, AAGUID, device type, backup flag, label and timestamps.
- **webauthn_challenges**: one row per ceremony; purpose, challenge, browser binding hash, expiry and consumed time.
- **oidc_transactions**: one row per login attempt; hashed state, nonce, encrypted PKCE verifier, binding hash, exact redirect URI, return path, expiry and consumed time.
- **external_identities**: `(issuer, subject)` link to a local user, verified email snapshot, link time and last login time.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The existing password/TOTP/recovery suite passes (`tests/integration/auth-security.test.ts`, `tests/unit/crypto.test.ts`).
- **SC-002**: WebAuthn passes 5 unit + 9 integration tests with a real ES256 soft authenticator, plus 1 Chromium CDP virtual-authenticator E2E. **No physical authenticator claim is made.**
- **SC-003**: Generic OIDC passes 7 unit + 10 integration tests against a real loopback mock IdP. **No commercial-IdP claim is made.**
- **SC-004**: No challenge, credential, public key, authorization code, access token, ID token or client secret appears in audit rows or API responses.
- **SC-005**: SAML, real-AD/Entra acceptance, Kerberos/WIA, nested/primary AD groups, physical authenticators, attestation trust policy, conditional UI, admin passkey revocation and commercial IdP acceptance remain listed as gaps rather than being counted as complete. LDAP/AD is tested with a fake directory only.

## Assumptions

- The deployment has a stable `PUBLIC_ORIGIN`; WebAuthn RP ID and OIDC redirect URI are configured per deployment.
- Production uses HTTPS; loopback HTTP is allowed only for development.
- The OIDC mock provider in `tests/helpers/mock-oidc-provider.ts` is a test double only and is never used in a production path.
- Passkeys are additive; users without passkeys continue to use password + TOTP/recovery.
- SSO users authenticate at the IdP; local TOTP is not re-prompted for federated logins.
- Multi-tenant issuer routing is out of scope; the server resolves the first organization.

## Security and constraints

- **Security-first:** every trust boundary (browser, IdP, control plane, database) has explicit inputs and failure modes.
- **Least privilege:** WebAuthn challenges and OIDC transactions are single-use and bound to the initiating browser.
- **No secret logging:** challenges, credentials, public keys, signatures, authorization codes, tokens and client secrets are excluded from logs and audit details.
- **No custom cryptography:** WebAuthn uses `@simplewebauthn/server` and OIDC uses `openid-client`; AES-256-GCM and HMAC use the project's existing primitives.
- **Fail closed:** partial OIDC config aborts startup; missing/invalid transaction, challenge or binding produces a stable error, never a session.
- **Honest scope:** physical authenticators, attestation/MDS trust, conditional UI, admin passkey revocation, SAML, real-AD/Entra or Kerberos acceptance, OIDC group-claim mapping, IdP-initiated/SLO and commercial-IdP acceptance are not claimed.

## Acceptance evidence

- `tests/unit/crypto.test.ts`
- `tests/integration/auth-security.test.ts`
- `tests/unit/webauthn-config.test.ts` (5 passed)
- `tests/integration/webauthn.test.ts` (9 passed)
- `tests/e2e/webauthn.spec.ts` (1 passed, Chromium CDP virtual authenticator)
- `tests/unit/oidc-config.test.ts` (7 passed)
- `tests/integration/oidc.test.ts` (10 passed)
- `docs/WEBAUTHN.md`
- `docs/OIDC_SSO.md`

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible. WebAuthn with a virtual authenticator is **not** physical-authenticator acceptance, and OIDC against a mock IdP is **not** commercial-IdP acceptance.
