# Operations runbook (Stable 1.0 candidate)

**Scope:** local/self-hosted NetPlus. This is an operational guide, not a Gate B
or parity claim. External signing, clean-VM install and multi-user licensing
remain blockers.

## 1. Health and metrics

```powershell
curl http://127.0.0.1:8080/health
# {"status":"ok","database":"ok","agentsOnline":1,...}
curl http://127.0.0.1:8080/metrics
```

- `/metrics` is Prometheus text. Without `METRICS_TOKEN` it is loopback-only; with
  a token require `Authorization: Bearer <token>`.
- Metrics contain aggregate counts only (users/hosts/sessions/security events/
  uptime), no user identifiers or secrets.
- Admin → Monitoring, Reports, Audit and Sessions are the UI equivalents.
- A degraded DB returns HTTP 503 from `/health`; do not restart blindly—check
  PostgreSQL first.

## 2. Logs and diagnostics

- Demo/process logs: `.data/phase7-demo/*.log`; API access logs are disabled by
  default. Never enable request-body logging in production.
- Secret scan before sharing logs:

```powershell
grep -RInE "(SESSION_SECRET|BEGIN (RSA|OPENSSH|EC|PGP) PRIVATE KEY|np_csrf|authorization: bearer|password=|token=)" .data/*.log
```

- The Phase 3 scan found no secret-shaped values in demo logs. Treat the output
  as sensitive if a hit appears; rotate the affected secret.
- Diagnostics: `pnpm -r typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e`;
  update/backup evidence under `docs/execution/`.

## 3. Backup and restore

- Encrypted DB: `scripts/backup/backup-db.ps1 -Database netplus_demo -Encrypt -RetainDays 14`.
- Encrypted config: `scripts/backup/backup-config.ps1 -ConfigPath .env,<agent-config> -Encrypt`.
- Restore only into a `_restore`/`_test` database:
  `scripts/backup/restore-db.ps1 -DumpFile <file.gpg> -TargetDatabase netplus_restore_test -Force`.
- Config restore writes to a review directory and never overwrites live secrets.
- Tested drill (2026-12-08): users/apps/audit/migrations = 1|4|262|21 on both
  sides; config SHA-256 matched. See `docs/BACKUP_RESTORE.md`.
- Retention: DB/config scripts prune by days; file-transfer spool has a
  retention sweeper; session recordings have their own retention. Off-host
  copies are an operator responsibility.

## 4. Alerts and host health

- Channels: SMTP and generic webhook (`docs/NOTIFICATIONS.md`); credentials are
  environment-only and never readable through the settings API.
- Events include `host.offline`, `host.reconnected`, login lockout, launch
  failure and unexpected session end. The local SMTP sink is a dev fixture only.
- Admin → Alerts displays the delivery ledger. A “sent” SMTP status is server
  acceptance, not inbox delivery.

## 5. Updates

- Verifier/staging/apply core: `docs/UPDATES.md`; 105 focused tests passed on
  2026-12-09.
- Signing keys are Ed25519 update keys, separate from control-plane and host
  keys. Test/ephemeral keys are not production identity.
- Update flow: sign manifest → verify/serve → agent stages → apply core.
- **Real MSI apply, service restart and previous-version restore are BLOCKED**
  on a real InstallerRunner/service adapter, trusted signing and a clean VM.
  Never execute an unverified manifest/artifact.
- Authenticode: no production certificate; lab signatures are
  `SIGNED_UNTRUSTED_LAB`. `Get-AuthenticodeSignature` `Valid` is required for a
  trusted release.

## 6. Release bundle

- Candidate bundle (2026-12-09):
  `release/netplus-0.1.0-pre-219ce38cb72a-20261208T210919Z-phase3-2026-12-09`
- 353,124,729 bytes; 63 files; `sha256sum -c checksums.sha256` → **exit 0,
  62 OK**.
- Contains SBOM (193 components), dependency/licence inventory, lockfile,
  audit evidence/manifest and known limitations.
- **Unsigned**, installer clean-VM matrix not run. The Electron client is retired (2026-12-23); Electron artifacts mentioned in this historical snapshot are no longer built. The current tree has upgraded i18next to 26.3.4 (0 advisories); this historical bundle predates that change. It is a pre-release candidate,
  **not Gate B**.

## 7. Resource limits

- Session: instance limits, idle/max duration, capture FPS/quality/scale.
- File transfer: 5 active transfers/session, per-session quota, 256 MB hard
  ceiling, extension allow-list, optional fail-closed scan hook.
- H.264: one ffmpeg process per session, 8 MB AU buffer cap, 10 s startup,
  backpressure drops frames, libx264 default.
- WebSocket: bounded buffered amount and adaptive quality ladder; snapshot
  registries are process-local (single control plane).
- Shared folders: transactional quota and ACLs; no drive redirection.

## 8. Incident quick paths

| Symptom | First checks | Action |
|---|---|---|
| Host offline | `/health` agentsOnline, Admin Hosts | Check agent process/logs, network, enrollment key; do not delete host rows |
| Session stuck | Admin Sessions + audit | Terminate session; verify agent cleanup; capture logs |
| DB degraded | `/health` 503, PostgreSQL logs | Stop writes, restore/repair DB, then restart API |
| Update failed | apply-state/journal, audit, stage marker | Do not retry blindly; quarantine; use documented rollback only after verification |
| Security alert | Audit/security events, IP denials, lockouts | Preserve logs, revoke sessions/devices, rotate secrets |
| Release check failed | `checksums.sha256`, manifest/signature | Do not deploy; rebuild/sign; verify with the pinned key |

## 9. Gate status

- **Gate B: NOT PASSED.** Windows service/worker, WDAC, credential vault,
  trusted MSI, clean-VM lifecycle and real update apply/rollback are incomplete.
- Phase 0 Gate A and the updater/staging/apply core tests are green; they do not
  substitute for the blocked evidence.
