# Generic OpenID Connect SSO

Status: **implemented and verified against a local mock OpenID Provider** (not against a specific commercial IdP). Generic OIDC is additive: password + TOTP/recovery codes and WebAuthn/passkeys keep working.

## Scope

Implemented:

- OpenID Connect 1.0 Authorization Code flow with PKCE (`S256`), discovery and JWKS.
- Server-side single-use transaction containing hashed state, nonce, encrypted PKCE verifier and an HttpOnly browser binding.
- Strict, configured redirect URI (never taken from the request).
- ID-token validation through [`openid-client`](https://github.com/panva/openid-client) 6.9.1: issuer, audience, expiry/issued-at, nonce, authorized party and signature. Signature verification is explicitly enabled with `enableNonRepudiationChecks`, because openid-client otherwise treats TLS to the token endpoint as sufficient for a code-flow response.
- External identity links `(issuer, subject) -> local user`, unique per pair.
- Optional first-login account provisioning and optional linking to an existing local account **only** by a verified email claim.
- Admin switch for auto-provisioning (and for verified-email linking) with environment defaults.
- Login button, error states, linked-identity list and guarded unlink in the portal.
- Audit events for success, failure, provisioning, linking and unlinking.

Not implemented: SAML, WS-Federation, SCIM, IdP-initiated login, back-channel/front-channel logout, refresh tokens, token introspection, group/role claim mapping, manual admin linking UI, and vendor-specific Entra/Keycloak claim profiles. LDAP/Active Directory simple bind is a separate, additive path documented in [LDAP_AD.md](LDAP_AD.md). See [Residual gaps](#residual-gaps).

## Configuration

Set all three required values, or none. A partial configuration aborts startup (fail closed) rather than silently enabling half of SSO.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `OIDC_ISSUER` | yes | — | Exact issuer identifier. Discovery is fetched from `<issuer>/.well-known/openid-configuration`. |
| `OIDC_CLIENT_ID` | yes | — | Client identifier registered at the IdP. |
| `OIDC_CLIENT_SECRET` | no | empty | Omit for a public client using PKCE only. When set, `client_secret_post` is used. |
| `OIDC_REDIRECT_URI` | yes | — | Exact callback registered at the IdP, e.g. `https://portal.example.ir/api/v1/auth/oidc/callback`. |
| `OIDC_SCOPES` | no | `openid email profile` | Space-separated scopes. `openid` is added automatically if omitted. |
| `OIDC_AUTO_PROVISION` | no | `false` | Environment default for creating a local account on first verified-email login. |
| `OIDC_AUTO_LINK_BY_VERIFIED_EMAIL` | no | `false` | Environment default for linking an existing local account by a verified email. |
| `OIDC_DEFAULT_ROLE` | no | `user` | Role key assigned to auto-provisioned accounts. It must exist in the organization. |
| `OIDC_PROVIDER_NAME` | no | `SSO` | Display name on the login button and profile page. |
| `OIDC_TRANSACTION_TTL_SECONDS` | no | `600` | Lifetime of the single-use login transaction (60–1800). |

Example:

```dotenv
OIDC_ISSUER=https://idp.example.ir/realms/netplus
OIDC_CLIENT_ID=netplus-portal
OIDC_CLIENT_SECRET=
OIDC_REDIRECT_URI=https://portal.example.ir/api/v1/auth/oidc/callback
OIDC_SCOPES=openid email profile
OIDC_AUTO_PROVISION=false
OIDC_AUTO_LINK_BY_VERIFIED_EMAIL=false
OIDC_DEFAULT_ROLE=user
OIDC_PROVIDER_NAME=SSO
```

Operational rules:

1. Register the **exact** `OIDC_REDIRECT_URI` at the IdP. The token exchange sends the configured value, not the request Host header.
2. HTTPS is required for a non-loopback issuer/redirect. Plain HTTP is accepted only for a loopback IdP in development.
3. Keep the callback on the same origin as `PUBLIC_ORIGIN` (for example both on `https://portal.example.ir`). Session cookies are origin-scoped; a callback on a different host sets a cookie the portal cannot use.
4. The IdP must return `sub`, `iss`, `aud`, `exp`, `iat` and `nonce`; include `openid` in the scope. For account creation/linking, `email` and `email_verified: true` are also required.
5. If `OIDC_AUTO_PROVISION=true`, ensure `OIDC_DEFAULT_ROLE` is a low-privilege role that exists. Never point it at an administrative role for an internet-facing IdP.
6. The server currently resolves the **first organization** (single-tenant deployment), matching the seed/portal behaviour. Multi-tenant issuer routing is not implemented.
7. Auto-provisioning and email linking can be turned off at runtime by an administrator with `settings.write` in **Admin → Settings → OIDC**. The environment values are the defaults; the stored organization setting wins.

`OIDC_CLIENT_SECRET` is read into memory only. It is never returned by an API, written to PostgreSQL or included in audit details.

## Login flow

1. The login page asks `GET /api/v1/auth/oidc/status`. The SSO button only renders when `configured=true`.
2. `GET /api/v1/auth/oidc/start` resolves discovery, creates random state/nonce/PKCE verifier and stores one `oidc_transactions` row:
   - `state_hash`: SHA-256 of state;
   - `nonce`: needed for ID-token comparison;
   - `code_verifier_encrypted`: AES-256-GCM under `SESSION_SECRET`;
   - `binding_hash`: SHA-256 of a random value stored in the HttpOnly `np_oidc_binding` cookie;
   - exact redirect URI and a validated same-origin return path.
3. The browser is redirected to the IdP authorization endpoint with `response_type=code`, `code_challenge_method=S256`, state and nonce.
4. On `GET /api/v1/auth/oidc/callback` the server atomically claims the transaction:
   `UPDATE ... SET consumed_at=now() WHERE state_hash=$1 AND binding_hash=$2 AND consumed_at IS NULL AND expires_at>now() RETURNING ...`.
   A replay, an expired transaction, a different browser without the binding cookie, or a concurrent second callback cannot claim it twice.
5. `openid-client.authorizationCodeGrant` exchanges the code using the decrypted verifier and validates state, nonce, ID-token claims and the JWKS signature.
6. The server maps the identity:
   - existing `(issuer, subject)` → that local user;
   - otherwise a verified email matching a local user → link only when email linking is enabled;
   - otherwise, when auto-provisioning is enabled, create a local user with the default role and link the identity;
   - otherwise fail closed with a stable error code.
7. The normal `issueSessionForUser` path creates the cookie session and CSRF token, and records `auth.login_success` with `method: "oidc"`.
8. The browser is redirected to the validated return path (default `/`). Failures redirect to `/login?oidc_error=<stable-code>`; the UI never shows provider error bodies.

SSO-provisioned users have `password_hash = '!oidc-password-not-set'` (the `OIDC_NO_PASSWORD_HASH` sentinel), so password login is impossible until an administrator uses the existing password-reset endpoint. This is what makes the unlink safety check possible.

## Account mapping rules

- Primary key: the exact `(issuer, subject)` pair. Issuer uses the discovered canonical issuer, not a client-controlled value.
- `email` is **never** trusted unless `email_verified` is exactly `true` (or the string `"true"`). Missing/ambiguous values are unverified.
- Brand-new accounts require both auto-provisioning and a verified email.
- An existing local account is linked automatically only when `OIDC_AUTO_LINK_BY_VERIFIED_EMAIL` (or the admin override) is enabled. Otherwise the login fails with `OIDC_ACCOUNT_NOT_LINKED`; an administrator must link/reset manually in a future UI.
- A second subject claiming the same verified email cannot create a duplicate account; the unique `(org_id, lower(email))` constraint plus a PostgreSQL advisory lock serialize that race.
- Disabled/suspended users are refused (`ACCOUNT_DISABLED`) before a session is issued. Existing account lockouts also apply.
- Local TOTP is not re-prompted for SSO logins: authentication and any MFA are the IdP's responsibility in this flow. Do not describe this as "local MFA enforced on SSO".

## Database

Migration `apps/api/migrations/004_oidc.sql` (003 is owned by the concurrent file-transfer workstream):

- `external_identities`: `id`, `org_id`, `user_id`, `issuer`, `subject`, `email`, `email_verified`, `linked_at`, `last_login_at`; unique `(issuer, subject)` and unique `(user_id, issuer)`.
- `oidc_transactions`: one row per login attempt, with hashed state, nonce, encrypted verifier, binding hash, exact redirect URI, return path, expiry and `consumed_at`.

No access token, refresh token, ID token, authorization code or client secret is stored. No token columns exist by design.

Rollback is documented at the top of the migration. Dropping the two tables removes SSO links and in-flight logins only; passwords, TOTP, passkeys and sessions are untouched.

## API surface

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/v1/auth/oidc/status` | public | `{ configured, providerName, startUrl }`; no issuer/secret leakage. |
| GET | `/api/v1/auth/oidc/start` | public, rate-limited | Creates transaction and redirects to the IdP; `503 OIDC_NOT_CONFIGURED` when disabled. |
| GET | `/api/v1/auth/oidc/callback` | public, rate-limited | Claims transaction, exchanges code, maps identity, sets session, redirects. |
| GET | `/api/v1/auth/oidc/identities` | session | Linked identities for the signed-in user plus `canUnlink`. |
| DELETE | `/api/v1/auth/oidc/identities/:id` | session + CSRF | Unlinks only the caller's identity; refuses to remove the last sign-in method. |
| GET | `/api/v1/admin/identity/oidc` | `settings.read` | Configuration status, public client metadata, effective policies, link count. |
| PATCH | `/api/v1/admin/identity/oidc` | `settings.write` + CSRF | Stores `autoProvision` / `autoLinkByEmail` overrides. |

Stable login error codes: `OIDC_NOT_CONFIGURED`, `OIDC_UNAVAILABLE`, `OIDC_CALLBACK_INVALID`, `OIDC_TRANSACTION_INVALID`, `OIDC_EXCHANGE_FAILED`, `OIDC_EMAIL_UNVERIFIED`, `OIDC_PROVISIONING_DISABLED`, `OIDC_ACCOUNT_NOT_LINKED`, `OIDC_DEFAULT_ROLE_INVALID`, `ACCOUNT_DISABLED`, `ACCOUNT_LOCKED`.

## UI

- **Login page**: SSO button appears only when `/auth/oidc/status` says configured. Provider name is shown. Callback failures render a localized message; the URL only carries a stable code.
- **Profile**: lists linked provider, email, issuer, link time and last SSO login. Unlink requires CSRF and is disabled (`OIDC_LAST_AUTH_METHOD`, HTTP 409) when it would leave the account with no password, passkey, TOTP or second identity.
- **Admin → Settings**: read-only issuer/client/redirect/role/link count and write-controlled auto-provision/email-link switches. The client secret is deliberately absent.

## Verification

Real local mock IdP (`tests/helpers/mock-oidc-provider.ts`) implements discovery, JWKS, authorization code issue, token exchange with client authentication and PKCE verification, and RS256 ID tokens. It is an actual HTTP OIDC provider on loopback, not a stubbed function.

```powershell
pnpm vitest run tests/unit/oidc-config.test.ts      # 7 passed
pnpm vitest run tests/integration/oidc.test.ts      # 10 passed
```

The integration suite proves:

- discovery + authorization URL + PKCE + code exchange + first-time provisioning;
- state reuse and tampered-state rejection;
- nonce replay rejection;
- wrong issuer, wrong audience, expired ID token and invalid signature rejection;
- disabled-account rejection with no extra session;
- admin auto-provisioning disable and verified-email linking opt-in;
- unverified email refusal;
- last-sign-in-method unlink protection and cross-user unlink isolation;
- fail-closed behaviour when OIDC is unconfigured;
- no authorization code, access token or ID token in responses, audit events, transaction rows or identity rows; no token columns exist.

## Troubleshooting

- `OIDC_UNAVAILABLE`: discovery failed. Check issuer reachability, TLS trust and the well-known path.
- `OIDC_TRANSACTION_INVALID`: callback was replayed, expired, opened in another browser, or the binding cookie was blocked. Start again from the login page.
- `OIDC_EXCHANGE_FAILED`: token endpoint rejected the code/verifier, or the ID token failed issuer/audience/expiry/signature/nonce validation. Check the IdP signing key, clock skew and client registration.
- `OIDC_DEFAULT_ROLE_INVALID`: `OIDC_DEFAULT_ROLE` does not exist in the organization. Seed/create the role or change the value.
- `OIDC_ACCOUNT_NOT_LINKED`: a local account already owns that email but email linking is disabled. Enable it explicitly or provision the user under a new address.

## Residual gaps

- **SAML and Entra-specific OIDC integration**: not implemented. LDAP/AD simple bind is implemented and mock-verified (`docs/LDAP_AD.md`); generic OIDC remains the only browser-redirect federation protocol.
- **Group/role claim mapping**: no `groups`/`roles` claim → NetPlus role synchronization. Auto-provisioned users get one configured default role; changing roles remains an admin action.
- **IdP-initiated login, single logout, back-channel logout, refresh/offline access**: not implemented. Logout is local only.
- **Manual admin link/unlink UI**: not built; auto-provisioning/email linking and self-service unlink are the current paths.
- **Commercial IdP acceptance**: verified against the local mock provider, not Entra ID, Keycloak, Okta, Auth0 or an Iranian enterprise IdP. Claim quirks (e.g. `email_verified` as a string) are handled defensively but not certified per vendor.
- **Multi-tenant routing**: first-organization only.
- **Discovery caching**: the discovered configuration is cached until process restart. JWKS caching/rotation is handled by openid-client; endpoint changes require a restart.
- **Rate limiting/abuse**: start/callback use the login rate limiter; a distributed attacker with many IPs is not additionally throttled.
- **Local MFA bypass semantics**: SSO logins do not re-prompt local TOTP. Treat the IdP's MFA policy as authoritative for federated users.
