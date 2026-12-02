# API documentation

Base path: `/api/v1`. All responses are JSON except the binary session stream and CSV export. The machine-readable core contract is `docs/openapi.yaml`.

## Authentication

### Browser users
1. `POST /auth/login` with identifier/password/TOTP/recovery code.
2. Store the returned `np_session` cookie automatically (HttpOnly) and the `np_csrf` cookie (readable).
3. Send `x-csrf-token: <np_csrf>` on every POST/PUT/PATCH/DELETE.
4. `GET /auth/me` returns the user, permissions, MFA state and CSRF token.

### Machine/agent
- Host enrollment: one-time token.
- Agent WS: Ed25519 signature over `hostId.ts.nonce`; control key pinned.
- Browser WS: short-lived Ed25519 session token bound to session+user.

## Error shape
```json
{ "error": { "code": "APPLICATION_ACCESS_DENIED", "message": "دسترسی به این برنامه مجاز نیست", "requestId": "req-...", "details": [] } }
```
Common codes: `UNAUTHORIZED`, `FORBIDDEN`, `PERMISSION_DENIED`, `CSRF_INVALID`, `ACCOUNT_LOCKED`, `MFA_REQUIRED`, `APPLICATION_ACCESS_DENIED`, `NO_HOST_AVAILABLE`, `INSTANCE_LIMIT`, `HOST_OFFLINE`, `SESSION_NOT_ACTIVE`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `MAINTENANCE_MODE`, `INTERNAL_ERROR`.

## Public

| Method | Path | Description |
|---|---|---|
| GET | `/health` | DB/API/agent health (no auth) |
| GET | `/metrics` | Prometheus text metrics (restrict in production) |
| GET | `/public/branding` | org name/logo/colors/announcement/maintenance |
| POST | `/hosts/enroll` | one-time token + agent public key |
| POST | `/auth/login` | password/MFA login; sets cookies |
| POST | `/auth/logout` | revoke current auth session |
| GET | `/auth/me` | current user/permissions |
| POST | `/auth/change-password` | current password + strong new password |
| GET | `/auth/mfa/status` | enabled/recovery count |
| POST | `/auth/mfa/setup` | returns secret + otpauth URI (pending) |
| POST | `/auth/mfa/enable` | verify 6-digit code, returns recovery codes |
| POST | `/auth/mfa/disable` | current code |
| POST | `/auth/mfa/recovery-codes` | regenerate one-time codes |

## Portal (requires user auth)

| Method | Path | Description |
|---|---|---|
| GET | `/portal/applications` | only effective-allowed apps, categories, maintenance flag |
| GET | `/portal/applications/:id` | allowed app detail |
| POST | `/portal/applications/:id/launch` | server-authorized launch; returns session + 15-min WS token |
| GET | `/portal/sessions` | own active sessions |
| POST | `/portal/sessions/:id/reconnect` | new WS token if active/owner |
| DELETE | `/portal/sessions/:id` | owner terminate |
| GET/PUT | `/portal/preferences` | locale/theme/favorites |

## Admin identity/access

| Method | Path | Permission |
|---|---|---|
| GET | `/admin/users` | `users.read` |
| POST/PATCH/DELETE | `/admin/users[/:id]` | `users.write` (DELETE suspends) |
| POST | `/admin/users/:id/reset-password` | `users.write` |
| POST | `/admin/users/:id/unlock` | `users.write` |
| GET/POST/PATCH/DELETE | `/admin/groups[/:id]` | `users.read` / `groups.write` |
| PUT | `/admin/groups/:id/members` | `groups.write` |
| GET | `/admin/roles`, `/admin/permissions` | `users.read` |
| POST/PATCH/DELETE | `/admin/roles[/:id]` | `roles.write`; system roles immutable |
| GET | `/admin/users/:id/effective-applications` | `assignments.read` |

## Publishing/assignments

| Method | Path | Permission |
|---|---|---|
| GET | `/admin/applications` | `applications.read` |
| GET | `/admin/applications/:id` | `applications.read` |
| POST/PATCH/DELETE | `/admin/applications[/:id]` | `applications.write` |
| GET | `/admin/applications/:id/assignments` | `assignments.read` |
| POST | `/admin/applications/:id/assignments` | `assignments.write` |
| DELETE | `/admin/applications/:id/assignments/:assignmentId` | `assignments.write` |
| GET | `/admin/applications/:id/effective?userId=` | `assignments.read` |
| POST | `/admin/applications/:id/revoke-sessions` | `sessions.manage` |

