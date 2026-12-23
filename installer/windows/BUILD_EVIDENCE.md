> **Historical build evidence (2026-12-02) and current delivery artifacts are mixed.** The current delivery artifacts were rebuilt on 2026-12-23 from `release-20261221` and are unsigned: Beta `34af791…`, Server `a7581f5…`, Host MSI `5c3963f…` — verify them with `installer/windows/SHA256SUMS` and `installer-manifest.json`. The hashes below describe an older build and must not be used to verify the current delivery files. No clean-VM or production acceptance is claimed. The Electron desktop client was retired on 2026-12-23; Electron references below are historical.

# Installer Build Evidence (2026-12-03)

This file records what was actually executed for the BUILD ONLY installers.
It is not a clean-machine acceptance report.

## Tool installation

| Tool | Version | Command |
|---|---|---|
| .NET SDK | 8.0.428 | `powershell -File dotnet-install.ps1 -Channel 8.0 -InstallDir .data/installer-tools/dotnet -NoPath` |
| WiX | 5.0.2 | `dotnet tool install wix --version 5.0.2 --tool-path .data/installer-tools/wix5` |
| WiX UI extension | 5.0.2 | `wix.exe extension add WixToolset.UI.wixext/5.0.2` |
| Inno Setup | 7.1.1 | `innosetup-7.1.1-x64.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /CURRENTUSER /DIR=.data/installer-tools/inno` |
| Node.js | 22.20.0 | official `node-v22.20.0-win-x64.zip` (SHA256 matches `SHASUMS256.txt`) |
| WinSW | 2.14.2 | official `WinSW-x64.exe` |
| Caddy | 2.11.9 | official `caddy_2.11.9_windows_amd64.zip` |

WiX 7.0.1 was installed first but not used: WiX 7 requires accepting the Open
Source Maintenance Fee EULA. WiX 5.0.2 is used instead.

## Dependency staging

- `git archive HEAD` extracted manifests and sources into
  `.data/installer-build/head-hoisted` and `.data/installer-build/source-snapshot`.
- `pnpm install --prod --frozen-lockfile` ran in the temp workspace with
  `node-linker=hoisted`, so the packaged `node_modules` contains real files,
  not pnpm junctions.
- No changes were made to the live `apps/`, `package.json`, `pnpm-lock.yaml` or
  `apps/api/migrations`.

## Compiles

- Inno Setup: `installer/windows/NetPlus-Server.iss` compiled successfully with
  `--define=PayloadDir=... --define=OutputDir=...`. Log:
  `.data/installer-build/inno-server-build4.log`.
- WiX: `installer/windows/NetPlus-HostAgent.wxs` compiled successfully with
  `WixToolset.UI.wixext` and `Codepage=65001`. Log:
  `.data/installer-build/wix-agent-build3.log`.
- WiX MSI administrative extraction (`msiexec /a /qn`) succeeded without
  installing the service; 8,273 files were extracted, including `node.exe`,
  `host-agent\dist\index.js`, `scripts\configure-host-agent.ps1`,
  `service\NetPlusHostAgent.exe`, and the native `koffi.node`, sharp and
  node-screenshots binaries.
- `wix msi decompile` on the MSI found the `ServiceInstall` and
  `ServiceControl` rows for `NetPlusHostAgent` (demand start, LocalSystem).

## Runtime checks

- Packaged API run from the hoisted tree:
  `node dist/index.js` with `PORT=18080`, `DATABASE_URL=...netplus_installer_test`;
  `GET /health` returned `HTTP/1.1 200 OK`.
- Bootstrap helper against a disposable PostgreSQL database:
  `--create-database` (created `netplus_installer_test`),
  `--migrate` (1 applied), `--seed` (admin created, `must_change_password=true`).
  The test database was dropped afterwards.
- `install-server.ps1 -DryRun` against the test database wrote
  `server/api/.env`, `NetPlusAPI.xml`, `NetPlusTLS.xml` and `Caddyfile` without
  installing services. The `.env` parsed correctly with dotenv; the session
  secret and database URL were not printed.
- Packaged host-agent resolved `koffi`, `sharp`, `node-screenshots`, `ws` and
  `zod` from the hoisted tree.
- PowerShell AST parser accepted all six installer scripts.

## Installer install/uninstall test

Because the production server installer requires elevation and would install
services, a **BUILD TEST** variant was compiled with:

```
--define=BuildPrivileges=lowest
--define=BuildDefaultDir=C:\Users\<user>\AppData\Local\NetPlusServerBuildTest4
--define=BuildCompression=none
--define=BuildOutputBase=NetPlus-Server-BUILDTEST2
--define=SkipPostInstall=1
```

