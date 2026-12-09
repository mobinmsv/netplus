# NetPlus Windows Installers

Status: **BUILD ONLY / UNSIGNED**. These artifacts were built from the current
release bundle on a development workstation. They were not installed as Windows
services, were not tested on a clean machine, and are not production-ready.

## Artifacts

| Artifact | Path | Purpose |
|---|---|---|
| Server installer | `installer/windows/NetPlus-Server-Setup-x64.exe` | Inno Setup wizard: API, portal, bundled host-agent payload (configuration optional), portable Node.js, Caddy TLS, WinSW services, PostgreSQL bootstrap, Start Menu shortcuts, uninstall/repair |
| Host-agent MSI | `installer/windows/NetPlus-Host-Agent-x64.msi` | WiX per-machine MSI: host agent, portable Node.js, WinSW service registration, Start Menu configure/uninstall shortcuts |
| Existing Electron client | `release/.../artifacts/electron/NetPlus-Client-Setup-x64.exe`, `NetPlus-Client-Portable-x64.exe` | Kept unchanged; not rebuilt by this work |

`SHA256SUMS` lists the three installer files currently in
`installer/windows` and now matches their actual bytes. The existing Electron
artifacts are listed with repository-relative locations in
`installer-manifest.json` (they are not copied into `installer/windows`).
**The Beta EXE, Server EXE and Host MSI are mixed historical builds, all
unsigned; this is not a production release and was not clean-VM accepted.**

This workspace absolute paths:

- `D:\Desktop\Codes\Projects\netplus\installer\windows\NetPlus-Server-Setup-x64.exe`
- `D:\Desktop\Codes\Projects\netplus\installer\windows\NetPlus-Host-Agent-x64.msi`
- `D:\Desktop\Codes\Projects\netplus\release\netplus-0.1.0-pre-28160024899e-20261202T172151Z\artifacts\electron\NetPlus-Client-Setup-x64.exe`
- `D:\Desktop\Codes\Projects\netplus\release\netplus-0.1.0-pre-28160024899e-20261202T172151Z\artifacts\electron\NetPlus-Client-Portable-x64.exe`

## Built artifacts (this build)

| Artifact | Size (bytes) | SHA-256 | Signature |
|---|---:|---|---|
| `NetPlus-Server-Setup-x64.exe` | 65,508,263 | `01b999da67c8c7d4546899722141ef6623431b2bf4aecfc2d27d64ff9e104521` | NotSigned |
| `NetPlus-Host-Agent-x64.msi` | 53,237,518 | `56cf645ff410e8216771e19e23009199008e8f273eaf328929f57a19ade05886` | NotSigned |
| `NetPlus-Client-Setup-x64.exe` (existing) | 115,308,037 | `d5dc3356148e2e5ac2ef949adb4309b9868330cf735fada24f37f921778b1f25` | NotSigned |
| `NetPlus-Client-Portable-x64.exe` (existing) | 115,094,793 | `5abdadc614f946ce3d9f32c7d730155a90dc6c6e9abb714bd962801c08094e7e` | NotSigned |

Build timestamp: 2026-12-02T22:09:04Z (release bundle
`netplus-0.1.0-pre-28160024899e-20261202T172151Z`).

## Build tools actually used

All tools were installed without disabling security and without winget/choco.

| Tool | Version | Path | Install command |
|---|---|---|---|
| .NET SDK | 8.0.428 | `.data/installer-tools/dotnet` | `dotnet-install.ps1 -Channel 8.0 -InstallDir <path> -NoPath` |
| WiX Toolset | 5.0.2 (dotnet tool) | `.data/installer-tools/wix5` | `dotnet tool install wix --version 5.0.2 --tool-path <path>` |
| WiX UI extension | 5.0.2 | `.data/installer-tools/.wix/extensions/WixToolset.UI.wixext/5.0.2/wixext5/WixToolset.UI.wixext.dll` | `wix extension add WixToolset.UI.wixext/5.0.2` |
| Inno Setup | 7.1.1 | `.data/installer-tools/inno` | `innosetup-7.1.1-x64.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /CURRENTUSER /DIR=<path>` |
| Node.js | 22.20.0 | bundled in installers | official `node-v22.20.0-win-x64.zip` |
| WinSW | 2.14.2 | bundled as `NetPlusAPI.exe`, `NetPlusTLS.exe`, `NetPlusHostAgent.exe` | official `WinSW-x64.exe` |
| Caddy | 2.11.9 | bundled in server installer | official `caddy_2.11.9_windows_amd64.zip` |
| esbuild | 0.27.7 | repository `node_modules` | used only to bundle installer helpers |

