# Security findings

Status legend: **OPEN**, **MITIGATED**, **BLOCKED**, **ACCEPTED (operator decision required)**. No finding is closed without evidence.

| ID | Severity | Finding | Status | Required action |
|---|---|---|---|---|
| F-001 | Critical | No OS-level application isolation: a published app runs in the interactive user session; filesystem, desktop, shell and child processes are not confined. | OPEN / BLOCKED (B-05) | Build Windows service + session worker, restricted token, private desktop, AppLocker/WDAC, NTFS ACLs; adversarial real-host tests. Do not claim isolation before that. |
| F-002 | High | WebSocket session token in URL query could be recorded by proxies/access logs. | MITIGATED | Token now travels as the `npv1.<token>` WebSocket subprotocol; the gateway rejects URL tokens and enforces a same-origin/`PUBLIC_ORIGIN` check. Keep proxy logging guidance and a regression test. |
| F-003 | High | TLS is external; a deployment that exposes the HTTP listener or skips WSS breaks confidentiality. | BLOCKED (B-10) | Reverse proxy with valid certs/HSTS; production startup warning/refusal for non-loopback HTTP; network tests. |
| F-004 | High | App-only capture is not a security boundary; child-process windows/popups may not appear and unrelated windows could appear if PID reuse/window discovery is wrong. | OPEN / MITIGATED PARTIALLY | Strict PID ownership is implemented; add session/desktop isolation, PID/creation-time checks, and adversarial tests. Disclose limitation. |
| F-005 | Medium | Windows executable integrity is not verified; an admin/attacker who replaces the binary path can alter behavior. | OPEN | Add file hash/version policy, signed publisher checks, optional AppLocker. |
| F-006 | Medium | Agent private key/config file ACLs rely on user profile defaults on Windows; `chmod` is not a Windows ACL. The dev workspace now restricts `.env` to Administrators + current user and stores the agent key as a `dpapi:v1:` envelope. | OPEN / MITIGATED PARTIALLY | Installer must `icacls` config/service directories to the service SID; verify with access tests. |
| F-007 | Medium | Single control-plane instance/in-memory WS registries; no HA/global rate limiting. | ACCEPTED for current beta | Add shared broker/Redis, sticky WS, gateway redundancy, distributed limits. |
| F-008 | Medium | No maintained dependency CVE programme or independent penetration test. A one-off `pnpm audit --prod` after the dependency upgrade reports 0 advisories across 183 production deps. | OPEN | Keep the clean audit as point-in-time only; wire maintained dependency scanning into CI and commission an external pentest. |
| F-009 | Medium | No IP/geo/trusted-device/EDR/firewall parity. WebAuthn/passkeys are implemented and virtual-authenticator tested, but no physical authenticator or attestation trust policy exists. | BLOCKED (B-09) | Implement/test remaining Advanced Security parity in an authorized lab; physical passkey acceptance; do not claim full parity. |
| F-010 | Medium | `/metrics` and `/health` are unauthenticated; metrics expose aggregate operational counts. | ACCEPTED with proxy restriction | Restrict at reverse proxy or add a scrape token; document. |
| F-011 | Medium | Clipboard uses a PowerShell bridge; command construction uses base64 for writes, but performance/AV/EDR interaction is not tested. Agent clipboard messages are now host-bound, but full browser E2E is pending. | OPEN | Prefer native clipboard API/FFI, test with constrained language mode/EDR, add browser clipboard E2E. |
| F-012 | Medium | Session token/session fixation: login does not rotate a pre-existing anonymous session (none exists), but no device binding. | LOW residual | Add device/session metadata, optional binding, short TTL; test. |
| F-013 | Low | MFA is optional per user; no enforced org/role policy. | OPEN | Add org policy for mandatory MFA for admins. |
| F-014 | Low | Password policy is global (12+ upper/lower/digit), not configurable per org. | OPEN | Add policy settings with validation/tests. |
| F-015 | Low | Agent key-change handling requires manual `--force-enroll`; no key rotation runbook. | OPEN | Add rotation ceremony and audit. |
| F-016 | Low | English UI copy and accessibility are incomplete; could cause operator error. Axe/mobile E2E passed 5/1 with 0 serious/critical, but screen-reader/physical-device and the supplemental admin-route sweep remain. | OPEN | Complete translation; finish screen-reader/device testing and the skipped sweep. |
| F-017 | Low | Maintenance mode does not pause every operational workflow. | OPEN | Define maintenance behavior and test. |

