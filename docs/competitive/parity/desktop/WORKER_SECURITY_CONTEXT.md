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

Node/libuv cannot set a named-pipe DACL. A native guard
(`NetPlusPipeGuard.exe`) creates the public pipe with an explicit SDDL and
proxies to the worker's internal pipe. Measured:

```
D:P(D;;0x1f019f;;;NU)(D;;0x1f019f;;;AN)
   (A;;0x12019b;;;SY)(A;;0x12019b;;;S-1-5-21-...-1001)
```

SYSTEM + the session user get **ReadWrite (0x12019b)**, not FullControl;
Network and Anonymous are explicitly denied; there is no Everyone/Users allow
ACE. A second local user is denied by the ACL (not empirically tested with a
second account; the single public pipe instance cannot be opened a second time
while the supervisor is connected — `ERROR_PIPE_BUSY`).

After the mutual HMAC hello, messages are authenticated ordered frames
(sequence + HMAC). Mitigations:

- multiple unauthenticated connections, 8 s each; a failed handshake drops only
  that socket;
- the first connection that proves the HMAC secret becomes the sole active
  supervisor;
- replay/out-of-order/tampered frames close the channel;
- the supervisor verifies the worker's PID, session and SID in `hello-ok` and
  re-checks identity on heartbeat/status.

Residual: the guard's **internal** pipe is a random default-DACL pipe; only the
guard is intended to connect, but a same-user process that learns the name
could connect (HMAC/secure framing still applies). A same-user process can read
the worker environment before the secret is cleared and can open the public
pipe (the ACL grants the user). `GetNamedPipeClientProcessId` is not bound, so
the worker cannot prove the pipe client's PID. This is not a cross-user
boundary; it is least privilege and correct capture location.

## Input and clipboard

- **Input:** the worker can inject keyboard/mouse and focus/move/minimize/
  maximize/restore/resize real windows when the **authenticated supervisor**
  sends an `input`/`window` request. Every window handle is resolved to its
  process and checked with `ProcessIdToSessionId`; a handle outside the
  worker's session is rejected (`foreign_session`). `SendInput` targets the
  worker's input desktop, so Windows does not deliver it to another session.
  Browser input routing through the control plane is not wired yet; that layer
  must enforce user authorization before exposing these ops.
- **Clipboard:** only `IsClipboardFormatAvailable(CF_UNICODETEXT)` and the
  sequence number are read. The worker never reads, logs or transmits clipboard
  contents; the existing agent clipboard bridge is unchanged.

## Capture scope

The capture probe captures the monitor of the worker's session (shared
console). It does not capture a private/inactive desktop; the earlier probe
showed GDI black and WGC `target window is not valid` for a private desktop
(E-014). The probe is not the production WGC streaming path.

## Verified / not verified

- Verified: identity, station/desktop, window/process observation, clipboard
  availability, capture probe, handle cleanup, invalid SID/pipe rejection.
- Not verified: SYSTEM `WTSQueryUserToken`, cross-session spawn, a live
  second-user pipe denial, input injection, capture streaming, service install.
- Do not infer a security boundary from the worker split. The explicit pipe ACL
  is implemented; native PID binding and the SYSTEM/cross-user run remain
  release gates for service enablement.
