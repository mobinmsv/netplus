# Trusted browsers (SEC-005)

**Status: PARTIAL / TESTED (unit + real-PostgreSQL integration + browser key E2E).** Not a parity
claim, not hardware attestation, and not a replacement for TOTP. The accurate
name is **trusted browser (possession key + bearer identifier)**.

A trusted browser lets a returning user skip the TOTP/recovery prompt on
password login. It never skips the password, is off by default, and is only
available to users who already have TOTP enabled. Possession of the device
cookie alone cannot complete login.

## Trust model

| Layer | What it is | Where it lives |
|---|---|---|
| Key pair | Non-extractable browser WebCrypto ECDSA P-256 key | Browser IndexedDB |
| Bearer identifier | Random 32-byte value in the HttpOnly `np_device` cookie | Cookie + SHA-256 in `trusted_devices.cookie_hash` |
| Public key | Strict JWK: exactly `kty=EC`, `crv=P-256`, 32-byte `x`, 32-byte `y` | `trusted_devices.public_key_jwk` |
| Challenge | Random 32-byte value, 60-second lifetime, single use | `trusted_device_challenges` |
| Signature | ECDSA over `netplus-device-v1\n<challenge>`, raw P1363 64-byte `r||s` | Sent once to `/api/v1/auth/devices/assert` |

The cookie identifies a row; the private key proves possession. A copied cookie
without the private key fails every assertion. A copied private key is not
detectable (see residual risks).

### Login flow

1. `POST /api/v1/auth/login` with identifier + password.
2. If the password is correct, TOTP is enabled, the policy is `optional`, and
   the browser sends a live `np_device` cookie, the server returns
   `200 { stepUp: "device", challengeId, challenge, expiresAt, userId }`
   and **no session cookie**.
3. The browser signs the challenge and calls `POST /api/v1/auth/devices/assert`
   with the cookie and signature. The server consumes the challenge atomically
   and issues a `multi_factor` session bound to the device.
4. The device cookie identifier is rotated on every successful assertion.
5. Any failure (unknown/revoked/expired device, changed user agent, wrong
   signature, replayed or expired challenge, policy off) falls through to the
   normal `MFA_REQUIRED` path. A device failure with no TOTP code attempted does
   not add an account lockout penalty; wrong TOTP/recovery codes still do.

`skipDevice: true` in the login body forces the conservative TOTP/recovery path
even when a valid device cookie is present.

## Policy and settings

`trusted_device_settings` is per organization, defaults to `mode='off'`, and is
administered at `GET/PUT /api/v1/admin/security/trusted-devices/policy`
(`security.read` / `security.write`, CSRF on writes, audited). Only `off` and
`optional` exist; there is deliberately no `required` mode.

- `trust_days` is 1–365 (default 30). Expiry is computed as
  `created_at + trust_days` at every login/assertion, so lowering the policy
  applies immediately, including to already-enrolled browsers.
- Enrollment and assertion also require `secureCookies` (HTTPS or an
  operator-forced secure cookie). On a plain-HTTP LAN install the feature is
  refused with `SECURE_COOKIE_REQUIRED` / `TRUSTED_DEVICES_DISABLED` rather than
  issuing a sniffable trust cookie.
- User agent change is a step-up signal (trust not granted). A successful TOTP
  login does not rewrite the stored user agent, so after a browser update the
  user removes and re-enrolls the browser. IP change is audited
  (`auth.device_ip_changed`) but does not block by itself. Neither is a control
  against a stolen key.
- Per-user cap: 10 active trusted browsers. Registration locks the user row so
  concurrent verifications cannot exceed the cap; a full set returns
  `409 DEVICE_LIMIT_REACHED`. The same active public key cannot back two rows
  (`409 DEVICE_KEY_ALREADY_REGISTERED`); re-enrollment after revocation is allowed.
- Registration options/verify are rate-limited per IP (120/min) and failed
  verifications are audited with a code only, never the key/signature.

## Session assurance and `auth_sessions.device_id`

