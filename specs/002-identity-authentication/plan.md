# Implementation Plan: Identity and Authentication

**Branch:** `002-identity-authentication` | **Date:** 2026-12-03 | **Spec:** `specs/002-identity-authentication/spec.md`

**Input:** Phase 4 identity work: WebAuthn/passkeys and generic OIDC SSO, additive to the verified local password/TOTP/recovery path.

## Summary

Keep one session-issuance path (`issueSessionForUser`) and one audit vocabulary, then add two authentication mechanisms around it:

1. WebAuthn registration and assertion verification with server-side challenge state.
2. Generic OIDC Authorization Code + PKCE with a server-side single-use transaction.

Both paths are fail-closed, rate-limited where anonymous, CSRF-protected where a session exists, and tested without a commercial IdP or physical authenticator.

## Technical Context

**Language/Version:** TypeScript on Node.js 22; React 18/Vite frontend; PostgreSQL 16.  
**Primary Dependencies:** Fastify, `@simplewebauthn/server` 14.1.0, `@simplewebauthn/browser` 14.0.0, `openid-client` 6.9.1, `pg`, Zod.  
**Storage:** PostgreSQL migrations `002_webauthn.sql` and `004_oidc.sql`; no token storage.  
**Testing:** Vitest unit/integration with real PostgreSQL; Playwright with Chromium CDP virtual authenticator; opt-in real-host portal checks.  
**Target Platform:** Browser-first portal; HTTPS in production, loopback HTTP for development.  
**Project Type:** Modular monolith control plane plus React SPA.  
**Performance Goals:** Login and passkey ceremonies are interactive; challenge/transaction lookups are indexed; no unbounded in-memory ceremony state.  
**Constraints:** No secret logging; no custom cryptography; single-use state; configured origin/RP/redirect; no commercial IdP or physical authenticator claim.  
**Scale/Scope:** Single organization in the current deployment; per-organization RP/OIDC routing is out of scope.

## Constitution Check

*GATE: Must pass before implementation; re-check after design.*

- **Security-first:** browser, IdP and control-plane boundaries are explicit; every input is validated.
- **Deny by default:** no session is issued without a valid password/TOTP, passkey assertion or OIDC transaction.
- **Real OS enforcement not applicable:** this is an identity feature; no Windows isolation claim is made here.
- **Evidence-based parity:** virtual-authenticator and mock-IdP evidence are labelled as such; no physical/commercial acceptance is fabricated.
- **Least-privilege identity and secrets:** challenges, credentials, tokens and client secrets never enter logs or audit rows.
- **No fake production functionality:** the mock IdP is test-only; the SSO button renders only when OIDC is configured.
- **Documentation completeness:** `docs/WEBAUTHN.md` and `docs/OIDC_SSO.md` record configuration, rollback and residual gaps.

**Result:** PASS. No constitution violation requires complexity tracking.

## Project Structure

### Documentation (this feature)

```text
specs/002-identity-authentication/
├── spec.md
├── plan.md
└── tasks.md
```

The project uses a lightweight Spec Kit profile; `research.md`, `data-model.md`, `contracts/` and `quickstart.md` are not present for this group. The detailed operational design is in `docs/WEBAUTHN.md` and `docs/OIDC_SSO.md`.

### Source Code (repository root)

```text
apps/api/
├── migrations/002_webauthn.sql
├── migrations/004_oidc.sql
└── src/
    ├── auth/service.ts          # shared session issuance, password/TOTP
    ├── auth/webauthn.ts         # RP config, challenge state, verification
    ├── auth/oidc.ts             # discovery, PKCE, transaction, identity mapping
    ├── routes/auth.ts           # cookie/CSRF helper exports
    ├── routes/auth-webauthn.ts
    └── routes/auth-oidc.ts

apps/web/src/
├── lib/auth.tsx
├── lib/webauthn.ts
├── pages/LoginPage.tsx
└── pages/ProfilePage.tsx

tests/
├── helpers/soft-authenticator.ts
├── helpers/mock-oidc-provider.ts
├── unit/webauthn-config.test.ts
├── unit/oidc-config.test.ts
├── integration/webauthn.test.ts
├── integration/oidc.test.ts
└── e2e/webauthn.spec.ts
```

**Structure Decision:** Extend the existing modular monolith; no new service or package is introduced.

## Approach

1. **Shared session path:** export/reuse the password-login session issuance so WebAuthn and OIDC cannot drift on cookies, CSRF, `mustChangePassword` or audit.
2. **WebAuthn:** add credential/challenge schema, RP/origin config, registration and login ceremonies, atomic challenge consumption and counter update, self-service list/remove, login/profile UI.
3. **OIDC:** add external-identity/transaction schema, discovery, PKCE, encrypted verifier, browser binding, strict claim validation, provisioning/linking rules, admin settings and login/profile UI.
4. **Fail-closed behavior:** partial OIDC configuration aborts startup; missing/expired/replayed ceremony state is rejected with a stable code.
5. **Evidence:** real ES256 test authenticator, Chromium CDP virtual authenticator, real loopback mock IdP, and negative security tests.
6. **Disclosure:** keep physical-authenticator, attestation/MDS, conditional UI, admin revocation, SAML, real-AD/Entra and commercial-IdP gaps visible.

## Verification

```powershell
pnpm --filter @netplus/api typecheck
pnpm --filter @netplus/web typecheck
pnpm exec vitest run tests/unit/webauthn-config.test.ts tests/integration/webauthn.test.ts
pnpm exec vitest run tests/unit/oidc-config.test.ts tests/integration/oidc.test.ts
pnpm e2e:webauthn
```

Expected evidence: WebAuthn 5 unit + 9 integration + 1 E2E; OIDC 7 unit + 10 integration. The full suite baseline is recorded in `docs/TEST_REPORT.md`; this plan does not claim a newer full-suite run than the recorded evidence.

## Complexity Tracking

No constitution violations. The mock OIDC provider and soft authenticator are isolated test doubles, not production paths.

## Post-Phase 4 gaps

- Physical hardware/platform authenticator acceptance (Windows Hello, Touch ID, hardware keys).
- Attestation/MDS trust policy and authenticator allow/deny lists.
- Conditional UI/autofill and an admin screen to revoke another user's passkeys.
- Commercial IdP acceptance (Entra ID, Keycloak, Okta, Auth0, Iranian enterprise IdP).
- SAML, real Active Directory/Entra acceptance, Kerberos/WIA, nested AD groups, OIDC group/role claim mapping, IdP-initiated login and single logout.
