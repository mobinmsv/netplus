# Multi-user session broker

Date: 2026-12-10. Status: **IMPLEMENTED + INTEGRATION_TESTED** with a real
PostgreSQL schema and a real API/WebSocket fake agent; **real multi-user Windows
execution remains BLOCKED_EXTERNAL** (Windows 11 Pro, one active session, no
RDS/CALs). Evidence: `E-022-multi-user-broker-2026-12-10.log`.

## What the broker does

The broker is the only server-side path that allocates a remote session to a
**linked Windows identity**. It composes the existing launch pipeline
(`launchApplication`: application authorization, signed launch ticket, agent
dispatch) with:

1. SID ownership (`windows_identities` → `sessions.windows_sid`).
2. Host capability gating (`hosts.capabilities.hostCapability` from MULTI-USER 01).
3. Shared-console safety: on a host that cannot serve independent sessions,
   **one interactive session per host**; a second NetPlus user is refused, never
   attached to someone else's desktop.
4. Lifecycle APIs with owner checks, connection/worker records, recovery and
   audit.

A Windows username is **not** an identity and is never trusted for ownership;
the SID is.

## Allocation policy

`evaluateAllocation` (pure, unit-tested) decides:

| Host capability | Situation | Decision |
|---|---|---|
| `unknown` | no measured capability | `HOST_CAPABILITY_UNKNOWN` — refresh capability first |
| `no` (client OS) | no active session | allow, `sharedConsole=true` |
| `no` | same user + same application already active | **reuse** that session (duplicate login) |
| `no` | another owner active | `HOST_SINGLE_SESSION_IN_USE` |
| `no` | same owner, different application | `HOST_SINGLE_SESSION_IN_USE` (end the current one first) |
| `limited` (Server without RDSH) | any | `MULTI_USER_WORKER_UNAVAILABLE` — administrative sessions are not per-user workers |
| `yes` (RDSH) | agent did not report `multi-session-worker` | `MULTI_USER_WORKER_UNAVAILABLE` — never pretend |
| `yes` + worker | numeric capacity reached | `HOST_CAPACITY_EXHAUSTED` |
| `yes` + worker | capacity `"unknown"` (CALs unreadable) | allow, never claim a number |

The current host agent does **not** advertise `multi-session-worker`; the broker
therefore refuses a second session on a server/RDS host instead of creating a
session that cannot be served independently. This is deliberate and documented.

## Lifecycle

| Operation | Behaviour |
|---|---|
| Create | capability check → launch (signed ticket) → `session_workers` active → owner `session_connections` attached → audit `session.broker_allocated` |
| Find existing | same owner + same application returns the live session with `reused:true` |
| Attach | owner only; mints a fresh session WS token; connection attached (and audited) |
| Detach | owner only; connection detached; the host session keeps running |
| Disconnect | owner only; `sessions.status='disconnected'`; connection closed |
| Reconnect | owner only; reuses the existing reconnect path and token |
| Logoff | owner only; terminates the session, worker ended, connections closed |
| Timeout/recovery | `reconcileBrokerSessions` marks workers with no heartbeat for 2 minutes dead and their sessions disconnected (recoverable) |
| Termination | the existing terminate path (agent process tree cleanup) |

Ownership is checked twice: the DB row `user_id` **and** the current linked SID
against `sessions.windows_sid`. A link change under a live session yields
`SESSION_OWNERSHIP_MISMATCH` instead of crossing owners.

## API

All routes are under `/api/v1/portal/windows` except the admin link:

| Method | Path | Purpose |
|---|---|---|
| GET | `/identity` | current user's linked Windows identity (SID/username/domain/provider) |
| GET | `/sessions` | the caller's broker sessions (broker-created, SID-bound) |
| GET | `/capacity?hostId=` | capability, active count, `canCreateForRequester`, reason code |
| POST | `/sessions` | create/reuse a session (`applicationId`, optional `monitorId`) |
| POST | `/sessions/:id/attach` | attach and mint a session token |
| POST | `/sessions/:id/detach` | detach the browser connection, keep the session |
| POST | `/sessions/:id/disconnect` | mark the session disconnected |
| POST | `/sessions/:id/reconnect` | reconnect and mint a token |
| POST | `/sessions/:id/logoff` | terminate the session |
| GET/POST/DELETE | `/api/v1/admin/users/:id/windows-identity` | link/read/unlink an admin-asserted Windows SID (`users.read`/`users.write`) |

