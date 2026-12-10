# Session Supervisor implementation

**Status: core + Windows adapter + worker + entry implemented; lifecycle tested
in the current user session. SYSTEM/Session-0 service wiring is implemented but
not runtime-verified on this host (no elevation). The worker does not run the
capture/input engine yet.**

It supervises worker **lifecycle**, not desktops. It never captures a screen or
injects input. Session 0 UI work remains forbidden.

## Components

| File | Role | Status |
|---|---|---|
| `apps/host-agent/src/session-supervisor.ts` | Platform-independent state machine: discovery, ownership, spawn, HMAC auth, heartbeat, crash/restart, backoff, shutdown, stats, orphan policy | TESTED_LOCALLY (14 unit tests) |
| `apps/host-agent/src/wts-session.ts` | WTS/token/job Win32 bindings (koffi) | TESTED_LOCALLY (real Windows worker spawn) |
| `apps/host-agent/src/supervisor-platform.ts` | Session/SID resolution, worker spawn, named-pipe connect, registry, JSON logs | TESTED_LOCALLY |
| `apps/host-agent/src/worker.ts` | Worker bootstrap: refuses Session 0/SID/pipe mismatch, HMAC handshake, heartbeat, shutdown | TESTED_LOCALLY (real process) |
| `apps/host-agent/src/supervisor.ts` | CLI entry (`dist/supervisor.js`), `--print-sessions`, signals | TESTED_LOCALLY (child-process kill/restart test) |
| `apps/host-agent/src/worker-protocol.ts` | Context validation, HMAC proof, length-prefixed frames | TESTED_LOCALLY (existing 5 tests + 13 supervisor tests) |

Build: `pnpm --filter @netplus/host-agent build` produces `dist/index.js`,
`dist/worker.js` and `dist/supervisor.js`.

## Windows APIs used and why

| API | Purpose | Notes |
|---|---|---|
| `WTSEnumerateSessionsW` | Discover sessions and state | Filters `WTSActive`, id > 0 |
| `WTSQuerySessionInformationW` | User/domain/station names | `WTSUserName`, `WTSDomainName` |
| `WTSGetActiveConsoleSessionId` | Console session diagnostic | Loaded from **kernel32** (not wtsapi32) |
| `WTSQueryUserToken` | Token of an existing session | Requires LocalSystem + SE_TCB; unavailable to a standard user |
| `OpenProcessToken` + `DuplicateTokenEx` | Primary token; standalone fallback | `MAXIMUM_ALLOWED`, `SecurityImpersonation`, `TokenPrimary` |
| `GetTokenInformation` | Assert `TokenSessionId` and `TokenUser.SID` | Refuses a mismatched session/SID |
| `CreateEnvironmentBlock` | Target user's environment | Merged with `NETPLUS_WORKER_CONTEXT`, sorted, bounded |
| `CreateProcessAsUserW` | Start the worker in the user session | `CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW`, `winsta0\default` |
| `CreateProcessWithTokenW` | Fallback when 1314 (privilege) | Same token checks; `LOGON_WITH_PROFILE` |
| `AssignProcessToJobObject` + `CreateJobObjectW` | Process-tree lifetime | `KILL_ON_JOB_CLOSE`, active-process limit 64 |
| `QueryInformationJobObject` | Resource accounting | CPU, active/total processes, peak job/process memory |
| `ProcessIdToSessionId` | Verify the spawned PID's real session | Hard guard after spawn |
| `GetProcessTimes` + `OpenProcess` + `WaitForSingleObject` | Crash/orphan detection without false PID reuse | Creation-time comparison |
| `TerminateJobObject` / `TerminateProcess` | Controlled stop | Job first, PID fallback |
| `GetProcessWindowStation`/desktop APIs | Not used | The supervisor must not create desktops |

## Spawn ordering (fail-closed)

1. Enumerate active sessions; resolve `userSid` (current user SID or a WTS token).
2. Build a random worker secret (32 B), challenge (32 B), remote session UUID, pipe name.
3. Obtain a token; verify `TokenSessionId` and `TokenUser.SID` **before** creating anything.
4. Duplicate to a primary token; build the user environment plus the context.
5. Create the job (kill-on-close), create the process suspended on `winsta0\default`, assign the job, resume.
6. Re-check `ProcessIdToSessionId(pid) == target`; on mismatch terminate and fail.
7. Record `{pid, creationTime, startedAt}` in the state dir.

A same-session plain `spawn` exists **only** as a standalone developer fallback
when the current user cannot use `CreateProcessAsUser`; it is never used for a
different session. The tested host used `current-token` (the token path), not
the fallback.

