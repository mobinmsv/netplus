# Per-session worker architecture

Date: 2026-12-10. Status: **DESIGN + SOURCE-VERIFIED; implementation deferred**
(no elevation, no RDS/second session). No multi-session claim.

## Verified current architecture (source, not docs)

- Host agent (`apps/host-agent/src/agent.ts`) runs as the interactive user and
  captures the shared console; desktop sessions are NOT isolated.
- `session-supervisor.ts`/`supervisor.ts` supervise workers; `wts-session.ts`
  already implements `WTSQueryUserToken`, `DuplicateTokenEx`,
  `CreateEnvironmentBlock`, `CreateProcessAsUserW`, `CreateProcessWithTokenW`,
  session/SID checks and a kill-on-close Job Object. The SYSTEM/Session-0 run
  is implemented but **unverified**.
- IPC: native `NetPlusPipeGuard.exe` public pipe (explicit ACL), mutual HMAC
  hello, ordered/MAC frames v2, request correlation/cancel/timeouts, worker
  identity (pid/session/SID/station/desktop).
- Broker (02): `windows_identities` SID links, `sessions.windows_sid`, ownership
  by user id + SID, capability-gated allocation, one shared-console session.
- Capture/input: agent desktop WGC + worker WGC/input; app-only capture is a
  presentation/privacy control, not OS isolation.

## Target architecture

```
Session 0: NetPlus Session Service (LocalSystem, SE_TCB/SE_ASSIGNPRIMARYTOKEN/
           SE_INCREASE_QUOTA) + WTS discovery/notifications + Broker API
   |  per active session: one Session Supervisor (SYSTEM)
   |  WTSQueryUserToken(session) -> DuplicateTokenEx(primary) ->
   |  CreateEnvironmentBlock -> CreateProcessAsUser(worker in that session)
   v
Session N (user): NetPlus Worker (user token, WinSta0\Default)
   -> WGC monitor/window capture, SendInput, clipboard policy, app launch
   -> authenticated pipe to its supervisor (guard + HMAC v2)
   -> browser frames/input via the control plane (broker-authorized)
```

## Responsibilities

| Component | Runs as | Responsibility |
|---|---|---|
| Session service | LocalSystem, Session 0 | WTS enumerate/notifications, spawn one supervisor per eligible active session, service recovery |
| Session supervisor | SYSTEM (one per session) | acquire that session's user token, launch/supervise exactly one worker, enforce job/limits, pipe guard |
| Worker | the session user | capture/input/clipboard/app execution inside that session; prove session/SID/desktop |
| Broker/API | control plane | authenticate browser, SID ownership, capability/worker authorization, session lifecycle |
| Browser | user | frames/input only; never tokens/HWNDs |

## Invariants

1. One worker is bound to one verified Windows session (id + SID + station/desktop).
2. A worker never impersonates another session/user; a foreign token/session is
   rejected at startup and on sensitive ops.
3. Browser never receives raw tokens or HWNDs (opaque refs only).
4. Every operation is broker-authorized (owner + SID + capability).
5. Worker crash is contained by its job; unrelated workers/sessions survive.
6. A separate process is not independent desktop isolation by itself; on a
   shared console there is still one desktop.

## Lifecycle and failure handling

`spawned → authenticating → ready → attached → detached → reconnecting →
recovering → stopping → terminated | failed`.
Disconnect: session stays alive, worker keeps the desktop, browser detaches.
Reconnect: new browser token, same worker/session. Logoff: `WTSLogoffSession`
ends the session; supervisor/worker exit; job cleanup. User switching: the
console session changes; the service starts a supervisor for the new active
session and does not reuse the old token. Crash: supervisor restarts the worker
once with backoff; repeated failure opens the circuit; other sessions untouched.

## IPC

Reuse IPC v2 (guard pipe + HMAC). Add per-session binding: hello includes
session id/SID/worker pid; the supervisor verifies the client PID
(`GetNamedPipeClientProcessId`), a per-connection nonce, and direction in the
MAC. The broker only routes frames/input for a session whose worker identity
matches the DB (`session_workers.worker_pid/worker_sid/windows_session_id`).
