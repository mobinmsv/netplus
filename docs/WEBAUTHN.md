# WebAuthn / passkeys

Status: **implemented and verified with a Chromium CDP virtual authenticator** (2026-12-03). Password, TOTP and recovery-code authentication are unchanged. No physical security key or platform authenticator has been tested yet; that remains a manual acceptance step.

## What exists

- `@simplewebauthn/server` 14.1.0 in `apps/api` and `@simplewebauthn/browser` 14.0.0 in `apps/web`.
- Migration `apps/api/migrations/002_webauthn.sql` with `webauthn_credentials` and `webauthn_challenges`.
- Self-service enrolment, listing, removal and passkey sign-in.
- Login page button (rendered only when the browser exposes WebAuthn) and a profile-page manage section.
- Audit actions: `auth.passkey_registered`, `auth.passkey_registration_failed`, `auth.passkey_login`, `auth.passkey_login_failed`, `auth.passkey_removed`. Successful passkey login also records `auth.login_success` with `detail.method = "passkey"`.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `WEBAUTHN_RP_ID` | hostname of the first `WEBAUTHN_ORIGIN` (or `PUBLIC_ORIGIN`) | Relying Party ID; must be a registrable domain suffix of every allowed origin |
| `WEBAUTHN_RP_NAME` | `NetPlus` | Name shown by the browser/OS passkey UI |
| `WEBAUTHN_ORIGIN` | `PUBLIC_ORIGIN` | Comma-separated page-origin allow-list, e.g. `https://portal.example.com,https://portal.example.com:8443` |
| `WEBAUTHN_CHALLENGE_TTL_SECONDS` | `120` | Challenge lifetime (30–600 s) |

Example production values:

```dotenv
WEBAUTHN_RP_ID=portal.example.com
WEBAUTHN_RP_NAME=NetPlus
WEBAUTHN_ORIGIN=https://portal.example.com
```

Production origins must use HTTPS (loopback localhost is the development exception). `WEBAUTHN_RP_ID` must be a domain, not a bare IP address: browsers reject IP RP IDs, so a deployment addressed only by IP cannot offer passkeys. In development behind Vite, `PUBLIC_ORIGIN=http://localhost:5173` defaults correctly because the page origin is the Vite origin and `/api` is proxied. If you also open the SPA directly from the API origin (for example the E2E server on port 8090), add that origin to the comma-separated allow-list.

## Browser flow

1. **Enrol** (signed in, CSRF required): `POST /api/v1/auth/webauthn/register/options` returns a challenge and creation options (`residentKey: required`, `userVerification: required`, attestation `none`). The challenge is stored server-side and bound to a short-lived `np_wa_binding` HttpOnly cookie.
2. The browser calls `navigator.credentials.create`; `POST /api/v1/auth/webauthn/register/verify` consumes the challenge atomically and verifies origin, RP ID, type, user presence and user verification. Only the COSE public key, credential ID, counter and safe metadata are stored.
3. **Sign in** (anonymous, rate-limited): `POST /api/v1/auth/webauthn/login/options` accepts an optional identifier. With an identifier, `allowCredentials` is narrowed to that account; without one, the browser may use a discoverable credential.
4. `POST /api/v1/auth/webauthn/login/verify` consumes the challenge, verifies the assertion, atomically advances the counter, audits the result and creates the same HttpOnly/CSRF session as password login.

Users can list and remove their own credentials through `/api/v1/auth/webauthn/credentials`. Removal is CSRF-protected, audited, and scoped by user ID (another user receives `404`).

### Endpoints

| Method | Path | Authentication | Notes |
|---|---|---|---|
| `GET` | `/api/v1/auth/webauthn/credentials` | session cookie | Lists the signed-in user's credentials; never returns public keys |
| `POST` | `/api/v1/auth/webauthn/register/options` | session + CSRF | Returns `{ challengeId, options }`; requires the password-change gate cleared |
| `POST` | `/api/v1/auth/webauthn/register/verify` | session + CSRF | Consumes the challenge and stores the credential; `201` |
| `DELETE` | `/api/v1/auth/webauthn/credentials/:id` | session + CSRF | Deletes only a credential owned by the caller; `404` otherwise |
| `POST` | `/api/v1/auth/webauthn/login/options` | anonymous | Optional `{ identifier }`; rate-limited by `LOGIN_RATE_LIMIT_PER_MINUTE` |
| `POST` | `/api/v1/auth/webauthn/login/verify` | anonymous | Consumes the challenge, verifies the assertion, sets the session cookies; rate-limited |