## IPC and authentication

- The **worker** creates `\\.\pipe\netplus-worker-<session>-<32 hex>`; the
  SYSTEM supervisor connects. A worker-created pipe's default DACL includes
  the user and SYSTEM, which avoids the SYSTEM-created-pipe DACL problem. The
  reverse direction (and an explicit SDDL) is a native-adapter follow-up.
- The supervisor sends `hello` with `{role: supervisor, pid, windowsSessionId,
  sessionId, userSid, challenge, proof, heartbeatIntervalMs}`.
- The worker verifies the HMAC over role/challenge/pid/session/sessionId/SID,
  refuses Session 0, a pipe/session mismatch or a SID mismatch, then replies
  `hello-ok` with its own proof.
- The supervisor verifies the worker proof **and** that the claimed PID equals
  the spawned PID, and the session/SID equal the spawn identity.
- Heartbeat every 2 s; 7 s timeout; heartbeat messages carry the same identity
  and are re-checked.
- Shutdown is a `shutdown` message; the worker acknowledges and exits. A dead
  supervisor closes the pipe, so the worker exits; the job kills any survivor.

**Residual risk:** a same-user process can read the worker environment before
the worker clears it, or connect to the pipe; the per-spawn secret prevents
control without the secret, but PID binding to the real pipe client requires a
native `GetNamedPipeClientProcessId` adapter (not implemented). Do not call the
pipe a cross-user boundary; it is authentication, not isolation.

## Lifecycle rules

| Event | Action |
|---|---|
| Active session without a worker | Spawn (single-flight per session) |
| Worker `hello-ok` valid | Phase `running`, reset failure count |
| Heartbeat missing > 7 s | Terminate, remove record, backoff |
| Process exit / connection close | Terminate, remove record, backoff |
| Wrong session/SID/identity | Terminate immediately; count as failure |
| Session inactive/logoff | Shutdown, no restart |
| Spawn/connect/handshake failure | Backoff 1/2/4/8/16/30 s |
| 5 consecutive failures | Phase `failed`; no automatic retries until reset/restart |
| Supervisor stop | Shutdown all, then terminate; job close is the last resort |
| Supervisor crash | Job `KILL_ON_JOB_CLOSE` kills workers; startup scan removes stale records and matches creation time before any kill |

## Resource accounting and logging

- Every 10 s per running worker: active/total processes, CPU seconds, peak job
  and process memory; logged as `worker_stats`.
- JSON lines on stdout and optionally `--log <file>`: `supervisor_started`,
  `worker_spawned`, `worker_ready`, `worker_failed`, `worker_stats`,
  `orphan_detected`, `worker_stopped`, etc.
- Never logged: worker secret, challenge, context, token handles, user
  passwords. User SID is logged only at spawn for identity correlation.
- Worker `log` messages are reduced to an allow-list (`event`, `level`) before
  re-logging.

## Verification (2026-12-10)

- Unit: 14/14 (`tests/unit/session-supervisor.test.ts`).
- Real Windows (current session 2, non-elevated): 5/5
  (`tests/windows/session-supervisor.test.ts`, gate
  `NETPLUS_WINDOWS_SUPERVISOR=1`):
  - real worker spawn with `tokenSource=current-token`, session 2, HMAC ready;
  - heartbeat sequence advanced;
  - `process.kill(worker)` → supervisor detected, restarted a new worker;
  - graceful stop → worker exited, no registry file;
  - forced supervisor kill → job killed the worker, restart cleaned the stale
    record and spawned a new worker;
  - wrong SID / unknown session refused before spawning.
- Evidence: `research/competitive/evidence/E-015-session-supervisor-2026-12-10.log`.

Not verified: `WTSQueryUserToken` with SYSTEM, **cross-session** spawn, pipe
DACL against another user, service install/upgrade, worker capture engine,
cross-session input/protection. Those need an elevated service run or an RDS
host and are recorded in `BLOCKERS.md`.

## Deployment limits

- Run **exactly one** supervisor per host/state directory. A Win32 named-mutex
  singleton is not implemented; the service wrapper must enforce one instance.
  Two supervisors would both spawn workers for the same session.
- The worker script and `dist` directory must be readable by the target user;
  the supervisor config (if it holds a SYSTEM-sealed key) must be readable by
  the service account. The state directory should be SYSTEM/Administrators only
  in service deployments.
- The worker does not start the capture/input engine yet. Attaching it behind
  the authenticated pipe is the next cycle; until then this is a real,
  supervised lifecycle process, not a working remote-desktop worker.
