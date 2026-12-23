# Installation guide (English)

NetPlus is currently a pre-release development build. It is not a signed production installer. Do not expose it to the public internet until TLS, isolation and hardening gates are complete.

## 1. Prerequisites

- Windows 10/11 or Windows Server host (agent capture is Windows-specific).
- Node.js 22+, pnpm 8+, Git.
- PostgreSQL 16+ with permission to create databases.
- Chrome/Edge/Firefox for the browser client; Chrome was verified.
- A reverse proxy with TLS for any non-loopback deployment.
- A dedicated test host/VM for the agent. Do not use an unlicensed multi-user Windows configuration.

## 2. Get the code and dependencies

```powershell
git clone <your-repo-url> netplus
cd netplus
pnpm install
```

## 3. Database

```powershell
createdb -U postgres netplus
createdb -U postgres netplus_test   # optional, destructive integration tests
copy .env.example .env
```

Edit `.env`:
- `DATABASE_URL`
- `SESSION_SECRET` (32+ random bytes; required change in production)
- `PUBLIC_ORIGIN` (your HTTPS portal origin)
- `CONTROL_KEY_DIR` (protected directory for the signing key)
- `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD` for the one-time bootstrap (use a strong unique password)

```powershell
pnpm db:setup
```

The seed prints the bootstrap admin email. If no password was configured, it prints a one-time random password once; change it at first login.

## 4. Run (development)

```powershell
pnpm dev          # API 127.0.0.1:8080 + Vite 5173
```

Open `http://localhost:5173`. For a production-style build served by the API:

```powershell
pnpm --filter @netplus/web build
pnpm --filter @netplus/api exec tsx src/index.ts
# open http://127.0.0.1:8080
```

## 5. Install a Windows host agent

1. Log in as an administrator.
2. Admin → Hosts → Add host → create an enrollment token.
3. On the target Windows host (authorized test machine):

```powershell
pnpm install
pnpm --filter @netplus/host-agent start -- --server https://your-control.example --token <TOKEN> --name "HOST-01" --config C:\ProgramData\NetPlus\agent.json
```

The agent creates an Ed25519 key locally; only the public key is sent. It refuses plain HTTP to non-local servers unless `--allow-http` is explicitly used in a private lab.

## 6. Publish and assign an application

1. Admin → Applications → New application.
2. Choose a real Windows executable, fixed arguments, working directory, host (or automatic).
3. Set policy (clipboard/file/print denied by default; window capture).
4. Save.
5. Assign a user or group with `allow`; test `deny` and effective preview.
6. Log in as the user, launch the app, verify live frames/input.

See `APPLICATION_PUBLISHING_GUIDE_FA.md` and `ACCESS_CONTROL_GUIDE_FA.md`.

## 7. TLS/reverse proxy

Terminate TLS at IIS/nginx/Caddy/Apache:
- Proxy `/` and `/ws/` to `http://127.0.0.1:8080`.
- Enable WebSocket upgrade and long timeouts.
- Set HSTS, valid certificate, HTTP→HTTPS redirect.
- Restrict `/metrics`, `/health` and admin paths if needed.
- Do not expose PostgreSQL or port 3389.

## 8. Verify

```powershell
pnpm test
pnpm typecheck
pnpm --filter @netplus/web build
```

Then run the checks in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`, adapted to your host.

## 9. Uninstall / cleanup (development)

Stop the API/agent, drop the development database if desired, and remove `.data/`. There is no signed uninstaller yet.

## Not included

RDP/WebRTC transport, virtual printing/printer driver, direct drive redirection, OS-level app isolation, a signed/production service installer, real AD/Entra/SAML acceptance, and signed updates. File transfer and generic OIDC/LDAP are tested vertical slices. See `KNOWN_LIMITATIONS.md`. **`installer/windows/SHA256SUMS` was regenerated on 2026-12-23 and matches the current Beta/Server/MSI installer bytes; it is not a clean-VM or signing acceptance.**