It was run with `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART` into a per-user
directory. Result: exit 0, all expected files present (server API, web, node,
Caddy, service wrappers, scripts, notices, host-agent app), Start Menu shortcuts
created. The uninstaller ran with `/VERYSILENT` and removed the directory and
Start Menu group; no service was installed. This test used a minimal payload to
validate the Inno script, not the full 65 MB payload.

## Unsigned status

```
Get-AuthenticodeSignature installer\windows\NetPlus-Server-Setup-x64.exe
  Status: NotSigned
Get-AuthenticodeSignature installer\windows\NetPlus-Host-Agent-x64.msi
  Status: NotSigned
```

## Final artifacts verified

| Artifact | Bytes | SHA-256 | Authenticode |
|---|---:|---|---|
| `NetPlus-Server-Setup-x64.exe` (current delivery) | 65,555,862 | `2d1a279b75553de9d1de00e93cda4538f23c4e911e19f06f4b6960b59f496ea0` | NotSigned |
| `NetPlus-Host-Agent-x64.msi` (current delivery) | 53,249,806 | `379d00961559394ff50bf8a5eb55f372a56180f9f22f571e71de312a8dba23db` | NotSigned |

`sha256sum -c installer/windows/SHA256SUMS` now passes for the three current installer files, but they are unsigned and mixed-build; passing checksums does not imply a release.
`installer-manifest.json` also records the existing Electron installers with
repository-relative paths and hashes. No services were created by this work
(`Get-Service NetPlus*` returned nothing), and the temporary test installers and
extraction directories were removed. The build cache under
`.data/installer-build` remains only as local, gitignored build evidence/cache.

## Real-artifact signing rehearsal (2026-12-07)

`sign-windows-artifacts.ps1` was run against copies of the three delivery
artifacts (originals untouched, still `NotSigned`). Tool: `signtool.exe`
10.0.26100.9457; throwaway lab certificate
`CN=NetPlus Lab Code Signing (UNTRUSTED)`, thumbprint
`2BD5C3521A77D94F854249C3638EBD0B9215075D`, `-AllowUntrustedLab -SkipTimestamp`
(no RFC3161 timestamp, self-signed root not trusted).

| Artifact copy | Signed bytes | Signed SHA-256 (truncated) | Result |
|---|---:|---|---|
| `NetPlus-Server-Setup-x64.exe` | 65,557,712 | `e2bb6dd6d4ae26e7…` | `SIGNED_UNTRUSTED_LAB` |
| `NetPlus-Host-Agent-x64.msi` | 53,256,192 | `b4207df5942031bd…` | `SIGNED_UNTRUSTED_LAB` |
| `NetPlus-Beta-Setup-x64.exe` | 137,663,272 | `1f4c765cffe7a99c…` | `SIGNED_UNTRUSTED_LAB` |

Report (git-ignored): `.data/code-signing/real-artifacts/report.json`.
Current delivery hashes for the unsigned originals:
`NetPlus-Server-Setup-x64.exe` `2d1a279b…`, MSI `379d0096…`, Beta
`75bf7e50…` (137,661,420 B). This is pipeline evidence only: no trusted
signature, timestamp or clean-VM install exists.

## Host-agent MSI service lifecycle acceptance (2026-12-07)

`scripts/windows/test-host-agent-service.ps1` ran the full lifecycle once in an
elevated PowerShell on this Windows 11 host, against the local dev control
plane (`http://127.0.0.1:8080`). Artifact:
`installer/windows/NetPlus-Host-Agent-x64.msi`, 53,249,806 B, SHA-256
`379d00961559394ff50bf8a5eb55f372a56180f9f22f571e71de312a8dba23db`.

All steps passed (report: `.data/host-agent-service-acceptance/report.json`,
git-ignored; the checked-in harness reproduces it):

| Step | Result |
|---|---|
| remove previous product/stale service | msiexec exit 0; registration gone |
| install MSI silently | msiexec exit 0 |
| service registration | `NetPlusHostAgent`, LocalSystem, demand start |
| service binary | `C:\Program Files (x86)\NetPlus Host Agent\service\NetPlusHostAgent.exe` |
| enroll through the service | one-time token accepted, host `1442d02a-775d-42b4-8023-e04cced67a95` |
| control-plane connection | agent logged `connected to control plane`; server recorded `connected_at`/`last_seen_at` |
| post-enroll start type | automatic |
| stop / start | both reached the requested state |
| uninstall | product and service removed |

Findings recorded, not fixed here:

- The shipped MSI installs **32-bit** (`Program Files (x86)`) while the repo
  `NetPlus-HostAgent.wxs` targets `ProgramFiles64Folder`: the artifact predates
  the current source and must be rebuilt before release. Its payload also
  predates the `NETPLUS_ENROLL_TOKEN` support in
  `scripts/configure-host-agent.ps1`, so the acceptance copied the current
  script over the installed one (the uninstall then removed it).
