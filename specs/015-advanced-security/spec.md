# Feature Specification: Advanced Security

**Feature Branch:** `015-advanced-security`  
**Status:** PARTIAL; WEBAUTHN AND OPT-IN SESSION RECORDING TESTED; IP/GEO/TRUSTED DEVICE/EDR/FIREWALL/SIGNED UPDATES BLOCKED  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 security work: WebAuthn/passkeys, authorized session recording, plus the existing lockout/audit/secure-session controls and the explicitly blocked Advanced Security parity items.

## Summary

Implemented security controls plus explicitly blocked TSplus Advanced Security parity items. Phase 4 adds:

- WebAuthn/passkey authentication (cross-referenced with `002-identity-authentication`).
- Opt-in, policy-driven session recording at an evidence rate.

IP/geographic policies, trusted devices, EDR/ransomware integrations, firewall orchestration, session shadowing and signed updates remain absent.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Phishing-resistant sign-in with passkeys (Priority: P1)

A user enrolls a passkey and signs in without a password; the server verifies the assertion, binds the challenge to the browser and issues the same session as password login.

**Why this priority:** Passkeys are a tested identity control and a major security improvement over passwords alone.

**Independent Test:** `tests/unit/webauthn-config.test.ts` (5 passed), `tests/integration/webauthn.test.ts` (9 passed), `tests/e2e/webauthn.spec.ts` (1 passed with Chromium CDP virtual authenticator). See `docs/WEBAUTHN.md`.

**Acceptance Scenarios:**

1. **Given** a signed-in user, **When** the registration ceremony completes, **Then** the credential is stored with its COSE public key and counter, and registration is audited.
2. **Given** a registered credential, **When** a valid assertion is presented, **Then** the server verifies origin/RP ID, user verification and counter, and issues a session.
3. **Given** a replayed or cross-browser challenge, **When** verification runs, **Then** it fails closed and is audited.
4. **Given** a disabled/locked account, **When** a valid assertion is presented, **Then** no session is issued.

**Non-claim:** no physical authenticator, attestation/MDS trust policy, conditional UI or admin revocation of another user's passkeys has been tested.

---

### User Story 2 - Authorized session recording (Priority: P2)

An administrator enables `sessionRecording` in an application policy. A session launched under that effective policy records throttled frames that an authorized admin can list and download; a session without the policy records nothing.

**Why this priority:** It provides auditable evidence without hidden monitoring.

**Independent Test:** `tests/integration/recording.test.ts` (1 passed) covers the recorded frame, admin list/download, disabled policy and host-bound frames. See `docs/SESSION_RECORDING.md`.

**Acceptance Scenarios:**

1. **Given** an effective policy with `sessionRecording=true`, **When** frames arrive, **Then** the control plane stores throttled JPEG/WebP evidence frames with a JSONL index.
2. **Given** an admin with `sessions.read`, **When** they list/download recordings, **Then** the request is org-scoped and `session.recording_viewed` is audited.
3. **Given** a session whose effective policy has recording disabled, **When** frames arrive, **Then** nothing is stored.
4. **Given** a non-owning host, **When** it sends frames for another session, **Then** the host-bound frame path rejects them.

**Non-claim:** this is not full-motion recording, not shadowing and not a consent-management system.

---

### User Story 3 - Advanced Security parity (Priority: P3) — BLOCKED

An administrator expects IP/geo policies, trusted devices, EDR/ransomware mitigation, firewall orchestration and signed update verification comparable to TSplus Advanced Security.

**Why this priority:** These are real product requirements but remain unimplemented.

**Independent Test:** None; no implementation exists for the blocked items.

**Acceptance Scenarios:** Not achievable in this environment. The security center must display the gaps rather than fake controls.

### Edge Cases

