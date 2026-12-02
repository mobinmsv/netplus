# Backup and restore guide (partial)

## Verified implementation (2026-12-02)

`scripts/test/backup-restore.ps1` was executed successfully: `pg_dump` → restore into `netplus_restore_test` → counts verified (users=4, applications=3, audit_events=73, schema_migrations=1) → test DB dropped. The dump is retained under `.data/backups/` (ignored by Git). Encryption/automation/retention are still pending.

## Current implementation
- Admin → Monitoring → **Export configuration** produces JSON without secrets (password hashes, MFA secrets, recovery codes, enrollment tokens and host private keys are excluded).
- Sessions, audit and operational data live in PostgreSQL; a configuration export is **not** a database backup.
- `pg_dump`/restore automation and a verified restore test are still pending (`.project-state/TASKS` T-017).

## Configuration backup (manual, today)
1. Admin → Monitoring → Export configuration.
2. Store the JSON in an encrypted location with restricted ACLs.
3. Record the NetPlus version, migration versions and host enrollment metadata separately.
4. Never place `.env`, control private keys or agent configs in a shared backup without encryption.

## Database backup (target procedure, requires test)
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
No automated backup job, encryption, retention schedule, restore verification or rollback test exists. Do not claim backup/recovery complete.
