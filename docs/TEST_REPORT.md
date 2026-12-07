
> **Historical snapshot (2026-12-07 Phase 7):** the current authoritative test/matrix numbers are in `AGENTS.md` (726 passed + 2 skipped) and `docs/FEATURE_MATRIX.md` (129 rows, 20 VERIFIED / 47 TESTED / 27 IMPLEMENTED / 21 IN_PROGRESS / 12 BLOCKED / 1 DISCOVERED / 1 N/A). This document is retained for the date it describes and is not a current release claim.
# Test report

**Date:** 2026-12-03  
**Environment:** Windows 11 Pro, Node 22.20.0, pnpm 8.6.11, PostgreSQL 16rc1 on localhost, Chrome.  
**Command:** `pnpm exec vitest run`  
**Verified baseline:** full run **2026-12-03 01:42–01:51 (Asia/Tehran)**, after Phase 4 isolation, WebAuthn, OIDC, file-transfer, recording and installer work. The test database uses an advisory lock and serializes concurrent suite runs.

## Result

```
Test Files  28 passed (28)
Tests       174 passed | 1 skipped (175)
Duration    ~5.6 min
```

| Suite | Tests | Evidence |
|---|---:|---|
| `tests/unit/access.test.ts` | 14 | deny-by-default, explicit deny, schedules, overnight windows, policy tightening, group/user scopes |
| `tests/unit/agent-config-secrets.test.ts` | 3 | host-agent private key at rest; no PEM in the config file; round-trip load |
| `tests/unit/agent-control-validation.test.ts` | 4 | runtime validation of host-agent control/input messages |
| `tests/unit/broker.test.ts` | 6 | host selection weights/load/pinned/maintenance, frame codec |
| `tests/unit/crypto.test.ts` | 9 | scrypt + legacy rehash marker, Ed25519 tokens/tamper/expiry, AES-GCM, RFC 6238 TOTP, 80-bit recovery codes |
| `tests/unit/jti-store.test.ts` | 4 | launch-ticket JTI replay store persistence/pruning |
| `tests/integration/acceptance.test.ts` | 8 | real Postgres+HTTP+WS: USER_A/B/C, signed tickets, frames, revocation, CSRF, inventory; assignment policy override reaches the agent; post-logout WS token rejection (close 4003) |
| `tests/integration/application-patch.test.ts` | 2 | PATCH preserves enabled/schedule/policy/timeouts; invalid kind change rejected |
| `tests/integration/auth-security.test.ts` | 11 | cookie flags, no secret leakage, lockout, SQLi login, TOTP replay, MFA lockout, suspension revocation, RBAC, CSRF, logout revocation |
| `tests/integration/host-binding.test.ts` | 1 | clipboard text from a non-owning host is dropped; the owning host is accepted |
| `tests/integration/instance-limit.test.ts` | 1 | two simultaneous launches with `instance_limit=1`: exactly one 201 and one 409 `INSTANCE_LIMIT`; slot reusable after termination |
| `tests/integration/rbac-escalation.test.ts` | 4 | delegated administrator cannot self-elevate, grant a higher role, reset/suspend a super_admin, or edit an assigned role |
| `tests/integration/schedule-enforcement.test.ts` | 1 | reconnect is refused and the live session is terminated once the stored schedule excludes now |
| `tests/integration/ws-validation.test.ts` | 1 | malformed session WS input/quality messages are rejected instead of crashing the agent |
| `tests/integration/webauthn.test.ts` | 9 | real ES256 attestation/assertion, challenge replay, counter regression, CSRF, ownership, disabled account |
| `tests/unit/webauthn-config.test.ts` | 5 | RP/origin validation, challenge TTL, HTTPS fail-closed |
| `tests/integration/oidc.test.ts` | 10 | real loopback mock IdP: discovery, PKCE, state/nonce, issuer/audience/expiry/signature, provisioning/linking, unlink safety |
| `tests/unit/oidc-config.test.ts` | 7 | OIDC configuration fail-closed, URL/HTTPS, clients/scopes |
| `tests/integration/file-transfer.test.ts` | 6 | upload/download, policy denial, traversal/extension/size, token replay, cross-user denial |
| `tests/unit/agent-file-transfer.test.ts` | 5 | host path confinement, overwrite consent, symlink/sibling escape, pinned origin, missing URL fail-closed |
| `tests/unit/file-transfer-token.test.ts` | 3 | HMAC round-trip, tamper, secret binding, expiry, malformed claims |
| `tests/unit/file-transfer-validation.test.ts` | 3 | filename/path/extension rules |
| `tests/unit/file-transfer-policy.test.ts` | 1 | launch/current policy intersection and direction denial |
| `tests/integration/recording.test.ts` | 1 | opt-in recording, admin list/image, disabled policy records nothing |
| `tests/unit/isolation-policy.test.ts` | 29 | health/decision/fail-closed/foreground/path/token rules |
| `tests/unit/isolation-policy-generation.test.ts` | 13 | approved executable, AppLocker/WDAC review documents, path/hash checks |
| `tests/unit/agent-isolation-gate.test.ts` | 3 | agent refuses unhealthy/unreported restricted launches; demo path preserved |
| `tests/transport/transport-contract.test.ts` | 4 | transport registry, WebRTC integration refusal, RDP build-only status |
| `tests/transport/freerdp-adapter.test.ts` | 7 (+1 skipped) | FreeRDP version/argument validation, blocked args, stdin password, no argv leak |

