# Changelog

## [0.1.0-pre] — 2026-12-02

### Added
- pnpm monorepo (API, web, host agent, shared, UI).
- PostgreSQL schema/migrations and seed; Fastify control plane.
- Password auth with scrypt, lockout, configurable login rate limit, cookie sessions, CSRF.
- TOTP MFA, recovery codes, AES-GCM secret storage.
- RBAC permissions, roles, users, groups, org-scoped queries.
- Deny-by-default application access, explicit deny precedence, schedules, policy tightening, effective preview.
- Application catalog and user/group assignments; host registry; inventory discovery.
- Ed25519 host enrollment, signed agent WS handshake, key pinning, one-time signed launch tickets.
- Session broker, load-aware host selection, revocation, timeouts, reconnect, admin termination/message.
- Real Windows host agent: process launch, Job Object cleanup, app-only window/desktop capture, JPEG frames, mouse/keyboard, clipboard text, inventory, reconnect.
- Browser portal + admin center with VibeFarsi RTL components, Lapis/light themes, PWA shell.
- Real session canvas with quality metrics, fullscreen, clipboard/keyboard dialogs, reconnect.
- Audit, reports/CSV, Prometheus metrics, configuration export.
- 44 automated tests (unit + real-Postgres integration) and real-host acceptance evidence.
- Spec Kit 1.4.7 OpenCode integration, 25 feature specs, feature matrix/traceability, research reports, security/threat/known-limitations docs.
- Backup/restore scripts with a successful restore verification.
- SBOM (CycloneDX 1.5) and third-party license inventory.

### Security / performance
- WebSocket session token now travels in the `npv1.<token>` subprotocol, not the URL query; gateway rejects URL tokens and enforces same-origin/PUBLIC_ORIGIN.
- Disabled routine request logging to avoid token/URL leakage.
- Static-frame deduplication (2s keyframe cadence): loopback static bandwidth reduced from ~669 KB/s to ~51 KB/s in the measured run.
- Backup/restore verification script passed into a throwaway database.
- Role management UI added for custom roles/permission selection.

### Fixed
- Session status is sent before WS close on termination.
- Maintenance mode blocks non-super-admin launches.
- TOTP replay protection.
- Cross-user session access returns 404; CSRF centralized.
- Static SPA path resolution fixed for API working directory.
- Agent focus handling improved for inactive windows; path regex accepts forward slashes.

### Known incomplete / blocked
- OS-level application isolation, RDP compatibility, WebRTC, remote printing, file transfer, audio/mic, multi-monitor, AD/SSO/WebAuthn, IP/geo/EDR, Electron clients, installers/signed updates, TSplus runtime parity/performance baseline. See `KNOWN_LIMITATIONS.md` and `.project-state/BLOCKERS.md`.
