# Windows user discovery

Date: 2026-12-10. Host: Windows 11 Pro 22000 (build 22000.2538), WORKGROUP, one
interactive console session, non-elevated. Evidence:
`E-021-multi-user-discovery-2026-12-10.log`.

Status: **TESTED_LOCALLY** on this host, **IMPLEMENTED_UNVERIFIED** for a domain,
**BLOCKED_EXTERNAL** for real multi-user/RDS acceptance. No credential material
is read, stored or returned.

## What is implemented

The host agent can report real Windows accounts and terminal sessions on demand:

| Endpoint | Permission | Behaviour |
|---|---|---|
| `GET /api/v1/admin/hosts/:id/capability` | `hosts.read` | Returns the cached capability summary; `409 HOST_CAPABILITY_NOT_REPORTED` until a refresh/claim |
| `POST /api/v1/admin/hosts/:id/capability/refresh` | `hosts.discover` + CSRF | Live capability-only discovery; 6/min; audited `host.capability_refreshed` |
| `POST /api/v1/admin/hosts/:id/users/discover` | `hosts.discover` + CSRF | Live users + sessions + capability; 6/min; audited `host.users_discovered` with counts only |

The agent answers `host.discovery.request {requestId, includeUsers}` over the
signed agent WebSocket with `host.discovery.result {ok, report}`. The API
validates the report with the shared Zod schema and rejects a malformed report
as `DISCOVERY_INVALID`; an offline host is `HOST_OFFLINE`; a timeout is
`DISCOVERY_FAILED`. The capability summary is stored in
`hosts.capabilities.hostCapability` and re-sent on the next signed hello.

## Windows APIs evaluated

