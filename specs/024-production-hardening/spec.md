# Feature Specification: Production Hardening

**Feature Branch:** `024-production-hardening`  
**Status:** PARTIAL; PHASE 4 SECURITY/INSTALLER SURFACES HARDENED; SIGNED INSTALLERS, PENTEST, HA AND MAINTAINED CVE PROGRAMME BLOCKED  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Secure deployment, HTTPS, secrets, backups, monitoring and incident readiness, plus Phase 4 hardening of WebAuthn, OIDC, file transfer, recording and installers.

## Summary

Production hardening covers secure defaults (CSP/Helmet, cookie flags, CSRF, rate limits), secret handling, audit/health/metrics, backup/restore, installer configuration hygiene and the security review process. Phase 4 adds hardening around the new identity/file/recording surfaces and the unsigned installers. The product remains pre-release: signed installers, clean-VM acceptance, independent penetration testing, HA and a maintained CVE programme are missing.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Secure defaults and session protection (Priority: P1)

An operator deploys the API behind TLS and verifies secure cookies, CSRF, rate limits, lockout, CSP and audit.

**Why this priority:** These controls protect every deployment and are already tested.

**Independent Test:** `tests/integration/auth-security.test.ts`, `tests/integration/acceptance.test.ts`, `docs/SECURITY_TEST_REPORT.md`.

**Acceptance Scenarios:**

1. **Given** production config without HTTPS/secure cookies, **When** the app starts, **Then** it refuses the insecure combination.
2. **Given** a cookie-authenticated mutation without CSRF, **When** it is submitted, **Then** it is rejected.
3. **Given** repeated login failures, **When** the threshold is reached, **Then** lockout/rate limiting applies and the event is audited.

---

### User Story 2 - Phase 4 surface hardening (Priority: P1)

The new WebAuthn, OIDC, file-transfer and recording paths use the same CSRF, rate-limit, audit, redaction, ownership and fail-closed rules as the existing core.

**Why this priority:** New authentication/file surfaces are high-risk and must not bypass established controls.

**Independent Test:** `tests/unit/webauthn-config.test.ts`, `tests/integration/webauthn.test.ts`, `tests/unit/oidc-config.test.ts`, `tests/integration/oidc.test.ts`, `tests/integration/file-transfer.test.ts`, `tests/integration/recording.test.ts`.

**Acceptance Scenarios:**

1. **Given** a passkey/OIDC/file/recording request, **When** it mutates state, **Then** CSRF/ownership/policy checks apply where a session exists.
2. **Given** a secret/token/challenge/file content, **When** logs/audit are written, **Then** the secret content is not present.
3. **Given** a policy-disabled or cross-user request, **When** the API evaluates it, **Then** it fails closed with a stable error/404.

---

### User Story 3 - Installer and deployment hardening (Priority: P2)

The unsigned installers write ACL-restricted config, a random session secret and WinSW service definitions, and never put the enrollment token in MSI properties/logs.

**Why this priority:** The install path is the operator's entry point, but it is build-only and unsigned.

**Independent Test:** `installer/windows/BUILD_EVIDENCE.md`, `installer/windows/README.md`, `tests`/dry-run output.

**Acceptance Scenarios:**

1. **Given** the server installer, **When** post-install runs, **Then** `.env` is ACL-restricted and the session secret is random.
2. **Given** the host-agent MSI, **When** enrollment is configured, **Then** the one-time token is removed from service XML and the config is DPAPI-protected.
3. **Given** HTTP mode, **When** the installer configures it, **Then** the insecure status is explicit.

---

### User Story 4 - External assurance and HA (Priority: P3) — BLOCKED

An operator expects signed installers, a clean-VM acceptance report, an independent penetration test, HA and a maintained CVE programme.

**Why this priority:** These are production requirements but not available in this environment.

**Independent Test:** None; no signed installer, pentest or HA deployment exists.

**Acceptance Scenarios:** Not achievable in this phase. Keep the gaps visible.

### Edge Cases

