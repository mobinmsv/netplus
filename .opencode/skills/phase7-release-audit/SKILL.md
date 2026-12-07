---
name: phase7-release-audit
description: Run the NetPlus release-readiness gate set — matrix evidence audit, supply-chain checks, backup/restore, full tests, and the Persian final report. Use before any alpha/beta/production release claim.
---

# NetPlus Phase 7 release audit

This skill turns the project's release-readiness checks into one repeatable gate.
It never signs, buys, attacks external systems, or changes Defender/firewall/VM
state.

## Preconditions

- Read `AGENTS.md`, `.project-state/CURRENT_PHASE.md`, `docs/FEATURE_MATRIX.md`,
  `docs/PHASE7_RELEASE_READINESS_REPORT_FA.md`.
- PostgreSQL must be running for the integration/backup gates.
- Use a disposable `_test`/`_restore` database only; never restore over `netplus`.

## Gates

1. **Truth**
   - `git status --short` and `git rev-parse HEAD`.
   - `python scripts/docs/generate_matrix.py`.
   - `node scripts/audit/verify-matrix-evidence.mjs` (path existence only; still
     verify that each test asserts the claim).
2. **Build**
   - `pnpm -r typecheck`
   - `pnpm --filter @netplus/web build`
3. **Tests**
   - `pnpm test` (serial; it drops `netplus_test`).
   - `pnpm exec playwright test tests/e2e/accessibility.spec.ts` against a
     disposable API; record skips/failures.
   - `pnpm exec playwright test tests/e2e/desktop-shell.spec.ts`; never report
     a test as green if it failed.
   - `pnpm e2e:device-key`.
4. **Supply chain**
   - `node scripts/release/generate-sbom.mjs --check`
   - `node scripts/release/audit-prod.mjs`
   - `node scripts/release/osv-scan.mjs --fail-on-unknown`
   - `node scripts/release/validate-audit-exceptions.mjs`
5. **Backup / restore**
   - `powershell -File scripts/test/backup-restore.ps1`
   - Encrypted path: set `NETPLUS_BACKUP_PASSPHRASE` in the environment, run
     `scripts/backup/backup-db.ps1 -Encrypt`, restore to a `_test` DB.
   - Delete test dumps and the temporary DB after recording counts/hashes.
6. **Release**
   - `powershell -File scripts/release/build-release.ps1 -ReleaseLabel <label>`.
   - Verify `sha256sum -c checksums.sha256`; record dirty/signed/stale blockers.
   - Do not distribute unsigned, stale or dirty bundles.
7. **Report**
   - Update `docs/PHASE7_RELEASE_READINESS_REPORT_FA.md` and the matrix only from
     fresh command output.
   - Keep BLOCKED/IN_PROGRESS rows blocked; never claim full parity.
   - State lab validation versus production certification explicitly.
8. **Independent review**
   - Dispatch a read-only reviewer with the report, diff and evidence; fix
     Critical findings before acceptance.

## Required final statement

Include exactly what passed, what failed, what was not run, and the external
blockers (F-001 isolation, TLS/signing, RDS CALs, real IdP/EDR, independent
pentest). No success claim without command output in the same session.