| API | Use | Result |
|---|---|---|
| `NetUserEnum` / `NetUserGetInfo` | Local/domain account enumeration, flags, display name | Evaluated; koffi returned USER_INFO_1-shaped data for level 2 and `entriesread=0` while the buffer held 7 accounts (a second C# P/Invoke also saw `entriesread=0`). Not the shipped path |
| `LookupAccountNameW` / `LookupAccountSidW` | SID ↔ name | SID strings are available through CIM; the shipped path does not depend on NetAPI |
| `LsaEnumerateLogonSessions` / `LsaGetLogonSessionData` | Logon type per logon session | Evaluated; no stable mapping from an LSA logon session to a WTS session id was proven on this host, and logon types are attached to accounts via CIM instead |
| `WTSEnumerateSessions` / `WTSQuerySessionInformation` | Session id, station, state, user, domain, client name, remote flag | **Shipped** (koffi wrapper in `wts-session.ts`) |
| CIM `Win32_UserAccount` | Name, SID, domain, enabled/disabled, full name, local/domain, account type | **Shipped** |
| CIM `Win32_LogonSession` + `Win32_LoggedOnUser` | Logon id → account SID → logon type names | **Shipped** (account-level logon types) |
| CIM `Win32_ComputerSystem` | Domain/workgroup, manufacturer/model, HypervisorPresent | **Shipped** |
| Registry | OS edition/build/UBR, product type, Terminal Server flags, RDS licensing mode, BIOS, Hyper-V service | **Shipped** |

Why CIM: it is a supported, non-elevated, read-only Windows identity surface
that returned complete SIDs, disabled flags, full names and logon types on this
host. The NetAPI/LSA alternatives are documented above with their measured
failure, not hidden.

## Account data model

- **SID is the identity.** A username is a label; two domains may contain the
  same name and stay separate because their SIDs differ.
- Local vs domain is the enumeration source; SIDs `S-1-5-18/19/20` are service
  accounts, `S-1-5-32-*` built-in, trust/computer flags are classified as
  computer/trust. Guest is the well-known `-501` SID.
- `enabled` is `false` for `Win32_UserAccount.Disabled=true`, `true` otherwise;
  a session-only account that SAM/domain enumeration did not return keeps
  `enabled=null` (never invented).
- **Remote session eligibility** is `no` only for a proven blocker (disabled,
  guest, service, computer, trust), `unknown` for an enabled human account
  unless the host itself cannot host independent sessions
  (`HOST_SINGLE_SESSION`). Group membership, the "Allow log on through Remote
  Desktop Services" user right and RDS CALs are **not** enumeration and are not
  claimed.
- Sessions are returned with state (`active`, `connected`, `disconnected`,
  `idle`, `listen`, ...), station, user SID, client name and a remote flag.
  Session 0 (services) is listed but excluded from the "disconnected user
  sessions" count.
- Bounds: 500 users, 200 sessions; `usersTruncated`/`sessionsTruncated` are
  explicit. Malformed records are dropped with a bounded warning.
- The response contains **no** passwords, hashes, tokens, LSA secrets or
  credential material; the schema has no such fields.

## Security model

- `hosts.discover` is a new permission granted to `super_admin`, `administrator`
  and `security_admin`; `helpdesk`/`user`/`auditor` do not get it. The live
  endpoints are POST-only with CSRF and are rate-limited (6/min).
- Every host query is scoped by `org_id`; another organization's host id is
  `404`.
- The agent message is allow-listed and validated (`host.discovery.request`,
  includeUsers boolean, request id ≤64). Results are schema-validated; malformed
  reports are rejected, not stored.
- Audit records contain counts/flags only (userCount, sessionCount, capability
  booleans), never account names or the account list.
- The discovery result is **not an authorization decision**. NetPlus login and
  application launch remain governed by users, assignments, RBAC and signed
  tickets. An account appearing on the host grants nothing.

## Real evidence (this host)

```
EVIDENCE_WINDOWS_DISCOVERY {"productType":"client","build":"22000",
 "users":7,"sessions":3,"active":1,"disconnected":0,
 "localUsers":true,"domainUsers":false,
 "independentSessionSupport":"no","capacity":1,
 "warnings":["CLIENT_OS_SINGLE_INTERACTIVE_SESSION"]}

Live API: refresh 200 productType=client capacity=1 support=no
GET cached 200; users/discover 200 users=7 sessions=3
users: Administrator disabled; Guest guest+disabled; khattesabz enabled
sessions: console active, rdp-tcp listener, services (excluded from user counts)
```

## Tests

- `tests/unit/windows-discovery.test.ts` — 16 tests: state mapping, account
  classification, duplicate SID/name handling, disabled/guest, session-only
  accounts, malformed records, truncation, no password/hash fields, capability
  rules and virtualization.
- `tests/integration/host-discovery.test.ts` — 4 tests: permission denial,
  not-yet-reported capability, live refresh + cached read, users/sessions,
  audit counts only, malformed report rejection, offline host.
- `tests/windows/windows-discovery.test.ts` — opt-in real host:
  `NETPLUS_WINDOWS_DISCOVERY=1`; discovers 8 accounts/3 sessions, the current
  user by SID, the current session, and the client-OS capacity rule.

## 2026-12-10 audit corrections

An independent Windows-internals review found and these were fixed before the
broker cycle:

- session→account attribution now uses a name→SID map (the current user owns
  session 1; the duplicate session-only row is gone → 7 accounts);
- `Win32_LoggedOnUser` SID is resolved via the account object when the link SID
  is empty; logon types attach by SID or domain|name (current user:
  `interactive`);
- PowerShell stdout is forced to UTF-8 (was IBM437 and corrupted Persian
  labels);
- RDS licensing reads `RCM\Licensing Core\LicensingMode` first, and
  `licensingConfigured` is true only for per-user/per-device (2/4); CAL count is
  still unverified;
- CIM failures are terminating and produce warnings; `domainJoined` and
  `active/disconnectedSessions` are tri-state when unreadable;
- `sessionIds` is capped at 64; the CIM user query is bounded to 501 rows;
  capability-only refresh skips the account/logon/link queries.

Server/RDS rows remain IMPLEMENTED_UNVERIFIED; `TSAppCompat` is a legacy signal.

## Limits

- Domain/AD enumeration is implemented through CIM but **unverified**: this host
  is WORKGROUP (`domainUsers: false`, no domain users). A real domain test is
  BLOCKED_EXTERNAL.
- LSA logon session types are not mapped to individual WTS sessions; logon
  types are account-level (CIM links).
- Service accounts (SYSTEM/LocalService/NetworkService) are not enumerated as
  accounts because they are not interactive users.
- CIM/WMI may be denied by hardened hosts or a broken repository; the collector
  then degrades to warnings/`UNKNOWN`, and the live endpoint returns an error
  rather than inventing data.
- Caller filtering is endpoint-level (`hosts.discover`); per-account filtering
  (for example object-specific ACLs) is not implemented.
- The host's `ProductName` registry label is legacy ("Windows 10 Pro" on build
  22000); the build/edition fields are authoritative.
- The collector is synchronous inside the agent process (CIM/PowerShell plus
  registry reads). A live discovery can briefly stall capture/input for the
  duration of the query (~2-9 s on this host). Run discovery outside an active
  stream or move the collector to an async/native helper before production.
