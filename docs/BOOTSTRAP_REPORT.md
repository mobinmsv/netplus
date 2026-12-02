# Bootstrap Report — NetPlus Environment Audit

**Audit time:** 2026-12-02 17:15 +03:30 (Asia/Tehran)  
**Host:** Windows 11 Pro 10.0.22000.2538, Intel Core i5-3360M (4 logical), 7.9 GB RAM  
**Repo:** `D:\Desktop\Codes\Projects\netplus`, branch `main`, HEAD `af5f9e30708f42889b11ff8c9353591fd6453cab` (4 commits, 0 remotes)  
**Method:** read-only commands only. No installs, service/firewall/UAC/antivirus/license changes, no reboot, no source edits. The working tree was being modified by another session during the audit; versions below are the snapshot at audit time.

> **Status note (2026-12-02, later):** the REA MCP timeout recorded in this audit was repaired; `opencode mcp list` now reports `rea connected` with 207 tools, and lawful static analysis of the signed TSplus bootstrappers was performed. See `research/REA_SETUP_REPORT.md`. Other bootstrap findings are unchanged.

## Verdict

- The core development loop is operational: Node 22.20.0, pnpm 8.6.11, PostgreSQL 16rc1, Git 2.41.0, TypeScript 5.9.3. `pnpm typecheck` passes and `pnpm test:unit` passes 27/27.
- The host-agent native dependencies load from prebuilt binaries without MSVC: `koffi` 3.4.0, `node-screenshots` 0.2.8, `sharp` 0.35.6 (libvips 8.18.8).
- Browser/E2E tooling is present: Playwright 1.65.2 with Chromium 1234, Chrome 158, and 2 tests discovered.
- The Electron desktop client is installed (Electron 45.6.0, electron-builder 26.0.12); no packaged artifact exists yet.
- The real gaps are packaging, signing and the isolated Windows lab — not daily development.
- One configuration hazard: the global `script-shell=powershell.exe` (PowerShell 5.1) breaks package scripts containing `&&`. This was confirmed on the Electron `check` script; `pnpm db:setup` uses the same pattern.

## Tool matrix

### Core runtime and repository

| Tool | Detected version / path | Status | Actually needed? | Safe install / source | Blockers / notes |
|---|---|---|---|---|---|
| Node.js | 22.20.0 — `C:\Program Files\nodejs\node.exe` | PRESENT | YES (now) | nodejs.org (already installed) | `engines.node >=22` satisfied |
| npm / corepack | npm 10.9.9 / corepack 0.34.0 | PRESENT | Indirect | Bundled with Node | — |
| pnpm | 8.6.11 — `C:\Users\mobinrgb\AppData\Roaming\npm\pnpm.cmd` | PRESENT | YES (now) | `corepack enable` or `npm i -g pnpm@8.6.11` | Matches `packageManager`; old major, upgrade is a repo decision |
| TypeScript | 5.9.3 (workspace) | PRESENT | YES (now) | devDependency | — |
| Git | 2.41.0.windows.3 — `C:\Program Files\Git\cmd\git.exe` | PRESENT | YES (now) | git-scm.com | 0 remotes: no off-machine backup or CI |
| Python | 3.13.7 on PATH (Hermes venv); 3.12.9, 3.9, 3.11.15 also available | PRESENT | OPTIONAL (docs/research) | python.org; `winget install --id Python.Python.3.12` | Active Hermes venv has no `setuptools`; Python 3.12 has 80.9.0 |
| uv | 0.11.27 — `C:\Users\mobinrgb\AppData\Local\hermes\bin\uv.exe` | PRESENT | OPTIONAL | astral.sh/uv; `winget install --id astral-sh.uv` | — |
| Spec Kit (`specify`) | 1.4.7.dev0 — `C:\Users\mobinrgb\.local\bin\specify.exe` | PRESENT | YES (spec workflow) | github.com/github/spec-kit | `.specify` initialized with the OpenCode integration; 9 `speckit.*` commands |
| Graphify | 0.9.124 — `C:\Users\mobinrgb\.local\bin\graphify.exe` | PRESENT | OPTIONAL (navigation) | see `docs/CODE_GRAPH.md` | Graph rebuilt during the audit: 1417 nodes / 3711 edges / 81 communities from HEAD + dirty tree; counts can drift with concurrent edits |
| REA | MCP `rea-agents@6.7.0` configured; `opencode mcp list` → `rea failed: Request timed out`; `reverse-engineer-anything` skill available; no `rea` CLI | PARTIAL | OPTIONAL | `npx -y rea-agents@6.7.0 mcp` (already configured) | Runtime TSplus analysis blocked by no isolated VM; MCP client timeout needs diagnosis |
| OpenCode | v2.2.5 | PRESENT | Agent runtime | opencode.ai | — |

