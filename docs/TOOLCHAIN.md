# Toolchain and commands

## Required for development
- Node.js 22+ and pnpm 8+.
- PostgreSQL 16+ with `createdb`/`psql`.
- Git.
- Windows 10/11 for the host agent (capture/input are Win32-specific).
- Python 3.11+ only for docs/research generators (optional).
- Chrome/Edge for browser testing.

## Bootstrap
```powershell
cd D:\Desktop\Codes\Projects\netplus
pnpm install
createdb -U postgres netplus
createdb -U postgres netplus_test
copy .env.example .env
# edit .env: SESSION_SECRET (32+ random bytes), DATABASE_URL, SEED_ADMIN_PASSWORD
pnpm db:setup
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
- No .NET SDK; host agent is Node/TS on Windows.
- No signing certificate; builds are development/unsigned.
- Electron is not installed yet. Playwright is installed and uses the system Chrome channel for the portal E2E.
