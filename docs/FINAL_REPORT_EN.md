# Final report (English summary)

**Status: INCOMPLETE — BLOCKED.** Version 0.1.0-pre. Date: 2026-12-02.

NetPlus is an independently implemented browser remote-access/application-delivery platform. The current build contains a real control plane, PostgreSQL schema, secure identity/authorization, a real Windows host agent, a live browser session canvas, and an admin/portal UI. It is **not** a finished TSplus replacement.

## Built and evidenced

- Fastify/PostgreSQL control plane with checksummed migrations and seed.
- Password + TOTP MFA + recovery codes, scrypt, lockout, CSRF, immediate session revocation.
- RBAC, users/groups/roles, deny-by-default app access, explicit deny, schedules, policy tightening.
- App publishing and user/group assignments, effective preview, inventory discovery.
- Ed25519 host enrollment/signed handshake/pinned key, one-time signed launch tickets.
- Session broker, load-aware host routing, revocation, timeout sweeper, admin termination.
- Windows agent: real process launch, Job Object cleanup, app-only window capture, JPEG WSS frames, mouse/keyboard, text clipboard, inventory, reconnect.
- Persian-first VibeFarsi portal/admin, Lapis/light themes, PWA, session canvas, reports, audit, metrics.
- Sandboxed Electron shell + unsigned NSIS/portable EXEs rebuilt after the dependency upgrade; source E2E passed, and the final 17:21 release bundle includes the current 20:10 EXEs; the packaged smoke passed (not signed, not full client parity).
- CycloneDX SBOM (119 production components, lockfile SHA-256 embedded) and license inventory; `pnpm audit --prod` reported 0 advisories across 183 production dependencies at this point-in-time. No maintained CVE programme or pentest.
- 174 automated tests (40 unit, 29 real-Postgres integration; 29 files). Playwright E2E: portal passed at 19:36, accessibility/axe 5 passed + 1 skipped at 19:40; supplemental 14-route sweep passed separately (0 serious/critical), Electron source shell passed at 20:06.
- Real-host acceptance evidence: Character Map frames + input; second user/app; Mode B smoke post-DPAPI passed (474×381, 43,431 B, post-input hash changed, root PID reaped).
- Crypto/build hardening: scrypt N=32768/keylen 64, 80-bit recovery codes, TOTP-race fix, Electron security hardening, API/agent source maps disabled, `.env` ACL restricted, agent key DPAPI-protected.

## Not complete

OS-level application/filesystem/shell isolation (critical), RDP compatibility, WebRTC, remote printing, file/device redirection, audio/microphone/multi-monitor, AD/LDAP/Entra/SAML/OIDC/WebAuthn, IP/geo/trusted-device/EDR/firewall, full Electron-client parity, signed installers/service/updates, screen-reader/physical-device accessibility, farm sync/gateway HA, TSplus runtime parity and comparative performance.

## Numbers

- Reference: TSplus Remote Access 19.50.0.0/docs v19 and Advanced Security 7.5.0.0. Signed bootstrappers verified; **trial not installed** (no isolated VM).
- Feature matrix: 128 tracked features — 20 VERIFIED, 30 TESTED, 33 IMPLEMENTED, 10 IN_PROGRESS, 31 BLOCKED, 3 DISCOVERED, 1 N/A. Verified+tested = 50/128 = **39.1% of tracked scope**, not runtime parity.
- Dependency audit: fastify 5.12.8, @fastify/static 11.0.0, @fastify/websocket 11.3.8, ws 8.23.1, zod 4.6.7, react-router-dom 7.18.7 and related upgrades; `pnpm audit --prod` = 0 advisories / 183 production deps at point-in-time.
- Graphify code-only snapshot: 1,594 nodes / 4,197 edges / 93 communities (navigation aid, not security evidence).
- Local WebSocket frame benchmark: 15.35 FPS, 669 KB/s, p95 frame interval 85ms, WS RTT p95 2.3ms on loopback; no RDP/TSplus comparison; no superiority claim.
- Backup restore verified: users=4, apps=3, audit=73, migrations=1.

## Architecture

Browser SPA/PWA → TLS reverse proxy → Fastify control plane ↔ PostgreSQL / WSS gateway ↔ Windows agent → approved app/desktop. Launch is re-authorized server-side; the agent verifies a signed short-lived ticket bound to host/session/app/user; frames and normalized input travel over authenticated WS. App-only capture filters by the launched PID but is **not** an OS isolation boundary.

## Operation

See `INSTALLATION_GUIDE_EN.md`, `INSTALLATION_GUIDE_FA.md`, `WINDOWS_ACCEPTANCE_EVIDENCE.md`, `API_DOCUMENTATION.md`. Do not publicly expose the current build; provide TLS at a reverse proxy and complete the hardening/isolation gates first.

## Unresolved limitations

All high-risk items are in `KNOWN_LIMITATIONS.md` and `SECURITY_FINDINGS.md`; external blockers are in `.project-state/BLOCKERS.md`. There is no signed installer (the unsigned Electron NSIS/portable EXEs were rebuilt after the upgrade, and the final 17:21 bundle includes them), no OS isolation, no RDP/WebRTC, no printing, no drive redirection or malware scanning (server-mediated session file transfer is a tested partial slice), no maintained CVE programme/pentest and no runtime TSplus parity evidence. The correct final status is INCOMPLETE — BLOCKED, not "complete".
