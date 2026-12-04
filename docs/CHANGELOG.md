# Changelog

## [Phase 6 scaffold] — 2026-12-04

### Added
- Server-side RDP/Guacamole gateway scaffold under `apps/api/src/transport/rdp-gateway/`: typed fail-closed errors, bounded UTF-8 Guacamole instruction codec, one-time HMAC gateway tickets with in-process JTI replay store, guacd RDP `select`/`args`/`connect`/`ready` client, policy-to-parameter mapping for clipboard/printing/audio/microphone/drive/RemoteApp/certificate pinning, fail-closed WebSocket tunnel bridge, session accounting, config resolver and explicit capability truth.
- Fail-closed env flags, default off: `RDP_GATEWAY_ENABLED`, `GUACD_HOST/PORT`, ticket/session/time bounds, `RDP_ALLOWED_TARGETS`, printing + licence acknowledgement, audio/microphone/drive, legacy security/TOFU, timezone, instruction size.
- Targeted tests against a protocol-accurate loopback fake guacd plus an opt-in live guacd argument probe; `rdp-gateway` registry entry remains `build-only`/unavailable.
- `docs/PHASE6_RDP_DEVICE_REDIRECTION.md` with actual Guacamole 1.6.0 support, GUACAMOLE-288 multi-monitor status, lab topology, milestones, acceptance and licensing gates.

### Not added
- No browser RDP route, DB target model, admin UI, vendored browser client, rendered RDP pixels, printing/PDF, audio, microphone, virtual drive, true multi-monitor, RDS/CAL integration or capability flip.

## [0.1.0-pre] — 2026-12-03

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
- 174 automated tests + 1 skipped (29 files) in the verified 2026-12-03 01:42–01:51 run + Playwright portal/accessibility/Electron source E2E and real-host acceptance evidence (Mode B smoke post-DPAPI).
- Spec Kit 1.4.7 OpenCode integration, 25 feature specs, feature matrix/traceability, research reports, security/threat/known-limitations docs.
- Backup/restore scripts with a successful restore verification.
- SBOM (CycloneDX 1.5, 147 production components, lockfile SHA-256 embedded) and third-party license inventory.
- Production dependency upgrade (Fastify 5.12.8, @fastify/static 11.0.0, @fastify/websocket 11.3.8, @fastify/cookie 11.1.5, @fastify/cors 11.4.3, @fastify/helmet 13.2.0, @fastify/rate-limit 11.3.0, ws 8.23.1, zod 4.6.7, react-router-dom 7.18.7); `pnpm audit --prod` = 0 advisories / 183 production deps at point-in-time.
- Sandboxed Electron shell (`contextIsolation`, `sandbox`, no `nodeIntegration`) with source E2E; unsigned NSIS/portable EXEs and packaged `win-unpacked` smoke.
- WebAuthn/passkey registration and login with real attestation/assertion, challenge replay protection and counter CAS; migration 002; virtual-authenticator E2E.
- Generic OIDC SSO (Authorization Code + PKCE, discovery/JWKS, state/nonce, verified-email provisioning/linking); migration 004; mock-IdP integration tests.
- Authorized session recording with retention, admin playback/download and audit.
- Server-mediated session file transfer with one-time HMAC URLs, policy re-evaluation, agent path confinement and audit; migration 003.
- Windows isolation primitives (restricted token, Job Object, private desktop, protected DACL, approved-executable/AppLocker/WDAC generation) with a server/agent fail-closed gate; 6/6 real-Windows primitive tests.
- Unsigned server EXE and host-agent MSI (BUILD_ONLY), installer manifest/SHA256SUMS, dry-run migration/config and BUILDONLY install/uninstall evidence.
- Real WebRTC POC (ICE/STUN/DTLS/UDP, VP8, data channel, reconnect) and FreeRDP 3.34.2 process-isolated adapter (build-only).
- Official Windows Server 2022 Evaluation ISO verified; Hyper-V `NP-LAB-BASE` VM created Off (Windows install blocked by RAM).
- Docker Compose deployment package (BUILD_ONLY).

### Security / performance
- WebSocket session token now travels in the `npv1.<token>` subprotocol, not the URL query; gateway rejects URL tokens and enforces same-origin/PUBLIC_ORIGIN.
- Disabled routine request logging to avoid token/URL leakage.
- Static-frame deduplication (2s keyframe cadence): loopback static bandwidth reduced from ~669 KB/s to ~51 KB/s in the measured run.
- Backup/restore verification script passed into a throwaway database.
- Role management UI added for custom roles/permission selection.
- Session launch now uses the tightened effective assignment policy; session WS tokens are bound to the auth session and rejected after logout; agent clipboard messages are host-bound; instance-limit checks are serialized.
- Security regressions added: RBAC escalation guards, application PATCH preservation, schedule re-evaluation/termination, WS control validation, MFA lockout, host-agent key-at-rest, JTI-store pruning.
- Password/recovery hardening: scrypt N=32768/keylen 64; recovery codes 80-bit; TOTP-race fix. API/agent production source maps disabled. `.env` ACL restricted to Administrators + current user; agent key DPAPI-protected.
- Electron security hardening re-verified (contextIsolation, sandbox, no nodeIntegration, minimal preload); source E2E passed.
- Accessibility E2E: Playwright + axe/mobile 5 passed, 1 skipped, 0 serious/critical violations; the supplemental 14-route sweep passed separately; mobile contrast incomplete manually checked.

### Fixed
- Session status is sent before WS close on termination.
- Maintenance mode blocks non-super-admin launches.
- TOTP replay protection.
- Cross-user session access returns 404; CSRF centralized.
- Static SPA path resolution fixed for API working directory.
- Agent focus handling improved for inactive windows; path regex accepts forward slashes.

### Known incomplete / blocked
- OS-level application isolation, RDP compatibility, WebRTC, remote printing, drive redirection and malware scanning (server-mediated session file transfer is a tested partial slice), audio/mic, multi-monitor, AD/SSO/WebAuthn, IP/geo/EDR, full Electron-client parity, signed installers/service/updates, maintained dependency CVE programme/pentest, screen-reader/physical-device accessibility, TSplus runtime parity/performance baseline. The Electron EXEs were rebuilt after the upgrade but remain unsigned; the final final Phase 4 bundle includes the 20:10 EXEs and passed checksum verification. See `KNOWN_LIMITATIONS.md` and `.project-state/BLOCKERS.md`.