## Verified/fixed during this build

- CSRF protection on cookie mutations implemented and tested.
- TOTP replay prevented by last-step persistence; the TOTP-race path is regression-covered in the 69-test suite.
- Electron security hardening re-verified: `contextIsolation`, `sandbox`, no `nodeIntegration`, minimal preload allowlist; source E2E passed after the dependency upgrade.
- Password hashes and MFA secrets excluded from API responses/export; MFA encrypted at rest.
- Session revocation on suspension/password reset tested.
- Request logging disabled to reduce token leakage.
- Login SQL injection test rejected.
- Cross-user session deletion and WS ownership tests pass.
- Launch authorization now returns the tightened effective assignment policy; a regression test asserts an assignment clipboard override reaches the agent.
- Session WebSocket tokens carry the auth-session id (`asid`); the gateway checks `auth_sessions` and closes new connections with `4003` after logout (`tests/integration/acceptance.test.ts`).
- Agent-originated clipboard messages are accepted only when the session belongs to the sending host (`tests/integration/host-binding.test.ts`).
- The per-user/application instance-limit check and session insert are serialized with a PostgreSQL advisory transaction lock; the concurrent-launch test proves one `201` and one `409` (`tests/integration/instance-limit.test.ts`).
- Delegated administrators cannot self-elevate or grant/manage roles with more permissions than they hold (`tests/integration/rbac-escalation.test.ts`, 4 tests).
- Application PATCH preserves unspecified enabled/schedule/policy/timeout fields and rejects invalid kind changes (`tests/integration/application-patch.test.ts`, 2 tests).
- Schedule enforcement now covers reconnect and terminates a live session once the stored schedule excludes the user (`tests/integration/schedule-enforcement.test.ts`).
- Session WebSocket input/quality messages are runtime-validated in the gateway/agent path (`tests/integration/ws-validation.test.ts`; host-agent control-validation tests).
- MFA lockout/recovery-code attempt handling is regression-tested (`tests/integration/auth-security.test.ts`).
- Host-agent private key is stored at rest instead of plaintext in the config file (`tests/unit/agent-config-secrets.test.ts`); launch-ticket JTI replay state has explicit pruning tests (`tests/unit/jti-store.test.ts`).
- Production dependencies were upgraded (Fastify 5.12.8, React Router 7.18.7, ws 8.23.1, zod 4.6.7 and related plugins); `pnpm audit --prod --json` reports **0 advisories / 183 production dependencies** at this point-in-time.
- Password hashing uses scrypt **N=32768, r=8, p=1, keylen=64**; MFA recovery codes are **80-bit**.
- API and host-agent production builds disable source maps; `.env` ACL is restricted to Administrators + current user; the agent config stores the private key as a DPAPI envelope (no PEM in plaintext).
- Accessibility E2E: Playwright + axe/mobile suite 5 passed/1 skipped with 0 serious/critical violations; one mobile contrast "incomplete" manually checked.

## Independent audit note

A separate read-only audit is recorded in `docs/INDEPENDENT_SECURITY_AUDIT.md` (2026-12-02). It is not a penetration test and remains the detailed source for its additional findings and their remediation status. Several audit items now have regression tests or code fixes in the working tree (RBAC escalation, application PATCH defaults, session-socket revocation, schedule re-evaluation, host-agent control validation, key-at-rest); the remaining items (notably OS isolation, durable offline termination, `/metrics`/`/health` exposure and dependency-maintenance process) must be tracked there. Do not treat the short list above as a complete substitute for that report.

## Disclosure policy

Report unresolved security issues in `docs/KNOWN_LIMITATIONS.md` and this file. Do not mark a security finding fixed without a reproducible test and evidence.
