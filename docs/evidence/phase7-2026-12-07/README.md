# Phase 7 release-readiness evidence — 2026-12-07

Captured locally on Windows 11 Pro (build 22000). No external system was attacked,
no Defender/firewall/VM setting was changed, and no certificate/CAL was purchased.

## Commands

```powershell
pnpm test
pnpm -r typecheck
pnpm --filter @netplus/web build
pnpm exec playwright test tests/e2e/accessibility.spec.ts
pnpm exec playwright test tests/e2e/desktop-shell.spec.ts
pnpm exec playwright test --config playwright.device-key.config.ts
node scripts/release/generate-sbom.mjs --check
node scripts/release/audit-prod.mjs
node scripts/release/osv-scan.mjs --fail-on-unknown
powershell -File scripts/test/backup-restore.ps1
powershell -File scripts/backup/backup-db.ps1 -Encrypt
powershell -File scripts/release/build-release.ps1 -ReleaseLabel phase7-audit
node scripts/audit/verify-matrix-evidence.mjs
```

## Result

- Vitest: 726 passed + 2 skipped across 88 files, 0 failed.
- Typecheck/build: green.
- Desktop-shell E2E: 7/9 passed; two window-control/pointer tests failed (recorded as UI-011 IN_PROGRESS).
- Accessibility: 5 passed + 1 gated skip; 0 serious/critical axe violations.
- Device key: 1 passed in real Chrome.
- Backup/restore: encrypted GPG dump restored into `netplus_restore_test`; users=8, applications=8, audit=18,355, migrations=18; test DB dropped; dump deleted.
- SBOM 185 components / lock `efa0f098…`; production audit 0/253; OSV 0/185.
- Release bundle: clean commit bundle `netplus-0.1.0-pre-140fcbaefd76-20261207T164835Z-phase7-clean`, 60 files, 352,638,244 bytes, 60/60 checksums OK, unsigned; Electron artifacts stale and the shipped MSI is still 32-bit.
- Matrix: 129 rows; 20 VERIFIED / 47 TESTED / 27 IMPLEMENTED / 21 IN_PROGRESS / 12 BLOCKED / 1 DISCOVERED / 1 N/A.

## Limits

This is lab validation, not a production certification or independent penetration test.
The release bundle was rebuilt from clean commit `140fcbae`; untracked local
reference folders were temporarily excluded from the worktree check and restored. The shipped MSI is the older 32-bit artifact. No CA signature exists.
