# Multi-user authentication

Date: 2026-12-10. Status: **Windows credential validation IMPLEMENTED and
TESTED for rejection**; the success path needs a real test Windows password
(not available in this lab); Kerberos/NTLM HTTP SSO is **NOT_IMPLEMENTED**.
Evidence: `E-022-multi-user-broker-2026-12-10.log`.

## What is implemented

- `POST /api/v1/auth/windows` (disabled unless `WINDOWS_AUTH_ENABLED=true`):
  - body `{ username, password, domain? }` validated by `WindowsLogonSchema`.
  - `validateWindowsLogon` calls `LogonUserW` with
    `LOGON32_LOGON_NETWORK` and `LOGON32_PROVIDER_DEFAULT`.
  - The password is used only for that native call; it is never logged, stored,
    returned, written to PostgreSQL or put in an audit detail.
  - On success the **SID is read from the logon token**
    (`GetTokenInformation(TokenUser)` + `ConvertSidToStringSidW`); the token is
    closed immediately. The SID, not the username, selects the linked identity.
  - The request is rate-limited (10/min). Unknown credentials, an unlinked SID
    and a disabled link return the same `401 WINDOWS_LOGIN_FAILED`.
  - A linked identity must map to exactly one active NetPlus user; a user with
    TOTP enabled is refused with `MFA_REQUIRED` (the password+TOTP login path
    must be used; Windows authentication never bypasses the second factor).
  - Success reuses `issueSessionForUser` (the same session/CSRF/audit path as a
    password login) with method `windows` and single-factor assurance, sets the
    normal HttpOnly session cookies, updates `windows_identities.last_seen_at`
    and audits `auth.windows_login` with the SID/provider.
- Identity links are admin-managed:
  `GET/POST/DELETE /api/v1/admin/users/:id/windows-identity`
  (`users.read`/`users.write`, CSRF on mutations, SID format validation,
  unique per org, audit `user.windows_identity_linked/unlinked`).
- No NetPlus password, Windows password, NT hash or credential material is
  stored for Windows identities. The broker uses the SID for ownership; see
  `MULTI_USER_SESSION_BROKER.md`.

## What is NOT implemented

| Method | Status | Why |
|---|---|---|
| Kerberos / Negotiate (SPNEGO) SSO | **NOT_IMPLEMENTED** | Needs a domain, an SPN and a Negotiate front end (IIS/http.sys/reverse proxy). The Node API has no SPNEGO acceptor; claiming it would be fake |
| NTLM challenge/response SSO | **NOT_IMPLEMENTED** | Same SPNEGO limitation. `LogonUser` validates a presented credential; it is not an NTLM handshake |
| Windows Integrated Authentication | **NOT_IMPLEMENTED** | Requires the browser to negotiate with the API origin/reverse proxy |
| Smart card / certificate logon | **NOT_IMPLEMENTED** | No certificate mapping or PKI lab |
| Automatic account provisioning from Windows | **REJECTED** | Discovery is not authorization; an admin must link a SID to an existing NetPlus user |
| Domain controller / Entra validation | **IMPLEMENTED_UNVERIFIED** | `LogonUser` would validate a domain credential, but this host is WORKGROUP; no AD/Entra run exists |

"Windows Authentication" here means **credential validation through the Windows
LogonUser API**, not an IIS-style integrated SSO. The distinction is explicit.

## Security properties

1. **No username-only login.** The endpoint cannot be satisfied by a username,
   a SID or a discovery record; only a successful `LogonUser` produces a SID.
2. **No credential persistence.** No password/hash column exists for Windows
   identities; the schema is metadata + SID only.
3. **SID is authoritative.** The linked SID selects the NetPlus user; usernames
   are labels. Duplicate names in different domains cannot collide.
4. **Disabled accounts.** `windows_identities.disabled` and the NetPlus user
   status are both checked; a disabled Windows link is refused.
5. **MFA preserved.** A TOTP-enabled user is not issued a session from the
   Windows credential alone.
6. **Rate limited and audited.** Failed attempts are not org-scoped (no org is
   known before the SID) and are logged server-side with a bounded reason; a
   successful login is audited with SID/method, never the password.
7. **The endpoint is opt-in.** With `WINDOWS_AUTH_ENABLED=false` it returns 404
   so it is not advertised.

## Operational requirements

- Run the API on Windows with a reachable domain controller for domain logons
  (or use local accounts on a workgroup host).
- Enable `WINDOWS_AUTH_ENABLED=true` deliberately; use HTTPS in production
  (`secureCookies`).
- Link identities from **Admin → User → Windows identity** with the exact SID
  (for example from `whoami /user` or the discovery API). The SID is
  admin-asserted; Windows auth verifies it at logon.
- Do not expose the endpoint without rate limiting/TLS; the built-in limit is
  per-IP, so a reverse proxy must preserve client addresses or the operator must
  accept shared limits.

## Evidence and tests

- `tests/integration/multi-user-broker.test.ts` — `POST /auth/windows` with a
  wrong credential returns `401 WINDOWS_LOGIN_FAILED`, the response does not
  echo the password, and the endpoint is enabled via test config.
- The real Windows invalid-credential call exercised `LogonUserW` on this host
  (the module returns `INVALID_CREDENTIALS`; no bypass).
- **Not tested:** a successful local/domain Windows logon and session issuance,
  because no test Windows password is stored in this lab. The code path is
  implemented but marked **IMPLEMENTED_UNVERIFIED** for success.
- **Not tested:** Kerberos/NTLM SSO (not implemented), AD/Entra (no domain),
  smart cards (no PKI).

## Verdict

- Windows **credential validation** + SID mapping + session issuance path:
  implemented, reject path tested, success path unverified in this lab.
- **Integrated Windows SSO (Kerberos/NTLM)**: not implemented; do not claim it.
- Multi-user execution itself remains **BLOCKED_EXTERNAL** (RDS/VM); see
  `MULTI_USER_SESSION_BROKER.md` and `MULTI_USER_LIMITATIONS.md`.
