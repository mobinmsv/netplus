# Concurrent sessions

Date: 2026-12-10. Status: **state machine, provisioning decisions, worker/session
mapping rules and resource gate IMPLEMENTED + UNIT-TESTED**; real concurrent
Windows desktops **BLOCKED_EXTERNAL** on this host (Windows 11 Pro, one active
session, no RDS/CALs, no per-session worker). Evidence:
`E-023-concurrent-sessions-2026-12-10.log`.

## Mapping (the invariant)

```
Windows User (SID) -> Windows Session (WTS id) -> Worker (pid/SID/session)
                   -> Desktop -> Browser Connection
```

- One `session_workers` row per NetPlus session (`session_id UNIQUE`, migration
  025); migration 026 adds `worker_pid`, `worker_sid`, `windows_session_id` and
  `(host_id, worker_key)` uniqueness for auditing.
- Ownership is checked by NetPlus user id **and** the linked Windows SID
  (`sessions.windows_sid`); a foreign attach/logoff is 404.
- Two workers in one Windows session are **not** independent desktops; the
  engine never claims that. A second shared-console session for another owner is
  refused (`HOST_SINGLE_SESSION_IN_USE`), and a second RDS session requires the
  agent to advertise `multi-session-worker` (it does not today).
- Real worker↔session evidence exists from E-015..E-019 (worker identity
  session/SID/station/desktop, crash/job cleanup, separate pipes). The broker
  does not spawn the OS worker yet; its mapping is logical (DB) until a
  per-session worker is attached.

## Lifecycle state machine

`apps/api/src/services/session-lifecycle.ts` defines
`allocating → starting → authenticating → ready → connected → disconnected →
reconnecting → recovering → stopping → terminated | failed` with an explicit
transition table. Invalid transitions return `null` (tested). The DB has
`sessions.lifecycle_state` (migration 026).

**Wiring status:** the pure transition/provisioning rules are tested; the broker
currently persists the standard session statuses and a `lifecycle_state` on
create/attach/disconnect/logoff where the 02 broker code path allows it. Full
gateway-driven transitions for every agent status are **PARTIAL**; do not claim
a complete state machine in production.

## Provisioning decisions

`decideProvisioning` (pure, tested) covers:

| Request | Result on this host / in general |
|---|---|
| existing | attach the SID's active session (`EXISTING_SESSION`) |
| reconnect | reconnect the disconnected session (`DISCONNECTED_SESSION`) |
| new | client OS: `CLIENT_SINGLE_SESSION`; Server without RDSH: `RDS_SESSION_HOST_REQUIRED`; RDSH without worker: `WORKER_UNAVAILABLE`; RDSH + worker: `NEW_SESSION_ALLOWED` |
| vm | `VM_PROVISIONING_UNAVAILABLE` (no VM integration) |

New Windows sessions are created by Windows (RDP/logon on a licensed RDS host)
or by a VM lifecycle; they are not fabricated with `termsrv` patches, RDP
Wrapper or licensing bypass. On Windows 11 Pro only the existing console session
is provisionable.

## Resource management

- The agent discovery now reports `resources`
  (`cpuCount`, `freeMemMb`, `totalMemMb`, `collectedAt`) with the user report;
  the API stores it beside the capability as `hostResources`.
- `checkHostResources` refuses below **2 CPUs** or **1024 MB free RAM**
  (`HOST_RESOURCES_EXHAUSTED`); missing data is `RESOURCE_DATA_UNKNOWN`, never
  “unlimited”. The broker applies the gate when stored resources are present.
- Existing per-worker controls: kill-on-close Job Object, 64 active-process
  limit, capture/encoder and session timeouts. Independent per-user CPU/RAM/GPU
  quotas, per-session encoder isolation and network-bandwidth shaping are
  **NOT_IMPLEMENTED**.

## What is verified on this host

- 7 real local accounts, 3 WTS sessions (console active, listener, services),
  one interactive session; client OS capacity 1/no (E-021, corrected).
- One worker per session mapping and ownership in the broker integration tests
  (two users: second owner refused; duplicate login reused).
- Broker tests cover reconnect, disconnect, logoff, worker recovery and
  concurrent duplicate allocation (E-022).
- No second interactive Windows session can be created; **two-user concurrent
  desktop acceptance is BLOCKED_EXTERNAL** (RDS/CALs or VM-per-user required).
- Crash isolation between **two independent Windows sessions** is not testable
  here; process/job crash isolation of one worker is tested in E-019.