WiX Toolset 7.0.1 was initially installed as a dotnet tool but not used: its
build requires accepting the Open Source Maintenance Fee EULA. WiX 5.0.2 is
used instead and is open source. No fee was accepted.

## Build

Prerequisites:

- Windows 10/11 x64.
- Git, Node.js 22, pnpm 8.6.11.
- The release bundle under `release/` must already exist (`scripts/release/build-release.ps1`).
- The build tools above under `.data/installer-tools/`.
- No elevation is required to build.

Command:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File installer/windows/build-installers.ps1 -ReuseDeps
```

`-ReuseDeps` reuses `.data/installer-build/head-hoisted` (production dependency
tree installed from the HEAD lockfile with `node-linker=hoisted`). Omit it to
reinstall dependencies into the temp workspace.

The script:

1. extracts HEAD manifests and sources with `git archive`;
2. installs production dependencies from `pnpm-lock.yaml` into a **temp** hoisted
   workspace, never into the live workspace;
3. stages the release bundle, Node.js, Caddy, WinSW and notices;
4. bundles `bootstrap.ts` and `enroll-agent.ts` with esbuild;
5. compiles the Inno Setup EXE and the WiX MSI;
6. writes `SHA256SUMS` and `installer-manifest.json`.

### Manual compile commands used for this build

```powershell
# Server EXE
.data\installer-tools\inno\ISCC.exe `
  "--define=PayloadDir=D:\Desktop\Codes\Projects\netplus\.data\installer-build\staging" `
  "--define=OutputDir=D:\Desktop\Codes\Projects\netplus\installer\windows" `
  installer\windows\NetPlus-Server.iss

# Host-agent MSI
$env:DOTNET_ROOT = "D:\Desktop\Codes\Projects\netplus\.data\installer-tools\dotnet"
.data\installer-tools\wix5\wix.exe build installer\windows\NetPlus-HostAgent.wxs `
  -arch x64 -d ProductVersion=0.1.0 `
  -ext "D:\Desktop\Codes\Projects\netplus\.data\installer-tools\.wix\extensions\WixToolset.UI.wixext\5.0.2\wixext5\WixToolset.UI.wixext.dll" `
  -d "PayloadDir=D:\Desktop\Codes\Projects\netplus\.data\installer-build\staging\host-agent" `
  -o "D:\Desktop\Codes\Projects\netplus\.data\installer-build\NetPlus-Host-Agent-phase3-0.1.0-x64.msi"
```

**2026-12-07:** the checked-in MSI is still the old 32-bit build. A current-payload
x64 0.1.0/0.1.1 pair was built under `.data/installer-build` and statically
verified (`x64;1033`, `ProgramFiles64Folder`, current `dist/index.js` and
`configure-host-agent.ps1` hashes). Do not replace the delivery artifact until
the clean-VM matrix passes; see `BUILD_EVIDENCE.md`.

## Server installer design

Wizard fields:

- install directory (Inno standard page);
- loopback vs all-interface binding;
- public hostname and HTTP port;
- PostgreSQL URL, optional database creation, migrations/seed;
- initial administrator email and password (masked, confirmation, >= 12 chars);
- HTTPS with bundled Caddy or HTTP (insecure evaluation mode);
- HTTPS port and optional certificate/key PEM paths (blank = Caddy internal CA);
- start services, add firewall rule, trust Caddy local CA (all explicit).

Post-install actions (`scripts/install-server.ps1`):

- validates the payload and writes `server/api/.env` with an ACL restricted to
  SYSTEM and Administrators;
- runs `bootstrap.js --create-database` (optional), `--check`, then `--seed`
  (migrations + first administrator) or `--migrate`;
