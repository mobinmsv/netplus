# NetPlus Windows Installer

Status: **BUILD ONLY / UNSIGNED**. Built on this workstation from the current
workspace sources. It has not been accepted on a clean Windows VM and is not
production-ready.

## Artifact

| Artifact | Size (bytes) | SHA-256 | Signature |
|---|---:|---|---|
| `installer/windows/NetPlus-Setup-x64.exe` | `362654720` | `6cd7cdcb5aa0af3f4b9e8796946fece50dc93e205b098b2fcc281530da9ba6cd` | NotSigned |

`NetPlus-Setup-x64.exe` replaces the former Beta Setup, Server Setup and Host Agent MSI.
The Inno Setup definition and WiX sources were removed; the delivery is now:

- a tiny native `.NET Framework` C# bootstrapper (`Bootstrapper.cs`) with a
  `requireAdministrator` manifest and embedded payload archive;
- the installer UI itself is a frameless **Electron HTML/CSS/JS wizard** in
  `installer/windows/installer-app/` using the VibeFarsi «کاغذ / Paper» theme
  and bundled Vazirmatn font — no Inno/WiX wizard pages, default Windows
  components, or default-looking dialogs;
- a single shared Electron runtime is staged once and reused for both the
  installer and the installed **NetPlus Manager** (the installer copies its
  runtime and swaps in the Manager app layer), keeping the single exe close to
  its previous size while removing all Inno/WiX dependencies;
- the payload contains the API, portal, portable Node.js, PostgreSQL 16,
  Caddy, WinSW, host-agent runtime, scripts, notices, docs, and the Manager app;
- the installer app embeds `install-payload.ps1` and `uninstall-netplus.ps1` in
  `resources/app/embedded-scripts.cjs` and materializes them under
  `%LOCALAPPDATA%\NetPlus\installer\scripts`, so setup does not depend on loose
  `.ps1` files surviving in the extracted temp runtime.

No code signing is configured; the artifact is `NotSigned`.

## Installer flow

The custom HTML wizard uses three pages (plus review) for server modes:

1. **Installation type** — Server + Host Agent (full), Server only, or Host Agent only.
   Includes folder pickers (browse buttons) for the install and data directories.
2. **Network and ports** — loopback HTTP, LAN HTTPS through Caddy, or insecure LAN HTTP;
   hostname, API/HTTP port, embedded PostgreSQL port, HTTPS port, optional certificate/key
   PEM fields (each with a browse button), start-services and trust-local-CA options.
3. **Initial administrator** — username (3–20 ASCII letters/digits/._-) and password
   confirmation; login is username-based everywhere; no email fields exist.
4. **Review and install** — live log and result. The initial password is held in memory
   only for the seed call and removed immediately afterwards.

Installation itself is performed by `installer-app/scripts/install-payload.ps1` (elevated):

- stops old NetPlus services/processes and cleans previous application directories while
  preserving `C:\ProgramData\NetPlus`;
- copies the shared Electron runtime into `{app}\manager` and swaps in the Manager app;
- copies common scripts/runtime/notices and `{app}\node_modules`;
- copies server payload (PostgreSQL, API, portal, Caddy, WinSW, docs) and/or host-agent app;
- checks/installs RDP Wrapper automatically on Windows client editions (full/host-agent modes) with `-Status` before and after; skips on Server OS (native multi-session) and server-only mode;
- runs `cleanup-legacy-host-agent.ps1` and, for server modes, the existing
  `install-server.ps1` with a restricted temporary JSON config (no admin email; username
  only), which creates the database, applies migrations (including
  `031_remove_email.sql`), seeds the username-based administrator, writes `.env` and
  services, and starts/health-checks them;
- creates Start Menu shortcuts (`NetPlus Manager`, host-agent shortcut when applicable,
  portal URL file, uninstall) and registers an Apps & Features uninstall entry.

Uninstall uses `scripts/uninstall-netplus.ps1` (calls `uninstall-server.ps1`, disconnects
the scheduled task, removes shortcuts/registration, deletes the install directory after
exit, and preserves `C:\ProgramData\NetPlus` unless `-RemoveData` is passed).

## Build

Prerequisites: Windows 10/11 x64, Git, Node.js 22, pnpm 8.6.11, the production hoisted
dependency tree under `.data/installer-build/head-hoisted` (or allow the script to create
it), and the bundled build tools under `.data/installer-tools/`. No elevation is needed
to build; the in-box `.NET Framework` C# compiler and `tar.exe` create the bootstrapper
and archive. Inno Setup and WiX are no longer used.

```powershell
pnpm --filter @netplus/api build
pnpm --filter @netplus/web build
pnpm --filter @netplus/host-agent build
pnpm --filter @netplus/desktop-manager build
powershell -NoProfile -ExecutionPolicy Bypass -File installer/windows/build-installers.ps1 -ReleaseDir .data/release-20261223 -ReuseDeps
```

The script stages payload from the current workspace builds (API, portal, host-agent),
copies the production hoisted `node_modules`, bundles `bootstrap.ts`/`enroll-agent.ts`
with esbuild, stages the custom installer app, embeds the compressed runtime+payload in
the native bootstrapper, and writes `SHA256SUMS` and `installer-manifest.json`.
`-Sign` still runs the optional Authenticode lab/real signing script; default is unsigned.

## Server install details

The environment and service behavior is unchanged from the previous unified installer
except username-only identity and the custom front end:

- `.env` and data files are written under restricted ACLs; secrets are generated on the
  host and never logged or stored in the installer config;
- HTTPS is terminated by bundled Caddy; plain HTTP remains an explicit insecure evaluation
  mode and runs the API with `NODE_ENV=development` because production refuses
  `COOKIE_SECURE=false`;
- services are registered with WinSW and started/checked before success is reported;
- no email address or SMTP settings are requested, stored or used; notifications are
  webhook-only (`/api/v1/admin/notifications`).

## Verified vs open

Verified in this build cycle: workspace typecheck and builds; targeted unit tests for
notifications/LDAP/OIDC config; integration tests for notifications (webhook-only),
OIDC username provisioning, directory login, personal hosts, host folders; custom
installer UI Playwright smoke (pages, browse buttons, paper theme/font, no page errors);
final exe checksum and `NotSigned` signature; PowerShell AST parse of installer scripts.

Not verified / open: clean-VM install, upgrade, rollback, host-only install and uninstall
of the custom exe; real elevated click-through of the Windows UAC prompt and file dialogs
in the custom installer; live install of the rebuilt installer over the running host;
OIDC/LDAP against real Entra/AD; code signing; RDS/CAL multi-user isolation; TURN/WAN;
independent penetration test. The historical `BUILD_EVIDENCE.md` and older release
bundles describe earlier Inno/WiX/signing work and must not be read as this delivery's
acceptance.

Do not describe this file as signed or production-ready.
