# Session broker design

**Status: DESIGN (Session 0 supervisor + IPC foundation exists; Windows service
wiring not implemented). Source of truth for the worker split:
`docs/SESSION_WORKER_ARCHITECTURE.md`.**

## Roles

| Process | Session | Runs as | Owns |
|---|---|---|---|
| Control plane API | server host | service account | authorization, tickets, policy, audit |
| Host supervisor | Session 0 | LocalSystem (WinSW) | enrollment key, control-plane WebSocket, ticket verification, WTS enumeration, worker spawn |
| Session worker | the user's real session | the session user's token | capture, input, clipboard, file transfer, app processes |
| Browser client | user device | user | rendering, input, reconnect |

The supervisor must **never** import capture/input code. Capture in Session 0
can only see the wrong desktop; that is a correctness and privacy bug.

## Routing

1. Browser asks the control plane to launch an app/desktop.
2. Control plane authorizes and issues a short-lived signed ticket bound to
   user, host, app and session.
3. Supervisor verifies the ticket, maps the portal user to a Windows SID, and
   finds the matching active session with `WTSEnumerateSessionsW`.
4. Supervisor gets the user's token with `WTSQueryUserToken` and validates
   `TokenSessionId`, `TokenType`, `TokenUser`, `TokenIsAppContainer`.
5. Supervisor starts the worker with `CreateProcessAsUserW` on
   `winsta0\default`, passes context only in the environment, and completes the
   mutual HMAC handshake over the pipe.
6. Worker re-verifies the ticket and runs the existing agent engine.

## Hard rules

- A `sessionId` in a gateway message is never sufficient authorization; the
  supervisor checks the real user/token/session binding.
- One control-plane WebSocket per host; workers never hold the host key.
- Worker crash/backoff must not affect other sessions (1/2/4/.../30 s, cap 5).
- Logoff/termination cleans the worker's process tree and pipe.
- On a client OS, only one interactive session exists at a time; the broker
  supports the sessions Windows actually has, and reports "no active session"
  otherwise. Multi-user requires Server RDS or VMs.
