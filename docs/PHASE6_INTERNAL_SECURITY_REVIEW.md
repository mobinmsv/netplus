# Phase 6 internal security review — 2026-12-09

**Scope:** NetPlus 0.1.0 pre-release on the authorized Windows 11 lab host.
This is an **internal** review, not an independent penetration test. It does not
cover a real AD/Entra tenant, licensed multi-user RDS, WAN/TURN, signed drivers
or production hosting.

## Verdict

**Gate C: NOT PASSED.** Internal controls are substantially tested, but the
release is blocked by:

1. **F-001 (Critical, OPEN/BLOCKED):** published applications share the
   interactive user's OS session; app-only capture is not an isolation boundary.
2. **F6-01/V-02 (High, OPEN/RELEASE-BLOCKING):** `reauth_at` is set at login,
   not only by an explicit step-up. A fresh single-factor or stolen fresh
   session can still mint durable passkeys/recovery codes/TOTP; passkey sessions
   are then labelled `multi_factor`. The trusted-device registration itself
   requires multi-factor assurance, but the credential-minting surface is not a
   true step-up.
3. **Real AD/Entra, group/SCIM lifecycle and offboarding are not accepted on a
   real tenant.**
4. **No independent penetration test.**
5. **No licensed multi-user RDS / session load-and-soak evidence.**

Do not ship Stable/GA on this review.

## Executed checks

| Check | Result | Evidence |
|---|---|---|
| Production dependency audit | **0 high, 0 critical, 1 moderate** across 261 entries | `pnpm audit --prod --json`; `scripts/release/audit-prod.mjs` PASS |
| OSV scan of production SBOM | **0 high, 0 critical, 1 moderate** across 193 components | `scripts/release/osv-scan.mjs --fail-on-unknown` PASS |
| SBOM freshness | **PASS** (193 components; lock `85fd480b32fe8ef6…`) | `scripts/release/generate-sbom.mjs --check` |
| Defender posture | **Protected/degraded readback:** real-time, behavior, tamper, NIS on; signatures 6 days old; CFA/NP/ASR not asserted | `scripts/security/audit-security-posture.ps1` JSON |
| Firewall posture | All profiles enabled; **logging off**; demo inbound rules `Any` on 8080/8082; no enforcement claimed | same JSON |
| Identity suites | **98 passed / 8 files** (OIDC mock 10, LDAP 48 unit/fake, trusted devices 24, posture 3, plus integration) | targeted Vitest run |
| Shadowing consent suites | **12 passed** | `tests/integration/session-shadowing.test.ts` |
| Audio/TURN/media suites | **26 passed** (audio 16, TURN 7, session media 3) | targeted Vitest run |
| Full suite | **801 passed + 3 skipped / 99 files, 0 failed** (491.03 s) | `pnpm test` |

The moderate advisory is **GHSA-6jcc-5g8w-32mx / CVE-2026-63402** in
`i18next@25.10.10`, reached through `@cubone/react-file-manager@1.37.0`. The
impact requires attacker-controlled content passed to `addResourceBundle` with
`deep: true` and `overwrite: true`; NetPlus does not use that call path. It is a
dependency-upgrade item, not accepted as a high/critical waiver. Upgrade to
i18next >= 26.3.4 or replace the file-manager dependency before GA.

**Post-review (2026-12-09):** the repository now overrides `i18next` to
26.3.4; `pnpm audit --prod` and the OSV scan report 0 advisories across 260
production entries / 192 SBOM components. This addendum does not change the
Gate C verdict.

## Test coverage map

| Area | Representative tests | Result |
|---|---|---|
| Authentication | `tests/integration/auth-security.test.ts`, `webauthn.test.ts`, `trusted-devices.test.ts`, `oidc.test.ts`, `directory-auth.test.ts` | PASS in full/targeted runs |
| Authorization / RBAC | `tests/unit/access.test.ts`, `tests/integration/acceptance.test.ts`, `rbac-escalation.test.ts`, `branding-roles.test.ts` | PASS |
| Session isolation / ownership | `tests/integration/session-shadowing.test.ts`, `session-media.test.ts`, `multi-monitor.test.ts`, `host-binding.test.ts`, `ws-validation.test.ts` | PASS |
| API security | `tests/integration/auth-security.test.ts` (CSRF/lockout/suspension), `ip-denials.test.ts`, `network-access.test.ts`, `security-posture.test.ts` | PASS |
| WebSocket protocol | `ws-validation.test.ts`, `session-messaging.test.ts`, `session-shadowing.test.ts`, `transport-contract.test.ts` | PASS |
| File transfer / path confinement | `file-transfer.test.ts`, `shared-folders.test.ts`, `agent-file-transfer.test.ts`, file-token/validation units | PASS |
| Input validation | `agent-control-validation.test.ts`, `ws-validation.test.ts`, shared Zod schemas | PASS |
| Secrets / crypto | `crypto.test.ts`, `agent-config-secrets.test.ts`, `trusted-devices.test.ts`, `oidc.test.ts`, `webrtc-ice.test.ts` | PASS |
| Threat model | `docs/THREAT_MODEL.md`, `docs/INDEPENDENT_SECURITY_AUDIT.md`, `docs/SECURITY_FINDINGS.md` | Documented; residual risks open |

## Findings requiring action

| ID | Severity | Status | Release effect |
|---|---|---|---|
| F-001 | Critical | OPEN / BLOCKED | No isolation/multi-user claim; release blocker for parity |
| F6-01 / V-02 | High | OPEN / RELEASE-BLOCKING | Fix step-up before a security-sensitive GA |
| F-003 | High | BLOCKED (TLS external) | Production deployment must terminate TLS; no plain-HTTP claim |
| F-004 | High | PARTIAL | App-only capture is not a boundary; disclose |
| F-008 | Medium | MITIGATED (CI) / pentest BLOCKED | Independent pentest outstanding |
| F-019 | Medium | OPEN | Admin reset/suspend revocation is not fully atomic |
| i18next moderate | Moderate | OPEN | Upgrade/replace before GA; not currently exploitable in NetPlus's call path |

## Explicitly outstanding

- Independent penetration test (authentication, authorization, session
  isolation, WebSocket, file transfer, API, secrets).
- Real AD domain and Entra tenant acceptance, nested/primary groups, SCIM,
  offboarding and IdP-initiated logout.
- Licensed multi-user RDS/load-and-soak, WAN/TURN, physical accessibility and
  multi-display.
- Signed installers/drivers and a clean-VM update/rollback matrix.

## Reproduction

```powershell
node scripts/release/audit-prod.mjs
node scripts/release/osv-scan.mjs --fail-on-unknown
node scripts/release/generate-sbom.mjs --check
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/security/audit-security-posture.ps1 -OutFile .data/phase6/security-posture.json
pnpm vitest run tests/integration/oidc.test.ts tests/integration/directory-auth.test.ts tests/integration/trusted-devices.test.ts tests/integration/security-posture.test.ts tests/unit/trusted-devices.test.ts tests/unit/ldap-adapter.test.ts tests/unit/ldap-filter.test.ts tests/unit/ldap-config.test.ts
pnpm vitest run tests/integration/session-shadowing.test.ts
```

Do not run these against a production database or a real customer tenant.
