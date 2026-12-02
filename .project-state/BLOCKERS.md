# Blockers and explicit non-claims

Updated: 2026-12-02

Status meanings: **BLOCKED** means the required work cannot be completed in this environment, not that it is partially working. **IN_PROGRESS** means code exists but acceptance evidence is incomplete.

## External / environmental blockers

### B-01 — TSplus runtime behavioral analysis and isolated Windows lab
- Only the official signed **bootstrappers** were downloaded:
  - TSplus Remote Access `Setup-TSplus.exe` v19.50.0.0, SHA-256 `B731212FE1151CFFB54489D780DF338874AADCCD98AC5642EAF1A65F4ED47BC7`
  - TSplus Advanced Security `Setup-TSplus-Security.exe` v7.5.0.0, SHA-256 `33E781EB5F1A4EE34E71E888A83EF9D04BD2D4471AE70368F566049E6E524897`
- Both Authenticode signatures verify as `Valid`, signer `CN=TSplus SAS`.
- **No isolated Windows VM/ISO is available.** Hyper-V is present but no VM exists, and this machine has 8 GB RAM. Running the trial on the user's production workstation was not authorized.
- Consequence: feature inventory is documentation/evidence-based only. Runtime parity baseline, actual TSplus workflow screenshots, and performance comparison are **BLOCKED**. Do not claim parity percentages beyond "inventory coverage."

### B-02 — RDP compatibility transport
- Requires a vetted, maintained browser-to-RDP adapter (FreeRDP/Guacamole-class), a licensed Windows RDS/host environment, and a real session test.
- No guacd/FreeRDP build is installed; no isolated host exists.
- WebSocket JPEG/WebP frame transport is implemented and verified instead. It is not the same as RDP.

### B-03 — Native WebRTC transport
- Requires native media stack (encoder/packetizer, ICE/STUN/TURN, codec compatibility), a test network matrix and Windows host capacity.
- Not implemented. No benchmark claim against RDP or TSplus is made.

### B-04 — Remote printing / virtual printer
- Requires a signed virtual printer driver or a validated PDF pipeline plus a real application print test.
- Not implemented or claimed. UI labels must not pretend otherwise.

### B-05 — OS-level application isolation (the critical acceptance gap)
- This is the hardest unresolved requirement. The current agent captures a single launched process window and kills its process tree, but does **not** provide a Windows security boundary against:
  - shell escapes, file-dialog access to other users' files,
  - child process spawning that is not allowlisted,
  - access to the interactive desktop, Explorer, Task Manager, PowerShell, or other users' sessions,
  - malicious apps executed by an authorized app.
- A real solution needs a dedicated Windows service + per-user session worker, restricted access tokens, a private desktop/window station, NTFS ACLs, AppLocker/WDAC policy, Job Objects as resource control (not the sole boundary), and RDS/VM isolation with correct Microsoft licensing. This requires an isolated authorized host/VM. **Do not mark the application isolation acceptance scenario complete until that is tested.**

### B-06 — Multi-user Windows sessions
- Windows 11/10 concurrent independent desktop sessions require Microsoft RDS licensing or per-user VM isolation. No termsrv.dll patching or licensing bypass is used.
- The current agent runs in one interactive session. It can launch multiple application windows, but it does not create multiple isolated Windows users.

### B-07 — Electron clients and installers
- A sandboxed Electron source shell exists (`apps/electron-client`) with a passing source E2E and unsigned NSIS/portable EXEs rebuilt after the dependency upgrade. The final 17:21 release bundle includes the current 20:10 EXEs, but the packages are Authenticode `NotSigned`; no install/uninstall/upgrade test or auto-update path exists.
- No signed Windows host-agent MSI exists. Host agent currently runs from Node/TSX in development; Windows service/session-worker packaging and a signed installer are not produced.
- Full Electron admin/native multi-window/printing parity and code signing require a signing certificate and more implementation; do not treat the shell as client parity.

### B-08 — Identity federation
- LDAP, AD, Entra ID, OIDC, SAML, WebAuthn/passkeys are not implemented. No IdP/domain test environment is available.

### B-09 — Advanced security product parity
- IP/geo policies, trusted devices, EDR/ransomware integrations, firewall orchestration, signed update verification, WebAuthn and security monitoring parity are not implemented. The security center reports real implemented controls and lists missing ones explicitly.

### B-10 — TLS termination / certificates
- The API speaks HTTP locally and is designed to sit behind a TLS reverse proxy (IIS/Apache/nginx/Caddy). No built-in certificate manager is included. WSS requires the proxy/server TLS configuration.
- Cookie `Secure` is enabled in production config, but production deployment must provide HTTPS.

### B-11 — Session recording / shadowing
- Not implemented; no hidden monitoring. Only explicit session events, admin termination and user-visible messages exist.

### B-12 — File transfer / drive redirection
- Protocol, authorization, content scanning, transfer audit and filesystem sandbox are not implemented. The policy schema exists for future assignment but transfer UI/API is absent; do not advertise it.

### B-13 — Audio/microphone/multi-monitor
- Audio output, microphone redirection, multi-monitor and WebRTC media are not implemented.

## Internal remaining work (executable without external dependencies)

- Real-host acceptance evidence consolidation and opt-in Windows smoke test.
- Harden agent validation (process tree, forced cleanup, clipboard read/write real tests).
- Accessibility/mobile/PWA testing; Playwright smoke.
- Backup/restore scripts and restore verification.
- Feature matrix generator and specs for all 25 groups; SBOM (119 production components) and license inventory exist, `pnpm audit --prod` is clean point-in-time (0/183), but a maintained CVE programme and independent pentest are still missing.
- Electron signing/auto-update and host-agent MSI/service (unsigned shell and packaging exist).
- Local performance measurement of the WebSocket transport (without falsely comparing to RDP).
- Password-reset/invite flows, email delivery, API keys, more admin UI role management.

## Explicit non-claims

No custom cryptography is used. No security control has been claimed as complete merely because a UI or schema exists. TSplus proprietary code/assets were not copied. No trial restriction, activation, Windows licensing or security protection was bypassed.
