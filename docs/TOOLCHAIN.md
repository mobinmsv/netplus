# Toolchain and commands

## Required for development
- Node.js 22+ and pnpm 8+.
- PostgreSQL 16+ with `createdb`/`psql`.
- Git.
- Windows 10/11 for the host agent (capture/input are Win32-specific).
- Python 3.11+ only for docs/research generators (optional).
- Chrome/Edge for browser testing.
- Electron 45.6.0 + electron-builder 26.0.12 for `apps/electron-client` (optional for core development).
- Playwright 1.65.2 + Chromium for E2E (`pnpm exec playwright install chromium`).

## Bootstrap
```powershell
cd D:\Desktop\Codes\Projects\netplus
pnpm install
createdb -U postgres netplus
createdb -U postgres netplus_test
copy .env.example .env
# edit .env: SESSION_SECRET (32+ random bytes), DATABASE_URL, SEED_ADMIN_PASSWORD
pnpm db:setup
# If script-shell is PowerShell 5.1, run the two steps separately:
# pnpm --filter @netplus/api exec tsx src/db/migrate-cli.ts
# pnpm --filter @netplus/api exec tsx src/db/seed-cli.ts
pnpm dev
```

## Checks
```powershell
pnpm typecheck
pnpm test
pnpm --filter @netplus/web build
pnpm --filter @netplus/host-agent build
E2E_ADMIN_PASSWORD=<seeded-admin-password> pnpm exec playwright test
```

`tests/integration` resets the public schema of `netplus_test`; the helper refuses non-`_test` names.

## Host agent
```powershell
# First enrollment: create a token in Admin → Hosts
pnpm --filter @netplus/host-agent start -- --server http://127.0.0.1:8080 --token <token> --name HOST-01 --config .data/agent.json

# Subsequent runs
pnpm --filter @netplus/host-agent start -- --config D:/path/to/agent.json
```
The agent refuses plain HTTP to non-local hosts unless `--allow-http` is passed. Production must use TLS/WSS.

## Docs/research generators
```powershell
python scripts/docs/generate_specs.py
python scripts/docs/generate_matrix.py
node scripts/research/fetch-vibefarsi.mjs   # requires network; provenance output
```

## Ports
See `docs/NETWORK_PORTS.md`. Development: 8080 API, 5173 Vite. Production: 443 behind reverse proxy; PostgreSQL private; never public RDP/3389.

## Database
Migrations: `apps/api/migrations/*.sql`. Start migration: `pnpm --filter @netplus/api db:migrate`. Seed: `db:seed`. Do not edit applied migrations; add a new file.

## Known toolchain constraints
- Docker daemon is not running; no container tests were performed.
- No .NET SDK (runtime 6.0.36 only); host agent is Node/TS on Windows. WiX v4/v5 and `dotnet tool` require the SDK.
- No signing certificate and no `signtool` (Windows SDK not installed); builds are development/unsigned.
- Electron 45.6.0 and electron-builder 26.0.12 are installed in `apps/electron-client`; the sandboxed shell, unsigned NSIS/portable EXEs and `win-unpacked` build exist under `apps/electron-client/release`. The existing package predates the production dependency upgrade and must be rebuilt. There is no signing certificate, so these packages are `NotSigned`; no install/uninstall/upgrade test has run.
- Playwright 1.65.2 is installed; Chromium 1234 and the headless shell are downloaded, and the config uses the system Chrome channel.
- No MSVC/Windows SDK/CMake/Ninja. Native host-agent dependencies (`koffi`, `node-screenshots`, `sharp`) load from prebuilt binaries; rebuilding them would require VS Build Tools and a Python with `setuptools`.
- Global `script-shell=powershell.exe` (PowerShell 5.1) breaks `&&` in package scripts. Confirmed on `@netplus/electron-client check`; `pnpm db:setup` uses `&&`. Use `pnpm config set script-shell cmd.exe` (not applied by this audit) or split the scripts.
- PostgreSQL is 16rc1 (pre-release); plan a GA upgrade (16.x/17.x) in a controlled change.
