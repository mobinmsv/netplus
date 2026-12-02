# Implementation Plan: Advanced Security

**Branch:** `015-advanced-security` | **Date:** 2026-12-03 | **Spec:** `specs/015-advanced-security/spec.md`

**Input:** Phase 4 security work: WebAuthn/passkeys and opt-in session recording.

## Summary

Preserve the existing lockout/CSRF/audit/session controls and add two evidence-backed security features:

1. WebAuthn/passkey authentication, specified in `002-identity-authentication` and cross-referenced here.
2. Opt-in session recording driven by the effective application policy.

Keep IP/geo/trusted-device/EDR/firewall/signed-update/shadowing items explicitly blocked.

## Technical Context

**Language/Version:** TypeScript/Node.js 22; React/Vite; PostgreSQL 16.  
**Primary Dependencies:** `@simplewebauthn/server`/`browser`, Fastify, `pg`, Zod, Node `fs/promises`.  
**Storage:** WebAuthn tables from `002_webauthn.sql`; recordings under `RECORDING_DIR` with JSONL index; session metadata carries the effective policy.  
**Testing:** Vitest unit/integration; Playwright virtual-authenticator E2E; no physical authenticator.  
**Target Platform:** Browser portal and control plane.  
**Project Type:** Modular monolith.  
**Performance Goals:** Recording at `RECORDING_FPS` (default 2) with bounded disk; passkey ceremonies are interactive.  
**Constraints:** No hidden monitoring; no shadowing; no physical/commercial acceptance; no fake Advanced Security controls.  
**Scale/Scope:** Single control-plane instance; local recording storage.

## Constitution Check

- **Security-first:** identity and recording boundaries are explicit.
- **Deny by default:** recording requires an explicit effective policy; passkey login requires a valid assertion.
- **Real OS enforcement not applicable:** no OS isolation claim in this group.
- **Evidence-based parity:** virtual authenticator and mock IdP evidence are labelled; blocked parity stays blocked.
- **Least privilege and secrets:** recording access requires `sessions.read`; challenges/credentials are not logged.
- **No fake production functionality:** the security center reports real gaps; no simulated IP/geo/EDR controls.
- **Auditability:** recording views and passkey events are audited.

**Result:** PASS for the implemented subset; B-09/B-11 remain open.

## Project Structure

### Documentation (this feature)

```text
specs/015-advanced-security/
├── spec.md
├── plan.md
└── tasks.md
```

Operational detail: `docs/WEBAUTHN.md`, `docs/SESSION_RECORDING.md`, `docs/SECURITY_TEST_REPORT.md`.

### Source Code (repository root)

```text
apps/api/src/
├── auth/webauthn.ts
├── routes/auth-webauthn.ts
├── services/recording.ts
├── routes/admin-sessions.ts
└── services/session-policy.ts

apps/web/src/
├── pages/LoginPage.tsx
├── pages/ProfilePage.tsx
├── pages/admin/AdminSessionsPage.tsx
└── pages/admin/SecurityPage.tsx

tests/
├── unit/webauthn-config.test.ts
├── integration/webauthn.test.ts
├── e2e/webauthn.spec.ts
├── integration/recording.test.ts
└── integration/auth-security.test.ts
```

**Structure Decision:** Reuse the identity and session modules; no new service.

## Approach

1. **WebAuthn:** follow the `002-identity-authentication` plan; keep the same session issuance and audit.
2. **Recording:** read `sessionRecording` from the effective policy snapshot, write throttled frames under a UUID directory, retain a JSONL index, prune by `RECORDING_MAX_MB`, restrict admin endpoints to `sessions.read`, audit views.
3. **Security center:** show real implemented controls and explicit missing/blocked items; never render a fake toggle.
4. **Evidence:** integration test for recorded/disabled policies; virtual-authenticator E2E; document limitations.
5. **Disclosure:** keep physical authenticator, attestation, shadowing, IP/geo, trusted devices, EDR, firewall and signed updates as gaps.

## Verification

```powershell
pnpm exec vitest run tests/unit/webauthn-config.test.ts tests/integration/webauthn.test.ts
pnpm e2e:webauthn
pnpm exec vitest run tests/integration/recording.test.ts
pnpm exec vitest run tests/integration/auth-security.test.ts
```

Expected evidence: WebAuthn 5 unit + 9 integration + 1 E2E; recording 1 integration; existing auth-security suite remains green.

## Complexity Tracking

No constitution violation. Recording is deliberately throttled to an evidence rate; full-motion capture would add significant storage/performance complexity and is not claimed.

## Post-Phase 4 gaps

- Physical authenticator/attestation/MDS trust policy and admin passkey revocation.
- Recording admin UI browser E2E and privacy/consent approval.
- Session shadowing (consent/notification), IP/geo policies, trusted devices, EDR/ransomware, firewall orchestration and signed updates.