## Post-baseline file-transfer verification (2026-12-03 01:35)

A focused run after the final path/sweeper hardening:

- `tests/integration/file-transfer.test.ts` + `tests/unit/agent-file-transfer.test.ts` + `tests/unit/file-transfer-token.test.ts` + `tests/unit/file-transfer-validation.test.ts` + `tests/unit/file-transfer-policy.test.ts` — **5 files, 18 passed** (6 integration, 12 unit). This includes the reserved-device/trailing-dot path rejection added after the 01:42–01:51 baseline.
- `NETPLUS_REAL_FILE_TRANSFER=1 vitest --config vitest.windows.config.ts tests/windows/file-transfer.test.ts` — **1 passed** on this Windows host.
- `pnpm typecheck` — API, web and host-agent passed.

## OIDC SSO verification (2026-12-03)

`pnpm vitest run tests/unit/oidc-config.test.ts` — **7 passed**. Configuration fail-closed, URL/HTTPS validation, public/confidential clients, scope normalization.

`pnpm vitest run tests/integration/oidc.test.ts` — **10 passed** against a real loopback mock OpenID Provider implementing discovery, JWKS, authorization code issue, token exchange, client authentication, PKCE verification and RS256 ID tokens. Covers first-login provisioning, verified-email linking opt-in, admin auto-provisioning disable, state/tampered-state/nonce replay, wrong issuer/audience/expiry/signature, disabled account, last-method unlink protection, fail-closed unconfigured routes, and no token/code leakage into responses, audit rows or the database. Details: `docs/OIDC_SSO.md`.

## Browser E2E

`E2E_ADMIN_PASSWORD=... pnpm exec playwright test tests/e2e/portal.spec.ts` — **1 portal test passed at 19:36** against the real dev API/web after the dependency upgrade. It logs in as an admin via the API, creates a unique user/application/assignment, logs into the portal in a real browser, asserts the assigned tile is visible and that the admin control is absent, then cleans up. It requires a seeded running API; it is not yet wired into CI.

`pnpm exec playwright test tests/e2e/accessibility.spec.ts` — **5 passed, 1 skipped at 19:40**. The skipped case is the supplemental admin-route sweep, which passed separately with `E2E_A11Y_FULL=1` (**14 routes, 0 violations**). Axe found **0 serious/critical violations** on login, admin overview and portal in dark/light themes, desktop + mobile viewport, dialog focus trap and canvas keyboard-capture regression. One mobile color-contrast "incomplete" on `.font-display` was manually checked and documented.

`E2E_ELECTRON=1 pnpm exec playwright test tests/e2e/electron.spec.ts` — **1 Electron client test passed at 20:06** after the dependency upgrade. It launches the sandboxed Electron app, verifies the minimal preload exposes no `require`/`process`, saves a local server profile and opens the portal login window. The E2E timeout is now 90s and it must not be run concurrently with the full Vitest suite.

`powershell -File scripts/dev/electron-packaged-smoke.ps1` — **pass** on the packaged bundle: the `win-unpacked` app started, stayed alive and exposed the `NetPlus · Server setup` window. The NSIS/portable EXEs were rebuilt at 20:10 after the upgrade (Authenticode `NotSigned`); the final final Phase 4 bundle includes them and the packaged smoke passed.

## Real Windows host evidence (manual/scripted)

Opt-in Windows tests are separate from the 174-test default suite; the following were run on this host (not CI):

- Real agent enrolled and connected over signed WS.
- Real Character Map window launched, captured and rendered in Chrome.
- Mouse click toggled Advanced view; keyboard inserted `z` into the real field.
- A second real user launched a separate application and received frames.
- Real assignment revocation/termination was exercised in the UI/API.
- **Mode B real-host smoke (post-DPAPI migration): PASS** — 474×381 frame, 43,431 B, post-input frame hash changed, root PID reaped. A hidden-console agent launch fails with `no_visible_window`; documented as a development-launch limitation in `docs/WINDOWS_REAL_AGENT_TEST.md`.
- **Windows isolation primitives: 6/6 PASS** — restricted token, Job Object, private desktop, session DACL, child-process denial and process-tree cleanup.
- **Windows file-transfer filesystem smoke: 1/1 PASS** — exclusive create/overwrite consent, real-path containment, SHA-256 round-trip.

