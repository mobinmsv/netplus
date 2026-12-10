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
| `apps/host-agent/src/session-supervisor.ts` | Platform-independent state machine: discovery, ownership, spawn, HMAC auth, heartbeat, crash/restart, backoff, shutdown, stats, orphan policy, 5-minute circuit breaker | TESTED_LOCALLY (20 unit tests) |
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

- The worker spawns `NetPlusPipeGuard.exe`; the guard creates the public named
  pipe with an explicit SDDL (SYSTEM + the session user only) and proxies to the
  worker's internal pipe. Node/libuv cannot set a pipe DACL; the guard is the
  smallest working native adapter. Measured:
  `D:P(A;;0x1f019f;;;SY)(A;;0x1f019f;;;S-1-5-21-...-1001)` (no
  Everyone/Anonymous/Users).
- After the mutual HMAC hello, IPC protocol v3 uses authenticated ordered
  frames (4-byte length + 4-byte sequence + 32-byte HMAC-SHA256 + JSON) so a
  replayed, reordered or tampered message is rejected. Requests are
  UUID-correlated, allow-listed, rate-limited, cancellable and time-limited.
  s2w/w2s keys are HKDF-derived from the spawn secret + challenge and bound to
  both per-connection nonces, so direction reflection cannot verify. There is
  no v2 fallback. Full design: `SECURE_IPC_IMPLEMENTATION.md`.
- The supervisor sends `hello` with `{role, ipcVersion:3, pid,
  windowsSessionId, sessionId, userSid, challenge, nonce, proof,
  heartbeatIntervalMs}`.
- The worker verifies the supervisor hello proof over role/challenge/nonce/PID/
  session/sessionId/SID, refuses Session 0, a pipe/session mismatch or a SID
  mismatch, then replies `hello-ok` with its own nonce and a proof binding both
  nonces and both roles.
- The supervisor verifies the v3 worker proof and that the claimed PID equals
  the spawned PID, and the session/SID equal the spawn identity.
- Heartbeat every 2 s; 7 s timeout; heartbeat messages carry the same identity
  and are re-checked.
- Shutdown is a secure `shutdown` message; the worker acknowledges and exits. A
  dead supervisor closes the pipe, so the worker exits; the job kills any
  survivor.

**Residual risk:** a same-user process can read the worker environment before
the worker clears it, or open the public pipe (the ACL grants the user), and
the guard's internal pipe is a default-DACL random pipe. The HMAC/secure
channel prevents control without the secret, but PID binding to the real pipe
client requires a native `GetNamedPipeClientProcessId` adapter (not
implemented). Do not call the pipe a cross-user boundary; it is authentication,
not isolation.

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

## Security hardening from the independent review (2026-12-10)

The review measured the libuv pipe default DACL (Everyone/Anonymous read) and
found service-enablement gaps. The following were fixed before this commit:

- bounded pre-auth connections (8 s each, multiple allowed, failed handshake
  does not exit the worker);
- state directory moved under the installer-hardened tree and re-protected with
  a SYSTEM+Administrators DACL in SYSTEM mode; creation times validated;
- named-mutex singleton keyed by the state-dir hash;
- 5-minute circuit breaker instead of a permanent failure latch; attempts are
  cleared when the session disappears or its user SID changes;
- exception-safe stop/shutdown, immediate stop of a starting worker, PID
  termination after the job attempt, fallback abort if the job assignment fails;
- supervisor reads only the public config; host private key is never opened;
- session check occurs while the worker is suspended, before `ResumeThread`;
- monotonic clock for deadlines and asynchronous log stream;
- no application message before authentication; worker log lines rate-limited;
- `TOKEN_USER` SID is decoded as a pointer, not pointer+attributes as an
  integer.

The public pipe ACL is now explicit via the guard (SYSTEM + session user; no
Everyone/Anonymous). Still open: `GetNamedPipeClientProcessId`/server PID
binding, the guard's internal random pipe ACL (HMAC-protected, not ACL'd), and
the SYSTEM/cross-user run. Do not enable the service without them.

## Verification (2026-12-10)

- Unit: 20/20 (`tests/unit/session-supervisor.test.ts`), including a pre-auth
  message guard, starting-worker stop, circuit breaker and poisoned-record test.
- Worker diagnostics (current session 2): 8/8
  (`tests/windows/worker-diagnostics.test.ts`, gate
  `NETPLUS_WINDOWS_WORKER=1`): identity, 64 windows, 135 same-session processes,
  clipboard availability, capture probe, 0 handle delta, forged SID/pipe
  rejection. See `WORKER_IMPLEMENTATION.md`.
- Real Windows supervisor (current session 2, non-elevated): 5/5
  (`tests/windows/session-supervisor.test.ts`, gate
  `NETPLUS_WINDOWS_SUPERVISOR=1`):
  - real worker spawn with `tokenSource=current-token`, session 2, HMAC ready;
  - heartbeat sequence advanced;
  - `process.kill(worker)` → supervisor detected, restarted a new worker;
  - graceful stop → worker exited, no registry file;
  - forced supervisor kill → job killed the worker, restart cleaned the stale
    record and spawned a new worker;
  - wrong SID / unknown session refused before spawning.
- Evidence: `E-015-session-supervisor-2026-12-10.log` and `E-016-worker-diagnostics-2026-12-10.log`.

Not verified: `WTSQueryUserToken` with SYSTEM, **cross-session** spawn, pipe
DACL against another user, service install/upgrade, worker capture engine,
cross-session input/protection. Those need an elevated service run or an RDS
host and are recorded in `BLOCKERS.md`.

## Deployment limits

- One supervisor per host/state directory is enforced by a named mutex
  (`Global` for SYSTEM, `Local` otherwise, keyed by the state-dir hash); a second
  instance exits 3. The state dir is created under the installer-hardened
  `ProgramData/NetPlusHostAgent` tree and is re-protected with a
  SYSTEM+Administrators DACL in SYSTEM mode.
- The worker script and `dist` directory must be readable by the target user.
  The supervisor reads only the public config fields; it never opens the host
  private key.
- The worker now performs identity, desktop, window/process observation,
  clipboard-availability and a capture **probe**, but it does not stream frames
  or inject input yet. Attaching the engine behind the authenticated pipe is
  the next cycle.
- The public pipe ACL is SYSTEM + the session user only (guard-enforced). The
  guard's internal pipe is a random default-DACL pipe protected by the HMAC,
  and same-user processes remain inside the trust boundary. Do not describe
  the worker split as cross-user isolation.