- writes a random 48-byte session secret;
- writes WinSW XML for `NetPlusAPI` and, in HTTPS mode, `NetPlusTLS` (Caddy);
- installs and starts the services with WinSW;
- writes a `.url` shortcut target and `install-manifest.json`;
- optionally adds a Domain/Private inbound firewall rule;
- deletes the temporary wizard config containing the administrator password.

TLS: Caddy terminates HTTPS and reverse-proxies to `127.0.0.1:<httpPort>`.
The default `tls internal` certificate is encrypted but not trusted by browsers
until its local CA is trusted (optional, explicit checkbox).

HTTP mode is explicitly insecure: the API refuses `COOKIE_SECURE=false` in
production, so the installer runs it with `NODE_ENV=development`. Use HTTPS for
anything real.

Start Menu: NetPlus Portal, NetPlus Server Console, Repair NetPlus Server,
Configure NetPlus Host Agent (files are installed; enrollment is optional), Uninstall NetPlus Server.
Uninstall is registered in Apps & Features. Data under `C:\ProgramData\NetPlus`
is intentionally kept on uninstall.

## Host-agent MSI design

- WiX 5 per-machine MSI, `WixUI_InstallDir`.
- Installs `host-agent` app, shared portable Node.js, a hoisted production
  `node_modules`, WinSW, scripts and notices.
- Registers `NetPlusHostAgent` as a **demand-start** WinSW service using the
  MSI `ServiceInstall`/`ServiceControl` tables (no custom action DLL).
- Does **not** start the service during MSI install: enrollment needs a one-time
  token created by a NetPlus administrator. Run **Configure NetPlus Host Agent**
  from the Start Menu; the script enrolls through the LocalSystem service
  account, writes the DPAPI-protected agent config, removes the token from the
  service XML, and sets the service to automatic start.
- Uninstall stops and removes the service; agent config/logs under
  `C:\ProgramData\NetPlusHostAgent` are kept for manual cleanup.

This avoids putting the enrollment token in MSI properties and MSI logs.

## Tested vs not tested

| Area | Status | Evidence |
|---|---|---|
| Inno Setup 7.1.1 compile, full payload | PASS | `inno-server-build4.log`; 65,508,263-byte EXE |
| WiX 5.0.2 compile, full payload | PASS | `wix-agent-build3.log`; 53,237,518-byte MSI |
| Host-agent MSI administrative extraction (`msiexec /a`, no service) | PASS | 8,273 files, including `node.exe`, native `.node` binaries, service wrapper, scripts |
| MSI `ServiceInstall`/`ServiceControl` rows | PASS | `wix msi decompile` |
| Bootstrap helper: create DB, migrate, seed | PASS | disposable `netplus_installer_test`; dropped afterwards |
| Packaged API with hoisted `node_modules` | PASS | `GET /health` returned HTTP 200 |
| Packaged host-agent module resolution | PASS | `koffi`, `sharp`, `node-screenshots`, `ws`, `zod` loaded |
| `install-server.ps1 -DryRun` (`.env`, WinSW XML, Caddyfile) | PASS | no service installed; test DB dropped |
| Inno BUILD TEST variant silent install/uninstall (minimal payload, no post-install, per-user) | PASS | exit 0; files and Start Menu shortcuts created; uninstall removed directory/group |
| PowerShell AST parse of installer scripts | PASS | six scripts |
| Authenticode check | PASS (unsigned) | both artifacts `NotSigned` |
| Full production server install with elevation | NOT RUN | would install services; prohibited in this session |
| Service creation/start/stop and recovery | PASS (one host, 2026-12-07) | `scripts/windows/test-host-agent-service.ps1`: demand-start LocalSystem service registered, stopped and started again, removed |
| HTTPS browser login and Caddy trust | NOT RUN | requires a running install |
| Host-agent enrollment and service start | PASS (one host, 2026-12-07) | one-time token enrolled a real host; the service logged `connected to control plane` and the server recorded `connected_at`/`last_seen_at` |
| Host-agent MSI uninstall | PASS with a leftover | product, service and payload removed; `service\NetPlusHostAgent.xml` (written by the configure step, not an MSI component) remains |
| Firewall rule creation | NOT RUN | explicit opt-in at install time |
| Production uninstall | NOT RUN | only the BUILD TEST variant was uninstalled |
| Clean Windows VM test | NOT RUN | not available |
| Upgrade, downgrade, rollback | NOT RUN | not implemented/tested |
| PostgreSQL server installation | NOT DONE | PostgreSQL 14+ is an external prerequisite |
| Code signing / timestamping | NOT DONE | no certificate; nothing was signed |
| Manual wizard walkthrough | NOT RUN | wizard pages compile; only silent build variant was exercised |

