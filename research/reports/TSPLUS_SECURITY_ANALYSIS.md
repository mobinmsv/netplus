# TSplus Advanced Security analysis

**Reference:** TSplus Advanced Security 7.5.0.0 (signed bootstrapper, not installed)  
**Date:** 2026-12-02  
**Evidence:** official product page, docs.tsplus.net security sections, changelog entries. Runtime behavior is **not verified**.

## Documented capability areas (for independent assessment)

The following are the security capabilities identified from official product scope and documentation. They are used to drive the independent security backlog, not to assert that our product already has them.

1. RDP exposure hardening and gateway-only access.
2. Brute-force/login protection, progressive blocking, IP blocking and allow/deny lists.
3. Geographic/region-based restrictions and scheduling/working-hours rules.
4. Trusted device and known-user behavior.
5. Ransomware protection/mitigation and endpoint security integration.
6. Windows Firewall orchestration.
7. Security event monitoring, alerts and reporting.
8. Credential/authentication hardening (2FA product integration).
9. Session/connection audit and brute-force statistics.
10. Backup/protection of configuration and security policy.

## Documented security defaults to verify (2026-12-07)

These are vendor-documented behaviours, not observed runtime results:

- **Client-side application command line is enabled by default.** TSplus docs
  state the application command line can be specified on the client side. This
  is a security-relevant default that must be tested before claiming equivalence
  with server-enforced launch authorization.
- **Logon tickets carry `WinPassword` in the URL query string.** Treat ticket
  URLs as credentials and avoid logging/referrer leakage.
- **Secure Sessions is UI customization, not an access boundary.** The vendor
  says its primary purpose is to customize the interface, not to apply access
  permissions. The separate Permissions feature edits NTFS/registry/printer
  ACLs; neither is an OS sandbox.
- **Multi-session depends on a kernel compatibility updater.** `/updatekernel`
  applies Windows compatibility updates and requires a valid licence; vendor
  docs warn that Windows updates can regress a server to two sessions. This is
  an opaque stability/security dependency.
- **Advanced Security includes a kernel driver** and its 7.5 changelog lists
  driver BSOD fixes. Behaviour and isolation effectiveness are unverified.
- **HTML5 clipboard is text/IME only; microphone is not supported over HTML5**
  (Webcam Bridge is Enterprise, Windows client, RDP only).

## Our current implementation status

| Area | Status | Evidence / caveat |
|---|---|---|
| TLS/WSS deployment | IN_PROGRESS | reverse proxy responsibility; no built-in TLS/certificate manager |
| Password/TOTP/CSRF/lockout/session revocation | TESTED | `tests/integration/auth-security.test.ts` |
| Audit/security events | TESTED | audit table + admin security views |
| IP allow/deny, geo policies | BLOCKED | not implemented |
| Trusted devices | BLOCKED | not implemented |
| Working-hours policy | PARTIAL | per-application schedules only |
| Firewall integration | BLOCKED | not attempted; would require explicit authorization |
| Ransomware/EDR | BLOCKED | no guarantee or integration |
| Signed updates | BLOCKED | no release/signing pipeline |
| WebAuthn/passkeys | IMPLEMENTED | server + UI + Chromium virtual-authenticator E2E; physical authenticator pending (`docs/WEBAUTHN.md`) |
| Session recording/shadowing | IMPLEMENTED | opt-in throttled recording, admin download, audited read-only observation (`docs`/matrix B-11); not TSplus-equivalent |

## Security analysis constraints

- We did not run the Advanced Security installer or inspect protected implementation internals.
- REA toolchain verification on 2026-12-02: skill v42 and CLI 6.7.0 present; the OpenCode MCP connection was repaired and is connected with 207 tools. Portable static analysis of the Advanced Security bootstrapper found a valid TSplus SAS signature, PE32 .NET/CLI structure, six resources, a requireAdministrator manifest, and installer slide strings for brute-force, known-attacker, time, device, country and encryption topics. Those strings are not observed behavior. Managed CLI metadata was malformed; no decompilation was performed. No native analysis provider (Hopper/Ghidra/IDA) is configured. The Advanced Security product was not installed or executed. See `research/REA_SETUP_REPORT.md` and `research/reports/TSPLUS_ANALYSIS.md`.
- No offensive exploit payloads or bypass instructions are included.
- No custom cryptography is used; standard primitives (Ed25519, AES-256-GCM, scrypt, HMAC-SHA1 TOTP, SHA-256) are used through Node's crypto.
- A real security acceptance test requires an isolated lab; see `.project-state/BLOCKERS.md` B-01/B-05/B-09.

## Independent security backlog

See `specs/015-advanced-security/spec.md`, `docs/THREAT_MODEL.md`, `docs/SECURITY_FINDINGS.md` and the security rows in `docs/FEATURE_MATRIX.md`.