### Build, test and browser

| Tool | Detected version / path | Status | Actually needed? | Safe install / source | Blockers / notes |
|---|---|---|---|---|---|
| Vitest | 3.2.4 | PRESENT | YES (now) | devDependency | `pnpm test:unit`: 27/27 passed |
| Playwright | 1.65.2; Chromium 1234 + headless shell + ffmpeg + winldd (701 MB) in `C:\Users\mobinrgb\AppData\Local\ms-playwright` | PRESENT | YES (E2E) | `pnpm exec playwright install chromium` | Config uses system Chrome channel; `--list` shows 2 tests |
| Chrome / Edge | Chrome 158.0.8127.37; Edge 159.0.4402.13 | PRESENT | Chrome YES; Edge OPTIONAL | google.com/chrome; microsoft.com/edge | — |
| Electron | 45.6.0 — `apps\electron-client\node_modules\electron\dist\electron.exe` | PRESENT | YES (desktop client) | `pnpm install` (already installed) | Scaffold present; no packaged artifact |
| electron-builder | 26.0.12 project-local; 26.15.3 global | PRESENT | YES (packaging) | devDependency | NSIS 3.0.4.1 is cached; builds are unsigned |
| Docker / Compose | CLI 29.8.2 / Compose v5.6.0; `com.docker.service` Stopped; daemon unreachable | PARTIAL | OPTIONAL | Docker Desktop | `docker info` fails; local Postgres is used instead |
| WSL2 | 3.0.5.0; Ubuntu Running; docker-desktop Stopped | PRESENT | OPTIONAL | Windows feature / Store | Not used by the core loop |
| PostgreSQL | 16rc1 client/server — `C:\Program Files\PostgreSQL\16rc1\bin\psql.exe`; service `postgresql-x64-16rc1` Running; `pg_isready` accepting | PRESENT | YES (now) | enterprisedb.com/downloads | 16rc1 is a pre-release; plan a GA upgrade (16.x/17.x) |
| Databases | `netplus` 9.5 MB; `netplus_test` 11 MB | PRESENT | YES (now) | `createdb -U postgres ...` | Integration tests destructively reset `netplus_test` |
| winget | 1.29.250 | PRESENT | Install source | App Installer | Source update failed at audit time; search used cached metadata |

### Windows packaging, native tooling and virtualization

| Tool | Detected version / path | Status | Actually needed? | Safe install / source | Blockers / notes |
|---|---|---|---|---|---|
| .NET SDK | None; runtime 6.0.36 only | MISSING | LATER (WiX v4/v5, dotnet tools) | `winget install --id Microsoft.DotNet.SDK.8` | Not needed for the Node/TS stack |
| MSVC / VS Build Tools | Absent: no `vswhere`, `cl` or `MSBuild`; `Program Files\Microsoft Visual Studio\2022` is empty | MISSING | LATER (native builds) | `winget install --id Microsoft.VisualStudio.2022.BuildTools --override "--wait --quiet --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"` | Large install; prebuilt native deps work today |
| Windows SDK / signtool | Absent: `Windows Kits\10\Include` missing; no `signtool` | MISSING | LATER (signing/native) | `winget install --id Microsoft.WindowsSDK.10.0.22000` | Required together with a code-signing certificate |
| CMake / Ninja | Absent | MISSING | LATER (native builds) | `winget install --id Kitware.CMake`; `winget install --id Ninja-build.Ninja` | Only needed for native components |
| Rust / Cargo | Absent | MISSING | NO (current stack); LATER if native media is chosen | `winget install --id Rustlang.Rustup` | Not required for Node/TS |
| WiX / Inno / NSIS | Not found on PATH or common install paths; electron-builder cache has NSIS 3.0.4.1 | MISSING | WiX/Inno LATER (host-agent MSI); NSIS only for Electron | `winget install --id WiXToolset.WiXToolset`; `winget install --id JRSoftware.InnoSetup`; `winget install --id NSIS.NSIS` | No signing certificate; no isolated service test host |
| Code-signing certificate | None in `Cert:\CurrentUser\My`; no `signtool` | MISSING | LATER (signed installers/updates) | CA-issued OV/EV certificate; test certificate only for a lab | Blocks T-007 and signed updates |
| Hyper-V | `vmms`, `vmcompute`, `hns` Running; hypervisor detected | PRESENT | YES (isolated lab) | Windows feature (already enabled) | 0 VMs; only 7.9 GB RAM |
| VM / ISO / RDS | 0 VMs; no ISO found in Downloads or D: root; no RDS/VM lab (per `BLOCKERS.md`) | BLOCKED | YES (critical) | Microsoft Evaluation Center; developer.microsoft.com Windows VMs | Licensing/RAM; do not install on the production workstation |
| Windows Sandbox | `WindowsSandbox.exe` absent; feature state not queried (requires elevation) | MISSING | OPTIONAL | Windows feature | Not a substitute for RDS/VM isolation |
| PowerShell / script-shell | 5.1.22000.2538; `pwsh` absent; `script-shell=powershell.exe` in `~/.npmrc` | PRESENT | YES (now) | Built-in | `&&` package scripts fail; `pnpm db:setup` is affected |