The admin dashboard (`/admin/multi-user`, MULTI-USER 05) consumes the discovery,
session and identity endpoints. The portal user flow does not consume them yet;
the broker contract is server-side either way.

## Data model (migration `025_multi_user_broker.sql`)

- `windows_identities`: org, NetPlus user, SID (unique per org), username,
  domain, provider, source, disabled, timestamps. **No credentials.**
- `sessions.windows_sid`: the owner SID for broker sessions (indexed).
- `sessions_shared_console_unique`: a partial unique index on `sessions(host_id)`
  where `metadata.sharedConsole='true'` and the status is active — a database
  backstop against two users sharing one console.
- `session_workers`: one worker row per session (`active|recovering|dead|ended`,
  heartbeat, key).
- `session_connections`: owner/observer connection state
  (`attached|detached|reconnecting|closed`) with a partial unique active index.
- Existing `hosts`, `users`, `roles`, `applications`, `application_assignments`,
  `sessions`, `session_events`, `audit_events` remain the authorization and
  session source of truth. `HostCapability` is the validated JSON stored in
  `hosts.capabilities.hostCapability`; `SessionApplication` is
  `sessions.application_id`.

## Concurrency

- The existing launch path already serializes the instance-limit check and
  insert with `pg_advisory_xact_lock(userId:applicationId)`.
- The shared-console partial unique index is the final arbiter for two different
  owners; the broker maps a unique violation to `HOST_SINGLE_SESSION_IN_USE`, or
  to a **reuse** when the conflict is the same owner/application (concurrent
  duplicate login).
- `session_workers` and the active connection index make worker/attachment
  duplication visible; `session_connections` has a partial unique active key.
- The broker is stateless: a control-plane restart loses no lifecycle state
  because sessions/workers/connections live in PostgreSQL. A new client sees the
  same sessions and can attach.

## Acceptance tests

`tests/unit/multi-user-broker.test.ts` (11): allocation for client/shared
console, duplicate reuse, different owner, different app, legacy null-SID
session, limited server, RDS without/with worker, numeric capacity, unknown CAL
capacity, unknown capability, case-insensitive SID.

`tests/integration/multi-user-broker.test.ts` (6) with real PostgreSQL + fake
agent + injected host capability:

1. One shared-console session; second Windows owner `409`; duplicate login
   `reused:true`; unlinked user `403`; exactly one active session.
2. Foreign attach/disconnect/logoff `404`; owner attach/detach/disconnect/
   reconnect/logoff; session ends.
3. Disabled Windows identity `403`; capacity endpoint canCreate/reason.
4. Concurrent duplicate allocation → both `201`, same session id, exactly one
   `reused:true`, one active session.
5. RDS-like capability + `multi-session-worker`: capacity 1, second user
   `HOST_CAPACITY_EXHAUSTED`; stale worker heartbeat → recovery to
   `disconnected`; a new client login lists and attaches the recovered session.
6. `/api/v1/auth/windows` with a bad credential → `401`, no password echo.

Run:

```powershell
pnpm vitest run tests/unit/multi-user-broker.test.ts
pnpm vitest run tests/integration/multi-user-broker.test.ts
```

## Limits and non-claims

- **Real two-user Windows sessions are BLOCKED_EXTERNAL**: one interactive
  session on this client OS, no RDS host/CALs. The tests simulate capability
  values; they do not prove two real desktops.
- The agent has **no per-session worker**; a second RDS session is refused, not
  faked.
- The broker does not implement Kerberos/NTLM HTTP SSO; see
  `MULTI_USER_AUTHENTICATION.md`.
- The portal user flow is not wired to these endpoints yet (the admin dashboard is).
- Host capability data is only as fresh as the last discovery/hello; a stale
  capability fails closed or refuses capacity that cannot be proven.
- RDS CAL capacity, real domain identities and per-user isolation remain
  unverified/blocked (see `MULTI_USER_LIMITATIONS.md`).
- The session ownership SID is admin-asserted at link time; it is not verified
  against the host's live account list by the broker (the Windows logon does
  verify it for Windows-auth sessions).
