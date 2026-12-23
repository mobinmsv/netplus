# Evidence — clean upgrade, global install and personal-host fixes (2026-12-21)

Host: Windows 11 (`MOBIN`, LAN IP at install time `192.168.1.14`), NetPlus 0.1.0-beta.2
(unsigned BUILD ONLY), installed for all users in `C:\Program Files\NetPlus`.

## What was installed

- New Beta Setup built with `installer/windows/build-installers.ps1 -ReleaseDir .data/release-20261221 -Beta -BuildMsi -BetaCompression zip/1`:
  - `installer/windows/NetPlus-Beta-Setup-x64.exe` — 213,800,360 bytes,
    SHA-256 `c8c202cb61bb63dd61079faf302c6815463dff3036f39ffb2aceb9b91e8973bb` (unsigned).
  - `installer/windows/NetPlus-Host-Agent-x64.msi` — 88,924,460 bytes,
    SHA-256 `a31422253b00a3fff01425fe74b9236e057278133be2470827ee320fcee9711b` (unsigned).
  - `installer/windows/SHA256SUMS` and `installer-manifest.json` updated to `0.1.0-beta.2`.
  - `NetPlus-Server-Setup-x64.exe` was not rebuilt (follow-up 2026-12-23: rebuilt with the firewall-order fix and refreshed hashes; see `docs/evidence/installer-rebuild-2026-12-23.md`).
- The installer was rebuilt twice after failures exposed packaging/startup issues:
  1. Cached `head-hoisted` node_modules (from `-ReuseDeps`) predated the `ldapts` dependency,
     so the installed API crashed with `ERR_MODULE_NOT_FOUND: ldapts`. Fixed by a clean
     dependency install (no `-ReuseDeps`) and rebuild.
  2. Cold first startup of the API took ~104 s while the health check waited 90 s. Raised
     `Wait-HttpOk` for the API from 90 s to 240 s and suppressed the installer failure
     message box in silent mode, then rebuilt and reran.

## Previous state (before upgrade)

- Installed product files:
  - `C:\Program Files\NetPlus` (Beta 0.1.0-beta.1; API/TLS/host-agent services were not the
    active binaries).
  - `D:\Apps\NetPlus Server` (Server 0.1.0; registered `NetPlusAPI`, `NetPlusTLS` services).
  - A stale `NetPlusHostAgent` service and `C:\ProgramData\NetPlusHostAgent` data directory.
- A manual in-memory demo API (`node apps/api/dist/index.js`, PID 1696) was serving `:8080`
  against a disposable demo PostgreSQL cluster (`55439`) and the old bundle, which is why
  `/computers` called the missing `/api/v1/portal/computers` route (404). It was stopped
  before installation, so the installed service now owns `:8080`.
- Persistent installation database: `C:\ProgramData\NetPlus\database` (PostgreSQL 16.9,
  port 55432). Preflight counts:
  - `users=1`, `applications=13`, `hosts=1`, `sessions=37`, `audit_events=1564`,
    `schema_migrations=9`, latest `009_update_releases.sql`.
  - Active previously installed `SESSION_SECRET` hash (D:\ Server `.env`):
    `sha256:5af3c7a7c625fdff6b23751f98c1296e4de18733b85985e9eaad8bd6736f476f`.
  - Logical backup: `C:\ProgramData\NetPlus\backup-pre-upgrade-20261221.dump` (140,830 bytes,
    `pg_dump` exit 0).

## Upgrade/install result

- Elevated silent install (`/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /SILENTINI=...`)
  with LAN HTTP mode on port 8080, DB port 55432, public host `MOBIN`:
  - Installer exit code `0`.
  - `C:\Program Files\NetPlus\install-result.json`:
    `status=ok`, `"NetPlus Beta installed. Open http://MOBIN:8080/"`,
    log `C:\ProgramData\NetPlus\logs\install-20261221-225400.log`.
  - Install log: legacy `D:\Apps\NetPlus Server` uninstaller exit 0 and leftover files
    removed; existing embedded PostgreSQL cluster preserved; seed `created=false`; migration
    `MIGRATIONS_APPLIED 0 SKIPPED 29`; `.env` written; `NetPlusAPI` installed/started;
    `NetPlusTLS` removed; API health passed; firewall rule `NetPlus Beta (TCP 8080)`
    (LocalSubnet only) added; `Installation completed successfully`.
- Services:
  - `NetPlusPostgres` Running/Automatic — `C:\Program Files\NetPlus\postgres\bin\pg_ctl.exe runservice -N NetPlusPostgres -D C:\ProgramData\NetPlus\database -w`.
  - `NetPlusAPI` Running/Automatic — `C:\Program Files\NetPlus\service\NetPlusAPI.exe`.
  - `NetPlusTLS` absent (HTTP mode), `NetPlusHostAgent` absent (retired Session-0 service).
