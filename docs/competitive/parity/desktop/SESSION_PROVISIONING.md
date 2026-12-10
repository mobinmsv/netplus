# Session provisioning

Date: 2026-12-10. Status: decisions **IMPLEMENTED + UNIT-TESTED**; real
new-session creation is **BLOCKED_EXTERNAL** on this client OS. No licensing
bypass (no termsrv patching, RDP Wrapper or CAL circumvention).

## Scenarios

| Scenario | Supported path | This host |
|---|---|---|
| Existing Windows session | WTS enumeration + SID match; attach via the broker | **TESTED** (session 1, current SID) |
| New Windows session | Windows logon/RDP on a licensed RDS Session Host, or a VM lifecycle; the engine only allocates/attaches after Windows creates it | **BLOCKED_EXTERNAL** (`CLIENT_SINGLE_SESSION`) |
| Reconnect existing session | broker attach/reconnect with a fresh WS token; disconnected sessions are recoverable | **TESTED** (broker integration) |
| Disconnected session | `WTSDisconnected`/`disconnected` status; recover/reconcile | **TESTED** at the broker/DB level |
| Session termination | owner logoff → agent terminate → job cleanup | **TESTED** (broker + prior agent tests) |
| Unsupported host | capability `unknown`/`no`/RDSH absent/worker absent → specific reason | **TESTED** |
| VM-per-user | VM lifecycle integration | **NOT_IMPLEMENTED / BLOCKED** |

## Host prerequisite matrix

| Host | New independent session | How |
|---|---|---|
| Windows 10/11 client | **No** | one interactive console; the engine allocates only that console and refuses a second owner |
| Windows Server without RDSH | Limited (2 admin sessions) | not a multi-user product path; engine returns `RDS_SESSION_HOST_REQUIRED` |
| Windows Server + RDSH + CALs | Yes, after a real user logon | the engine attaches to the Windows-created session; RDS CAL capacity is `UNKNOWN` unless proven |
| VM per user | Yes, independent | requires VM integration/lifecycle; not implemented in this lab |

## Worker mapping

Each provisioned session must map to exactly one worker with the same Windows
session id and user SID, and one browser connection. The DB enforces one
`session_workers` row per session; the engine validates `worker_sid` and
`windows_session_id` when a worker reports. Two workers in the same Windows
session are one desktop, not two.

## API

- Broker create/attach/reconnect/logoff: `MULTI_USER_SESSION_BROKER.md`.
- Capability/discovery: `MULTI_USER_DISCOVERY.md` and
  `WINDOWS_HOST_CAPABILITIES.md`.
- A provisioning-decision endpoint and full gateway lifecycle wiring are
  **PARTIAL**; the pure decisions and tests exist, the UI/API exposure is not
  complete.
