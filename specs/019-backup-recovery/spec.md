# Feature Specification: Backup and Recovery

**Feature Branch:** `019-backup-recovery`  
**Status:** PARTIAL  
**Created:** 2026-12-02

## Summary

Configuration export and planned database backup/restore runbook.

## Functional requirements

- Configuration JSON export without secrets
- pg_dump/restore scripts
- Restore verification
- Encrypted backup option
- Disaster recovery documentation

## Security and constraints

- Database backup/restore is verified by `scripts/test/backup-restore.ps1` (task T-017; restored users=4, applications=3, audit=73, schema_migrations=1). Encryption, scheduling and retention are not implemented.

## Acceptance evidence

- docs/BACKUP_RESTORE_GUIDE.md (partial)

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