- Cleanup/preservation:
  - `D:\Apps\NetPlus Server`, `C:\ProgramData\NetPlusHostAgent`,
    `C:\Program Files\NetPlusHostAgent` removed.
  - `NetPlusBeta` old payload directories replaced (`[InstallDelete]` + fresh copy).
  - Temporary `upgrade.env`/`legacy-upgrade.env` backups removed after success.
  - Database preserved and migrated: counts identical (`users=1`, `applications=13`,
    `hosts=1`, `sessions=37`, `audit_events=1564`) with `schema_migrations=29`,
    latest `029_personal_hosts.sql`; `pg_isready` accepting connections.
  - Session secret preserved from the previous active install (same SHA-256 hash
    `5af3c7a7…`), so existing encrypted values (e.g. the administrator's TOTP secret) remain
    decryptable and the pre-upgrade `pg_dump` backup exists.
  - Installed payload hashes match the release artifacts: `server/api/dist/index.js`,
    `server/web/dist/index.html`, `host-agent/dist/index.js`, `NetPlusHostAgent.exe`.
  - `install-manifest.json`: version `0.1.0-beta.2`, `publicOrigin http://MOBIN:8080`,
    `httpPort 8080`, `bindAll true`, `lanHttp true`, `databaseMode embedded-postgresql-16.9`,
    `databasePort 55432`, `healthCheck passed`, services `NetPlusPostgres`, `NetPlusAPI`.

## Global access checks

- Install location is per-machine `C:\Program Files\NetPlus`; `icacls` shows
  `BUILTIN\Users:(I)(RX)` inherited on the install directory.
- Shortcuts are in the All Users Start Menu folder
  `C:\ProgramData\Microsoft\Windows\Start Menu\Programs\NetPlus` (Users RX):
  - `NetPlus Host Agent.lnk` → `C:\Program Files\NetPlus\NetPlusHostAgent.exe` (launcher, no
    PowerShell); old `Configure NetPlus Host Agent`, `Stop NetPlus Host Agent` and
    `NetPlus Host Agent (this Windows session)` shortcuts are gone.
  - `NetPlus Administration`, `NetPlus User Portal`, `NetPlus Diagnostics`, `NetPlus Service
    Manager`, `Repair NetPlus`, `NetPlus Documentation`, `Uninstall NetPlus` remain (admin
    server lifecycle tools still use the maintained scripts).
- Service runs as LocalSystem; API bound to `0.0.0.0:8080`; firewall rule
  `NetPlus Beta (TCP 8080)` enabled, Allow, profile Any, port 8080, remote `LocalSubnet`.
- HTTP checks (no proxy):
  - `http://127.0.0.1:8080/health` → 200
  - `http://192.168.1.14:8080/health` → 200; `/computers` → 200
  - `http://MOBIN:8080/health` → 200 (the earlier `192.168.1.74` address was stale; the
    current Wi-Fi address is `192.168.1.14`)
  - `/computers` → 200 HTML with new asset `assets/index-B1btZ6c-.js`
  - `/api/v1/portal/computers` → **401** (route exists; requires login) — no longer 404
  - `/api/v1/portal/applications`, `/api/v1/portal/sessions`,
    `/api/v1/host-pairings/<uuid>`, `/api/v1/admin/hosts`, `/api/v1/auth/me` → 401.
- Note: the old installer logged a benign warning that the portal health probe
  `http://MOBIN:8080/health` failed before the firewall rule is added (the rule used to be
  added after the health phase); the internal health check passed and post-install LAN
  access is verified above. The firewall ordering was fixed on 2026-12-23
  (`docs/evidence/installer-rebuild-2026-12-23.md`), but on this multi-address host the
  installer's PowerShell 5.1 portal probe can still warn while `curl`/internal health
  and LAN access return 200.

## Code changes verified

- Per-host application availability:
  - `apps/host-agent/src/remoteapp-sync.ts` now registers only executables that exist on the
    host (`filterInstalledRemoteAppEntries` + `statSync().isFile()`) and reports only those in
    `syncedPaths`; stale registry keys for absent apps are removed.
  - `tests/unit/host-management.test.ts` covers the presence filter.
  - `tests/integration/rdp-launch.test.ts` covers selecting only a host that has the app and
    failing with `REMOTEAPP_NOT_READY` when no host has it; also asserts `hostName`.
- Launch/RDP credential UX:
  - `RdpLaunchResponse` includes `hostName`; `RdpSessionPage` shows the server-resolved
    Windows account (`DOMAIN\user`) and host as read-only summary and asks only for the
    Windows password (username/domain inputs removed).
  - Targeted unit/integration run: 4 files, 16 tests passed.
  - Playwright mocked specs against the installed frontend: 13 passed
    (`rdp-ironrdp-page.spec.ts`, `portal-multi-session.spec.ts`, `ux-redesign.spec.ts`).
- `pnpm -r typecheck` passed before the build; API/web/host-agent builds produced the
  release artifacts used for the installer.

## Honest limitations

- Builds remain **unsigned** (`signed: false`); no Authenticode or clean-VM install/rollback
  acceptance was performed. The Beta Setup was compiled with `zip/1` for this install run
  (213.8 MB; default remains `lzma2/fast` in the build script).
- Server Setup (`NetPlus-Server-Setup-x64.exe`) and Electron artifacts were not rebuilt
  during this install run. Follow-up 2026-12-23: Server/Beta/MSI rebuilt with the
  firewall-order fix (`docs/evidence/installer-rebuild-2026-12-23.md`); Electron desktop
  client retired (removed from the development/release path).
- The native host-agent launcher GUI was not exercised end to end on a clean VM; only its
  compile and `--stop` smoke were verified earlier.
- Existing reported platform limits remain unchanged (single Windows 11 host, no RDS/CAL
  multi-user isolation, protected/DRM surfaces, TURN/WAN, drive/virtual printer, independent
  pentest, `RDP_GATEWAY_CAPABILITY_TRUTH.productAvailable=false`).
