# Phase 7 release evidence — 2026-12-09

All runs are on the authorized Windows 11 lab host. This is an **unsigned
release candidate**, not a GA/signed release.

## Tests

- `full-test.log` — full suite at bundle time: **801 passed + 3 skipped / 99 files** (491.03 s).
- `full-test-818.log` — post-fix full suite (F-019/F-020, i18next, AppContainer evidence): **818 passed + 3 skipped / 103 files** (539.08 s), 0 failed.
- `e2e-generic.log` — generic browser E2E: **20 passed + 4 skipped**, 0 failed.
  The dedicated trusted-browser key spec is excluded here and run separately.
- `e2e-device-key.log` — dedicated trusted-browser key test: **1 passed**.
- `load-health.json` — 30 s / 20 workers / `/health`: 19,456 requests, 0 errors,
  p95 64.1 ms, 647.5 req/s.
- `soak-health.json` — 120 s / 10 workers / `/health`: 59,594 requests, 0
  errors, p95 46.8 ms, 496.6 req/s.
- `backup-restore.json` — encrypted GPG AES-256 dump and real restore into a
  disposable database; counts match (3 users / 9 apps / 455 audit / 21
  migrations).

The health load/soak is a control-plane endpoint only. It is **not** a
multi-user session, RDS or WAN benchmark.

## Signing

- `signing/lab-sign-report.json` and `signing/lab-verify-report.json` prove the
  existing signing pipeline can sign and RFC3161-timestamp a disposable EXE
  with a **self-signed lab certificate**. The status is
  `SIGNED_UNTRUSTED_LAB`, `trusted=false`, `timestamped=true`.
- The lab certificate is **not** a production certificate and is not trusted
  by Windows.
- Delivery `NetPlus-Server-Setup-x64.exe` and `NetPlus-Host-Agent-x64.msi` are
  **NotSigned**. Production signing remains BLOCKED until a CA certificate/HSM
  is available.

## Not evidenced here

Clean-VM install/upgrade/rollback, licensed multi-user RDS load/soak, real
AD/Entra, independent pentest, real TURN/WAN, drive redirection, virtual printer
driver, real webcam/app-level media and physical multi-display. See
`docs/RELEASE_AUDIT_2026-12-09.md` and `docs/KNOWN_LIMITATIONS.md`.

## Release candidate bundle (2026-12-09)

- ID: `netplus-0.1.0-pre-e359fd508eee-20261209T002256Z-rc-2026-12-09` (superseded by the `243f54e` RC below)
- Source commit: `e359fd508eeeebf61e493f79bce65ced956b8783` (clean tree)
- Location: `release/` (gitignored); manifest/checksums copied under `bundle/`
- 65 files, 353,161,120 bytes on disk (353,154,306 excluding `checksums.sha256`); `sha256sum -c` 64/64 OK
- All four Windows binaries `Authenticode=NotSigned`
- Audit at bundle time: 0 high / 0 critical / 1 moderate. The current tree upgraded i18next to 26.3.4 (0 advisories); this bundle predates it.

## Current RC bundle (2026-12-09, post-fix)

- ID: `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09`
- Source commit: `243f54e73d5425453ba6027f277f8a5c2b057897` (clean tree)
- Location: `release/` (gitignored); manifest/checksums copied under `bundle-rc2/`
- 66 files, 353,156,484 bytes on disk (353,149,557 excluding `checksums.sha256`); `sha256sum -c` 65/65 OK
- Includes F-019/F-020, the i18next 26.3.4 override (0 advisories) and the post-fix suite (818/3/103)
- All four Windows binaries `Authenticode=NotSigned`; Electron artifacts still stale