The anonymous login endpoints still require the `np_wa_binding` cookie issued by `login/options`; they are not CSRF-protected in the double-submit sense because no session exists yet.

## Security properties

- **Server-side authorization**: enrolment, listing and deletion require a live session; enrolment requires the password-change gate to be cleared.
- **CSRF**: all state-changing authenticated routes use the existing double-submit CSRF check.
- **Ceremony binding**: each challenge row stores SHA-256 of a 256-bit random HttpOnly cookie value. A challenge created in one browser cannot be completed from another. Consumed and expired rows fail closed; replay tests cover both registration and login.
- **Origin/RP binding**: `expectedOrigin` is the configured allow-list and `expectedRPID` is the configured RP ID. Cross-origin assertions are rejected.
- **User verification required**: registration and authentication both require the UV flag, not only presence.
- **Atomic counter handling**: verification uses the stored counter; the write is `UPDATE ... WHERE id = $1 AND counter = $stored`. A concurrent assertion or a regressed/repeated non-zero counter is rejected and audited. Synced passkeys that always report `0` are permitted by WebAuthn and cannot be clone-detected by counter.
- **Rate limiting**: anonymous login options and verification use `LOGIN_RATE_LIMIT_PER_MINUTE`; the global limiter still applies to enrolment routes.
- **No secret logging**: challenges, credentials, public keys and signatures are never written to audit rows. Request logging is disabled in this app; logger redaction additionally covers `*.challenge`, `*.credential`, `*.credentialID` and `*.publicKey`.
- **Account state**: suspended/disabled accounts and locked accounts are rejected even with a valid assertion. Failed assertions count toward the existing lockout threshold.
- **Session issuance parity**: passkey login calls the same `issueSessionForUser` path as password login, so cookie flags, CSRF token, audit and `mustChangePassword` behaviour cannot drift.

## Database and rollback

Forward migration:

```powershell
pnpm db:migrate
```

`webauthn_credentials` stores one row per credential (`credential_id` unique, COSE `public_key` in `bytea`, `counter bigint`, transports, AAGUID, device type, backup flag, label, timestamps). `webauthn_challenges` stores one row per ceremony (`purpose`, `challenge`, `binding_hash`, expiry, consumed time). The migration runner records a SHA-256 checksum, so never edit `002_webauthn.sql` after it has been applied; create `003_*.sql` instead.

Rollback (manual, destructive to passkey enrolments only):

```sql
DROP TABLE IF EXISTS webauthn_challenges;
DROP TABLE IF EXISTS webauthn_credentials;
DELETE FROM schema_migrations WHERE version = '002_webauthn.sql';
```

Take a database backup first. Dropping these tables does not touch `users`, `auth_sessions`, `mfa_recovery_codes` or audit history. Existing passwords, TOTP secrets and sessions keep working; users must re-enrol passkeys after re-applying the migration. If the schema is rolled back but the API code is not, passkey endpoints fail with database errors — roll back the application version too or keep the tables until the code is rolled back.

## Tests and evidence

```powershell
pnpm install --frozen-lockfile
pnpm --filter @netplus/api typecheck
pnpm --filter @netplus/web typecheck
pnpm --filter @netplus/web build
pnpm exec vitest run tests/integration/webauthn.test.ts
pnpm test
pnpm e2e:webauthn
```

Results on 2026-12-02/03 (this host):

- `pnpm --filter @netplus/api typecheck`: passed.
- `pnpm --filter @netplus/web typecheck`: passed.
- `pnpm --filter @netplus/web build`: passed (Vite production build; existing >500 kB chunk warning only).
- `tests/integration/webauthn.test.ts`: **9 passed**; `tests/unit/webauthn-config.test.ts`: **5 passed** (14/14 together). The test helper `tests/helpers/soft-authenticator.ts` builds real ES256 attestation/assertion structures (CBOR attestation object, authenticator data, ECDSA signature), so the server-side SimpleWebAuthn verification is exercised rather than mocked. Coverage includes the admin capability flag, TOTP still being enforced for password login when a passkey exists, replay, counter regression, CSRF and disabled accounts.
- Full Vitest suite (earlier run, before the final TOTP and capability tests were added): **116 passed, 1 skipped across 19 files**, including the original 69 tests and tests from parallel workstreams; no pre-existing test regressed.
- `pnpm e2e:webauthn`: **1 passed** (`tests/e2e/webauthn.spec.ts`; final clean run 26.6 s test time, 1.7 m including disposable server start and the built SPA). Uses `WebAuthn.addVirtualAuthenticator` over CDP with `ctap2_1`, internal transport, resident key and user verification. The test registers a passkey, signs out, signs in with only the passkey, verifies `auth.passkey_login` in the audit API, removes the passkey, and verifies the credential list is empty.

