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

## Phase 6 advanced security surfaces (2026-12-07)

Scope adds trusted browsers, endpoint-protection status, Windows Firewall
readback, and the Phase 5 WebRTC/print/shared-folder channels. These are
**control-plane views and optional controls**, not a claim of EDR, firewall
enforcement, OS isolation or ransomware protection.

| Threat | New surface | Mitigation / status | Residual |
|---|---|---|---|
| Stolen session cookie | Trusted browser, portal, Electron | Trusted browser requires a non-extractable P-256 proof in addition to the `np_device` bearer identifier; the cookie alone never skips MFA; sessions are bound to `device_id`; revocation kills device sessions/sockets; Secure + HttpOnly + SameSite=Lax, path-scoped to `/api/v1/auth`, default off | A stolen cookie jar plus a compromised same-origin/XSS context can sign; cloned browser profiles are not cryptographically detectable (no ECDSA counter/attestation); LAN HTTP disables the feature |
| Trusted-device enrollment by a stale session | Device registration | MFA-assured session + ≤10-minute recent-auth window; policy default off; cap per user; registration/verification is challenge-response; no device row without a valid signature | No hardware attestation; a compromised browser at enrollment time can register |
| Device revocation race | Login assertion vs admin revoke | Device row `FOR UPDATE`; challenge consumed atomically; revocation revokes `auth_sessions` by `device_id` and closes in-process WS; next request fails | An already-open socket on another control-plane process is not force-closed without pub/sub |
| Passkey/recovery persistence after reset | WebAuthn/recovery | Admin password reset/suspend deletes passkeys and unused recovery codes; passkey enrollment and recovery-code regeneration require recent auth; MFA disable already requires TOTP | Existing sessions on other instances are DB-revoked, not socket-broadcast |
| False “Defender protected” / EDR spoofing | Endpoint status | Read-only `Get-MpComputerStatus`/`Get-MpPreference`/SecurityCenter2; report `AMRunningMode`, signature age, CFA/NP/ASR, third-party AV presence; no detection or response claim | A compromised host can report healthy; exclusions require elevation; Defender status is not an EDR tenant/integration; ransomware guarantee remains BLOCKED |
| Firewall drift / false enforcement | Firewall readback | On-demand effective profile/NetPlus-rule readback; broad Any/Public profiles, port mismatch, disabled profiles/rules and missing rules are drift; no runtime mutation API; installer/lab script requires elevation and explicit rollback | GPO precedence/local admin edits; no scheduler/alert/history; display-name rules are spoofable; “enforcement” is not claimed |
| WebRTC media bypass / TURN credential leak | WebRTC bridge | Signaling on authenticated owner socket; VP8 bridge default off; media is DTLS-SRTP; coturn REST short-lived HMAC credentials (TTL 300–86400) when configured; no data-channel input; 2-bridge cap; WS fallback | Media bypasses server recording/bitrate policy; no real TURN/TLS/WAN run; no cross-browser matrix; credentials are not refreshed mid-session |
| Untrusted print PDF inline | Print to PDF | Generated locally by the helper; `%PDF-` check; one-time transfer; `application/pdf` inline + nosniff; page/size caps | No AV/DLP/content scan; arbitrary app print dialog/virtual printer remains BLOCKED |
| Shared-folder content | Shared folders | Server-side blob store, ACLs/grants/admin override, quota, hash, inert preview allow-list, audit; no client path reaches the filesystem | No built-in AV/DLP/content scan, drive mapping/WebDAV, grant-editing UI or secure erase |
| Privacy of observation/recording | Sessions | **Explicit pre-attach owner consent** for live observation; observer receives no ready/status/frame before approval; deny/timeout closes; owner stop; opt-in frame recording with audit/retention | Observer consent registry is process-local; no observer recording; recording has no in-session indicator |
| Audit tampering | All security events | Structured org-scoped audit with actor/IP/UA/object; device/posture actions audit; no secrets/signatures/keys | Table is mutable by DB role; no WORM/hash chain/SIEM export; audit failures on some paths are swallowed |

### Phase 6 identity and consent additions

- OIDC identity is keyed by exact `(issuer, subject)`, verifies signature/
  issuer/audience/nonce/expiry, and requires a verified email for linking/
  provisioning. LDAP simple bind uses a separate bind/search, escaped filters,
  TLS policy and explicit group-to-role mapping. Real Entra/AD, SCIM, nested
  groups and automatic deprovisioning are not verified.
- Trusted browsers are a WebCrypto public-key credential plus an HttpOnly
  identifier; the server never trusts a client-supplied device id. A fresh
  login starts with `reauth_at = NULL`; credential operations require a fresh
  password/TOTP step-up, so a stolen session alone cannot mint durable
  credentials (F-020 mitigated 2026-12-09; federated/passkey-only accounts
  without a local password fail closed).
- Shadowing requires owner approval before frames attach; the observer is
  read-only and every approve/deny/start/end is audited.
- Defender/firewall are read-only posture on this host; no EDR adapter,
  enforcement, scheduler or ransomware guarantee.

### Phase 6 security evidence bar

- SEC-005 stays **PARTIAL**: software P-256 key + bearer identifier, default
  off, no attestation/hardware validation; never “device-bound” or
  “stolen-cookie-proof”.
- SEC-006 stays **PARTIAL/BLOCKED for EDR parity**: Defender status readback on
  this host only; no vendor adapter, tenant, detection or response validation.
- SEC-007 stays **PARTIAL**: on-demand readback/drift and a lab/installer
  apply/rollback script; no runtime port opening, scheduler, alerting or GPO
  orchestration.
- REF-014 stays **BLOCKED** as an aggregate Advanced Security parity claim until
  every component has evidence and E3 items exist.
