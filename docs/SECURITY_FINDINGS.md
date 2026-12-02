# Security findings

Status legend: **OPEN**, **MITIGATED**, **BLOCKED**, **ACCEPTED (operator decision required)**. No finding is closed without evidence.

| ID | Severity | Finding | Status | Required action |
|---|---|---|---|---|
| F-001 | Critical | No OS-level application isolation: a published app runs in the interactive user session; filesystem, desktop, shell and child processes are not confined. | OPEN / BLOCKED (B-05) | Build Windows service + session worker, restricted token, private desktop, AppLocker/WDAC, NTFS ACLs; adversarial real-host tests. Do not claim isolation before that. |
| F-002 | High | WebSocket session token in URL query could be recorded by proxies/access logs. | MITIGATED | Token now travels as the `npv1.<token>` WebSocket subprotocol; the gateway rejects URL tokens. Add an Origin allow-check and proxy guidance in hardening. |
| F-003 | High | TLS is external; a deployment that exposes the HTTP listener or skips WSS breaks confidentiality. | BLOCKED (B-10) | Reverse proxy with valid certs/HSTS; production startup warning/refusal for non-loopback HTTP; network tests. |
| F-004 | High | App-only capture is not a security boundary; child-process windows/popups may not appear and unrelated windows could appear if PID reuse/window discovery is wrong. | OPEN / MITIGATED PARTIALLY | Strict PID ownership is implemented; add session/desktop isolation, PID/creation-time checks, and adversarial tests. Disclose limitation. |
| F-005 | Medium | Windows executable integrity is not verified; an admin/attacker who replaces the binary path can alter behavior. | OPEN | Add file hash/version policy, signed publisher checks, optional AppLocker. |
| F-006 | Medium | Agent private key/config file ACLs rely on user profile defaults on Windows; `chmod` is not a Windows ACL. | OPEN | Installer must `icacls` config/service directories to the service SID; verify with access tests. |
| F-007 | Medium | Single control-plane instance/in-memory WS registries; no HA/global rate limiting. | ACCEPTED for current beta | Add shared broker/Redis, sticky WS, gateway redundancy, distributed limits. |
| F-008 | Medium | No SBOM/dependency scan/penetration test. | OPEN | Generate SBOM, run audit/license scanning, external pentest. |
| F-009 | Medium | No IP/geo/trusted-device/WebAuthn/EDR/firewall parity. | BLOCKED (B-09) | Implement/test in an authorized lab; do not claim Advanced Security parity. |
| F-010 | Medium | `/metrics` and `/health` are unauthenticated; metrics expose aggregate operational counts. | ACCEPTED with proxy restriction | Restrict at reverse proxy or add a scrape token; document. |
| F-011 | Medium | Clipboard uses a PowerShell bridge; command construction uses base64 for writes, but performance/AV/EDR interaction is not tested. | OPEN | Prefer native clipboard API/FFI, test with constrained language mode/EDR. |
| F-012 | Medium | Session token/session fixation: login does not rotate a pre-existing anonymous session (none exists), but no device binding. | LOW residual | Add device/session metadata, optional binding, short TTL; test. |
| F-013 | Low | MFA is optional per user; no enforced org/role policy. | OPEN | Add org policy for mandatory MFA for admins. |
| F-014 | Low | Password policy is global (12+ upper/lower/digit), not configurable per org. | OPEN | Add policy settings with validation/tests. |
| F-015 | Low | Agent key-change handling requires manual `--force-enroll`; no key rotation runbook. | OPEN | Add rotation ceremony and audit. |
| F-016 | Low | English UI copy and accessibility are incomplete; could cause operator error. | OPEN | Complete translation and WCAG audit. |
| F-017 | Low | Maintenance mode does not pause every operational workflow. | OPEN | Define maintenance behavior and test. |

## Verified/fixed during this build

- CSRF protection on cookie mutations implemented and tested.
- TOTP replay prevented by last-step persistence.
- Password hashes and MFA secrets excluded from API responses/export; MFA encrypted at rest.
- Session revocation on suspension/password reset tested.
- Request logging disabled to reduce token leakage.
- Login SQL injection test rejected.
- Cross-user session deletion and WS ownership tests pass.

## Disclosure policy

Report unresolved security issues in `docs/KNOWN_LIMITATIONS.md` and this file. Do not mark a security finding fixed without a reproducible test and evidence.
