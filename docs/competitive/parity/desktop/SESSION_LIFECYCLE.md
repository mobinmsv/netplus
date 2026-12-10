# Session lifecycle

This is the lifecycle contract for the Windows Session Supervisor
(`apps/host-agent/src/session-supervisor.ts`). It covers worker processes only;
the browser session and capture pipeline attach later over the same pipe.

## Worker states

```
                 spawn/connect/hello
   (none) ──► starting ──────────────► running
                 │                        │
                 │ spawn/connect/timeout  │ heartbeat timeout, exit,
                 ▼                        ▼ connection close, identity mismatch
              backoff ◄───────────────── fail
                 │                        │ 5 consecutive failures
                 │ backoff elapsed        ▼
                 └──► starting          failed (5-minute circuit breaker)
                 
   running/starting ── session inactive / supervisor stop ──► stopping ──► (none)
```

| State | Meaning | Allowed next |
|---|---|---|
| `starting` | Process exists; pipe/hello not complete | running, backoff (via fail) |
| `running` | Mutual HMAC done; heartbeats accepted | stopping, backoff, failed |
| `backoff` | Worker removed; restart scheduled | starting (after delay) |
| `failed` | Consecutive-failure cap reached | `failureResetMs` (5 min) then re-probe, or supervisor restart |
| `stopping` | Shutdown sent; waiting for exit/grace | none |

## Timings (defaults)

| Parameter | Value | Rationale |
|---|---|---|
| Reconcile interval | 2 s | Bounded discovery/health cost |
| Handshake timeout | 15 s | Process start + pipe connect + HMAC; slow hosts |
| Heartbeat interval (worker) | 2 s | Keeps detection under ~9 s |
| Heartbeat timeout | 7 s | Tolerates two missed beats |
| Shutdown grace | 5 s | Only for a running worker; a still-starting worker is terminated immediately |
| Failure reset | 5 min | Time-bounded circuit breaker instead of a permanent latch |
| Backoff | 1, 2, 4, 8, 16, 30 s | Prevents crash loops |
| Failure cap | 5 | Stops a permanently broken session |
| Stats interval | 10 s | Accounting without noise |

All values are options; tests use shorter values.

## Ownership rules

- One worker per **Windows session id**. `workers` is a map keyed by that id.
- A launch is single-flight (`pending` set); overlapping reconciles cannot
  double-spawn.
- A second worker for the same session is never started while a record exists.
- The worker's real `ProcessIdToSessionId` is checked after spawn; a mismatch
  terminates it and counts as a failure.
- The worker independently verifies its own session, SID and pipe name.

## Failure semantics

| Failure | Detected by | Result |
|---|---|---|
| Spawn/token error | `CreateProcessAsUser`/verification | `spawn_failed`, backoff; no process |
| Pipe/connect timeout | connect retry deadline | terminate, backoff |
| Handshake timeout/wrong proof | supervisor HMAC check | terminate, `worker_auth_failed`, backoff |
| Wrong PID/session/SID in hello | supervisor checks | terminate, backoff |
| Heartbeat timeout | reconcile | terminate, `heartbeat_timeout`, backoff |
| Process exit | `WaitForSingleObject` + creation time | terminate (already dead), backoff |
| Connection close | socket handler | terminate, `connection_closed`, backoff |
| Session gone/inactive | WTS reconcile | shutdown, no restart |
| Supervisor stop | signal/CLI | shutdown all, then job terminate |
| Supervisor crash | process death | job `KILL_ON_JOB_CLOSE` kills workers |

A successful `hello-ok` resets the consecutive failure count. Any failure after
that starts from 1 again. At 5 consecutive failures the session is `failed` for
`failureResetMs` (default 5 minutes) and then re-probed; a session that
disappears or changes its user SID clears the latch immediately.

## Reconnect vs worker restart

- **Browser reconnect**: the supervisor/worker are unaffected; the worker keeps
  running and the control plane reattaches the browser. The worker process is
  not restarted for a browser disconnect.
- **Worker crash**: the supervisor restarts the worker with backoff. Windows
  and application processes owned by the worker's job die with it; the new
  worker starts a fresh engine. This cycle's worker has no capture engine yet.
- **Supervisor crash/restart**: the job kills the old workers; on start the
  supervisor scans registry records, verifies the recorded creation time before
  killing (PID-reuse safe), removes stale records, and reconciles sessions.

## Logoff, disconnect, reboot

- **Logoff** (session disappears): worker is stopped, record removed, no
  restart. There is no process to clean because the OS ended the session.
- **RDP disconnect** while the session remains `WTSDisconnected`: the current
  discovery filter only accepts `WTSActive`, so the worker is stopped and will
  be started when the session becomes active again. This is deliberate for the
  first cycle: a disconnected session has no interactive desktop to capture.
  Do not claim background continuity for a disconnected session.
- **Reboot**: both supervisor and workers die; the service/entry restarts on
  boot (service install pending), scans stale records, and reconciles.

## Concurrency and resource accounting

- Concurrent reconciles are serialized; launches are single-flight.
- Each worker runs in its own kill-on-close job with a 64-process cap, so one
  session's process explosion cannot take the supervisor down.
- Per-worker stats: active/total processes, CPU seconds, peak job/process
  memory; logged every 10 s. There is no cross-session quota yet.
- Supervisor CPU/memory is bounded by the number of sessions and the 2 s/10 s
  timers; no unbounded queue exists.

## Cleanup matrix

| Resource | Normal stop | Crash | Logoff |
|---|---|---|---|
| Worker process | shutdown → grace → job terminate | job kill-on-close | OS ends it |
| Worker process tree | job child processes | job kill-on-close | OS ends it |
| Pipe | socket close; worker exits | handle closed by death | OS |
| Job handle | closed after terminate | closed by process death | OS |
| Token handles | closed in `spawnWorkerProcess` finally | closed by process death | OS |
| Registry record | removed | startup scan removes | startup scan removes |
| Browser session | control plane owns | control plane owns | control plane owns |

## Test matrix

| Test | Status |
|---|---|
| Unit: spawn, duplicate reconcile, handshake, heartbeat timeout, process exit, auth failure, identity mismatch, session gone, session 0/SID skip, filter, stop, orphan, stats, spawn retry, status, pre-auth guard, starting-stop, circuit breaker, poisoned record | PASS (20/20) |
| Windows: real worker spawn + HMAC + heartbeat | PASS |
| Windows: worker kill → controlled restart | PASS |
| Windows: graceful stop → no worker/record | PASS |
| Windows: supervisor forced kill → job kills worker; restart cleans record and spawns | PASS |
| Windows: wrong SID / unknown session refused | PASS |
| Windows worker: identity, station/desktop, 64 windows, process snapshot, clipboard availability, capture probe, handle cleanup, forged SID/pipe rejected | PASS (8/8) |
| SYSTEM `WTSQueryUserToken`, cross-session spawn, pipe DACL across users | BLOCKED (needs elevated service or RDS host) |
| Service install/start/stop/recovery | BLOCKED (no elevation; WinSW wiring pending) |
| Worker capture/input engine behind the pipe | NOT_STARTED (next cycle) |

Do not call process isolation session isolation: the worker split is least
privilege and correct capture location, not a per-user security boundary.
