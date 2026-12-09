# Security findings

Status legend: **OPEN**, **MITIGATED**, **BLOCKED**, **ACCEPTED (operator decision required)**. No finding is closed without evidence.

**Phase 7 remediations (2026-12-09):** self-service group escalation is now denied (`SELF_GROUP_CHANGE_DENIED`); `/admin/alerts`, `/admin/capabilities` and `/admin/permissions` require permissions instead of authentication alone; directory login now participates in the org network-policy guard; the installer checksum manifest was regenerated to match the current bytes and is explicitly marked mixed/unsigned. F-001 remains open (partially mitigated by the 2026-12-09 AppContainer probe); F-020 is mitigated by a fresh step-up for sensitive operations; F-019 is mitigated by the session-epoch guard (migration 023). The i18next moderate advisory is resolved by the 26.3.4 override (audit/OSV 0). Independent penetration/concurrency verification remains outstanding.

| ID    | Severity | Finding                                                                                                                                                                                                                                                                                 | Status                                | Required action                                                                                                                                                                                    |
| ----- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-001 | Critical | Partial OS-level isolation: AppContainer + Job + NTFS ACL confine the filesystem, registry, shell messaging, clipboard, pipes, service manager, parent-process access and junction escapes on one host (2026-12-09 probe 5/5). The app still runs in the interactive user session; there is no private desktop or per-user session worker, and multi-user/RDS/VM isolation is untested. | OPEN / PARTIALLY MITIGATED (B-05) | Keep the AppContainer launch fail-closed; add a private desktop/session worker (HOST-009/P-041) and multi-user/RDS acceptance before any “OS isolation” claim. Independent pentest remains outstanding. |
| F-002 | High     | WebSocket session token in URL query could be recorded by proxies/access logs.                                                                                                                                                                                                          | MITIGATED                             | Token now travels as the `npv1.<token>` WebSocket subprotocol; the gateway rejects URL tokens and enforces a same-origin/`PUBLIC_ORIGIN` check. Keep proxy logging guidance and a regression test. |
| F-003 | High     | TLS is external; a deployment that exposes the HTTP listener or skips WSS breaks confidentiality.                                                                                                                                                                                       | BLOCKED (B-10)                        | Reverse proxy with valid certs/HSTS; production startup warning/refusal for non-loopback HTTP; network tests.                                                                                      |
| F-004 | High     | App-only capture is not a security boundary; child-process windows/popups may not appear and unrelated windows could appear if PID reuse/window discovery is wrong.                                                                                                                     | OPEN / MITIGATED PARTIALLY            | Strict PID ownership is implemented; add session/desktop isolation, PID/creation-time checks, and adversarial tests. Disclose limitation.                                                          |
| F-005 | Medium   | Windows executable integrity is not verified; an admin/attacker who replaces the binary path can alter behavior.                                                                                                                                                                        | OPEN                                  | Add file hash/version policy, signed publisher checks, optional AppLocker.                                                                                                                         |
| F-006 | Medium   | Agent private key/config file ACLs rely on user profile defaults on Windows; `chmod` is not a Windows ACL. The dev workspace now restricts `.env` to Administrators + current user and stores the agent key as a `dpapi:v1:` envelope.                                                  | OPEN / MITIGATED PARTIALLY            | Installer must `icacls` config/service directories to the service SID; verify with access tests.                                                                                                   |
| F-007 | Medium   | Single control-plane instance/in-memory WS registries; no HA/global rate limiting.                                                                                                                                                                                                      | ACCEPTED for current beta             | Add shared broker/Redis, sticky WS, gateway redundancy, distributed limits.                                                                                                                        |
| F-008 | Medium   | No independent penetration test. Dependency scanning is configured in CI (P-032) but is a point-in-time baseline, not a proven maintained programme: 2026-12-09 `pnpm audit --prod` = 0 high / 0 critical / 1 moderate across 261 production entries, OSV = 0 high / 0 critical / 1 moderate across 193 SBOM components; a green scheduled GitHub run has not been observed. | MITIGATED (CI) / BLOCKED (E3 pentest) | Keep the scheduled `.github/workflows/supply-chain.yml` run green, keep the dated exception file current, and commission an external penetration test.                                             |
| F-009 | Medium   | Advanced Security parity is partial. Trusted browsers (WebCrypto P-256 + `np_device` bearer identifier, default off, immediate revocation) exist; Defender status and Windows Firewall readback/on-demand drift exist. There is no commercial EDR adapter/tenant/detection validation, no firewall enforcement/scheduler/alerting, no attestation trust policy and no physical passkey acceptance. | PARTIAL / BLOCKED (B-09, E3) | Keep EDR integration, firewall orchestration and full parity BLOCKED; add a vendor adapter only with a real tenant/detection and a scheduled drift collector before any enforcement claim. |
| F-010 | Medium   | `/metrics` and `/health` are unauthenticated; metrics expose aggregate operational counts.                                                                                                                                                                                              | ACCEPTED with proxy restriction       | Restrict at reverse proxy or add a scrape token; document.                                                                                                                                         |
| F-011 | Medium   | Clipboard uses a PowerShell bridge; command construction uses base64 for writes, but performance/AV/EDR interaction is not tested. Agent clipboard messages are now host-bound, but full browser E2E is pending.                                                                        | OPEN                                  | Prefer native clipboard API/FFI, test with constrained language mode/EDR, add browser clipboard E2E.                                                                                               |
| F-012 | Medium   | Session token/session fixation: login does not rotate a pre-existing anonymous session (none exists). Sessions created through a trusted browser now carry `device_id`/`assurance`; bearer/cookie sessions are still not cryptographically bound to a device (no DPoP/token binding). | MITIGATED PARTIALLY            | Keep short TTL, fresh re-auth and revocation; hardware/attestation binding remains separate.                                                                                                        |
| F-013 | Low      | MFA is optional per user; no enforced org/role policy.                                                                                                                                                                                                                                  | OPEN                                  | Add org policy for mandatory MFA for admins.                                                                                                                                                       |
| F-014 | Low      | Password policy is global (12+ upper/lower/digit), not configurable per org.                                                                                                                                                                                                            | OPEN                                  | Add policy settings with validation/tests.                                                                                                                                                         |
| F-015 | Low      | Agent key-change handling requires manual `--force-enroll`; no key rotation runbook.                                                                                                                                                                                                    | OPEN                                  | Add rotation ceremony and audit.                                                                                                                                                                   |
| F-016 | Low      | English UI copy and accessibility are incomplete; could cause operator error. Axe/mobile E2E passed 5/1 with 0 serious/critical, but screen-reader/physical-device and the supplemental admin-route sweep remain.                                                                       | OPEN                                  | Complete translation; finish screen-reader/device testing and the skipped sweep.                                                                                                                   |
| F-017 | Low      | Maintenance mode does not pause every operational workflow.                                                                                                                                                                                                                             | OPEN                                  | Define maintenance behavior and test.                                                                                                                                                              |
| F-018 | High     | Passkey enrollment and recovery-code regeneration accepted any live session; admin password reset/suspend did not revoke passkeys or unused recovery codes, so a stolen session could mint durable credentials that survived reset.                                                     | PARTIALLY MITIGATED (2026-12-07)      | Password/passkey/trusted-device sessions set `reauth_at`; MFA setup/enable now require recent auth, and admin reset clears TOTP, passkeys, recovery codes, devices and sessions. **There is no federated step-up:** OIDC/LDAP sessions leave `reauth_at` NULL and `/auth/reauth` needs a local password, so users without one are fail-closed out of local credential changes (documented in `docs/TRUSTED_DEVICES.md`). A stolen fresh MFA session remains a residual risk; add UI reauth and E2E. |
| F-019 | Medium   | Admin password reset/suspend/delete perform password, session, device and credential revocation as separate statements/transactions; an in-flight login can theoretically insert a session between revocation steps. | MITIGATED (2026-12-09) | `users.session_epoch` / `auth_sessions.session_epoch` (migration 023) is bumped in the same statement as the password reset or suspension; a session minted from a stale read is rejected and revoked on its next request. `tests/integration/session-epoch.test.ts` (3 passed) covers stale-epoch rejection, reset and suspension. Independent concurrency/pentest verification remains outstanding. |
| F-020 | High | F6-01/V-02: `reauth_at` was set at login, so a fresh single-factor or stolen fresh session could mint passkeys/recovery codes/TOTP; the check was session age, not a fresh step-up. | MITIGATED (2026-12-09) | Every login now inserts `reauth_at = NULL`; passkey/TOTP/recovery-code/trusted-device operations require `POST /auth/reauth` with a fresh password + TOTP. Host enrollment-token minting is gated too. A UI step-up dialog retries the action once. `tests/integration/step-up.test.ts` (4 passed) covers fresh-login rejection, MFA proof, host token and the federated fail-closed path. Residual: passkey-only/federated accounts without a local password cannot step up (fail closed); no browser E2E for the dialog yet. |

