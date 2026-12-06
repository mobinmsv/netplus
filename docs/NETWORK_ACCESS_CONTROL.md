# Network access control (SEC-002 / SEC-003)

Status: **implemented server-side, unit + integration tested; real GeoIP data is still an operator/environment dependency.**

This document covers the organization-scoped IP allow/deny policy, the trusted-proxy resolver and the optional country policy. It does not claim TSplus parity: the reference product was not run in an isolated lab (see `docs/KNOWN_LIMITATIONS.md`).

## What is enforced

- `POST /api/v1/auth/login` (password login)
- `POST /api/v1/auth/webauthn/login/options` and `/verify` when the ceremony is bound to a known user
- `GET /api/v1/auth/oidc/callback` through the server-side `oidc_transactions.org_id`
- every authenticated `/api/*` request, including portal application launch and session reconnect
- `/ws/*` requests that carry an authenticated cookie context

Denials return HTTP **403** with the stable code:

```json
{ "error": { "code": "ACCESS_NETWORK_DENIED", "message": "دسترسی از این شبکه مجاز نیست؛ با مدیر امنیت تماس بگیرید." } }
```

Every denial writes an audit event (`category=security`, `action=security.network_denied`) containing the resolved IP, the socket IP, the policy mode, the matched CIDR/country (when any), the resolver status and a machine-readable `reason` (`ip_not_in_allowlist`, `ip_in_denylist`, `country_not_allowed`, `country_denied`, `geo_unresolved`, `ip_invalid`, `policy_invalid`). Full CIDR/country lists are not copied into every denial row; only counts and the matched rule are stored.

Policy saves are audited as `security.network_policy_updated`; a save refused because it would lock out the caller is audited as `security.network_policy_lockout_blocked`.

## Policy model

One optional row per organization in `security_access_settings`:

| Field | Values |
|---|---|
| `mode` | `disabled`, `allowlist`, `denylist` |
| `cidrs` | IPv4/IPv6 CIDR text array, normalized on write |
| `country_policy` | `disabled`, `allow`, `deny` |
| `country_codes` | ISO 3166-1 alpha-2 text array, upper-cased on write |

- IP and country policies are independent. `mode=disabled` turns off only the CIDR rule; a country rule can still be active.
- An empty allowlist denies all; an empty denylist allows all. An empty country-allow list denies all resolved countries.
- Invalid stored CIDRs/country codes fail closed (`policy_invalid`) rather than silently allowing traffic.
- A row is optional. No row means both policies are disabled, so upgrades do not change access.
- `security.read` can view/test; `security.write` is required to save.

## Trusted proxies

`TRUSTED_PROXIES` is a comma-separated list of IPv4/IPv6 CIDRs (a bare IP becomes a host route). X-Forwarded-For is consulted **only** when the TCP peer is in that list. The chain is walked from the right; the first address that is not a trusted proxy is the client. A malformed, empty or oversized chain is ignored and the socket address is used.

`TRUST_PROXY=true` remains a Fastify setting for logging/rate-limit behaviour. It is **not** used by the security policy and does not make an arbitrary `X-Forwarded-For` header trusted. Set `TRUSTED_PROXIES` explicitly when the control plane is behind a reverse proxy.

## Loopback/bootstrap and lockout safety

- `ACCESS_CONTROL_LOOPBACK_BYPASS=true` (default) keeps `127.0.0.0/8` and `::1` reachable even after a policy mistake. This is a local-console recovery guard, not a trust claim for remote traffic. Set it to `false` when the deployment policy must include loopback.
- A save that would deny the saving administrator's resolved address is rejected with HTTP **409** and code `ACCESS_POLICY_LOCKOUT` unless the request sends `"confirmLockout": true`. The Security page shows an explicit confirmation panel.
- Recovery from a remote lockout: use the local console (if the bypass is enabled), or set the policy row to `disabled` directly:

```sql
UPDATE security_access_settings SET mode='disabled', country_policy='disabled' WHERE org_id='<org-uuid>';
-- or, if no row should exist:
DELETE FROM security_access_settings WHERE org_id='<org-uuid>';
```

## GeoIP

The default resolver is **unavailable**; no country data ships with NetPlus and no request is made to an external service at request time. The `maxmind` reader (MIT) is a normal API dependency; the licensed **database** is not.

### Local MMDB path and status

