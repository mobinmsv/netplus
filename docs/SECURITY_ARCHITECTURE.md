# Security architecture

Date: 2026-12-02

## Identity and sessions

- Portal passwords hash with scrypt (`N=16384,r=8,p=1`, random 16-byte salt, 64-byte key). Verification uses `timingSafeEqual`.
- Unknown users still perform a dummy scrypt operation to reduce account-enumeration timing differences.
- Five failed passwords lock the account for 15 minutes; a DB-backed counter and audit events are kept. A configurable per-IP login rate limit (default 10/min) also applies.
- TOTP is RFC 6238 SHA-1, 6 digits/30s, ±1 step. The last accepted step is stored, preventing replay. Secrets are encrypted at rest with AES-256-GCM using an HKDF-derived key from `SESSION_SECRET`.
- Ten recovery codes are generated once, stored as SHA-256 hashes, and consumed on use.
- Auth sessions use a 32-byte random token, stored only as SHA-256. Cookies are `HttpOnly`, `SameSite=Lax`, `Secure` in production, with a separate non-HttpOnly CSRF cookie.
- State-changing cookie requests require matching CSRF cookie + `x-csrf-token` header. Bearer/agent clients are exempt from browser CSRF because they are not cookie-driven.
- Every permission check reloads the user's roles from the database per request. Suspension/revocation takes effect immediately; no cached permission grant outlives DB revocation.

## Authorization

- Permissions are a closed vocabulary. Roles are org-scoped; system roles are immutable via API.
- Application access is a pure deny-by-default function (`packages/shared/src/access.ts`):
  - disabled app → deny;
  - matching explicit deny → deny;
  - no matching allow → deny;
  - outside schedule → deny;
  - policy overrides only tighten.
- The same function is used by portal listing, admin preview and launch. The launch route re-evaluates and logs denials.
- Full desktop is a separate `applications.kind=desktop` row requiring an explicit assignment. It is not implied by any application permission.

## Machine trust

- Host enrollment uses a one-time 32-byte token, stored as SHA-256 and consumed atomically.
- The agent generates an Ed25519 keypair locally. Only the public key is enrolled.
- Agent WS handshake: `sig = Ed25519(hostId.ts.nonce)`, timestamp ±180s, nonce replay cache.
- The control plane signs launch tickets with an Ed25519 key stored under `CONTROL_KEY_DIR` (private key mode 0600 where supported). Agents pin the control public key received at enrollment and refuse a changed key without explicit re-enrollment.
- Launch tickets expire in 60s and are bound to JTI, user, session, app and host. Agents verify signature/claims/expiry and reject reused JTIs.
- Browser session WS uses a separate 15-minute Ed25519 token bound to session + user. The gateway verifies ownership before attaching.

## Transport

- The verified transport is authenticated WebSocket with binary JPEG/WebP frames. TLS/WSS is provided by the deployment reverse proxy; there is no built-in TLS listener.
- Frame header: 32-bit big-endian JSON length + JSON header + encoded image. Header length is bounded (16 KiB); WS max payload 2 MiB.
- Input is rate-limited per browser socket (500 events/s). Invalid JSON is ignored. Input coordinates are normalized and clamped.
- The API does not route every frame through an additional media server; it currently proxies frames through the Node gateway. This is a scaling limitation, not a claim of direct media path.

## Windows host controls

- Application definitions come only from the authenticated control plane; the agent never accepts executable paths from the browser.
- The launched process is assigned to a kill-on-close Job Object; `taskkill /T /F` is a fallback. This is lifecycle cleanup, not a security sandbox.
- App-only capture enumerates windows and filters by the launched PID. Unrelated windows are not captured in the normal path.
- Clipboard is text-only, policy-checked in both control plane and agent, and uses PowerShell `Get-Clipboard`/`Set-Clipboard`.
- **Not implemented:** restricted token/session worker, AppLocker/WDAC, NTFS ACL enforcement, desktop isolation, executable hash verification, service hardening. See `SECURITY_FINDINGS.md` F-001/F-002.

## Data and secrets

- Secrets excluded from config export: password hashes, TOTP secrets, recovery hashes, enrollment tokens, host private keys.
- Request logging is disabled to avoid query-string token leakage; structured audit stores only necessary metadata. Clipboard contents/passwords are not written to routine logs.
- Backups must be encrypted/protected by the operator; configuration export is not a full database backup.

## Network and deployment

- Bind loopback by default. Public deployment: reverse proxy, TLS 1.2+, HSTS, WSS, firewall, no public 3389, restrict `/metrics` and admin surface.
- CORS allowlist is derived from `PUBLIC_ORIGIN` (plus localhost in dev); credentials enabled.
- CSP: `default-src 'self'`, scripts self, styles self+inline (VibeFarsi inline tokens), images self/data/blob, connect self/ws/wss, frame-ancestors none.
- Rate limit globally 600/min per IP, login 10/min default, enrollment 10/min, scan 6/min, launch 20/min.

## Trusted browsers (Phase 6, optional)

- A trusted browser is a **non-extractable browser WebCrypto P-256 key** stored in IndexedDB plus a server-issued `np_device` bearer identifier. The identifier alone never skips MFA: the server issues a 60-second single-use challenge and verifies a raw IEEE-P1363 signature over `netplus-device-v1\n<challenge>`.
- Enrollment requires an existing **multi-factor** session (TOTP/recovery/passkey) and a recent authentication (≤10 minutes); no device row is created without a valid signature. The feature is **off by default** per organization and is refused when secure cookies are disabled (LAN HTTP).
- Trust replaces the TOTP/recovery step on later password logins only. It never replaces the password and never creates a second factor for a user without MFA.
- Sessions carry `device_id` and `assurance`; revocation sets the device revoked, revokes its `auth_sessions` and closes in-process session sockets. Admin password reset/suspension/delete revoke trusted devices, passkeys, unused recovery codes and sessions; MFA disable revokes devices and other sessions but deliberately leaves passkeys (a separate factor).
- Limits: software-backed key (no attestation/counter), XSS in the portal can sign, cloned browser profiles are not detectable, and immediate socket close is single-process. See `docs/TRUSTED_DEVICES.md`.

## Endpoint protection and firewall posture (Phase 6, read-only)

- `GET /api/v1/admin/security/endpoint-protection` reads Defender state visible to a normal user (`Get-MpComputerStatus`, `Get-MpPreference`, SecurityCenter2) and labels it **status only**: not an EDR integration, not detection/response, not a ransomware guarantee. Exclusions and some policy details require elevation and are reported as unavailable.
- `GET /api/v1/admin/security/firewall` reads effective profiles and `NetPlus*` rules and computes on-demand drift (disabled profile/rule, non-allow, non-inbound, port mismatch, Any/Public profile, missing rule). It is **readback**, not enforcement, and never mutates a rule. The only mutation path is the elevated installer/lab script with an explicit `-Execute` and rollback.
- Both routes require `security.read`, cache results briefly and spawn the system PowerShell by absolute path. A compromised host can report healthy; GPO precedence and local admin edits are outside the readback.

## Residual risk

The largest residual risks are OS-level application escape, TLS/deployment mistakes, host binary replacement, single-instance availability, and lack of independent security testing. These are disclosed, not mitigated by claims.
