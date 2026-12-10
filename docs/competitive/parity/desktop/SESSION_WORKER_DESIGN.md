# Session worker design

**Status: DESIGN + pure IPC exposed in `apps/host-agent/src/worker-protocol.ts`;
runtime worker/service is not wired. HOST-009 remains BLOCKED.**
See `docs/SESSION_WORKER_ARCHITECTURE.md` for the detailed contract.

## Responsibilities in the user session

- Launch approved executables with the session user's token (never Session 0).
- Own the Job Object and process tree for the launched apps.
- Capture the real desktop/window from inside the session (WGC/DXGI).
- Deliver input to the same session; enforce foreground ownership.
- Clipboard policy, file transfer, health/reconnect, cleanup on exit.

## Process and token rules

- `CreateProcessAsUserW` with a token obtained from the real session
  (`WTSQueryUserToken`) or duplicated from the worker token; never
  `LogonUser` with a stored password.
- Do not store user passwords; no credential in logs, argv or world-readable
  files.
- A worker runs with the user's token, so it cannot read the host private key.
- The worker validates its own PID, SessionId and SID against the spawn context.
- One worker per session; a second instance is rejected by a per-session mutex.
- On logout/termination the worker stops the job, closes the pipe and exits.

## Same-session boundary (honest)

The worker is **not** a security boundary against the same user: a same-user
process can open the worker, read its environment (before it is cleared), or
interact with its windows. The worker split provides:

- correct capture location (the user's session),
- least privilege (no LocalSystem, no host key in the session),
- crash isolation between sessions,
- a single audited launch path.

It does **not** provide multi-user isolation, filesystem isolation or
desktop-object isolation. Do not claim otherwise.

## Reconnect

The worker keeps running when the browser disconnects; the supervisor keeps the
control-plane link and routes a new browser attach to the same worker. Windows
and applications stay alive. If the worker dies, the supervisor restarts it and
the agent reports the session as reconnecting; applications that died with the
worker are not resurrected.
