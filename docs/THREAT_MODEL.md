# Threat model (STRIDE-oriented)

Date: 2026-12-02  
Scope: NetPlus control plane, browser portal, Windows host agent, PostgreSQL, WebSocket transport, admin console.

## Assets

- User credentials and TOTP secrets/recovery codes.
- Host Ed25519 private keys and control-plane signing key.
- Session tokens and launch authorizations.
- Application definitions and access assignments.
- Remote screen frames, keyboard/clipboard content, session metadata.
- Audit trail and configuration/backups.
- Windows host process integrity and the user's files/desktop.

## Actors

Anonymous internet user, authenticated portal user, administrator, security administrator, helpdesk, host agent, compromised application, malicious local user on the host, network attacker, insider administrator, dependency attacker.

## Trust boundaries

1. Browser ↔ TLS reverse proxy.
2. Reverse proxy ↔ API.
3. API ↔ PostgreSQL.
4. API ↔ agent (WSS signed handshake).
5. Agent ↔ launched Windows process/session.
6. Admin UI ↔ admin API.
7. Host user ↔ other host users/sessions (currently not separated at OS level).
8. Build/test tooling ↔ production artifacts.

## STRIDE summary

| Threat | Example | Mitigation | Residual / status |
|---|---|---|---|
| Spoofing | Stolen cookie; fake agent; forged launch ticket; stolen credential | HttpOnly cookie, WebAuthn/passkeys with required user verification, Ed25519 host handshake, signed ticket, key pinning | No physical-authenticator acceptance yet; TLS external; agent key file ACL needs installer hardening |
| Tampering | Modify assignment/app/path; tamper ticket; edit launch message | Server-side authorization, DB constraints, checksummed migrations, signed ticket, fixed admin app definitions | A compromised control plane can sign anything; host integrity/hash pinning missing |
| Repudiation | Admin denies action; user denies launch | Structured audit with actor/IP/UA/object; session events | No append-only WORM/SIEM export yet |
| Information disclosure | Cross-user session; logs containing tokens; screen shows other windows; clipboard leak | Owner-bound session tokens; request logging disabled; `npv1` subprotocol + origin check; app-only capture by PID; host-bound clipboard policy; secrets excluded from backup; MFA secret encryption | Already-open session sockets survive logout; app-only capture is not OS isolation; no image/file clipboard policy proof |
| Denial of service | Login flood; WS input flood; huge messages; many sessions | Rate limit, lockout, body limit 1 MB, WS max payload 2 MB, input budget 500/s, instance limits, timeouts | In-memory limits per instance; no global DDoS protection |
| Elevation of privilege | User launches unassigned app; shell escape; child process; file dialog access | Deny-by-default, signed ticket, ticket claims, app-only capture | **Critical gap:** no restricted token/AppLocker/WDAC/filesystem/desktop isolation. Do not claim otherwise |
| Session hijacking | Steal WS token; CSRF; fixation | Short-lived signed session token bound to auth session, cookie HttpOnly/SameSite, CSRF, server-side revocation | Open WS sockets are not force-closed on logout; no device binding |
| Cross-tenant/IDOR | Guess another user's app/session/host ID | Org-scoped queries, owner checks, UUIDs, 404 for cross-user | Single-org implementation; no multi-tenant test lab |
| Supply chain | Malicious npm dependency | Lockfile, pinned versions, review, CycloneDX SBOM (147 production components), `pnpm audit --prod` 0 advisories/183 at point-in-time | No maintained CVE programme/CI gate; independent pentest missing |
| Insider admin | Export config, revoke sessions, see audit | Role permissions, audit, config export excludes secrets | Separation-of-duties gap: independent audit reports administrator→super_admin escalation and privileged reset paths; open |
| Windows host compromise | Local admin reads agent key, replaces app binary | Key stays local, app path admin-managed | No executable hash pinning, no service ACL hardening, no host attestation |
| Ransomware | Malicious published app encrypts files | Not claimed; policy-only restrictions | No EDR/ransomware integration; critical blocked scope |
| Privacy | Hidden monitoring/recording | No shadowing/recording; user receives session message; audit transparent | Future features require explicit consent/notification design |

## Phase 6 RDP/Guacamole-specific threats (scaffold, 2026-12-04)

The RDP gateway scaffold adds a new trust boundary: API ↔ guacd (plain TCP,
private/loopback) and guacd ↔ RDS host. Controls implemented in the scaffold:
server-side target/credential selection only; one-time HMAC tickets bound to
session/user/app/target/gateway with a 5–60s TTL and replay store; bounded
Guacamole instruction parsing; no credentials in argv/logs/errors/tickets;
rejection of browser-injected `select`/`args`/`connect`/`ready`/`argv`/USB
opcodes; size/rate/backpressure/idle/max-duration limits; certificate pinning by
default and `ignore-cert=false`; `disable-auth=false`; per-session virtual-drive
path validation; audit events without content.

Residual RDP risks: guacd/FreeRDP/Ghostscript are native parsers of untrusted
data and are not yet deployed, patched or isolated; guacd TCP is not TLS; the
JTI store is in-process (no HA/multi-instance guarantee); a compromised control
plane can mint tickets; RDP grants the Windows user their desktop privileges
(not OS isolation); no independent RDP penetration test or load test exists.
See `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`.

## Highest-risk issues

1. **OS-level application isolation is not implemented.** The strongest access-control claims stop at server-side launch authorization and process-window capture. This is a critical blocker, not a bug to hide.
2. **TLS is deployment-dependent.** Running the dev HTTP listener beyond loopback leaks cookies/tokens and allows MITM.
3. **Single-instance control plane and in-memory WS registries** limit HA/security assumptions.
4. **Admin/super-admin is a high-value account.** TOTP is available but not enforced; no recovery workflow beyond one-time codes.
5. **Token in WS query** may be captured by access logs/proxies; routine logging is disabled, but production proxies must redact query strings.
6. **Host application integrity** (binary replacement) is not verified.

## Assumptions

- The operator deploys behind a correctly configured TLS reverse proxy with no public RDP/3389.
- PostgreSQL and host filesystem are protected by OS/network controls.
- Administrators authorize only known applications and test them before publication.
- Remote access is authorized; no hidden/stealth installation or surveillance.

## Review status

No independent penetration test has been completed. This model is a living engineering document, not a certification. Any claim of production security requires the open findings in `docs/SECURITY_FINDINGS.md` to be closed or explicitly accepted by the operator.
