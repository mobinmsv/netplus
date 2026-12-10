# Worker security context

**The worker runs with the user's token inside an existing Windows session. It
is least-privilege separation and the correct capture location, not a boundary
between users.**

## The four concepts (measured)

| Layer | Worker value (2026-12-10) | What it proves |
|---|---|---|
| Windows session | **2** (console) | The worker executes where the desktop lives |
| Logon/token | SID `S-1-5-21-...-1001`, elevation **false**, elevation type **3** (limited) | The worker is the session user, not LocalSystem |
| Window station | **WinSta0** | It is on the interactive station |
| Desktop | **Default** | It is on the input desktop, not a private desktop |

`ProcessIdToSessionId` and `GetTokenInformation(TokenUser)` are checked by the
worker itself; the supervisor independently checks `TokenSessionId` and the SID
before spawning, and `ProcessIdToSessionId` after spawning.

## Token and privilege rules

- The worker gets the session user's duplicated primary token; it never gets
  the host private key and never runs as LocalSystem.
- Spawn is `CREATE_SUSPENDED`; the session is verified **before** `ResumeThread`,
  the process is assigned to a kill-on-close Job Object, then resumed.
- The job has `KILL_ON_JOB_CLOSE` and a 64-process limit. There is no memory or
  UI sandbox; the worker has the user's full token.
- The supervisor reads only the public config fields (`hostId`, `server`,
  `controlPublicKeyPem`); it does not decrypt the host private key.
- No token handle, secret, context or credential is logged. The SID is logged
  only at spawn/identity for correlation.

## What is isolated and what is not

| Boundary | Separated? | Notes |
|---|---|---|
| Different Windows users | Yes, by Windows sessions | Only when RDS/VM provides multiple sessions |
| Two desktops in one session | **No** | Private desktop is a UI namespace, not a security boundary |
| Worker vs the user's other processes | **No** | Same user SID; the user can read/inject into its own processes |
| Worker vs Session 0 service | Yes (session/token) | IPC is authenticated; the service holds the host key |
| Clipboard | **No** between same-session processes | Availability is probed; contents are not read by the worker |

## Pipe security (measured, with residual risk)

An independent review measured the default DACL of a libuv-created pipe on this
host:

```
D:(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;S-1-5-21-...-1001)(A;;FR;;;WD)(A;;FR;;;AN)
```

SYSTEM, Administrators and the user have full access; **Everyone** and
**Anonymous** have read access. The per-spawn HMAC secret is still required to
control the worker, but the DACL is broader than "user and SYSTEM only".

Mitigations implemented:

- multiple unauthenticated connections are allowed, each with an **8 s**
  deadline; a squatter cannot hold the only slot;
- a failed pre-auth handshake closes that socket but keeps the worker alive;
- the first connection that proves the HMAC secret becomes the sole active
  supervisor and the others are dropped;
- the supervisor verifies the worker's PID, session and SID in `hello-ok`, and
  re-checks identity on every heartbeat/status.

Residual: another local process can open the pipe (read) and can read the
worker's environment secret before the worker clears it if it can access the
process. A native pipe adapter with an explicit SDDL and
`GetNamedPipeClientProcessId` is the next security step; until then, do not
describe the pipe as a cross-user boundary.

## Input and clipboard

- **Input:** this cycle only observes the foreground window/PID. It does not
  call `SendInput`. Actual input routing remains in the existing agent path and
  is not proven cross-session.
- **Clipboard:** only `IsClipboardFormatAvailable(CF_UNICODETEXT)` and the
  sequence number are read. The worker never reads, logs or transmits clipboard
  contents in this cycle.

## Capture scope

The capture probe captures the monitor of the worker's session (shared
console). It does not capture a private/inactive desktop; the earlier probe
showed GDI black and WGC `target window is not valid` for a private desktop
(E-014). The probe is not the production WGC streaming path.

## Verified / not verified

- Verified: identity, station/desktop, window/process observation, clipboard
  availability, capture probe, handle cleanup, invalid SID/pipe rejection.
- Not verified: SYSTEM `WTSQueryUserToken`, cross-session spawn, pipe DACL
  against another user, input injection, capture streaming, service install.
- Do not infer a security boundary from the worker split. The security review's
  verdict was PASS for a source-only lifecycle slice, FAIL for service
  enablement until the pipe DACL/native PID binding is implemented.