## Supply-chain baseline (F-008 / P-032 / SEC-013) — 2026-12-05

Status: **IN_PROGRESS**. Local checks pass and CI is wired, but this becomes a _maintained_ programme only when the scheduled workflow has run green on GitHub. It is not a penetration test.

### Current result

| Check                           | Command                                                                                          | Result                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Production advisory audit       | `node scripts/release/audit-prod.mjs` (same threshold as `pnpm audit --prod --audit-level high`) | **0 high/critical** (info 0, low 0, moderate 1, high 0, critical 0); 261 production dependency entries |
| OSV scan of the production SBOM | `node scripts/release/osv-scan.mjs --fail-on-unknown`                                            | **0 high/critical** across **193** components (1 moderate; 2 OSV query batches)                                   |
| SBOM freshness                  | `node scripts/release/generate-sbom.mjs --check`                                                 | **PASS** — committed SBOM matches the installed production tree                                    |
| Exception file                  | `node scripts/release/validate-audit-exceptions.mjs`                                             | **PASS** — 0 exceptions, 0 expired                                                                 |
| SBOM / licence inventory        | `node scripts/release/generate-sbom.mjs --summary`                                               | 193 production components; installed licence tree                                           |

`docs/SBOM.json` is CycloneDX 1.5, lockfile SHA-256 `85fd480b32fe8ef6537500f21b523277319c48cc23efb2e08adeb6b809daad63`. The `maxmind` / `mmdb-lib` / `tiny-lru` packages entered the lockfile through the SEC-003 GeoIP work; the SBOM was regenerated from the installed tree, never hand-edited. No high/critical advisory is open, so `scripts/release/audit-exceptions.json` is intentionally empty.

