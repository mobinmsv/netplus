# NetPlus Docker deployment (BUILD_ONLY)

This Compose stack runs the control plane and portal behind Caddy with PostgreSQL.
It was authored and packaged, but the Docker daemon was not available on the
development host, so the stack has **not** been run or acceptance tested. Treat
it as BUILD_ONLY until a real container run is recorded.

## Requirements

- Docker Engine 24+ with Compose v2.
- A DNS name pointing at the host for automatic HTTPS.
- No application host agent runs in this container: the Windows host agent is a
  Windows service and must be installed separately with the MSI.

## Start

```bash
cp .env.example .env
# edit .env: domain, PostgreSQL password, SESSION_SECRET, bootstrap admin
docker compose up -d --build
docker compose logs -f api
```

Generate a secret with `openssl rand -hex 48`.

## Data

`app-data` stores control-plane keys, file-transfer spool and recordings.
`postgres-data` stores the database. Back up both volumes. Never commit `.env`.

## Known gaps

- No Docker build/run evidence yet.
- No Windows host agent inside the container (by design).
- No HA/multi-instance broker; single API replica.
- No automated migration rollback; migrations run at startup.
- Caddy uses a public ACME certificate only when DNS/HTTP reachability works;
  for an internal CA, change the Caddyfile deliberately.
