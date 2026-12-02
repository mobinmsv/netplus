# Test report

**Date:** 2026-12-02  
**Environment:** Windows 11 Pro, Node 22.20.0, pnpm 8.6.11, PostgreSQL 16rc1 on localhost, Chrome.  
**Command:** `pnpm exec vitest run`  
**Verified baseline:** full run **2026-12-02 20:28–20:33 (Asia/Tehran)**, after the production dependency upgrade, scrypt/recovery-code hardening, TOTP-race fix and Electron security hardening. The test database now uses an advisory lock.

## Result

```
Test Files  14 passed (14)
Tests       69 passed (69)
Duration    ~5.2 min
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

## Browser E2E

`E2E_ADMIN_PASSWORD=... pnpm exec playwright test tests/e2e/portal.spec.ts` — **1 portal test passed at 19:36** against the real dev API/web after the dependency upgrade. It logs in as an admin via the API, creates a unique user/application/assignment, logs into the portal in a real browser, asserts the assigned tile is visible and that the admin control is absent, then cleans up. It requires a seeded running API; it is not yet wired into CI.

`pnpm exec playwright test tests/e2e/accessibility.spec.ts` — **5 passed, 1 skipped at 19:40**. The skipped case is the supplemental admin-route sweep, which passed separately with `E2E_A11Y_FULL=1` (**14 routes, 0 violations**). Axe found **0 serious/critical violations** on login, admin overview and portal in dark/light themes, desktop + mobile viewport, dialog focus trap and canvas keyboard-capture regression. One mobile color-contrast "incomplete" on `.font-display` was manually checked and documented.

`E2E_ELECTRON=1 pnpm exec playwright test tests/e2e/electron.spec.ts` — **1 Electron client test passed at 20:06** after the dependency upgrade. It launches the sandboxed Electron app, verifies the minimal preload exposes no `require`/`process`, saves a local server profile and opens the portal login window. The E2E timeout is now 90s and it must not be run concurrently with the full Vitest suite.

`powershell -File scripts/dev/electron-packaged-smoke.ps1` — **pass** on the packaged bundle: the `win-unpacked` app started, stayed alive and exposed the `NetPlus · Server setup` window. The NSIS/portable EXEs were rebuilt at 20:10 after the upgrade (Authenticode `NotSigned`); the final 17:10 bundle includes them and the packaged smoke passed.

## Real Windows host evidence (manual/scripted)

Not part of the 69-test automated suite; documented in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`:

- Real agent enrolled and connected over signed WS.
- Real Character Map window launched, captured and rendered in Chrome.
- Mouse click toggled Advanced view; keyboard inserted `z` into the real field.
- A second real user launched a separate application and received frames.
- Real assignment revocation/termination was exercised in the UI/API.
- **Mode B real-host smoke (post-DPAPI migration): PASS** — 474×381 frame, 43,431 B, post-input frame hash changed, root PID reaped. A hidden-console agent launch fails with `no_visible_window`; documented as a development-launch limitation in `docs/WINDOWS_REAL_AGENT_TEST.md`.

## Build/type checks

- `pnpm --filter @netplus/api typecheck` — pass.
- `pnpm --filter @netplus/web typecheck` — pass.
- `pnpm --filter @netplus/host-agent typecheck` — pass.
- `pnpm typecheck` (API + web + host-agent) — pass after the dependency upgrade.
- `pnpm --filter @netplus/web build` — pass (Vite 7.3.8, 1853 modules; ~565 KB JS pre-gzip warning).
- `pnpm --filter @netplus/api build` and `pnpm --filter @netplus/host-agent build` — pass (API ~193 KB, agent ~69 KB).
- `pnpm audit --prod --json` — **0 advisories across 183 production dependencies** at this point-in-time (not a maintained CVE programme).
- `scripts/release/generate-sbom.mjs` — CycloneDX 1.5, **119 production components**, lockfile SHA-256 `e4003cc2d220f0fc6ca7d5d50d461b6f9ce241029b2200cea5006c7184592e37`.
- Crypto/build hardening: scrypt **N=32768, r=8, p=1, keylen=64**; recovery codes **80-bit**; API and host-agent production source maps disabled (`tsup.config.ts`).
- Workspace secrets: `.env` ACL restricted to Administrators + current user; `.data/agent-demo.json` private key is a `dpapi:v1:` envelope (no PEM).
- Web/PWA static serving from built API — pass after static wildcard fix; session with subprotocol token rendered in Chrome.
- Backup/restore: `scripts/test/backup-restore.ps1` — pass; restored users=4, applications=3, audit=73, schema_migrations=1 into `netplus_restore_test`, then dropped the test DB.
- Static-frame dedup benchmark: 51 KB/s / ~1.18 FPS keyframe cadence vs 669 KB/s / 15.35 FPS before dedup (loopback, static screen; active workload not measured).
- Electron source syntax: `node --check src/main.mjs`, `node --check src/preload.cjs`, `node --check src/setup.js` — pass. The package `check` script uses `&&`, which fails when pnpm's global `script-shell` is PowerShell 5.1; use `cmd.exe` or run the checks separately (see `docs/TOOLCHAIN.md`).
- Electron packaging: `electron-builder --win nsis portable` produced `NetPlus-Client-Setup-x64.exe` and `NetPlus-Client-Portable-x64.exe` (≈110 MB each) plus an unpacked app. The EXEs were rebuilt at 20:10 after the upgrade and remain unsigned; the final 17:10 release bundle includes them; the packaged smoke passed. No install/uninstall/upgrade test was run.

## Verification provenance

The 69/69 result is from the verified full run at **20:28–20:33** after the dependency upgrade, scrypt/recovery-code hardening, TOTP-race fix and Electron security hardening. The test database now uses an advisory lock. `pnpm typecheck` and the API/web/host-agent builds were re-run successfully at the end of this documentation pass. The suite uses a PostgreSQL advisory lock so concurrent test processes serialize instead of dropping each other's schema; the hook timeout is 180s and the test timeout is 60s.

## Coverage caveat

A full 85% meaningful coverage target has **not** been demonstrated for all critical modules. There is no coverage report asserting it. Authorization/policy/crypto branches have focused tests; routes such as backup export, reports, messages, settings and some admin mutations are not fully covered. Coverage must be measured and gaps closed before a production claim.

## Gaps not tested

- Full admin/session Playwright coverage; the current E2E covers portal visibility and the Electron shell, not a live remote session.
- Firefox/Edge/Safari; physical mobile/touch; screen-reader audit; the supplemental accessibility admin-route sweep (1 skipped). Axe E2E passed 5/1 with 0 serious/critical violations; one mobile color-contrast "incomplete" on `.font-display` was manually checked.
- Windows Service/session worker isolation, AppLocker/WDAC, filesystem dialogs, child-process escapes.
- RDP/WebRTC/printing/file transfer/audio (features blocked).
- Installer/uninstaller/upgrade; backup/restore has a verified script but no scheduled/encrypted automation.
- Load/stress/concurrency beyond a small number of sessions.
- Maintained dependency CVE programme and independent penetration test. `pnpm audit --prod` is clean at this point-in-time (0/183) and the CycloneDX SBOM lists 119 production components, but neither is a maintained vulnerability programme.
- TSplus trial runtime behavior and performance baseline (no isolated VM).

## Evidence location

- Feature matrix: `docs/FEATURE_MATRIX.md`
- Windows evidence: `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`, `docs/evidence/`
- Security findings: `docs/SECURITY_FINDINGS.md`
