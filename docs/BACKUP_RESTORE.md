# Backup, restore and release checksums

**Status:** Phase 0 drill passed on 2026-12-08. This is a local operational
procedure, not a full disaster-recovery certification.

## 1. Database backup / restore

Scripts:

- `scripts/backup/backup-db.ps1` — `pg_dump -Fc`, optional GPG AES256,
  SHA-256 log and retention.
- `scripts/backup/restore-db.ps1` — decrypt if needed, restore only into a
  target ending `_restore` or `_test`, refuse an accidental overwrite without
  `-Force`.
- `scripts/test/backup-restore.ps1` — disposable round-trip helper.

Procedure:

```powershell
$env:NETPLUS_BACKUP_PASSPHRASE = "<temporary passphrase>"
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-db.ps1 `
  -Database netplus_demo -Encrypt -RetainDays 14

powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/restore-db.ps1 `
  -DumpFile .data\backups\netplus_demo-<stamp>.dump.gpg `
  -TargetDatabase netplus_phase0_restore_test -Force
```

Drill result (2026-12-08):

| Metric | Source | Restored |
|---|---:|---:|
| users | 1 | 1 |
| applications | 4 | 4 |
| audit_events | 262 | 262 |
| schema_migrations | 21 | 21 |

- Encrypted dump: `.data/backups/netplus_demo-20261208-114213.dump.gpg`
- SHA-256: `4E92022ECA0529DE647C6311589EB43C8FBC19B87430084DF596B6843AB5BEFC`
- The disposable target was dropped after verification.
- The dump contains user/session/audit data; it stays in gitignored `.data` and
  must be stored encrypted off-host.

## 2. Configuration backup / restore

Configuration is **not** inside the database:

- `.env` — session secret, database URL, seed/bootstrap values, feature flags.
- host-agent config (for example `apps/host-agent/.data/.../agent.json`) — host
  identity and Ed25519 private key. Never log or commit it.
- TLS keys/certificates used by the deployment proxy (local demo keys are in
  `.data/phase7-demo/tls`).

Scripts:

- `scripts/backup/backup-config.ps1` — archives the requested files with a
  SHA-256 manifest, optional GPG AES256, retention and a checksum log.
- `scripts/backup/restore-config.ps1` — decrypts, verifies every manifest hash,
  and restores into a review directory. It deliberately does **not** overwrite
  the live `.env`/agent key; the operator reviews and places the files.

```powershell
$env:NETPLUS_BACKUP_PASSPHRASE = "<temporary passphrase>"
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-config.ps1 `
  -ConfigPath .env, apps\host-agent\.data\phase7-demo\agent.json `
  -Encrypt -RetainDays 14

powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/restore-config.ps1 `
  -ArchiveFile .data\backups\config-<stamp>.zip.gpg `
  -TargetDir .data\config-restore -Force
```

Drill result (2026-12-08): a disposable `sample.env` was encrypted, archived,
decrypted, extracted into a review directory and hash-compared; source and
restored SHA-256 matched (`66DA28...D6D8146`). The live `.env` and host private
key were not copied into git or printed.

## 3. Release artifact checksums

- The latest local pre-release bundle
  `release/netplus-0.1.0-pre-6e6293fde4c2-20261207T170646Z-phase7-final`
  passed `sha256sum -c checksums.sha256` for `manifest.json`, `README.txt` and
  `UNSIGNED-NOTICE.txt` (2026-12-08).
- That bundle **predates** the current H.264/encoder/admin work and is
  **unsigned**. It is not a Stable 1.0 artifact.
- A new release bundle must be built from the release commit and its checksums
  verified before GA; signing requires a CA certificate and is an external gate.
- SBOM/checksums for the current dependency tree: `docs/SBOM.json` and the
  supply-chain workflow artifacts.

## 4. Recovery order

1. Restore the database into a throwaway target and verify row counts.
2. Restore configuration into a review directory; compare hashes and place the
   secrets only after review.
3. Restore/verify the release bundle checksums.
4. Start the API, run migrations (they are checksum-protected), then start the
   host agent and verify host online + a real app launch.
5. Keep the previous release bundle and a second backup copy until the new
   release is accepted.

## 5. Limits

- The drills are local and manual; no scheduled off-host backup or full DR
  failover test is recorded.
- Backup encryption uses a passphrase in an environment variable; key custody
  and rotation are operational responsibilities.
- The current release bundle is stale and unsigned; do not call it GA.