The E2E runner is `playwright.webauthn.config.ts`. It starts `scripts/test/webauthn-e2e-server.mts`, which creates/uses the dedicated `netplus_e2e_test` database, drops its `public` schema (guarded by the `_test` suffix), migrates, seeds an admin, and serves the built SPA on `http://localhost:8090` so the RP ID `localhost` is browser-valid. The Playwright config is opt-in; the normal `pnpm e2e` suite skips this spec unless run through the dedicated config. The config deliberately does not reuse an existing server; if startup times out, stop a stale process listening on port 8090 or an old process still connected to `netplus_e2e_test`, then rerun.

DB evidence from a passing E2E run (before cleanup): one `webauthn_credentials` row with `device_type=singleDevice`, `backed_up=false`, transports `{internal}`, and a `counter` that advanced from `0` to `1`. The final run's audit sequence (2026-12-03, local time) was: `01:01:58 auth.login_success {method:password}`, `01:02:02 auth.passkey_registered {deviceType:singleDevice, transports:[internal]}`, `01:02:07 auth.passkey_login` plus `auth.login_success {method:passkey}`, `01:02:15 auth.passkey_removed`; `webauthn_credentials` count after the test was `0`.

## Residual limitations

1. **No physical authenticator test.** Only Chromium's CDP virtual authenticator and the synthetic test authenticator have been exercised. Windows Hello, Touch ID, Android/Chrome passkeys and hardware keys are untested on real hardware.
2. **No attestation trust policy.** Registration requests `attestation: none`; AAGUID is stored but there is no MDS lookup, authenticator allow/deny list, or enterprise attestation requirement.
3. **Passkey login is a single factor.** It does not additionally ask for TOTP for users who enabled TOTP. A passkey already provides possession + local user verification; requiring both would need a product policy and a two-step UI, which is not implemented.
4. **Synced passkeys use counter 0.** They are accepted and cannot be clone-detected via the counter. This is a WebAuthn limitation, documented rather than papered over.
5. **No conditional UI / autofill.** Sign-in is a button-triggered modal, not `mediation: "conditional"` passkey autofill.
6. **Self-service only.** There is no admin screen to view or revoke another user's passkeys; account removal cascades credentials, but incident response must use the user's profile or direct database action.
7. **Username-first options can reveal credential presence.** `login/options` with an identifier returns that account's `allowCredentials`. This is standard for username-first passkey UX but is an enumeration signal; rate limiting reduces abuse.
8. **Registration requires resident (discoverable) credentials.** Older hardware security keys that cannot store a resident credential cannot enrol; this was chosen so usernameless sign-in works. A "preferred" mode could be added if such keys must be supported.
9. **Ceremony cookie is defense-in-depth.** It binds a challenge to a browser, but it is not an additional authentication factor. The assertion signature remains the security boundary.
10. **RP config is process-wide.** There is no per-organization RP/origin configuration; changing `WEBAUTHN_RP_ID` invalidates all existing credentials by design.
11. **No account-recovery-specific passkey flow.** A user who loses all passkeys uses the existing password (+TOTP/recovery) path; passkeys are additive.
12. **Removing a passkey does not revoke existing sessions.** It blocks future passkey logins; sessions already created remain valid until logout/revocation, like password changes before the existing "revoke other sessions" action.

## Files

- `apps/api/migrations/002_webauthn.sql`
- `apps/api/src/auth/webauthn.ts`
- `apps/api/src/routes/auth-webauthn.ts`
- `apps/api/src/routes/auth.ts` (session cookie helper exported)
- `apps/api/src/auth/service.ts` (shared session issuance)
- `apps/api/src/config.ts` (RP/origin/TTL config)
- `apps/api/src/app.ts` (route registration, log redaction)
- `apps/web/src/lib/webauthn.ts`
- `apps/web/src/lib/auth.tsx`
- `apps/web/src/pages/LoginPage.tsx`
- `apps/web/src/pages/ProfilePage.tsx`
- `apps/web/src/lib/i18n.tsx`
- `apps/web/src/lib/types.ts`
- `tests/helpers/soft-authenticator.ts`
- `tests/helpers/http.ts` (binding cookie in the test client)
- `tests/helpers/server.ts` (WebAuthn test config)
- `tests/integration/webauthn.test.ts`
- `tests/e2e/webauthn.spec.ts`
- `playwright.webauthn.config.ts`
- `scripts/test/webauthn-e2e-server.mts`