- Set `GEOIP_MMDB_PATH` to a local `.mmdb` file (absolute or relative to the API working directory), then restart the API.
- The admin Security page and `GET /admin/security/network` expose:
  - `state`: `available`, `not_configured`, `missing` or `invalid`
  - `kind`: `unavailable` or `maxmind-mmdb`
  - `available`, `configured`, `databasePath`, `databaseType`, `buildEpoch`, `error`
- If a country policy is enabled and the resolver cannot resolve (file missing/corrupt, unknown address, reader error), the decision is **deny** with `reason=geo_unresolved`. This is visible as a warning in the Security page and in every denial audit event.
- No fallback to an online API and no invented country mapping exist. With no database, a country policy intentionally blocks traffic; leave the country policy disabled until a real database is installed.

### Downloader (real, licensed data)

`scripts/geoip/update-geoip.ts` downloads a real provider database, verifies the published checksum when available, writes the MMDB, an attribution file and `geoip.metadata.json` (version, source URL, checksum, download time). It never bundles or fabricates data.

Default destinations (gitignored):

- Windows: `%ProgramData%\NetPlus\geoip`
- Other: `<repo>/.data/geoip`
- Override with `--dir` or `GEOIP_DIR`.

#### DB-IP Lite Country (default, CC BY 4.0)

```powershell
npx tsx scripts/geoip/update-geoip.ts --provider dbip --accept-license
```

Then set the printed path:

```powershell
$env:GEOIP_MMDB_PATH = "$env:ProgramData\NetPlus\geoip\dbip-country-lite-2026-12.mmdb"
# persist for the service environment with your normal service configuration
```

