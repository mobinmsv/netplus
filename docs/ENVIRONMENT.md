> **Historical bootstrap snapshot (2026-12-02).** Current lab/status is in `AGENTS.md`, `docs/COMPATIBILITY_MATRIX.md`, `docs/WINDOWS_LAB_STATUS.md` and `.project-state/`. The Server 2022 Evaluation VM (`NP-LAB-BASE`) and RDS grace exist; Inno Setup/WiX build tools are present under `.data/installer-tools`; the repo has 150+ commits and GitHub workflows; Electron EXEs are stale and unsigned. The bullets below describe the bootstrap day and are not all current.

# Environment

Captured: 2026-12-02

## Host

| Item | Value |
|---|---|
| OS | Microsoft Windows 11 Pro, version 10.0.22000 (build 22000.2538, 21H2), 64-bit |
| CPU | Intel Core i5-3360M @ 2.80 GHz, 4 logical processors |
| RAM | 7.9 GB |
| Hypervisor present | Yes — Hyper-V services running (`vmms`), **0 VMs, no ISOs** available |
| Disk | D: 391 GB total, ~67 GB free at bootstrap |
| Shell | Git Bash + Windows PowerShell 5.1 |

## Toolchain

| Tool | Version | Notes |
|---|---|---|
| Node.js | 22.20.0 | LTS-compatible |
| npm | 10.9.9 | used indirectly by pnpm |
| pnpm | 8.6.11 | workspace manager |
| TypeScript | 5.9.3 | strict, ESM |
| Python | 3.13.7 on PATH (Hermes venv); 3.12.9 also installed | docs/research tooling; active venv lacks `setuptools` |
| uv | 0.11.27 | installed Spec Kit |
| Git | 2.41.0.windows.3 | repo initialized |
| PostgreSQL | 16rc1 (client/server) | localhost, `netplus` + `netplus_test` |
| Docker | 29.8.2 | daemon **not running**; not required |
| .NET | runtime 6.0.36 only; **no SDK** | host agent is Node-based; no C# build |
| Spec Kit | 1.4.7.dev0 | initialized with `--integration opencode` |
| VibeFarsi MCP | reachable + configured | official remote MCP added to the OpenCode config; design rules/components/theme fetched |
| REA | MCP `rea-agents@6.7.0` connected (207 tools, protocol 2025-11-25) + `reverse-engineer-anything` skill v42; local CLI 6.7.0 not on PATH; Ghidra 12.1.4 + JDK 21 user-local, managed TSplus PE rejected | portable/static analysis available; runtime TSplus analysis blocked by no isolated VM |
| Playwright | 1.65.2 (@playwright/test); Chromium 1234 + headless shell downloaded | Portal E2E passed 19:36; Electron source E2E passed 20:06 after the dependency upgrade; accessibility/axe/mobile 5 passed + 1 skipped at 19:40 (0 serious/critical). Config uses system Chrome channel; Electron spec is skipped unless `E2E_ELECTRON=1` and must not run concurrently with the full suite. |
| Electron | 45.6.0 + electron-builder 26.0.12 installed in `apps/electron-client` | sandboxed source shell; unsigned NSIS + portable EXEs were rebuilt at 20:10 after the dependency upgrade and exist under `apps/electron-client/release`; the final final Phase 4 bundle includes them. Packaged smoke passed; no install/uninstall test. |

## Database

- Development: `postgres://postgres@localhost:5432/netplus` (local trust).
- Test: `postgres://postgres@localhost:5432/netplus_test` (destructively reset by tests).
- Migration ledger: `schema_migrations` with SHA-256 checksums.
- The local DB is development data; do not treat any seeded password as production material.

## Network / safety

- API bound to `127.0.0.1:8080` in development.
- No public exposure, no firewall changes, no RDP port changes.
- Real agent connected over loopback HTTP for the verified session.
- TSplus bootstrappers were downloaded to the excluded research folder; they were **not executed**.

## Missing capabilities relevant to the project

- Isolated/clean Windows VM image for production acceptance (the Evaluation RDS lab exists but is not a licensed/clean production image; TSplus runtime, OS isolation and RDP/printing acceptance remain blocked).
- Windows Server/RDS CALs and a licensed production host (the Evaluation RDS lab exists in grace only).
- Code-signing certificate (blocks signed installers/updates; the Electron NSIS/portable EXEs are `NotSigned`).
- Windows service/session-worker packaging and a trusted, signed host-agent MSI (Inno/WiX tools and an unsigned MSI exist; clean-VM/trusted-signing acceptance is missing).
- SMTP/IdP/AD lab for federation tests.
- GPU/current hardware for performance work.
- No MSVC/Windows SDK/CMake/Ninja; host-agent native deps (`koffi`, `node-screenshots`, `sharp`) use prebuilt binaries.
- Inno Setup/WiX are available under `.data/installer-tools`; the host-agent MSI is unsigned and the Electron artifacts are stale.
- No Git remote configured; local GitHub workflows exist but no hosted CI run was observed. The repo has 150+ local commits.