### What CI enforces

`.github/workflows/supply-chain.yml` runs on every push to `main`, every pull request, a weekly schedule (`37 3 * * 1`) and manual dispatch. Permissions are `contents: read`; no repository secret, token, paid service or `pull_request_target` is used.

- `audit` — installs from the committed lockfile, validates the exception file, runs `audit-prod.mjs`, uploads the JSON report.
- `osv` — runs `osv-scan.mjs --fail-on-unknown` against the committed SBOM using the free public OSV API (`https://api.osv.dev`, no account); uploads the JSON report.
- `sbom` — regenerates the SBOM from the installed production tree on `windows-latest` (the committed SBOM reflects the Windows host tree, including win32-x64 optional packages), diffs it against `docs/SBOM.json`, uploads the generated SBOM plus JSON/Markdown diff artifacts (90 days), and fails on drift. Dependency PRs that change the lockfile without regenerating the SBOM therefore fail by design.

All report uploads use `if: always()`, so a failing gate still leaves evidence. The existing test/build workflow (`ci.yml`) is unchanged.

### Exception policy

File: `scripts/release/audit-exceptions.json` (versioned).

Required per entry: `package`, one or more `advisoryIds` (CVE/GHSA/registry id), `owner`, `reason` (10+ characters), `approvedOn` and a future `expires`. Optional: `ticket`, `versions`, `notes`.

