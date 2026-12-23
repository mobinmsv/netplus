# Evidence — installer rebuild with firewall-order fix (2026-12-23)

Host: Windows 11 (`MOBIN`), build workstation. NetPlus `0.1.0-beta.2` payload from
release bundle `.data/release-20261221`. All artifacts remain **UNSIGNED / BUILD ONLY**.

## Change

- `installer/windows/scripts/install-server.ps1`: moved the firewall rule block
  before the health-check block, so the LocalSubnet rule is created before any API or
  portal probe.
- Added `tests/unit/install-server-script.test.ts` asserting the firewall rule
  precedes the portal health probe. TDD: failed before the move
  (`expected 48361 to be less than 46861`), passed after.
- `install-server.ps1` parses cleanly under Windows PowerShell.
- Reinstall log on 2026-12-23 confirms firewall rule `NetPlus Beta (TCP 8080)` is
  added at 03:38:26 before the portal probe; the portal probe warning still appeared
  at 03:39:15 because PowerShell 5.1 `Invoke-WebRequest` to `http://MOBIN:8080/health`
  does not return on this multi-address host while `curl.exe` and the internal
  `http://127.0.0.1:8080/health` probe return 200. This is a probe/name-resolution
  limitation, not a missing firewall rule; LAN access is verified.

## Rebuilds

Commands (with `-ReuseDeps`; temp workspace staged from `.data/release-20261221`,
scripts/launcher from the current worktree):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File installer/windows/build-installers.ps1 `
  -ReleaseDir .data/release-20261221 -ReuseDeps

powershell -NoProfile -ExecutionPolicy Bypass -File installer/windows/build-installers.ps1 `
  -ReleaseDir .data/release-20261221 -Beta -BuildMsi -BetaCompression zip/1 -ReuseDeps
```

| Artifact | Size (bytes) | SHA-256 | Authenticode | Compile |
|---|---:|---|---|---|
| `NetPlus-Server-Setup-x64.exe` | 90,396,481 | `a7581f570bfc14e4dbb361e3fdf790ef2791ef5dd88ed54fddb463038200f7f1` | NotSigned | Inno Setup, 222.5 s |
| `NetPlus-Beta-Setup-x64.exe` | 213,804,595 | `34af791ef40b51958cb844f6bed96c503649f1e3367e8f9c588c3e751c6ba316` | NotSigned | Inno Setup, 287.9 s |
| `NetPlus-Host-Agent-x64.msi` | 88,920,364 | `5c3963f37815e9cb4080a9eafb52adf24cff34d10c17e183d3893010a630ab98` | NotSigned | WiX 5.0.2 |

- Staged `server/scripts/install-server.ps1` is byte-identical to the worktree script
  (firewall rule at line 939, portal probe at line 977).
- `sha256sum -c installer/windows/SHA256SUMS` passes for all three files.
- `installer-manifest.json` was merged to list all three artifacts (version
  `0.1.0-beta.2`, sourceRelease `release-20261221`, status `UNSIGNED/BUILD_ONLY`).
- Logs: `.data/installer-build/server-design-build.log`, `.data/installer-build/beta-design-build.log`.

## Installed upgrade verification (2026-12-23)

- Rebuilt the three artifacts again from the current workspace after the design and
  monitoring fixes (same sizes/hashes above) and ran the Beta Setup silently against
  the existing global install:
  `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /SILENTINI=<temp>` (temporary ini
  removed after; LAN HTTP mode, public host `MOBIN`, port `8080`, DB port `55432`).
- `INSTALL_EXIT=0`; `install-result.json` status `ok`; log
  `C:\ProgramData\NetPlus\logs\install-20261223-033750.log`:
  `MIGRATIONS_APPLIED 0 SKIPPED 29`, firewall rule added, API health passed,
  `Installation completed successfully`.
- Services `NetPlusPostgres` and `NetPlusAPI` Running/Automatic. Active
  `SESSION_SECRET` hash unchanged (`5af3c7a7…`). Installed API `index.js` hash
  `dc4b89aa…` matches workspace/release; installed web index references the new
  `assets/index-DBxl7-V4.js`.
- Endpoints after upgrade: `http://127.0.0.1:8080/health` 200,
  `/api/v1/health` 200, `/api/v1/admin/monitoring/metrics` without session 401,
  `/metrics` from loopback 200 (LAN remains loopback-only).

## Verification performed

- `pnpm exec vitest run tests/unit/install-server-script.test.ts tests/unit/update-manifest.test.ts tests/unit/sign-update-script.test.ts tests/unit/agent-updater.test.ts` — 4 files, 43 tests passed.
- `pnpm -r typecheck` — pass.
- `pnpm verify:matrix` — pass (129 rows, 20/48/25/23/10/1/2, 52.7%).
- `sha256sum -c installer/windows/SHA256SUMS` — 3/3 OK.
- PowerShell parser on `install-server.ps1` — OK.
- Full `pnpm test` was first attempted on the system PostgreSQL and timed out at
  1800 s with integration timeouts/`ECONNRESET`. A second run on a disposable
  PostgreSQL cluster completed with **980 passed + 12 skipped / 132 files**; the last
  3 integration files (`host-binding`, `personal-hosts`, `rdp-launch`) hit 180 s hook
  timeouts / `ETIMEDOUT` after the temporary cluster became unreachable near minute 17.
  Re-running those 3 files alone on a fresh disposable cluster passed **9/9** (logs:
  `.data/test-full-2026-12-23.log`, `.data/integration-3-retry.log`). This is recorded
  as not a single all-green full run.

## Honest limitations

- Clean-VM install/reboot/upgrade/rollback acceptance is still **BLOCKED** (lab VM off;
  host had ~1.3 GB free RAM and cannot safely run the Server 2022 VM). The Beta Setup
  was installed on the existing host as an in-place upgrade; Server Setup and Host MSI
  were not installed.
- Production Authenticode signing remains **BLOCKED** (no CA certificate/HSM);
  all three artifacts report `NotSigned`.
- Launcher GUI enrollment/autostart acceptance on a clean VM remains unverified;
  launcher source compiled into all artifacts.
