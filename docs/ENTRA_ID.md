# Microsoft Entra ID / AD integration status (Phase 6 / S6.1)

**Status: generic OIDC and LDAP/AD simple-bind paths are implemented and tested
against a local mock IdP / injected fake directory; a real Entra tenant and a
real AD domain are BLOCKED (no test tenant/domain).** Group synchronization,
SCIM provisioning, nested/primary AD groups, Entra-specific claim profiles,
IdP-initiated logout and automated deprovisioning are **not implemented**.
SAML and Kerberos/WIA are absent.

## What exists

### Entra ID through generic OIDC

Entra ID exposes an OpenID Connect discovery document, so the existing generic
OIDC Authorization Code + PKCE flow can be configured without code changes:

```dotenv
OIDC_ISSUER=https://login.microsoftonline.com/<tenant-id>/v2.0
OIDC_CLIENT_ID=<application-client-id>
OIDC_CLIENT_SECRET=<client-secret-or-empty-for-PKCE-public-client>
OIDC_REDIRECT_URI=https://portal.example.ir/api/v1/auth/oidc/callback
OIDC_SCOPES=openid email profile
OIDC_AUTO_PROVISION=false
OIDC_DEFAULT_ROLE=user
OIDC_PROVIDER_NAME=Microsoft Entra ID
```

Use the v2.0 endpoint and register the exact redirect URI. `email_verified` must
be a real verified-email claim for provisioning/linking; if the tenant does not
emit it, auto-provisioning/linking is refused. The token is validated against
the issuer, audience, nonce, expiry and JWKS signature by `openid-client`; no
access/refresh token is stored.

### Active Directory through LDAP simple bind

`docs/LDAP_AD.md` documents the additive LDAP path: admin configuration, TLS
policy, escaped search filters, explicit group-to-role mapping, JIT
provisioning, local MFA/lockout refusal, and refusal of disabled/suspended
users. It is tested against an injected fake directory client, not a real AD
domain.

### Account lifecycle

- Disabled/suspended local users are refused before a session is issued.
- OIDC identities are linked by exact `(issuer, subject)`; email linking
  requires a verified email and explicit policy.
- Unlinking is guarded so the last sign-in method cannot be removed.
- Admin suspend/delete revokes sessions and local durable credentials.
- There is **no SCIM or inbound group synchronization**, no automatic
  deprovisioning when an IdP/directory user is removed, and no scheduled group
  sync. Offboarding requires an administrator action in NetPlus today.
- There is no back-channel/front-channel logout; logout is local session
  revocation and does not end the IdP session.

## Test status

- `tests/integration/oidc.test.ts` — 10 passed against a local mock OP:
  discovery/state/nonce/PKCE, wrong issuer/audience/expiry/signature, verified
  email, auto-provisioning/linking toggles, last-sign-in protection, fail-closed
  configuration.
- `tests/integration/directory-auth.test.ts` — 5 passed against an injected
  directory client.
- LDAP unit suites — 43 passed (adapter 18, filter 15, config 10).
- **No real Entra tenant, real AD domain, nested group, SCIM, deprovisioning or
  real IdP logout test exists.** Real enterprise acceptance is BLOCKED.

## Required before a real-tenant claim

1. A dedicated Entra test tenant and an AD test domain (no production data).
2. App registration, conditional-access/MFA policy and exact redirect URI.
3. Verify group claims, role mapping, disabled-user behaviour, unlink and
   offboarding; record tenant IDs only in private evidence.
4. SCIM/group-sync design if automatic lifecycle is required.
5. An independent identity/security review before calling it enterprise-ready.

Until then, describe this as **generic OIDC/LDAP integration**, not verified
Microsoft Entra/AD parity.
