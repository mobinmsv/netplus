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
- 44 automated tests (27 unit, 17 real-Postgres integration); real-host acceptance evidence (Character Map frames + input; second user/app).

## Not complete

OS-level application/filesystem/shell isolation (critical), RDP compatibility, WebRTC, remote printing, file/device redirection, audio/microphone/multi-monitor, AD/LDAP/Entra/SAML/OIDC/WebAuthn, IP/geo/trusted-device/EDR/firewall, Electron clients, signed installers/service/updates, farm sync/gateway HA, TSplus runtime parity and comparative performance.

## Numbers

- Reference: TSplus Remote Access 19.50.0.0/docs v19 and Advanced Security 7.5.0.0. Signed bootstrappers verified; **trial not installed** (no isolated VM).
- Feature matrix: 127 tracked features — 20 VERIFIED, 27 TESTED, 33 IMPLEMENTED, 7 IN_PROGRESS, 35 BLOCKED, 4 DISCOVERED, 1 N/A. Verified+tested = 47/127 = **37.0% of tracked scope**, not runtime parity.
- Local WebSocket frame benchmark: 15.35 FPS, 669 KB/s, p95 frame interval 85ms, WS RTT p95 2.3ms on loopback; no RDP/TSplus comparison; no superiority claim.
- Backup restore verified: users=4, apps=3, audit=73, migrations=1.

## Architecture

Browser SPA/PWA → TLS reverse proxy → Fastify control plane ↔ PostgreSQL / WSS gateway ↔ Windows agent → approved app/desktop. Launch is re-authorized server-side; the agent verifies a signed short-lived ticket bound to host/session/app/user; frames and normalized input travel over authenticated WS. App-only capture filters by the launched PID but is **not** an OS isolation boundary.

## Operation

See `INSTALLATION_GUIDE_EN.md`, `INSTALLATION_GUIDE_FA.md`, `WINDOWS_ACCEPTANCE_EVIDENCE.md`, `API_DOCUMENTATION.md`. Do not publicly expose the current build; provide TLS at a reverse proxy and complete the hardening/isolation gates first.

## Unresolved limitations

All high-risk items are in `KNOWN_LIMITATIONS.md` and `SECURITY_FINDINGS.md`; external blockers are in `.project-state/BLOCKERS.md`. There is no signed installer, no OS isolation, no RDP/WebRTC, no printing/file transfer, and no runtime TSplus parity evidence. The correct final status is INCOMPLETE — BLOCKED, not "complete".