- Uninstall leaves `service\NetPlusHostAgent.xml`, which the configure step
  writes at runtime and the MSI does not own. Removing the empty folder needs
  elevation.
- `hosts` is unique on `(org_id, hostname)` and the agent has no hostname
  override, so reinstalling on a machine whose host row still exists returns
  409 `HOSTNAME_EXISTS` until an administrator deletes the host.

This is a one-host acceptance, not a clean VM, reboot, upgrade, repair or
rollback test, and the Session 0 service still cannot capture or drive an
interactive desktop.

## Not tested

- clean Windows VM install or uninstall;
- service creation/start/stop under a real elevated install;
- browser login through the installed HTTPS portal and Caddy trust;
- PostgreSQL installation (it is a prerequisite, not bundled);
- upgrade/rollback;
- signed or timestamped artifacts.

## Phase 3 rebuild (2026-12-07) — x64 MSI, not installed

Source changes: `build-installers.ps1` now passes `-arch x64` and a numeric
`-ProductVersion`; the WXS takes `ProductVersion` as a build variable. A reviewed
`RemoveFile` rule for `service\NetPlusHostAgent.xml` was removed because it
deleted the XML during MajorUpgrade and could leave the enrolled service unable
to start; the generated XML now survives upgrades and is documented uninstall
residue. `configure-host-agent.ps1` restricts `ProgramData\NetPlusHostAgent` to
SYSTEM/Administrators after elevation, checks `icacls`, sets the owner and
rejects a reparse-point directory.

The existing `.data\installer-build\staging\host-agent` payload was refreshed
from the current `apps/host-agent/dist/index.js` (SHA-256
`43401b57658b88ff641b66f15db373e0e072fdf10527b08ec316a9727ab60de2`) and the
current `configure-host-agent.ps1` (SHA-256
`35a23998a5112f3aa79baf798b0a006bb88bc9971f0d6edc7b3a4c71bae4ee51`), then two
MSIs were compiled with WiX 5.0.2 + UI extension 5.0.2:

| Version | Size | SHA-256 |
|---|---:|---|
| 0.1.0 | 54,333,857 | `48474e7909d577326e0e9047ebba570e27bdcb85a0628a5b1ade810bda43af3e` |
| 0.1.1 | 54,333,857 | `ba885ec4089dbaa681c7da7a6f8778ed627812294f391df4d980aa7d09c5c9cd` |

Both Summary Templates are `x64;1033`; the decompiled packages contain
`ProgramFiles64Folder`. There is intentionally no `RemoveFile` for the generated
service XML (it broke MajorUpgrade); the XML survives upgrades and is documented
uninstall residue.
The delivery artifact `installer\windows\NetPlus-Host-Agent-x64.msi` is still the
old 32-bit (`Intel;1033`) 2026-12-03 build (`379d0096…`) and must not be used as
clean-install evidence.

**Server 2022 Eval clean lifecycle (2026-12-07):** from a verified no-product
state, the x64 0.1.0 install exited 0 (demand-start service, x64 root,
`node.exe`/`dist` present), reboot survival passed, 0.1.1 upgrade exited 0 with
`DisplayVersion=0.1.1`, repair restored a deleted `node.exe`, and uninstall
exited 0 with the service removed and no product-file residue. Only the
documented generated `service\NetPlusHostAgent.xml` (37 B + directory) remains.
A dirty-VM first attempt exited 1603 because a newer build was already present;
that was contamination, not a clean-install failure. The green confirmation run has `ok=true`; the earlier clean JSON's `ok=false`
was only the old preflight scoring. Evidence: `.data\windows-lab\evidence\phase4-msi-matrix-2026-12-07-clean.json`
and the committed script `scripts\windows\run-host-agent-msi-matrix.ps1`.

Not done: clean-VM-image acceptance (the VM has RDS/lab state), API reachability
from the guest, enrollment, service capture, or trusted signing. The MSIs are
unsigned (`Authenticode NotSigned`); the lab self-signed pipeline is separate and
untrusted.

Administrative extraction of the 0.1.0 x64 MSI (`msiexec /a … /qn
TARGETDIR=.data\installer-build\msi-admin-010b`) exited 0 and extracted to
`PFiles64\NetPlus Host Agent` (not `Program Files (x86)`). The extracted
`host-agent\dist\index.js` SHA-256 is
`43401b57658b88ff641b66f15db373e0e072fdf10527b08ec316a9727ab60de2` and the
extracted `scripts\configure-host-agent.ps1` SHA-256 is
`35a23998a5112f3aa79baf798b0a006bb88bc9971f0d6edc7b3a4c71bae4ee51`, exactly the
current source. No `NetPlusHostAgent.xml` exists before first configure; the
absence of a RemoveFile rule was verified by decompiling the MSI.