Migration `017_trusted_devices.sql` adds:

- `auth_sessions.assurance` (`single_factor` default, `multi_factor`)
- `auth_sessions.device_id` (nullable FK to `trusted_devices`)
- `trusted_device_settings`, `trusted_devices`, `trusted_device_challenges`

All session issuance goes through `issueSessionForUser`:

| Login path | Assurance | Device id |
|---|---|---|
| Password + TOTP/recovery | `multi_factor` | null |
| Password + trusted-browser assertion | `multi_factor` | device row |
| Passkey | `multi_factor` | null |
| Password only (no TOTP) | `single_factor` | null |
| OIDC | `single_factor` | null |
| LDAP/Active Directory simple bind | `single_factor` | null |

`requireMultiFactor` gates enrollment and `requireRecentAuth` requires an
explicit `auth_sessions.reauth_at` proof at most 10 minutes old
(`STEP_UP_REQUIRED` otherwise). Password, passkey and trusted-device logins set
it at creation; OIDC/LDAP sessions leave it NULL and must call
`POST /api/v1/auth/reauth` (password + TOTP when enabled) or use a local login.
A fresh MFA session is still a recent-auth proof, so a stolen fresh session is
a documented residual risk. Federation logins cannot enroll a trusted browser:
OIDC/LDAP are `single_factor`, and passkey is already multi-factor.

## Endpoints

| Method / path | Auth | Notes |
|---|---|---|
| `POST /api/v1/auth/devices/register/options` | session + CSRF, multi-factor, recent auth | policy on, TOTP on, secure cookies, cap |
| `POST /api/v1/auth/devices/register/verify` | same | strict JWK + signature; sets `np_device` |
| `POST /api/v1/auth/devices/assert` | no session cookie; login rate limit | reads `np_device`, consumes challenge, sets session + rotated device cookie |
| `GET /api/v1/auth/devices` | session | safe list; never hashes or public keys |
| `DELETE /api/v1/auth/devices/:deviceId` | session + CSRF, own device only | revokes device and its sessions; current browser is signed out and the cookie cleared |
| `GET /api/v1/admin/security/trusted-devices` | `security.read` | org-scoped, paginated |
| `GET/PUT /api/v1/admin/security/trusted-devices/policy` | `security.read` / `security.write` | strict Zod schema, audited |
| `DELETE /api/v1/admin/security/trusted-devices/:deviceId` | `security.write` + CSRF | revokes device and its sessions, audited |
| `POST /api/v1/admin/security/trusted-devices/users/:userId/revoke-all` | `security.write` + CSRF | revokes all of a user's devices, audited |

The `np_device` cookie is `HttpOnly`, `SameSite=Lax`, `Secure` when configured,
`Path=/api/v1/auth`, and 180 days. It is never returned in JSON.

## Revocation

Revocation is reciprocal:

- Revoking a device sets `status='revoked'` and revokes every `auth_sessions`
  row with that `device_id`; in-process session WebSockets for those sessions
  are closed through the existing logout/revocation helpers.
- Password change, admin password reset, MFA disable, recovery-code
  regeneration, passkey add/remove, account suspension and deletion revoke the
  user's trusted devices (and related sessions) as well. Logout intentionally
  keeps both the device row and the `np_device` cookie.
- Assertion and revocation take `FOR UPDATE` locks on the challenge/device row.
  A revocation racing an assertion either wins before the check or revokes the
  newly issued session after it commits; the final state has no active device
  and no unrevoked device-bound session.

**Immediate closure is only guaranteed inside one control-plane process.**
`closeSessionSocketsForAuthSession` is an in-process registry. With multiple API
instances (not implemented), a WebSocket held by another instance remains open
until it reconnects; database revocation still blocks new HTTP requests and
reconnects. There is no push/Redis bus yet.

## Residual risks (honest limits)

- **No attestation, no hardware binding.** This is a software key in browser
  storage. It says nothing about TPM, Secure Enclave or device health.
