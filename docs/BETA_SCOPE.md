# NetPlus 0.1.0-beta.1 — scope and classification

**Classification:** BETA_CANDIDATE — INTERNAL EVALUATION — UNSIGNED — NOT STABLE  
**Product:** NetPlus / نت پلاس  
**Target:** one trusted Windows x64 evaluation machine first; private LAN only with explicit HTTPS opt-in.

## Included in this beta

- Standalone Inno Setup installer with portable Node.js 22 and PostgreSQL 16.9.
- Embedded PostgreSQL cluster under `C:\ProgramData\NetPlus\database`, localhost-only.
- Automatic database creation, migrations and first administrator seeding.
- WinSW services for PostgreSQL, API and optional Caddy TLS.
- Persian-first VibeFarsi portal, login, users, groups, roles, application publishing, assignments, sessions, audit and settings from the existing product.
- Real Windows host agent launched in the signed-in interactive session.
- Remote JPEG frames, mouse/keyboard, clipboard text, reconnect and session termination.
- Server-side deny-by-default authorization, signed launch tickets and session revocation.
- WebAuthn/passkeys, generic OIDC, server-mediated file transfer and session recording as optional existing features, with their documented limits.
- Service manager, diagnostics and backup helper.
- Uninstall with data retention by default and explicit `/REMOVEDATA=1`.

## Deferred / not part of this beta

- Full TSplus runtime parity analysis and benchmarks.
- OS-level AppContainer isolation and per-desktop session worker acceptance. The beta agent runs with `--isolation off` and is restricted to dedicated evaluation machines.
- Browser RDP gateway, production WebRTC transport, RDS/CAL acceptance.
- Printing, audio/microphone, multi-monitor, drive/device redirection, malware/DLP scanning.
- SAML, LDAP, Active Directory, Entra and commercial IdP acceptance.
- Authenticode signing, auto-update, signed updates and clean-VM install/upgrade acceptance.
- PostgreSQL bundling with a dedicated non-SYSTEM service account.
- Public production release, multi-tenant hardening, maintained CVE programme and independent penetration test.

## Security mode

- Default evaluation mode: loopback HTTP on `127.0.0.1`, no public exposure.
- LAN mode: HTTPS through Caddy on a configurable port, firewall only Domain/Private.
- The host agent requires explicit acknowledgement that isolation is disabled; it never receives an arbitrary executable path from the browser.
- Application authorization remains server-side; hiding UI is not enforcement.
- No default administrator password; the installer requires at least 12 characters. Changing it later is optional and available from the profile page.
- No automatic Windows logon or stored Windows password.

## Evidence required before calling the beta complete

- Installer built from a clean commit and hashes recorded.
- Installation test on an actual Windows machine (not only unit tests).
- Services healthy, portal reachable, administrator created.
- Real Windows application launched through the browser with frames and keyboard/mouse.
- Deny-by-default and revocation tested.
- Reconnect, termination and process cleanup tested.
- Data persists across service restart.
- Uninstall removes services and retains/deletes data as selected.
- This evidence is recorded in `docs/INSTALLATION_TEST_REPORT.md` with actual results and failures.
