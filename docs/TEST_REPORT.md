# Test report

**Date:** 2026-12-02  
**Environment:** Windows 11 Pro, Node 22.20.0, pnpm 8.6.11, PostgreSQL 16rc1 on localhost, Chrome.  
**Command:** `pnpm exec vitest run`

## Result

```
Test Files  5 passed (5)
Tests       44 passed (44)
Duration    ~29 s
```

| Suite | Tests | Evidence |
|---|---:|---|
| `tests/unit/access.test.ts` | 13 | deny-by-default, explicit deny, schedules, overnight windows, policy tightening, group/user scopes |
| `tests/unit/crypto.test.ts` | 8 | scrypt, Ed25519 tokens/tamper/expiry, AES-GCM, RFC 6238 TOTP, recovery codes |
| `tests/unit/broker.test.ts` | 6 | host selection weights/load/pinned/maintenance, frame codec |
| `tests/integration/acceptance.test.ts` | 8 | real Postgres+HTTP+WS: USER_A/B/C, signed tickets, frames, revocation, CSRF, inventory |
| `tests/integration/auth-security.test.ts` | 9 | cookie flags, no secret leakage, lockout, SQLi login, TOTP replay, suspension revocation, RBAC, CSRF, logout revocation |

## Browser E2E

`E2E_ADMIN_PASSWORD=... pnpm exec playwright test` — **1 passed** (Chrome, headless). The test logs in as an admin via the API, creates a unique user/application/assignment, logs into the portal in a real browser, asserts the assigned tile is visible and that the admin control is absent, then cleans up. It requires a seeded running API; it is not yet wired into CI.

## Real Windows host evidence (manual/scripted)

Not part of the 44-test automated suite; documented in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`:

- Real agent enrolled and connected over signed WS.
- Real Character Map window launched, captured and rendered in Chrome.
- Mouse click toggled Advanced view; keyboard inserted `z` into the real field.
- A second real user launched a separate application and received frames.
- Real assignment revocation/termination was exercised in the UI/API.

## Build/type checks

- `pnpm --filter @netplus/api typecheck` — pass.
- `pnpm --filter @netplus/web typecheck` — pass.
- `pnpm --filter @netplus/host-agent typecheck` — pass.
- `pnpm --filter @netplus/web build` — pass (Vite 7.3.8, 1827 modules; ~506 KB JS pre-gzip warning).
- `pnpm --filter @netplus/api build` and `node apps/api/dist/index.js` — pass; production-build health and SPA assets served (static wildcard fixed).
- `pnpm --filter @netplus/host-agent build` and `node apps/host-agent/dist/index.js --help` / real config connect — pass.
- Web/PWA static serving from built API — pass after static wildcard fix; session with subprotocol token rendered in Chrome.
- Backup/restore: `scripts/test/backup-restore.ps1` — pass; restored users=4, applications=3, audit=73, schema_migrations=1 into `netplus_restore_test`, then dropped the test DB.
- Static-frame dedup benchmark: 51 KB/s / ~1.18 FPS keyframe cadence vs 669 KB/s / 15.35 FPS before dedup (loopback, static screen; active workload not measured).

## Coverage caveat

A full 85% meaningful coverage target has **not** been demonstrated for all critical modules. There is no coverage report asserting it. Authorization/policy/crypto branches have focused tests; routes such as backup export, reports, messages, settings and some admin mutations are not fully covered. Coverage must be measured and gaps closed before a production claim.

## Gaps not tested

- Playwright UI E2E (login/portal/admin/session) is not yet automated.
- Firefox/Edge/Safari; mobile/touch; accessibility (WCAG) tests.
- Windows Service/session worker isolation, AppLocker/WDAC, filesystem dialogs, child-process escapes.
- RDP/WebRTC/printing/file transfer/audio (features blocked).
- Backup/restore; installer/uninstaller; upgrade.
- Load/stress/concurrency beyond a small number of sessions.
- Penetration test, dependency scanning, SBOM.
- TSplus trial runtime behavior and performance baseline (no isolated VM).

## Evidence location

- Feature matrix: `docs/FEATURE_MATRIX.md`
- Windows evidence: `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`, `docs/evidence/`
- Security findings: `docs/SECURITY_FINDINGS.md`