- **XSS can sign.** Malicious script on the portal origin can use the
  non-extractable key through WebCrypto while the page is open. CSP and XSS
  prevention remain the primary control; non-extractability only prevents
  copying the private key material itself.
- **A cloned key is not detectable.** If an attacker can use the browser
  profile (or a browser bug allows extraction), the clone signs like the
  original. There is no attestation, counter or anomaly engine.
- **Bearer cookie + key, not proof of the physical machine.** A stolen profile
  or a shared browser profile can pass. This is why the feature never replaces
  the password and defaults off.
- **Plain HTTP is unsupported.** Without `Secure`, the bearer cookie can be
  sniffed on a LAN; the API refuses enrollment/assertion and policy enablement
  in that mode.
- **Single-tenant resolution.** Login uses the user's org; there is no
  cross-org device identity or OIDC/LDAP device trust.
- **No remote Windows session termination from device revocation.** Only
  control-plane sessions/WebSockets are affected.
- **No protection against an already-compromised browser.** A keylogger or
  malicious extension that can drive the page can sign; the 60-second,
  single-use challenge only narrows replay.
- **Expired challenge rows are retained.** There is no challenge sweeper; they
  are single-use and expired rows can never be consumed, but the table grows
  slowly with device logins.
- **Recent auth is measured from session creation.** Re-entering a password or
  TOTP inside an existing session does not refresh the 10-minute window; sign
  in again to enroll a browser. The same applies after a browser user-agent
  change (see above).

## Auditing

Device events are written to `audit_events` and awaited (not fire-and-forget):
`security.trusted_device_registered`, `security.trusted_device_revoked`,
`security.trusted_devices_revoked_all`,
`security.trusted_device_policy_updated`, `auth.device_step_up`,
`auth.device_trust_rejected`, `auth.device_assert_failed`,
`auth.device_ip_changed`, plus the normal `auth.login_success` with method
`trusted_device`. No public key, cookie hash or signature is written to audit.

## Evidence

| Command | Result |
|---|---|
| `npx vitest run tests/unit/trusted-devices.test.ts` | 24 passed (policy matrix, real WebCrypto P1363 + DER rejection, JWK rejection) |
| `npx vitest run tests/integration/trusted-devices.test.ts` | 13 passed on real PostgreSQL (gates, strict JWK + duplicate-key rejection, step-up/assert, rotation/replay, revocation race, cap/cap race, policy off/UA/expiry, reciprocal revocation, self-removal, admin permissions/audit, shared-assurance matrix); registration failures are audited and the endpoints have a 120/min per-IP route limit |
| `pnpm exec playwright test --config playwright.device-key.config.ts` | 1 passed in real Chrome: non-extractable private key, public JWK exactly `kty/crv/x/y`, 64-byte P1363 signature verifies |
| `pnpm test` | 724 passed + 2 skipped across 88 files (2026-12-07) |
| `pnpm -r typecheck` / `pnpm --filter @netplus/web build` | green |

The browser UI stores the non-extractable key in IndexedDB, strips the public
JWK to the accepted four members, signs the challenge, and is exercised by
`tests/e2e/device-key.spec.ts`. A full browser login E2E (register → logout →
password-only login skips TOTP; clear IndexedDB → TOTP returns) is still missing.

## Recommended matrix status

Keep `SEC-005` **PARTIAL** (software key, no attestation, no browser E2E).
Do not mark it VERIFIED or describe it as device-bound MFA.

## Federated step-up limitation (2026-12-07)

OIDC and LDAP/AD sessions are `single_factor` and have `reauth_at = NULL`.
`POST /auth/reauth` requires the local password (and TOTP when enabled), but
JIT/federated accounts may hold a non-login sentinel hash instead of a local
password. Until a separate federated step-up ceremony is implemented, those
users **cannot enroll a trusted browser, add/remove a passkey, or rotate local
recovery codes**. This is a deliberate fail-closed limitation, not a claim that
federated step-up works. A local administrator password reset or a local
password login is the current recovery path.
