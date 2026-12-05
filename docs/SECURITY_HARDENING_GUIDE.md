# Security hardening guide (operator)

This build is pre-release. Follow every item; do not expose it directly to the public internet.

## 1. Network/TLS
- Put the API/SPA behind a maintained reverse proxy (IIS, nginx, Caddy, Apache) with a valid certificate and TLS 1.2+.
- Enforce HTTPS redirect and HSTS; proxy WebSocket upgrades (`/ws/`) to the API with long timeouts.
- Restrict `/metrics` and `/health` at the proxy or network layer.
- Firewall: allow only 443 (and your management path) inbound. Do **not** expose RDP/3389, PostgreSQL, or the node API port.
- Keep the API bound to loopback or a private interface; set `TRUST_PROXY=true` only behind a trusted proxy and configure real-client-IP handling.

## 2. Secrets and configuration
- Generate a 32+ byte random `SESSION_SECRET`; never reuse the example.
- Set a unique bootstrap admin password; changing it after first login is optional. Remove the `.env` secret from shell history.
- Protect `CONTROL_KEY_DIR` (control signing key) and agent config directories with OS ACLs; only the service account should read them.
- Do not commit `.env`, `.data/`, backups or host private keys.
- Rotate the control key only with a planned re-enrollment of hosts (agents pin the key).

## 3. Database
- Use a dedicated DB role with least privileges; separate credentials for the app and backups.
- Enable TLS to PostgreSQL if remote; restrict network access.
- Schedule encrypted backups; test restore on an isolated database.
- Keep audit retention and privacy policy; do not log clipboard/password content.

## 4. Host agent
- Run under a dedicated low-privilege service/session architecture; the current interactive Node process is for development.
- Harden `%PROGRAMDATA%\NetPlus`/config ACLs with `icacls`; limit who can modify installed binaries.
- Keep Windows and applications patched; use AppLocker/WDAC only after an authorized policy test.
- Do not publish admin tools, browsers, shells or file managers to restricted users.
- Confirm app-only capture and process tree behavior per application; test popups and child processes.
- Do not expose the agent WS publicly; use the gateway/TLS.

## 5. Application policy
- Deny clipboard/file/print/audio/mic by default; grant only what is necessary.
- Use explicit deny for sensitive apps/users, and schedules where appropriate.
- Review effective access before publishing; remove assignments when staff change roles.
- Never treat a hidden portal tile as a security control.

## 6. Identity
- Enforce MFA for all administrators (enable per account now; org policy is a pending feature).
- Use strong unique passwords (12+ with upper/lower/digit), monitor lockouts and failed logins.
- Limit super_admin accounts; create helpdesk/auditor roles for daily work.
- Review audit logs and security events regularly.

## 7. Operations
- Monitor `/metrics`, host online/offline state, active sessions, failed logins and critical events.
- Keep a tested backup of PostgreSQL plus control/agent configuration.
- Perform upgrades in a maintenance window with rollback; database migrations are checksummed.
- Re-run `pnpm test`, typecheck and the real-host acceptance checks after upgrades.
- Do not disable CSRF, TLS verification, rate limits or audit to make a test pass.

## 8. Known unacceptable deployment choices
- Public HTTP API on a non-loopback interface.
- Default/blank admin password.
- Direct 3389 exposure "because it works".
- Publishing shells/Explorer to restricted users without OS isolation.
- Claiming isolation/security parity before the blocked tests are implemented.
- Storing host private keys on the control plane.
