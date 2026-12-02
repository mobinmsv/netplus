# Environment

Captured: 2026-12-02

## Host

| Item | Value |
|---|---|
| OS | Microsoft Windows 11 Pro, version 10.0.22000 (build 22000, 21H2), 64-bit |
| CPU | Intel Core i5-3360M @ 2.80 GHz, 4 logical processors |
| RAM | 7.9 GB |
| Hypervisor present | Yes (Hyper-V capability), but **no VMs/ISOs** available |
| Disk | D: 391 GB total, ~67 GB free at bootstrap |
| Shell | Git Bash + Windows PowerShell 5.1 |

## Toolchain

| Tool | Version | Notes |
|---|---|---|
| Node.js | 22.20.0 | LTS-compatible |
| npm | 10.9.9 | used indirectly by pnpm |
| pnpm | 8.6.11 | workspace manager |
| TypeScript | 5.9.3 | strict, ESM |
| Python | 3.13.7 | docs/research tooling |
| uv | 0.11.27 | installed Spec Kit |
| Git | 2.41.0.windows.3 | repo initialized |
| PostgreSQL | 16rc1 (client/server) | localhost, `netplus` + `netplus_test` |
| Docker | 29.8.2 | daemon **not running**; not required |
| .NET | runtime 6.0.36 only; **no SDK** | host agent is Node-based; no C# build |
| Spec Kit | 1.4.7.dev0 | initialized with `--integration opencode` |
| VibeFarsi MCP | reachable + configured | official remote MCP added to the OpenCode config; design rules/components/theme fetched |
| REA skill | installed | `reverse-engineer-anything` skill loaded; runtime TSplus analysis blocked by no isolated VM |
| Playwright | installed (@playwright/test, Chrome channel) | 1 portal E2E passed; no browser download needed |
| Electron | not installed yet | client not built |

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

- Isolated Windows VM (blocks TSplus runtime analysis, OS isolation, RDP/printing tests).
- Windows Server/RDS or VM licensing/lab.
- Code-signing certificate (blocks signed installers/updates).
- SMTP/IdP/AD lab for federation tests.
- GPU/current hardware for performance work.