## Blockers and residual gaps

- Unsigned: no Authenticode certificate; Windows SmartScreen will warn.
- PostgreSQL 14+ is not bundled; the installer configures a connection and can
  create the database but does not install the server.
- No clean-machine, elevated, full-payload install/uninstall or service
  lifecycle test has been performed.
- Host-agent MSI installs files and a demand-start service; enrollment is a
  post-install step requiring a one-time token created by an administrator.
- Services run as LocalSystem by default; no dedicated low-privilege account.
- HTTP mode is explicitly insecure and runs the API with
  `NODE_ENV=development` because the API refuses `COOKIE_SECURE=false` in
  production.
- The Caddy internal CA is not trusted by browsers unless the installer's
  explicit trust option is selected.
- The packaged dependency tree is a hoisted production tree from the HEAD
  lockfile, not a minimized per-application dependency set.
- WiX 7.0.1 was avoided because its build requires accepting the Open Source
  Maintenance Fee EULA; WiX 5.0.2 is used.
- Inno Setup and .NET SDK are build-time tools installed under
  `.data/installer-tools`; a clean build machine must install them first.

## Verification

```powershell
Get-FileHash -Algorithm SHA256 installer\windows\NetPlus-Server-Setup-x64.exe
Get-FileHash -Algorithm SHA256 installer\windows\NetPlus-Host-Agent-x64.msi
Get-AuthenticodeSignature installer\windows\NetPlus-Server-Setup-x64.exe
```

Do not describe these files as signed or production-ready.

## One-click host pairing (no token)

"NetPlus Host Agent (this Windows session)" in the Start Menu starts a browser
pairing request:

1. it stops a running per-user agent and, when elevated, the
   `NetPlusHostAgent` service, and archives the old per-user `agent.json`;
2. the agent opens `https://<server>/admin/host-pairings/<id>` and prints the
   same link;
3. an administrator with `hosts.enroll` approves it (a fresh password/TOTP
   step-up is required);
4. the agent writes a new config and connects automatically.

On the server, pairing a machine whose hostname already exists **replaces that
host in place**: the host ID stays stable (assignments survive) and the old
public key stops working immediately. Manual launch always pairs again; the
login autostart shortcut (`-Autostart`) reuses the saved config and never
re-pairs.

If the launcher is not elevated it cannot stop the installed service. The
service then keeps presenting the old key and is rejected by the control plane.
Stop it once from an elevated shell:

```powershell
Stop-Service NetPlusHostAgent -Force
Set-Service NetPlusHostAgent -StartupType Manual
```

The agent log lives in `%LOCALAPPDATA%\NetPlus\logs`; the approval link is also
written to `<config>.pairing-url` until it is approved.

## Troubleshooting: service says `unknown_host`

If the agent service logs `disconnected (4004 unknown_host)` after the control
plane database was reset or the host was deleted, the local `agent.json` is a
stale enrollment. The per-session launcher above replaces it without a token.

For the Windows service identity, re-enroll with a new one-time token (elevated
PowerShell):

```powershell
cd <install-dir>\scripts
.\configure-host-agent.ps1 -ServerUrl http://127.0.0.1:8080 -ForceReenroll
```

The script stops the service, moves the old config to
`agent.json.bak-<timestamp>`, performs the one-time enrollment through the
service account, removes the token from the service XML and restarts the
service in normal mode. Without `-ForceReenroll` the script deliberately only
restarts the existing enrollment, which is why entering a new token appeared to
do nothing.

Verify with:

```powershell
Get-Service NetPlusHostAgent
Get-Content C:\ProgramData\NetPlusHostAgent\logs\NetPlusHostAgent.err.log -Tail 20
```

The server must be the control plane that owns the new token; `127.0.0.1:8080`
is the local demo. Do not paste tokens into logs or chat.
