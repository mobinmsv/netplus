# Implementation Plan: Production Hardening

**Branch:** `024-production-hardening` | **Date:** 2026-12-03 | **Spec:** `specs/024-production-hardening/spec.md`

**Input:** Phase 4 hardening of WebAuthn, OIDC, file transfer, recording and the unsigned installers.

## Summary

Keep the tested secure-defaults baseline and extend it to the Phase 4 surfaces:

1. Reuse CSRF, rate-limit, audit, ownership and redaction for passkeys/OIDC/file transfer/recording.
2. Harden upload spooling, one-time tokens, recording access and installer secret handling.
3. Record install-time ACLs/random secrets/DPAPI/token removal.
4. Keep signed installers, clean-VM acceptance, independent pentest, HA and continuous CVE monitoring blocked.

## Technical Context

**Language/Version:** TypeScript/Node.js 22; React/Vite; PostgreSQL 16; Caddy/WinSW in the installer.  
**Primary Dependencies:** Fastify/Helmet, `pg`, Node `crypto`, installer tools from `021-installers`.  
**Storage:** PostgreSQL, local spool/recordings, ACL-restricted `.env`, DPAPI agent config.  
**Testing:** Vitest unit/integration; Playwright E2E; dry-run/bootstrap installer checks.  
**Target Platform:** Windows host/control plane; browser portal.  
**Project Type:** Modular monolith + Windows agent + installers.  
**Performance Goals:** Streaming upload cap; throttled recording; no unbounded memory.  
**Constraints:** No independent pentest/HA/signing certificate; point-in-time SBOM/audit only.  
**Scale/Scope:** Single control-plane instance; no farm/HA acceptance.

## Constitution Check

- **Security-first:** every trust boundary is explicit.
- **Deny by default:** no CSRF/ownership/policy = no mutation.
- **Least privilege:** UI no OS privileges; installer LocalSystem is a documented gap.
- **Secrets:** scrypt, AES-GCM, DPAPI, HMAC one-time tokens, no secret logging.
- **Honest reporting:** SBOM/audit/pentest/HA gaps stay visible.
- **Reproducible installation:** build/dry-run evidence exists; clean-VM/signing is blocked.
- **No fake functionality:** no fake metrics/statistics.

**Result:** PASS for the partial hardening; external assurance/HA remains blocked.

## Project Structure

### Documentation (this feature)

```text
specs/024-production-hardening/
├── spec.md
├── plan.md
└── tasks.md
```

Operational detail: `docs/SECURITY_HARDENING_GUIDE.md`, `docs/SECURITY_TEST_REPORT.md`, `docs/SECURITY_FINDINGS.md`, `docs/TEST_REPORT.md`, `installer/windows/BUILD_EVIDENCE.md`.

### Source Code (repository root)

```text
apps/api/src/
├── app.ts                 # Helmet/CSP, parsers, route registration
├── auth/service.ts        # KDF/session/lockout
├── auth/webauthn.ts
├── auth/oidc.ts
├── routes/file-transfers.ts
├── services/file-transfer.ts
├── services/file-transfer-tokens.ts
└── services/recording.ts

installer/windows/
├── scripts/install-server.ps1
├── scripts/configure-host-agent.ps1
└── BUILD_EVIDENCE.md

tests/
├── integration/auth-security.test.ts
├── integration/acceptance.test.ts
├── integration/webauthn.test.ts
├── integration/oidc.test.ts
├── integration/file-transfer.test.ts
└── integration/recording.test.ts
```

**Structure Decision:** Harden in place; no new security service.

## Approach

1. **Baseline:** verify Helmet/CSP, cookie flags, CSRF, rate limits, lockout, audit and no default admin.
2. **New surfaces:** reuse the same middleware/helpers; add explicit negative/security tests.
3. **Secrets:** redact challenges/credentials/public keys/tokens; keep file content out of audit; keep spool short-lived.
4. **Installer:** ACL `.env`, random session secret, delete wizard config, DPAPI agent config, remove token from service XML.
5. **Assurance:** keep SBOM/license inventory and point-in-time `pnpm audit --prod`; do not call it continuous CVE monitoring.
6. **Disclose:** signed installers, clean-VM, pentest, HA and backup automation remain gaps.

## Verification

```powershell
pnpm exec vitest run tests/integration/auth-security.test.ts tests/integration/acceptance.test.ts
pnpm exec vitest run tests/integration/webauthn.test.ts tests/integration/oidc.test.ts
pnpm exec vitest run tests/integration/file-transfer.test.ts tests/integration/recording.test.ts
pnpm audit --prod
```

Installer evidence: `installer/windows/BUILD_EVIDENCE.md`. The audit result is point-in-time; no claim of a maintained CVE programme.

## Complexity Tracking

No constitution violation. The one-time file token and installer ACL steps add complexity but are required to avoid secret/file leakage.

## Post-Phase 4 gaps

- Signed installers/timestamping and clean-VM acceptance.
- Independent penetration test and continuous dependency/CVE monitoring.
- HA/multi-instance broker, shared spool and backup encryption/scheduling/retention.
- Dedicated low-privilege service accounts and production incident runbooks.
- Physical authenticator and commercial IdP acceptance.