## Commands run and actual results

| Command | Result |
|---|---|
| `node --version` | `v22.20.0` |
| `pnpm --version` | `8.6.11` |
| `git --version` | `git version 2.41.0.windows.3` |
| `git rev-parse --is-inside-work-tree` / `git rev-list --count HEAD` / `git remote` | `true` / `4` / empty (0 remotes) |
| `python --version` / `py -0p` | `3.13.7` / 3.13, 3.12, 3.9, 3.11.15 available |
| `uv --version` / `uv tool list` | `0.11.27` / `graphifyy 0.9.124`, `specify-cli 1.4.7.dev0` |
| `specify --version` | `1.4.7.dev0` |
| `graphify --version` / `graphify-out/GRAPH_REPORT.md` | `0.9.124` / 1417 nodes, 3711 edges, 81 communities |
| `opencode mcp list` | animorio, browse, vibefarsi connected; `rea failed: Request timed out` |
| `psql --version` / `pg_isready` / `show server_version` | `16rc1` / `:5432 - accepting connections` / `16rc1` |
| `docker --version` / `docker compose version` / `docker info` | `29.8.2` / `v5.6.0` / cannot connect to `dockerDesktopLinuxEngine` |
| `dotnet --list-sdks` / `dotnet --list-runtimes` | none / `6.0.36` (NETCore + WindowsDesktop) |
| `rustc --version`, `cargo --version`, `cmake --version`, `ninja --version` | command not found (all four) |
| `vswhere`, `cl`, `msbuild` / `Windows Kits\10\Include` | not found / missing |
| `candle`, `light`, `iscc`, `makensis` | not found (all four) |
| `signtool` / `Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert` | not found / none |
| `electron --version` / `electron-builder --version` | `v45.6.0` / `26.0.12` |
| `pnpm exec playwright --version` / `playwright test --list` | `1.65.2` / 2 tests in 2 files |
| `pnpm typecheck` | Scope 6/7; api, host-agent and web typechecks Done |
| `pnpm test:unit` | 27 passed (3 files) |
| Native module load (`koffi`, `node-screenshots`, `sharp`) | koffi 3.4.0; node-screenshots exports; sharp libvips 8.18.8 |
| `Get-VM` / `Get-Service vmms` / `systeminfo` | 0 VMs / Running / hypervisor detected |
| `winget --version` / `winget search` | `1.29.250` / IDs verified (WiX, Inno, NSIS, CMake, Ninja, Rustup, .NET SDK 8, VS Build Tools, Windows SDK 22000) |
| `npm ping` / `curl https://vibefarsi.ir/mcp` / `curl https://github.com` | PONG 1011 ms / HTTP 405 (reachable) / HTTP 200 |
| Disk / store sizes | C: 17.6 GB free; D: 66.4 GB free; pnpm store 2.7 GB; Playwright 701 MB |

## Highest-value missing tools