- Licence: **Creative Commons Attribution 4.0 International (CC BY 4.0)**.
- Required attribution: **“IP Geolocation by DB-IP (https://db-ip.com)”**; the script writes `ATTRIBUTION.txt` and the admin page shows the attribution requirement.
- Release cadence: **monthly** (DB-IP Lite is published at the start of each month). The script tries the current month and falls back to the previous month if the current file is not yet published.
- Checksum: the DB-IP download page publishes SHA-1 values for the **decompressed MMDB**. The script scrapes the MMDB card, downloads `.mmdb.gz`, decompresses, compares SHA-1 and refuses to write on mismatch. Use `--sha1` to verify a specific release out of band.
- Example verified download in this repository (not committed): `dbip-country-lite-2026-12.mmdb`, published SHA-1 `4b021e5c70e810a04ef3eee0eafe85b4b232dd9c`, matches. `8.8.8.8` resolves to `US` through the real file.

#### MaxMind GeoLite2 Country (optional, operator account)

```powershell
$env:MAXMIND_LICENSE_KEY = "<operator key>"   # never put this in a command line or source file
npx tsx scripts/geoip/update-geoip.ts --provider maxmind --accept-license
```

- Licence: MaxMind GeoLite2 EULA / CC BY-SA 4.0. Required attribution: **“This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com.”** The script writes `ATTRIBUTION.txt`; when the archive contains `LICENSE.txt`, it is stored as `MAXMIND-LICENSE.txt`.
- Release cadence: GeoLite2 Country is updated **twice weekly, Tuesday and Friday**. Replace stale data; do not keep a database beyond the licence’s permitted age.
- The script fetches the published `tar.gz.sha256` with the same credentials and verifies the archive before extracting. If the checksum endpoint is unavailable, it warns; an operator-supplied `--sha256` is accepted. The MMDB marker is checked after extraction.
- The license key is read from `MAXMIND_LICENSE_KEY`; it is redacted from printed URLs and never written to metadata.

### Update cadence and operation

- DB-IP Lite: monthly. MaxMind: twice weekly. Treat the MMDB as a security data feed: schedule the downloader, verify the metadata/checksum, then restart the API (no hot reload yet).
- The downloader writes atomically and refuses to overwrite an existing database without `--force`.
- The database directory must be readable by the API service identity and should not be world-writable. `.data/geoip` is ignored by git; Unix permissions/Windows ACLs are the operator’s responsibility.
- `geoip.metadata.json` is the machine-readable record of provider, release, source URL, checksum, licence and attribution. Keep it with the database for audit/supply-chain evidence.

**Environment blocker:** P-025 remains the real environment gate for the licensed feed. The downloader is implemented and was exercised against the real DB-IP December 2026 release on this host; a production deployment still needs an operator-chosen provider, licence acceptance and an update schedule.

## Admin API

| Method | Path | Permission |
|---|---|---|
| GET | `/api/v1/admin/security/network` | `security.read` |
| PUT | `/api/v1/admin/security/network` | `security.write` |
| POST | `/api/v1/admin/security/network/test` | `security.read` |

PUT body:

```json
{
  "mode": "allowlist",
  "cidrs": ["192.168.10.0/24", "2001:db8::/32"],
  "countryPolicy": "disabled",
  "countryCodes": [],
  "confirmLockout": false
}
```

The test endpoint accepts `{ "ip": "203.0.113.5" }` and returns the decision, reason, country, matched CIDR and resolver state without changing the policy.

## Admin UI

The existing Security page (`apps/web/src/pages/admin/SecurityPage.tsx`) now contains the mode selector, CIDR list, country policy/codes, resolver status and warning, current-request status, a test-IP action and save. It uses VibeFarsi `Field`, `Input`, `Textarea`, `Select`, `Button` and `Badge` components and logical direction styles. Validation errors returned by the API are displayed in the panel.

## Tests and evidence

```powershell
npx vitest run tests/unit/network-policy.test.ts
npx vitest run tests/integration/network-access.test.ts
pnpm --filter @netplus/api typecheck
pnpm --filter @netplus/web typecheck
npx tsc --noEmit -p packages/shared/tsconfig.json
```

Unit coverage: IPv4/IPv6 parsing/normalization, CIDR boundaries, IPv4-mapped addresses, trusted-proxy chains, allow/deny decisions, country allow/deny, fail-closed unresolved geo, invalid policy/client addresses.

Integration coverage (real PostgreSQL, no fake GeoIP data): disabled defaults, lockout confirmation (409), blocked and allowed login, X-Forwarded-For spoof rejection, country policy fail-closed with audit, blocked launch/reconnect before any session work, allowed launch after clearing the policy, and the read-side test endpoint.

Manual real-data probe on 2026-12-05 (not committed, `.data/geoip/`): downloaded DB-IP Lite Country December 2026, SHA-1 `4b021e5c70e810a04ef3eee0eafe85b4b232dd9c` verified against the publisher page, resolver status `available`, `databaseType=DBIP-Country-Lite`, `buildEpoch=1796092673`, and `8.8.8.8 → US`, `1.1.1.1 → AU` through the real MMDB. This proves the reader/data path; automated tests use the unavailable/missing/invalid states and a clearly isolated fake resolver so CI does not need a licensed feed.

## Known limitations

- Login policy is organization-scoped. An unknown identifier cannot be mapped to an organization, so it falls through to the generic credential failure rather than a network denial. In a single-organization deployment this means a blocked source can still discover nothing beyond the normal 401 path.
- Discoverable WebAuthn credentials whose challenge has no `user_id` cannot be assigned to an organization before the credential is verified; the resulting session is still blocked on its first authenticated API request.
- The `maxmind` reader is installed, but a licensed MMDB is not included. Until an operator supplies one, a country policy is fail-closed and visibly warned.
- The downloader is a manual/scheduled script; NetPlus does not install a Windows scheduled task or cron entry automatically, and there is no in-process auto-update.
- No GeoIP hot reload: replacing the MMDB requires an API restart.
- The policy controls HTTP/API access and session launch/reconnect. It is not a host firewall, does not modify Windows Firewall, and does not replace OS-level isolation.

## Time-boxed IP denials (SEC-B, 2026-12-05)

`security_ip_denials` (migration `011_ip_denials.sql`) stores an explicit, expiring
block for one organization and address. An active denial is evaluated in
`NetworkAccessService.guard` **before** the allow/deny policy and before the loopback
bootstrap exception, so an operator block is never bypassed by either. Expiry is
evaluated in the query (`expires_at > now()`), so a block lifts without a background
job; expired rows remain stored for history and show `active: false`.

- API: `GET/POST/DELETE /api/v1/admin/security/denials` (`security.read`/`security.write`,
  CSRF on writes, org-scoped).
- Duration is limited to 1 minute … 30 days; an invalid address is rejected rather than
  stored as a rule that would silently match nothing.
- Denials, creations and deletions are audited (`security.network_denied`,
  `security.ip_denial_created`, `security.ip_denial_deleted`).
- Evidence: `tests/unit/ip-denials.test.ts` (3) and `tests/integration/ip-denials.test.ts`
  (2) prove enforcement on login, the `ip_temporarily_denied` reason, the audit row and
  automatic expiry.

Not implemented yet: a connection-flood limiter for the WebSocket/gateway path, a
honeypot listener, and an admin panel section for denials (the API is the current
interface). A denial is application-level; it is not a Windows Firewall rule.