- The development workstation must not be used to install production services without authorization.
- A backup/restore test into a throwaway DB does not prove encrypted/retained/scheduled backups.
- `pnpm audit --prod` is a point-in-time result, not continuous CVE monitoring.
- The SBOM/license inventory exists but is not an independent security review.
- The OIDC/mock-IdP and virtual-authenticator tests are not commercial/physical acceptance.
- Installer LocalSystem services and unsigned artifacts are known gaps.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Production MUST require HTTPS/WSS (via reverse proxy or bundled Caddy) and secure cookies.
- **FR-002**: Cookie mutations MUST require CSRF; bearer/agent authentication MUST remain separate.
- **FR-003**: Passwords MUST use a memory-hard KDF; TOTP/WebAuthn/OIDC secrets and tokens MUST not be logged or returned.
- **FR-004**: The app MUST set Helmet/CSP and safe cookie flags in production.
- **FR-005**: Sensitive actions and denials MUST be audited with actor/IP/agent/object/result.
- **FR-006**: Health/metrics MUST reflect real DB/hub state; no fake statistics.
- **FR-007**: Backup/restore scripts MUST be documented and tested against a disposable database; encryption/scheduling/retention MUST be disclosed as gaps.
- **FR-008**: WebAuthn/OIDC/file-transfer/recording MUST reuse CSRF, rate-limit, audit, ownership and redaction controls.
- **FR-009**: File transfer MUST stream with a hard cap; one-time tokens MUST not appear in audit/logs; spool files MUST be short-lived.
- **FR-010**: Recording MUST be opt-in, access-controlled and audited; it MUST NOT be described as shadowing.
- **FR-011**: Installers MUST write ACL-restricted secrets, use a random session secret, avoid enrollment tokens in MSI properties/logs and disclose unsigned/insecure HTTP modes.
- **FR-012**: Signed installers, clean-VM acceptance, independent pentest, HA and a maintained CVE programme MUST remain visibly unimplemented until evidence exists.

### Key Entities

- **deployment config**: TLS mode, public origin, cookie flags, session secret, DB URL.
- **audit event**: actor, IP, agent, object, result, detail (redacted).
- **backup artifact**: pg_dump/restore verification, throwaway DB counts.
- **installer manifest**: signed/build-only status, artifacts, hashes, tested/not-tested.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Existing security tests pass (`auth-security`, acceptance, RBAC escalation, CSRF/cookie).
- **SC-002**: Phase 4 identity/file/recording tests pass and exercise negative/security branches.
- **SC-003**: No secret/token/challenge/file content is found in audit/log outputs reviewed by tests.
- **SC-004**: Installer dry-run writes ACL-restricted config and a random session secret; MSI enrollment removes the token from service XML.
- **SC-005**: Signed installers, clean-VM install, pentest, HA and continuous CVE monitoring remain listed as gaps; no completion claim.

## Assumptions

- TLS termination is external or Caddy-bundled; the API itself is not a certificate manager.
- A reverse proxy is configured by the operator for production.
- Single control-plane instance in the current deployment.
- Independent security review and HA require external resources.
- Installer testing is build-only until a clean VM is available.

## Security and constraints

- **Secure defaults:** loopback binding unless explicitly configured; no default admin password.
- **Least privilege:** UI has no OS privileges; control plane does not execute arbitrary commands; agent accepts only signed/authorized app definitions.
- **Honest assurance:** SBOM/audit results are point-in-time; no independent pentest claim.
- **Installer honesty:** unsigned, LocalSystem default and insecure HTTP mode are disclosed.
- **No fake data:** no fake statistics/placeholder routes.

## Acceptance evidence

- `docs/SECURITY_HARDENING_GUIDE.md`
- `docs/SECURITY_TEST_REPORT.md`
- `docs/SECURITY_FINDINGS.md`
- `docs/SBOM.json`
- `docs/THIRD_PARTY_LICENSES.md`
- `docs/TEST_REPORT.md`
- `tests/integration/auth-security.test.ts`
- `tests/integration/acceptance.test.ts`
- `tests/integration/webauthn.test.ts`
- `tests/integration/oidc.test.ts`
- `tests/integration/file-transfer.test.ts`
- `tests/integration/recording.test.ts`
- `installer/windows/BUILD_EVIDENCE.md`

## Acceptance rule

This feature may only be marked `COMPLETE` when signed installers, clean-VM acceptance, an independent penetration test, HA/backup automation and a maintained CVE programme exist with real evidence. The current status is `PARTIAL`; blocked items remain visible.