## Build/type checks

- `pnpm --filter @netplus/api typecheck` — pass.
- `pnpm --filter @netplus/web typecheck` — pass.
- `pnpm --filter @netplus/host-agent typecheck` — pass.
- `pnpm typecheck` (API + web + host-agent) — pass after the dependency upgrade.
- `pnpm --filter @netplus/web build` — pass (Vite 7.3.8; ~566 KB JS pre-gzip warning).
- `pnpm --filter @netplus/api build` and `pnpm --filter @netplus/host-agent build` — pass (API ~199 KB, agent ~70 KB).
- `pnpm audit --prod --json` — **0 advisories across 183 production dependencies** at this point-in-time (not a maintained CVE programme).
- `scripts/release/generate-sbom.mjs` — CycloneDX 1.5, **147 production components**, lockfile SHA-256 `555efe24fbf16dbf`.
- Crypto/build hardening: scrypt **N=32768, r=8, p=1, keylen=64**; recovery codes **80-bit**; API and host-agent production source maps disabled (`tsup.config.ts`).
- Workspace secrets: `.env` ACL restricted to Administrators + current user; `.data/agent-demo.json` private key is a `dpapi:v1:` envelope (no PEM).
- Web/PWA static serving from built API — pass after static wildcard fix; session with subprotocol token rendered in Chrome.
- Backup/restore: `scripts/test/backup-restore.ps1` — pass; restored users=4, applications=3, audit=73, schema_migrations=1 into `netplus_restore_test`, then dropped the test DB.
- Static-frame dedup benchmark: 51 KB/s / ~1.18 FPS keyframe cadence vs 669 KB/s / 15.35 FPS before dedup (loopback, static screen; active workload not measured).
- Electron source syntax: `node --check src/main.mjs`, `node --check src/preload.cjs`, `node --check src/setup.js` — pass. The package `check` script uses `&&`, which fails when pnpm's global `script-shell` is PowerShell 5.1; use `cmd.exe` or run the checks separately (see `docs/TOOLCHAIN.md`).
- Electron packaging: `electron-builder --win nsis portable` produced `NetPlus-Client-Setup-x64.exe` and `NetPlus-Client-Portable-x64.exe` (≈110 MB each) plus an unpacked app. The EXEs were rebuilt at 20:10 after the upgrade and remain unsigned; the final final Phase 4 bundle includes them; the packaged smoke passed. No install/uninstall/upgrade test was run.

## Verification provenance

The 174/175 result is from the verified full run at **01:42–01:51** after Phase 4 isolation, WebAuthn, OIDC, file-transfer, recording and installer work. The test database now uses an advisory lock. `pnpm typecheck` and the API/web/host-agent builds were re-run successfully at the end of this documentation pass. The suite uses a PostgreSQL advisory lock so concurrent test processes serialize instead of dropping each other's schema; the hook timeout is 180s and the test timeout is 60s.

## Coverage caveat

A full 85% meaningful coverage target has **not** been demonstrated for all critical modules. There is no coverage report asserting it. Authorization/policy/crypto branches have focused tests; routes such as backup export, reports, messages, settings and some admin mutations are not fully covered. Coverage must be measured and gaps closed before a production claim.

## Gaps not tested

- Full admin/session Playwright coverage; the current E2E covers portal visibility and the Electron shell, not a live remote session.
- Firefox/Edge/Safari; physical mobile/touch; screen-reader audit. Axe E2E passed 5/1 with 0 serious/critical violations; the supplemental 14-route sweep passed separately; one mobile color-contrast "incomplete" on `.font-display` was manually checked.
- Windows Service/session worker isolation, AppLocker/WDAC, filesystem dialogs, child-process escapes.
- RDP/WebRTC/printing/audio (features blocked). Session file transfer is partial: API/agent/protocol and real Windows filesystem primitives are tested; the browser dialog has no live Playwright test, and no drive redirection or malware scan is claimed.
- Installer/uninstaller/upgrade; backup/restore has a verified script but no scheduled/encrypted automation.
- Load/stress/concurrency beyond a small number of sessions.
- Maintained dependency CVE programme and independent penetration test. `pnpm audit --prod` is clean at this point-in-time (0/183) and the CycloneDX SBOM lists 147 production components, but neither is a maintained vulnerability programme.
- TSplus trial runtime behavior and performance baseline (no isolated VM).

## Evidence location

- Feature matrix: `docs/FEATURE_MATRIX.md`
- Windows evidence: `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`, `docs/evidence/`
- Security findings: `docs/SECURITY_FINDINGS.md`
