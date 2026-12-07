# Secure QR / mobile session handoff (REF-013)

A signed-in browser can show a QR code that lets the same user continue an
already-running session on a phone. The handoff is a **short-lived, single-use
pointer to a reconnect**, not a login and not a second authorization path.

Status: implemented and tested against a real PostgreSQL control plane and the
authenticated API. A physical-phone acceptance run has **not** been performed,
so REF-013 stays `IN_PROGRESS` / `TESTED-simulated`.

## Security invariants

- **The token is not an authentication credential.** The phone must complete
  the normal sign-in flow (password/TOTP/passkey/OIDC/LDAP as configured) before
  it can redeem. The redeem route requires an authenticated cookie session and
  CSRF. No cookie or `auth_sessions` row is created by mint or redeem; a test
  asserts `Set-Cookie` is absent and the auth-session count is unchanged.
- **Token format:** `nph1.` followed by 256 bits of random base64url
  (43 characters). Only `sha256Hex(token)` is stored (`session_handoffs.token_hash`,
  `char(64)` unique). The raw token is returned exactly once, in the URL
  **fragment**: `${PUBLIC_ORIGIN}/handoff#<token>`.
- **Never in a query string, never using the Host header.** The URL is built
  from the configured `PUBLIC_ORIGIN`; the browser strips the fragment with
  `history.replaceState` before any redeem request and keeps the value only in
  `sessionStorage` until login. Fragments are not sent in the request line,
  Referer or reverse-proxy logs.
- **Atomic single use:** `UPDATE session_handoffs SET used_at=now(), ... WHERE
  token_hash=$1 AND user_id=$2 AND org_id=$5 AND used_at IS NULL AND expires_at
  > now() RETURNING ...`. Used, expired, unknown, wrong-user and wrong-org
  tokens all return the same generic `404 NOT_FOUND`; nothing distinguishes the
  cases.
- **Cross-user attempts do not burn the owner's token**, because `user_id` is
  part of the atomic predicate.
- **CSRF + rate limiting:** both `POST /api/v1/portal/sessions/:id/handoff` and
  `POST /api/v1/portal/handoffs/redeem` call `assertCsrf` and are limited to
  30 requests/minute per IP. There is no state-changing GET. The limit keys on
  `req.ip`; behind a reverse proxy configure `TRUST_PROXY` and a sanitized
  forwarded header, otherwise all users share one bucket or a client can spoof
  the key.
- **Authorization is not reimplemented.** Redeem calls the existing
  `reconnectSession`, which re-evaluates assignment, application state,
  schedule, working hours, session status and host availability. If that check
  rejects, the token is already burned and cannot be reused; the user must mint
  a new handoff. This is intentional.
- **Audit without secrets:** `session.handoff_created`, `session.handoff_redeemed`
  and `session.handoff_rejected` (reason only). The token and its hash are never
  written to audit, logs or error responses.
- **TTL:** 120 seconds. A token that is never redeemed simply expires.
- **Regeneration:** minting a new code marks any previous unused handoff for the
  same user/session used, so a photographed old QR cannot still redeem. The
  HTTP responses carry `Cache-Control: no-store`.
- **Private mode:** if `sessionStorage` is blocked, the handoff page shows an
  explicit error instead of redirecting to login and silently losing the token.
- **Production transport:** `mint` refuses to create a handoff when
  `NODE_ENV=production` and `PUBLIC_ORIGIN` is not `https://`. HTTP remains
  usable only for the local/dev lab; otherwise an on-path attacker could inject
  script and read the token from the page.
- **Local QR rendering:** the web client uses the `qrcode` package
  (`toDataURL`) in the browser. No remote image/QR service receives the URL.
  The dialog does not render the raw URL or token as text.

## Flow

1. On an active session card (portal or “My sessions”), the user chooses
   “Move to phone”. The browser POSTs the mint route.
2. The API checks that the session belongs to the user and is active
   (`launching`, `running`, `disconnected`), inserts only the hash, audits, and
   returns `{ url, expiresAt }`.
3. The web client renders `url` as a local QR data URL and shows a countdown.
   The code can be regenerated.
4. The phone scans the code, opens `/handoff#<token>`, signs in normally, then
   the page redeems the token. On success it stores the returned short-lived
   session WebSocket token under `np.ws.<sessionId>` and navigates to
   `/session/:id`. On failure it shows one generic message.
5. If the session is no longer active or policy changed, redeem fails (and the
   token is spent). The phone can ask the desktop for a fresh code.

## Tests

- `tests/integration/mobile-handoff.test.ts` — fragment URL, hash-only storage,
  single use, expiry, cross-user rejection without burning, CSRF/auth/ownership
  enforcement, no cookie/session creation, audit events and no token leakage.
- `tests/unit/session-handoff.test.ts` — token entropy/format, stable hash,
  fragment-only URL construction.
- `tests/e2e/mobile-qr.spec.ts` — 390×844 touch viewport: QR dialog with local
  data URL and countdown, regenerate, fragment stripping, sessionStorage
  handoff, redeem-once navigation, signed-out redirect. Mint/redeem are mocked;
  this is UI proof, not security proof. Run it against the built web app, e.g.
  `pnpm --filter @netplus/web build`, `vite preview --port 4173`, then
  `E2E_BASE_URL=http://127.0.0.1:4173 pnpm exec playwright test tests/e2e/mobile-qr.spec.ts`.

## Remaining work

- Physical phone acceptance (camera scan, mobile browser session, real
  reconnect and input) on a real host. Until then this is simulated evidence.
- No cleanup job for expired/used rows yet; they are small and indexed by
  `(session_id, expires_at)`.