## Hosts

| Method | Path | Description |
|---|---|---|
| POST | `/admin/hosts/enrollment-tokens` | one-time token (15 min default) |
| GET | `/admin/hosts[/:id]` | list/detail (online from live hub) |
| PATCH/DELETE | `/admin/hosts/:id` | name/weight/maintenance; delete only if no active sessions |
| GET | `/admin/hosts/:id/inventory` | last registry scan |
| POST | `/admin/hosts/:id/inventory/scan` | live request to connected agent |

## Sessions/admin

| Method | Path | Description |
|---|---|---|
| GET | `/admin/sessions` | filter by status/search/pagination |
| GET | `/admin/sessions/:id` | detail |
| GET | `/admin/sessions/:id/events` | lifecycle events |
| POST | `/admin/sessions/:id/terminate` | sends terminate, ends DB session |
| POST | `/admin/sessions/:id/message` | real-time browser notice |

## Audit/security/reports/settings

| Method | Path | Description |
|---|---|---|
| GET | `/admin/audit` | filters: category/severity/q/from/to/page |
| GET | `/admin/security/events` | security category |
| GET | `/admin/security/summary` | failed logins/locked/critical/top actions |
| GET | `/admin/overview` | real dashboard counts |
| GET/PATCH | `/admin/settings` | branding/maintenance |
| GET | `/admin/reports/usage?days=` | by app/user/day |
| GET | `/admin/reports/sessions.csv?days=` | CSV (BOM) |
| GET | `/admin/backup/export` | configuration JSON without secrets |
| GET | `/admin/alerts` | alerts table (may be empty) |
| GET | `/admin/capabilities` | explicit supported/unsupported capabilities |

## WebSocket protocols

### `/ws/agent`
- Handshake query: `hostId, ts, nonce, sig` (Ed25519). Timestamp ±180s, nonce not reused.
- Agent → control: `hello`, `pong`, `inventory.result`, `session.status`, `session.metrics`, `session.clipboard`, `session.file.result`, `log`.
- Control → agent: `hello` (pinned control key), `ping`, `launch` (signed ticket + app), `terminate`, `inventory.request`, `session.input`, `session.quality`, `session.clipboard`, `session.clipboard.request`, `session.file`.
- Binary agent frame: uint32 header length + JSON `{sessionId,seq,width,height,format,capturedAt,sourceRect}` + image bytes (max 2 MB WS payload).

### `/ws/session/:id`
- Token: offered as the WebSocket subprotocol `npv1.<Ed25519 token>` (not in the URL). Ed25519 claims `{typ:"session",sid,sub,exp}`; owner + active status checked.
- Control → browser: `ready`, `status`, `metrics`, `clipboard`, `notice`, `error`, `pong`, binary frames.
- Browser → control: `input` (mouse/key/wheel), `quality`, `clipboard.set`, `clipboard.read`, `resize`, `ping`.
- Input budget 500 events/s per socket.

## Pagination/filtering
`page` (1+), `pageSize` (1..200), `q`, `sort`, `order`. Response `meta.page/pageSize/total`.

## Status codes
200/201 success; 400 validation; 401 unauthenticated; 403 permission/CSRF/access denied; 404 not found/cross-owner; 409 conflict/limits; 429 rate limit; 503 host/maintenance unavailable; 500 internal.

## Examples

Launch:
```http
POST /api/v1/portal/applications/<uuid>/launch
Cookie: np_session=...; np_csrf=...
x-csrf-token: ...
```
```json
{ "sessionId": "...", "status": "launching", "wsToken": "np1...", "wsTokenExpiresAt": "...", "application": { "id": "...", "name": "App_A", "kind": "application" } }
```

Create assignment:
```json
{ "applicationId": "<uuid>", "principalType": "user", "principalId": "<uuid>", "effect": "allow", "policyOverrides": { "clipboard": "disabled" } }
```
