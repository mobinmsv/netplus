# Current phase

Updated: 2026-12-02 (Asia/Tehran)

## Phase A — Bootstrap: COMPLETE

- Git repository, pnpm workspace, TypeScript strict config, root scripts.
- Fastify API, PostgreSQL 16, versioned SQL migrations, seed roles/admin.
- React + Vite + Tailwind v4 frontend, VibeFarsi components vendored with provenance.
- Spec Kit 1.4.7 initialized with actual OpenCode integration.
- VibeFarsi MCP verified and used.

## Phase B — Identity, authorization, users/groups: COMPLETE for local identities

- Password auth, scrypt, account lockout, configurable login rate limit.
- TOTP MFA, recovery codes, encrypted secret storage.
- Cookie sessions, CSRF, immediate revocation, audit.
- Roles/permissions, users/groups management.
- Deny-by-default app access, explicit deny priority, schedule evaluation, policy tightening.
- Automated security tests pass.

## Phase C — Application publishing and effective permissions: COMPLETE for core scope

- App catalog, assignments (user/group, allow/deny), host pinning/auto-routing.
- Policy fields, schedules, instance limits, timeouts, revoke active sessions.
- Admin effective-access preview, real app inventory discovery.
- Tests cover the required USER_A/USER_B/USER_C scenario at API level.

## Phase D — Windows host agent: WORKING VERTICAL SLICE

- Real Node/TS agent on this Windows 11 host.
- Ed25519 enrollment + signed WS handshake, key pinning, signed launch tickets.
- Process launch, Job Object kill-on-close, app-only window capture, desktop capture path.
- Mouse + keyboard delivered to real app; JPEG frame stream verified in browser.
- Inventory scan from Uninstall registry, reconnect loop, heartbeat/pong.
- NOT YET: Windows service/session worker split, restricted token, OS-level app isolation, signed installer.

## Phase E — OS-level application isolation: BLOCKED

Requires a dedicated Windows service/session architecture plus AppLocker/WDAC/restricted tokens and multi-user licensing. App-only capture is not claimed as an isolation boundary. See `BLOCKERS.md`.

## Phase F — Session broker: PARTIAL

Session creation, signed tickets, least-loaded host routing, agent status, revocation, timeout sweeper, reconnect and admin termination work. Multi-instance control plane coordination (Redis/NATS) and gateway redundancy are not implemented.

## Phase G/H — RDP and WebRTC transports: BLOCKED

No invented transport. A real RDP compatibility adapter (FreeRDP/Guacamole-class) and a native WebRTC media path require a licensed Windows host and considerable native media integration. WebSocket JPEG/WebP frames are the verified secure fallback transport.

## UI — Portal + admin center: FUNCTIONAL BETA

Persian-first RTL, English LTR infrastructure, Lapis/light themes, real API calls, real session canvas, PWA shell. Needs accessibility audit, mobile device testing, E2E fixture stabilization and more complete English page copy.

## Hardening added after first checkpoint

- WebSocket session token moved to the `npv1.<token>` subprotocol; URL tokens rejected; same-origin/public-origin check.
- Static asset wildcard fixed; production build + served SPA verified.
- Static-frame deduplication (2s keyframes); loopback static bandwidth fell from ~669 KB/s to ~51 KB/s in measurement.
- Backup/restore verified into a throwaway DB.
- Custom role management UI.

## Evidence

- Real session frame: `docs/evidence/windows-session-character-map.jpg` (copy when writing evidence doc).
- Real input evidence: `docs/evidence/windows-input-advanced-view.jpg`.
- Automated: `docs/TEST_REPORT.md`.
