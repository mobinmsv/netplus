# Backup and restore guide

## Verified implementation (2026-12-07)

`scripts/test/backup-restore.ps1` passed on the local PostgreSQL 16 instance: `pg_dump` → restore into `netplus_restore_test` → counts verified (**users=8, applications=8, audit_events=18,355, schema_migrations=18**) → test database dropped. The dump is git-ignored under `.data/backups/`.

The encrypted path was also executed: `scripts/backup/backup-db.ps1 -Encrypt` produced an AES-256 GPG dump (SHA-256 `FCC8F044…EACFFB`), verified it by decrypting to a temporary file and running `pg_restore --list`, removed the plaintext, and recorded the ciphertext hash. `scripts/backup/restore-db.ps1` decrypted that dump into `netplus_restore_test`; the same counts (including **18 migrations**) were verified and the test DB/dump were removed. The passphrase came from `NETPLUS_BACKUP_PASSPHRASE` and was passed to GPG through a temporary restricted file, never a command line or log.

**Still not implemented:** a scheduled backup job, off-host copy, key custody/rotation and a documented RPO/RTO. Encryption does not replace operator key management.

## Current implementation
- Admin → Monitoring → **Export configuration** produces JSON without secrets (password hashes, MFA secrets, recovery codes, enrollment tokens and host private keys are excluded).
- Sessions, audit and operational data live in PostgreSQL; a configuration export is **not** a database backup.
- `scripts/backup/backup-db.ps1` and `scripts/backup/restore-db.ps1` implement encrypted dump/restore; the verified local run is above.

## Configuration backup (manual, today)
1. Admin → Monitoring → Export configuration.
2. Store the JSON in an encrypted location with restricted ACLs.
3. Record the NetPlus version, migration versions and host enrollment metadata separately.
4. Never place `.env`, control private keys or agent configs in a shared backup without encryption.

## Database backup (verified procedure)
Use a dedicated PostgreSQL role and encrypted backup storage:

```powershell
pg_dump -U <backup_user> -h <db_host> -Fc -d netplus -f netplus-$(Get-Date -Format yyyyMMdd-HHmm).dump
# verify integrity
pg_restore --list netplus-<timestamp>.dump > /dev/null
```
Encrypt at rest (e.g., age/GPG/BitLocker) and copy off-host. Retain according to privacy policy.

## Restore into an isolated database (must be tested before production)
```powershell
createdb -U postgres netplus_restore
pg_restore -U postgres -h localhost -d netplus_restore --clean --if-exists netplus-<timestamp>.dump
# point a temporary API instance at the restored DB, run health/login checks
```
Never restore over production without a maintenance window and a fresh backup.

## Disaster recovery checklist
- Restore PostgreSQL and verify migrations table.
- Restore control signing key **only if** hosts remain enrolled; otherwise re-enroll hosts (agents pin keys).
- Restore branding/settings/config export where applicable.
- Re-register host agents; verify signed handshakes.
- Verify admin login, MFA, app assignments, session launch, audit.
- Rotate secrets if compromise is suspected.
- Document RPO/RTO outcomes; this build has no automated HA/failover.

## Known gaps
No automated scheduling/off-host job, key rotation, RPO/RTO or production rollback drill exists. Encryption and restore verification are implemented and locally verified; do not claim full disaster-recovery certification.
