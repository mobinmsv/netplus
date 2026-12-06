# LDAP / Active Directory sign-in

Status: **implemented and tested against an injected fake directory client** (`tests/integration/directory-auth.test.ts`, `tests/unit/ldap-*.test.ts`). It has **not** been accepted against a real Active Directory, Entra ID or OpenLDAP server, and it is not Kerberos / Windows Integrated Authentication.

LDAP/AD is an additive first factor: password + TOTP/recovery codes, WebAuthn/passkeys and generic OIDC keep working. A directory credential never bypasses a local suspension, lockout, TOTP requirement or RBAC policy.

## Scope

Implemented:

- Simple bind over `ldaps://` or `ldap://` + StartTLS, using the `ldapts` 9.3.6 client.
- Service-account bind, escaped sub-tree user search, then a **separate** user bind with the supplied password. The service connection is never reused for the user bind.
- RFC 4515 login escaping and a validated, single-expression filter template with `{{login}}`.
- Stable directory key from the configured unique attribute (AD `objectGUID` as lowercase hex) with the DN as fallback.
- Explicit group → role mapping. Matching accepts the full group DN or its first RDN (`CN`), case-insensitively. Duplicate roles are collapsed; unmapped groups grant nothing.
- Optional JIT provisioning (`jitProvisioning`) and per-login role reconciliation from the directory groups.
- Admin configuration, write-only service password (AES-256-GCM), connection test against the saved settings, and audit events.
- Login page button that appears only when a provider is configured and enabled.

Not implemented: SAML, WS-Federation, SCIM, Kerberos / Windows Integrated Authentication, Entra-specific claim mapping, nested-group expansion, the AD `primaryGroupID` group, directory step-up MFA, IdP-initiated login, and admin linking/unlinking of an existing local account. See [Limitations](#limitations).

## Configuration

Admin → **ارائه‌دهندگان هویت** (`/admin/identity`) writes one provider row per organization.

| Field | Default | Notes |
|---|---|---|
| Server URL | — | `ldaps://host:636` or `ldap://host:389` + StartTLS. No userinfo, path, query or fragment. |
| Base DN | — | Search base, e.g. `OU=People,DC=example,DC=com`. |
| Bind DN / UPN | — | Service account DN or `svc@example.com`. |
| Bind password | — | Stored only as AES-256-GCM ciphertext under `SESSION_SECRET`; never returned. Omit on update to keep it. |
| User filter | `(&(objectClass=person)(uid={{login}}))` | Must be one balanced expression with 1–8 `{{login}}` placeholders. |
| Group attribute | `memberOf` | Direct group membership only. |
| Unique-id attribute | `objectGUID` | `objectGUID` is requested as a Buffer and hex-encoded. |
| Email / display name attributes | `mail` / `displayName` | `userPrincipalName`, `sAMAccountName` and `cn` are used as fallbacks. |
| Group → role map | empty | `[{ "group": "CN=NetPlus Admins", "role": "administrator" }]`. |
| JIT provisioning | off | Creates a local account only when no local account with that email exists. |
| StartTLS | off | Required for a plain `ldap://` non-loopback server. |
| TLS verify | on | Cannot be disabled in production. |
| Connect / operation timeout | 5000 / 10000 ms | 1–30 s. |

TLS policy (enforced server-side on save, on connection test and at login):

- `ldaps://` requires `startTls` off.
- `ldap://` without StartTLS is allowed only on loopback and outside production.
- `tlsVerify=false` is rejected in production.
- Certificate verification defaults to on with a TLS 1.2 minimum.

## Login flow

1. The login page calls `GET /api/v1/auth/directory/status` (unauthenticated) and renders the directory button only when `enabled` and configured. It returns `{ configured, enabled, providerName }` and no URL, DN or filter.
2. `POST /api/v1/auth/directory/login` with `{ identifier, password }`, rate-limited with the same budget as password login and without CSRF (no session exists yet).
3. The server resolves the provider, re-validates the TLS/filter policy, decrypts the bind password, performs the service bind, escapes the login into the filter, searches the sub-tree with `sizeLimit: 2`, requires exactly one entry, and binds again with the user's password.
4. The directory entry is linked by `(provider, directoryKey)`. An existing link is re-checked for active status, lockout and TOTP; a missing link requires `jitProvisioning` and a valid email, and refuses to claim an existing local account by email.
5. Matched roles are reconciled (`DELETE user_roles` then insert the mapped set), the session is issued through the same `issueSessionForUser` code as every other first factor, and success/failure/provisioning are audited without DN, group values, password, filter or LDAP error text.

`GET /api/v1/auth/directory/status` and the admin routes are additive; nothing changes for installations without a provider.

## Security properties

- Every login value is escaped with RFC 4515 before interpolation; a non-unique search result or a malformed template fails closed.
- LDAP error text is discarded and replaced by stable codes, so a server cannot echo DNs, policy details or credentials into the API or audit log.
- The service account and the user bind are separate connections; the service password is only used for the service bind.
- A directory identity never claims an existing local account by email, and directory credentials never bypass local TOTP/lockout/suspension.
- JIT-provisioned accounts store `!directory-password-not-set` as the password hash, so password login remains impossible until an administrator sets one.
- Group → role mapping is explicit; a delegated settings administrator cannot map a group to a role with permissions they do not hold (`ROLE_ESCALATION_DENIED`), except `super_admin`.
- Bind-password changes are audited as a boolean, never as a value.

## Evidence

- `tests/unit/ldap-filter.test.ts` — escaping, template validation, DN/RDN handling, role mapping.
- `tests/unit/ldap-config.test.ts` — schema defaults, TLS/URL policy, login body.
- `tests/unit/ldap-adapter.test.ts` — adapter bind/search/user-bind sequence, unique-id buffer handling, stable error codes, `testLdapConnection`, admin view.
- `tests/integration/directory-auth.test.ts` — admin save/read without password leak, invalid role mapping, JIT provisioning once, role mapping, generic failure, disabled-provider refusal, TOTP refusal with no cookie, audit events.
- `pnpm -r typecheck` and the full `pnpm test` suite cover the wiring; the migration is applied by the integration harness.

## Limitations

- **No real AD/Entra/OpenLDAP acceptance.** The route and adapter are tested with a fake client; TLS, paging, server-specific attributes and AD behaviour are unverified on a real domain.
- Simple bind only; no Kerberos, NTLM, SASL or Windows Integrated Authentication.
- `memberOf` direct membership only: nested groups and the AD primary group are not expanded.
- Directory step-up MFA is not supported. A linked account with local TOTP enabled gets `403 DIRECTORY_MFA_REQUIRED` and no session.
- The server resolves the **first organization** (single-tenant deployments), matching OIDC.
- No admin UI to link/unlink an existing local account manually; an existing email conflict fails closed and asks for an administrator.
- No directory-password change, password-expiry warning, or account-deactivation sync beyond the login attempt.