1. **Isolated Windows VM + Windows ISO + RDS/VM licensing.** The single highest-value gap. Hyper-V is enabled, but there are 0 VMs and no ISO; 7.9 GB RAM is tight. This blocks TSplus runtime analysis (B-01), RDP (B-02), OS-level isolation (B-05), multi-user sessions (B-06) and T-016.
2. **Code-signing certificate + Windows SDK/signtool.** Blocks the signed host-agent MSI and signed updates (T-007). A CA-issued OV/EV certificate is procurement; a self-signed certificate is acceptable only for an isolated lab.
3. **WiX Toolset 3.14 (standalone) or .NET SDK 8 + WiX v4/v5; Inno Setup as an alternative.** Required to produce the host-agent installer. Electron's NSIS target can use electron-builder's cached NSIS 3.0.4.1; that does not cover the Windows service/MSI.
4. **MSVC Build Tools + Windows SDK + CMake + Ninja.** Needed only when native components are built (FreeRDP/Guacamole-class RDP, native media/WebRTC, or rebuilding `koffi`/`node-screenshots`/`sharp`). Current prebuilt binaries load successfully, so this is not blocking the current agent.
5. **Docker daemon.** Optional; local PostgreSQL is used. Start Docker Desktop manually only if containerized integration/CI is wanted. Do not change the service configuration as part of this audit.
6. **Linux/macOS build runners for Electron.** `dist:linux` and `dist:mac` cannot be produced reliably from this Windows host; use CI runners for those targets.
7. **`setuptools` in the build Python.** Only needed for a node-gyp fallback rebuild. Python 3.12 already has setuptools 80.9.0; the active Hermes 3.13 venv does not.
8. **Git remote/CI.** Not a tool install, but the repository has 0 remotes and 4 local commits. This is the highest operational risk after the VM/signing gaps.

## Verified corrections applied to existing docs

- `docs/ENVIRONMENT.md`
  - OS build corrected to `10.0.22000.2538`.
  - Hyper-V wording corrected to “services running (`vmms`), 0 VMs, no ISOs”.
  - Python row clarified: PATH Python is the Hermes venv (3.13.7); 3.12.9 is also available.
  - REA row corrected: MCP `rea-agents@6.7.0` is configured but `opencode mcp list` currently reports `rea failed: Request timed out`; the skill is available and there is no `rea` CLI.
  - Playwright row corrected: Chromium 1234 and headless shell are downloaded; the config uses system Chrome.
  - Electron row corrected: 45.6.0 + electron-builder 26.0.12 installed in `apps/electron-client`; no packaged artifact yet.
  - Missing-capabilities list extended with the absent native/packaging toolchain and the 0-remote repository.
- `docs/TOOLCHAIN.md`
  - Electron constraint corrected: installed 45.6.0 + electron-builder 26.0.12; no packaged artifact.
  - Playwright note corrected: Chromium browsers downloaded; system Chrome channel.
  - Added the prebuilt-native-dependency fact and the MSVC/Windows SDK/CMake/Ninja gap.
  - Added the `script-shell=powershell.exe` / `&&` hazard and the PostgreSQL 16rc1 pre-release advisory.

## Blockers and caveats

- **B-01/B-02/B-05/B-06/T-016 remain blocked** by the absence of an isolated Windows VM/ISO and RDS/VM licensing. Hyper-V is enabled, but no VM exists and RAM is 7.9 GB.
- **T-007 remains blocked** by the absence of a code-signing certificate and an isolated Windows service test host. WiX/Inno are also absent.
- **`pnpm db:setup` is at risk under the current global shell config.** The script is `tsx src/db/migrate-cli.ts && tsx src/db/seed-cli.ts`; PowerShell 5.1 does not support `&&`. The same pattern failed on `pnpm --filter @netplus/electron-client run check`. It was not executed here to avoid a database mutation. Safe workaround (user-level, not applied): `pnpm config set script-shell cmd.exe`, or run the migrate and seed commands separately.
- **PostgreSQL 16rc1 is a pre-release.** It is functional and the test databases exist, but a GA upgrade should be planned as a controlled change.
- **Docker daemon is stopped** (`com.docker.service` Stopped; no Docker Desktop process). This is not a blocker for the current local-Postgres test path.
- **winget source refresh failed** during the audit (“Failed in attempting to update the source: winget”), although cached search results and IDs were available. Run `winget source update` before relying on installs.
- **C: has only 17.6 GB free** (D: has 66.4 GB). VS Build Tools + Windows SDK are large; check disk space or choose an alternate install location before adding them.
- **Concurrent work was in progress** (untracked `apps/electron-client`, `.opencode/agents`, `scripts/lab`, `tests/e2e/electron.spec.ts`, and modified specs/research files). This audit did not modify source, specs or `.project-state`.
- An untracked `nul` artifact exists in the repo root (Windows reserved name). It was not touched; do not commit it.
