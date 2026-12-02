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
- Job Object natural-exit leak fixed: descendants are reaped when the root exits by itself, with a real Windows regression test.
- Host private key protected at rest (Windows DPAPI; AES-256-GCM key-file fallback for non-Windows dev) with legacy plaintext migration.
- Launch-ticket replay protection persisted to `<config>.jti.json` (pruned, fail-closed, restrictive permissions).
- Control-channel messages runtime-validated (A-03): null/wrong-typed quality/input/launch/terminate payloads are rejected without crashing the agent.
- Opt-in `tests/windows/real-agent-smoke.test.ts` verifies a real launch, real frame, real input and process-tree reaping; detailed in `docs/WINDOWS_REAL_AGENT_TEST.md`.
- NOT YET: Windows service/session worker split, restricted token, OS-level app isolation, signed host installer/MSI.

## Phase E — OS-level application isolation: BLOCKED

Requires a dedicated Windows service/session architecture plus AppLocker/WDAC/restricted tokens and multi-user licensing. App-only capture is not claimed as an isolation boundary. See `BLOCKERS.md`.

## Phase F — Session broker: PARTIAL

Session creation, signed tickets, least-loaded host routing, agent status, revocation, timeout sweeper, reconnect and admin termination work. Multi-instance control plane coordination (Redis/NATS) and gateway redundancy are not implemented.

## Phase G/H — RDP and WebRTC transports: BLOCKED

No invented transport. A real RDP compatibility adapter (FreeRDP/Guacamole-class) and a native WebRTC media path require a licensed Windows host and considerable native media integration. WebSocket JPEG/WebP frames are the verified secure fallback transport.

## UI — Portal + admin center: FUNCTIONAL BETA

Persian-first RTL, English LTR infrastructure, Lapis/light themes, real API calls, real session canvas, PWA shell. Playwright + axe/mobile E2E passed 5/1 with 0 serious/critical; needs screen-reader/physical-device testing, the skipped supplemental admin-route sweep, live-session/admin E2E and more complete English page copy.

## Phase I — Desktop shell + supply chain: PARTIAL

- Sandboxed Electron shell (`contextIsolation`, `sandbox`, no `nodeIntegration`, minimal preload) with a passing source E2E.
- Unsigned NSIS/portable EXEs were rebuilt at 20:10 after the upgrade and a `win-unpacked` build exists under `apps/electron-client/release`; packaged smoke passed. The final 17:10 release bundle includes the current EXEs. No signing, auto-update, install/uninstall test or host-agent MSI/service.
- CycloneDX 1.5 SBOM regenerated from the production tree (119 components; lockfile SHA-256 `e4003cc2…`) and license inventory. `pnpm audit --prod` reports 0 advisories / 183 production deps at point-in-time; no maintained CVE programme or independent penetration test.
- Full suite: 69 Vitest tests (40 unit + 29 integration; 14 files) in the verified 20:28–20:33 run. Playwright: portal pass (19:36), accessibility/axe/mobile 5 passed + 1 skipped (19:40; 0 serious/critical), Electron source shell pass (20:06).
- Crypto/build hardening: scrypt N=32768/keylen 64, 80-bit recovery codes, API/agent production source maps disabled, `.env` ACL restricted, agent key DPAPI-protected.
- Real-host Mode B smoke post-DPAPI: 474×381 frame, 43,431 B, post-input hash changed, root PID reaped; hidden-console launch limitation documented.

## Hardening added after first checkpoint

- WebSocket session token moved to the `npv1.<token>` subprotocol; URL tokens rejected; same-origin/public-origin check.
- Static asset wildcard fixed; production build + served SPA verified.
- Static-frame deduplication (2s keyframes); loopback static bandwidth fell from ~669 KB/s to ~51 KB/s in measurement.
- Backup/restore verified into a throwaway DB.
- Custom role management UI.
- Session launch uses the tightened effective assignment policy, not the base app policy.
- Session WS tokens carry the auth-session id and new connections are rejected (`4003`) after logout.
- Agent clipboard messages are bound to the owning host.
- Per-user/application instance-limit check is serialized with a PostgreSQL advisory lock; concurrent test passes.
- RBAC escalation guards, application-PATCH preservation, schedule re-evaluation/termination, WS control validation and MFA-lockout regressions.
- Host-agent private key stored at rest (DPAPI); JTI replay store pruning covered; production dependency upgrade re-baselined with 0 advisories.
- scrypt/recovery-code hardening, TOTP-race fix and source-map disablement; `.env` ACL restricted; Electron security hardening re-verified; accessibility/axe E2E added.

## Evidence

- Real session frame: `docs/evidence/windows-session-character-map.jpg` (copy when writing evidence doc).
- Real input evidence: `docs/evidence/windows-input-advanced-view.jpg`.
- Electron artifacts: `apps/electron-client/release/NetPlus-Client-Setup-x64.exe`, `NetPlus-Client-Portable-x64.exe` (Authenticode `NotSigned`).
- SBOM: `docs/SBOM.json`; licenses: `docs/THIRD_PARTY_LICENSES.md`.
- Automated: `docs/TEST_REPORT.md`; security: `docs/SECURITY_FINDINGS.md`.
