# Per-user session worker architecture (HOST-009 / P-041)

**Status: supervisor/worker lifecycle implemented and tested in-session
(2026-12-10, E-015); the capture/input engine is not attached yet and the
SYSTEM/Session-0 service run is unverified. HOST-009 remains `BLOCKED` for the
full capture path.**

This design avoids a control-plane redesign by keeping exactly one host WebSocket
in Session 0 and moving capture/input into one worker per interactive Windows
session.

## Roles

### Session 0 — supervisor (`dist/service.js`, WinSW LocalSystem)

- Owns enrollment/config, the DPAPI private key, the single signed control-plane
  WebSocket, key pinning, reconnect/backoff, status outbox, local inventory and
  ping/pong.
- Verifies every launch ticket before routing: signature, typ/sid/host/app/jti,
  expiry, single-use JTI, approved executable, and a host-local
  portal-user → Windows-SID mapping (`service.json`, fail-closed).
- Enumerates active sessions with `WTSEnumerateSessionsW` (SessionId > 0,
  WTSActive, non-empty user), obtains the user token with `WTSQueryUserToken`,
  validates `TokenSessionId` and `TokenUser` (TokenType/AppContainer checks are pending), and
  spawns `dist/worker.js` with `CreateProcessAsUserW` on `winsta0\default`.
- Never imports capture/input/AppContainer launch code. An import-guard test must
  enforce this; a Session-0 service must not capture the desktop.
- Restarts a crashed worker with 1/2/4/…/30 s backoff (cap 5 consecutive
  failures), heartbeats over the pipe, and stops/terminates workers on logoff,
  service stop or reboot.
- Routes control-plane messages by remote session id to the owning worker and
  forwards worker frames/status only for owned sessions.

### User session — worker (`dist/worker.js`)

- Runs with the session user's token, never the host private key, never the
  control-plane WebSocket.
- Verifies its own process/session/SID, connects to
  the supervisor's random named pipe and completes a mutual HMAC-SHA256 handshake
  using a 256-bit per-spawn secret passed only in the environment.
- Re-verifies the launch ticket and the `sub`→SID allow-list, then runs the
  existing HostAgent session engine (launch, capture, input, clipboard, file
  transfer, isolation) behind the pipe link.
- Exits when the pipe closes, on shutdown, or on a fatal error; it stops its
  session tree.

## IPC

- Pipe name: `\\.\pipe\netplus-worker-<windowsSessionId>-<128-bit random>`.
- Per-spawn secret and context travel in `NETPLUS_WORKER_CONTEXT` (never argv):
  hostId, server, control key PEM, session id, user SID, allowed portal user ids,
  pipe name, secret, challenge, isolation roots. The host private key is not
  included.
- Mutual handshake binds the connection to the spawned PID, session and SID; one
  accepted connection per pipe; no message before authentication.
- Node cannot set an explicit pipe SDDL or `FILE_FLAG_FIRST_PIPE_INSTANCE`.
  **Implemented:** `NetPlusPipeGuard.exe` creates the public pipe with an
  explicit SYSTEM + session-user SDDL and proxies to the worker's internal
  pipe (AF_UNIX was attempted but returned EACCES on this Node/Windows host; the unused branch was removed).
  See `docs/competitive/parity/desktop/SECURE_IPC_IMPLEMENTATION.md`. Do not
  accept a permissive DACL; the guard's internal pipe remains HMAC-protected,
  not ACL-scoped.
- The HMAC PID is self-asserted by Node; bind the connection to the real client
  PID with `GetNamedPipeClientProcessId` (native adapter) or an AF_UNIX peer
  credential check. Otherwise a same-user process can claim the spawned PID.
- `NETPLUS_WORKER_CONTEXT` contains the per-spawn secret. The worker must clear
  it after the handshake and launch applications with a sanitized environment;
  otherwise the app inherits the secret. Test that a launched child cannot read
  it.

## Authorization and replay

- The supervisor is authoritative for JTI consume and routing; the worker repeats
  signature/claim checks as defense in depth.
- A rogue same-user worker can only affect its own session; it cannot make the
  service launch an arbitrary executable because only the control plane supplies
  a signed launch ticket.
- A compromised LocalSystem supervisor is host compromise by definition. The
  split provides least privilege and correct capture location, not protection
  from a compromised service.

## Required tests

- Pure: IPC framing, worker-context encode/decode/HMAC, supervisor state machine
  (spawn, handshake timeout, backoff, logoff, stop, duplicate session, launch
  before ready, ownership), ticket claim/JTI validation, environment merge,
  service-import guard.
- Integration with a fake control-plane link/WTS: launch verified once, replay and
  wrong host/app/session rejected, unmapped user denied, status/frame ownership
  enforced, worker exit ends mapped sessions.
- Opt-in Windows (current user): worker in the current session, HMAC valid/invalid,
  pipe DACL probe, signed launch, frame/input, kill/restart.
- Multi-user VM only: `WTSQueryUserToken`/`CreateProcessAsUser` into a different
  session, two concurrent workers, cross-user pipe denial, logoff/reconnect,
  reboot/service recovery, clean x64 install/uninstall, AppContainer-in-worker.

## Why it is not implemented yet

The foundation is a multi-file transport refactor plus a Windows service entry,
worker entry, WTS adapter, IPC protocol and a multi-user acceptance run. The VM
cannot currently boot (host free RAM ~1.5–1.8 GB vs 2 GB startup) and the shipped
MSI is the old 32-bit/stale payload. Merging a half-wired service would be worse
than leaving HOST-009 BLOCKED. The next executable action is the x64 MSI build
(now available in `.data/installer-build`) plus a free-RAM VM two-user run.

## Security failure modes

| Failure | Mitigation | Residual |
|---|---|---|
| Token theft | handle only for env+spawn, closed in finally, never logged; session/SID/type checks; no LocalSystem fallback | LocalSystem compromise is host compromise |
| Pipe squatting | random name, per-spawn secret, mutual HMAC, PID/session/SID binding, one connection | same-user only; cross-user must be DACL-tested |
| Worker impersonation | HMAC + spawned PID/session/SID; ticket verified by supervisor and worker | same-user can affect its own session |
| Crash loop | WinSW restart + worker backoff + control-plane backoff | corrupt config can loop until fixed |
| Orphaned worker | pipe close exits worker; supervisor one-worker-per-session map; stop timeout then job/process terminate | native hang may survive until logoff/reboot |
| Cross-session input | only owning worker sends input; supervisor rejects unknown sessions; Windows session isolation | multi-user VM is the only proof |
| Config ACL | ProgramData config/private key/logs SYSTEM+Administrators only; worker has no key | local admin can tamper |
| Session-0 capture | separate bundles/import guard/session guard/spawn filter | a misconfigured deployment could still run index.js as a service |