- Matching is exact on package and at least one advisory id; an exception never suppresses an unrelated finding.
- Expired entries fail validation and never suppress a finding; expiry within 14 days warns.
- Malformed or expired files fail closed: no exception is applied and the gate exits non-zero.
- Dates must be real `YYYY-MM-DD` UTC calendar dates; `approvedOn` cannot be in the future; `expires` cannot precede `approvedOn`; duplicate package+advisory entries are rejected.
- An exception is a temporary, owned risk decision, not a fix. Renewal is an explicit reviewed edit.

### Reproduction

```powershell
# Offline, no install required
node scripts/release/validate-audit-exceptions.mjs

# Registry-backed production audit
node scripts/release/audit-prod.mjs --json-report artifacts/pnpm-audit.json
# Offline replay of a captured audit document (used by the gate tests):
node scripts/release/audit-prod.mjs --audit-json path/to/pnpm-audit.json --today 2026-12-05

# Free OSV scan of the committed SBOM; --offline only skips and is NOT a pass
node scripts/release/osv-scan.mjs --fail-on-unknown --json-report artifacts/osv-report.json

# SBOM refresh / drift artifact
node scripts/release/generate-sbom.mjs --summary
node scripts/release/generate-sbom.mjs --check
node scripts/release/generate-sbom.mjs --output artifacts/SBOM.generated.json
node scripts/release/sbom-diff.mjs --base docs/SBOM.json --head artifacts/SBOM.generated.json `
  --json-out artifacts/sbom-diff.json --markdown-out artifacts/sbom-diff.md --fail-on-diff