- A synced passkey reports counter `0`; this is accepted and cannot be clone-detected via the counter.
- Removing a passkey does not revoke existing sessions.
- Recording starts only for sessions launched after the policy is enabled; existing sessions keep their launch policy.
- Recording storage is local to the control-plane host; HA/object storage is not implemented.
- Privacy/consent/retention approval is a deployment responsibility, not enforced by the product.
- Local TOTP is not re-prompted for OIDC SSO logins; the IdP's MFA policy is authoritative for federated users.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST enforce password lockout/rate limiting, CSRF, secure cookie flags and session revocation.
- **FR-002**: System MUST audit security events (login, MFA, passkey, OIDC, denial, revocation, recording access) without secrets.
- **FR-003**: System MUST support WebAuthn registration/authentication with server-side challenge state, browser binding, origin/RP validation, user verification and atomic counter handling.
- **FR-004**: System MUST scope passkey list/remove to the signed-in user and return `404` for another user's credential.
- **FR-005**: System MUST record frames only when the session's effective application policy has `sessionRecording=true`.
- **FR-006**: System MUST store recording frames under a directory named by session UUID, never from user-supplied path strings.
- **FR-007**: System MUST restrict recording list/download to `sessions.read`, enforce org scoping and audit recording views.
- **FR-008**: System MUST bound recording storage with `RECORDING_MAX_MB` and prune oldest session directories.
- **FR-009**: System MUST NOT describe recording as shadowing, full-motion recording or hidden monitoring.
- **FR-010**: System MUST keep IP/geo policies, trusted devices, EDR/ransomware mitigation, firewall orchestration, signed update verification and shadowing visibly unimplemented until real evidence exists.
- **FR-011**: System MUST NOT claim physical-authenticator, commercial-IdP or commercial Advanced Security parity.

### Key Entities

- **webauthn_credentials** / **webauthn_challenges**: see `002-identity-authentication`.
- **sessions**: effective policy snapshot includes `sessionRecording`.
- **recording frame/index**: JPEG/WebP evidence file plus JSONL index under `RECORDING_DIR`.
- **audit events**: `auth.passkey_*`, `session.recording_viewed`, denial/revocation events.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: WebAuthn passes 5 unit + 9 integration + 1 virtual-authenticator E2E; no physical authenticator claim.
- **SC-002**: Recording passes the integration test: recorded frame, admin list/download, disabled policy stores nothing, host binding.
- **SC-003**: Recording list/download is `sessions.read`-only, org-scoped and audited.
- **SC-004**: No recording is written when the effective policy is disabled.
- **SC-005**: IP/geo/trusted-device/EDR/firewall/signed-update/shadowing items remain BLOCKED and are not counted as implemented.

## Assumptions

- WebAuthn RP/origin config is deployment-wide; per-organization RP config is out of scope.
- Recording is opt-in and admin-visible; there is no hidden monitoring.
- The control plane is single-instance with local storage.
- The deployment owns privacy/consent/retention policy.
- Advanced Security parity requires external data/services (GeoIP, EDR, firewall, signing certificate) and is not available in this environment.

## Security and constraints

- **No fraud:** recording is explicit, policy-driven and audited.
- **No secret leakage:** challenges/credentials and recording paths are never user-controlled.
- **No shadowing:** absent; do not present recording as live supervision.
- **No physical/commercial acceptance:** virtual authenticator and mock IdP are test evidence only.
- **Blocked parity stays visible:** IP/geo/trusted devices/EDR/firewall/signed updates are not simulated.

## Acceptance evidence

- `docs/WEBAUTHN.md`
- `docs/SESSION_RECORDING.md`
- `tests/unit/webauthn-config.test.ts` (5 passed)
- `tests/integration/webauthn.test.ts` (9 passed)
- `tests/e2e/webauthn.spec.ts` (1 passed, Chromium CDP virtual authenticator)
- `tests/integration/recording.test.ts` (1 passed)
- `tests/integration/auth-security.test.ts`
- `docs/SECURITY_TEST_REPORT.md`

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible. WebAuthn with a virtual authenticator is not physical-authenticator acceptance; recording is not shadowing; Advanced Security parity is not claimed.