```

Exit codes: `0` pass, `1` exception file invalid/expired (or SBOM drift with `--fail-on-diff`), `2` unapproved high/critical finding, `3` scan could not complete. Tested with temporary fixtures: synthetic high advisory → exit 2; matching dated exception → exit 0; expired exception → exit 1 and no suppression; malformed exception → exit 1; `lodash@4.17.20` OSV fixture → 2 high/2 moderate and exit 2, matching exception → exit 0; HEAD SBOM (147 components) vs current (150) → diff artifact and exit 1.

### Limits and remaining blockers

1. **Not yet a maintained programme.** The workflow has not run on GitHub from this host. SEC-013 stays IN_PROGRESS/TESTED-pending until the first scheduled run is green and remains green.
2. **Not a penetration test.** No exploit validation, auth/session review or red-team exercise. `docs/INDEPENDENT_SECURITY_AUDIT.md` is a read-only audit, not a pentest; E3 remains open.
3. **Production JavaScript dependencies only.** Dev dependencies, Electron tooling, native binaries (`sharp`, `node-screenshots`, `koffi`), installers, containers and Windows system components are not scanned by these jobs.
4. **Advisory coverage is not exhaustive.** `pnpm audit` depends on the npm/GitHub advisory feed; OSV depends on `api.osv.dev` and its metadata. A missing advisory is not proof of safety, and an advisory without a high/critical severity label is not gated by the pnpm step (the OSV step gates unknown severity separately with `--fail-on-unknown`).
5. **No offline OSV database or vendored `osv-scanner` binary.** CI uses the public OSV API through `osv-scan.mjs` (the official scanner was not installed on the authoring host and no binary download was added). CI needs `api.osv.dev`; `--offline` is an explicit skip for local use only. OSV records without machine-readable severity fail CI (`--fail-on-unknown`) for human review rather than being scored locally.
6. **No update automation, provenance or signing.** Dependabot/Renovate, signed/attested SBOMs, SLSA/in-toto, VEX and release-artifact attachment are not configured. Installers remain unsigned.
7. **No secrets/SAST/DAST/container scanning** in this card.
8. **No response-time SLA.** The schedule and dated exceptions force periodic review, but there is no guaranteed CVE response window or auto-remediation.
9. **Repository references may lag.** `docs/KNOWN_LIMITATIONS.md` and `docs/PARITY_ROADMAP.md` still cite older counts; they are integrator-owned. If the lockfile changes again before merge, re-run the SBOM and both scans; CI fails closed when the SBOM is stale.

## Verified/fixed during this build

- CSRF protection on cookie mutations implemented and tested.
- TOTP replay prevented by last-step persistence; the TOTP-race path is regression-covered in the 69-test suite.
- Electron security hardening re-verified: `contextIsolation`, `sandbox`, no `nodeIntegration`, minimal preload allowlist; source E2E passed after the dependency upgrade.
- Password hashes and MFA secrets excluded from API responses/export; MFA encrypted at rest.
- Session revocation on suspension/password reset tested.
- Request logging disabled to reduce token leakage.
- Login SQL injection test rejected.
- Cross-user session deletion and WS ownership tests pass.
- Launch authorization now returns the tightened effective assignment policy; a regression test asserts an assignment clipboard override reaches the agent.
- Session WebSocket tokens carry the auth-session id (`asid`); the gateway checks `auth_sessions` and closes new connections with `4003` after logout (`tests/integration/acceptance.test.ts`).
- Agent-originated clipboard messages are accepted only when the session belongs to the sending host (`tests/integration/host-binding.test.ts`).
- The per-user/application instance-limit check and session insert are serialized with a PostgreSQL advisory transaction lock; the concurrent-launch test proves one `201` and one `409` (`tests/integration/instance-limit.test.ts`).
- Delegated administrators cannot self-elevate or grant/manage roles with more permissions than they hold (`tests/integration/rbac-escalation.test.ts`, 4 tests).
- Application PATCH preserves unspecified enabled/schedule/policy/timeout fields and rejects invalid kind changes (`tests/integration/application-patch.test.ts`, 2 tests).
- Schedule enforcement now covers reconnect and terminates a live session once the stored schedule excludes the user (`tests/integration/schedule-enforcement.test.ts`).
- Session WebSocket input/quality messages are runtime-validated in the gateway/agent path (`tests/integration/ws-validation.test.ts`; host-agent control-validation tests).
- MFA lockout/recovery-code attempt handling is regression-tested (`tests/integration/auth-security.test.ts`).
- Host-agent private key is stored at rest instead of plaintext in the config file (`tests/unit/agent-config-secrets.test.ts`); launch-ticket JTI replay state has explicit pruning tests (`tests/unit/jti-store.test.ts`).
- Production dependencies were upgraded (Fastify 5.12.8, React Router 7.18.7, ws 8.23.1, zod 4.6.7 and related plugins); `pnpm audit --prod --json` reports **0 high/critical / 1 moderate across 261 production dependency entries** at the 2026-12-09 checkpoint, and the supply-chain workflow now enforces the gate on push, PR and a weekly schedule (F-008).
- Password hashing uses scrypt **N=32768, r=8, p=1, keylen=64**; MFA recovery codes are **80-bit**.
- API and host-agent production builds disable source maps; `.env` ACL is restricted to Administrators + current user; the agent config stores the private key as a DPAPI envelope (no PEM in plaintext).
- Accessibility E2E: Playwright + axe/mobile suite 5 passed/1 skipped with 0 serious/critical violations; one mobile contrast "incomplete" manually checked.

## Independent audit note

A separate read-only audit is recorded in `docs/INDEPENDENT_SECURITY_AUDIT.md` (2026-12-02). It is not a penetration test and remains the detailed source for its additional findings and their remediation status. Several audit items now have regression tests or code fixes in the working tree (RBAC escalation, application PATCH defaults, session-socket revocation, schedule re-evaluation, host-agent control validation, key-at-rest); the remaining items (notably OS isolation, durable offline termination, `/metrics`/`/health` exposure and proof that the scheduled dependency-scanning workflow stays green, F-008) must be tracked there. Do not treat the short list above as a complete substitute for that report.

## Disclosure policy

Report unresolved security issues in `docs/KNOWN_LIMITATIONS.md` and this file. Do not mark a security finding fixed without a reproducible test and evidence.
