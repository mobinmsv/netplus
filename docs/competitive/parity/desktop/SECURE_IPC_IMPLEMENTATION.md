# Secure supervisor ↔ worker IPC

**Status: implemented and tested on real Windows in the current user session.
The public pipe is created by a native guard with an explicit SYSTEM + session
user ACL. A SYSTEM-service and cross-user run are still unverified.**

## Channel

```
supervisor (SYSTEM)  ──named pipe──►  NetPlusPipeGuard.exe (user)  ──internal pipe──►  worker (user)
        │                                    (byte proxy)                                  │
        └──────────── HMAC hello + authenticated ordered frames end-to-end ────────────────┘
```

- Public endpoint: `\\.\pipe\netplus-worker-<session>-<32 hex>`.
- The **worker** spawns `NetPlusPipeGuard.exe` with the public name, a random
  internal name, its SID and its PID. The guard creates the public pipe with
  `PipeSecurity` and proxies bytes to the worker's internal pipe. The guard is a
  dumb relay; all authentication is end-to-end.
- Node/libuv cannot set a named-pipe DACL, and AF_UNIX `bind` returned
  `EACCES` on this Windows 11 host even in a user-writable directory. The guard
  is the smallest transport that gives a real ACL without a service rewrite.

### Measured public pipe ACL

The guard reports its SDDL for tests:

```
D:P(D;;...;;;NU)(D;;...;;;AN)(A;;...;;;SY)(A;;...;;;S-1-5-21-...-1001)
```

SYSTEM and the session user have **ReadWrite**; Network and Anonymous have
deny ACEs. `NamedPipeServerStream` does not expose `PIPE_REJECT_REMOTE_CLIENTS`,
so the Network deny is the remote control. There is no Everyone/Users allow
ACE. The same-user local grant remains for the standalone/test mode; the
supervisor can be SYSTEM. The supervisor (SYSTEM) and the same user
can open the pipe; another local user cannot (not empirically tested with a
second account, but no ACE grants it).

## Handshake and secure channel

1. The worker listens on the internal pipe; the guard creates the public pipe.
2. The supervisor connects and sends a **plain** `hello`:
   `{role:"supervisor", ipcVersion:3, pid, windowsSessionId, sessionId,
   userSid, challenge, nonce, proof}`. The proof is HMAC-SHA256 over
   `netplus-worker-v3`, `supervisor`, `hello`, challenge, the supervisor nonce,
   PID, Windows session, remote session and SID. The supervisor never reuses a
   nonce; it is kept per connection.
3. The worker verifies the version (3 only, no v2 acceptance), the 64-hex
   nonce, the hello proof, the SID/session and the pipe/session match. It
   generates its own nonce and replies with a plain `hello-ok`
   `{ipcVersion:3, nonce, proof, ...}`, where the proof binds both nonces,
   `worker`/`supervisor` roles, PID, Windows session, remote session and SID.
4. The supervisor verifies the worker proof and derives the keys before
   accepting any secure frame. Both sides use
   `HKDF-SHA256(ikm=workerSecret, salt=challenge, info="netplus-ipc/v3|<challenge>|<supervisorNonce>|<workerNonce>|netplus-ipc/v3/{s2w,w2s}")`
   and switch to **secure frames**:

```
4-byte body length | 4-byte sequence | 32-byte HMAC-SHA256 | JSON body
```

- Sequence numbers are per direction, start at 1, and must strictly increase.
  A replayed, out-of-order or tampered frame is rejected; the connection is
  closed (the supervisor restarts the worker; the worker exits when its active
  connection closes).
- Direction is bound into the MAC (`S` for supervisor→worker, `W` for
  worker→supervisor) and the keys are distinct per direction, so a frame cannot
  be reflected.
- Body size is capped at 1 MiB (both plain and secure frames).
- The plain frame format is used only for hello/hello-ok; the handshake itself
  is authenticated by the mutual HMAC proofs.
- `ipcVersion` is 3. A version mismatch, missing/wrong nonce or a v2 hello
  fails authentication. There is no fallback to the v2 key/frame scheme.

## Requests

The supervisor can send correlated requests to a running worker:

```json
{ "type": "request", "id": "<uuid>", "op": "identity|windows|status|capture|frame|input|window|security.probe", "args": {} }
{ "type": "response", "id": "<uuid>", "ok": true, "result": ... }
{ "type": "response", "id": "<uuid>", "ok": false, "error": { "code": "..." } }
{ "type": "cancel", "id": "<uuid>" }
{ "type": "cancel-ack", "id": "<uuid>" }
```

- IDs are UUIDs; responses are matched by ID (out-of-order safe).
- The worker processes requests concurrently and echoes the ID.
- Ops are allow-listed: `identity`, `windows`, `status`, `capture`, `frame`,
  `input`, `window`, `security.probe`. There is **no** service/privileged
  operation on this channel; anything else returns `forbidden_op`.
- `frame` runs a real worker WGC capture and returns a bounded base64 JPEG;
  `input`/`window` inject real keyboard/mouse/window operations in the worker's
  session. These three are **capability-gated** in the worker context:
  `capabilities.capture`/`capabilities.input` must be true or the worker returns
  `capability_denied`. `capture`, `security.probe` and the capture portion of
  `status` require `capabilities.capture` too; the startup status probe uses the
  same flag (a worker with capture off never reads the desktop). The supervisor
  entry enables them only with `--allow-capture`/`--allow-input` (default off);
  the control plane must also authorize the user. Window handles are
  session-checked (`foreign_session`). Capture is full-desktop, not app-only.
- `security.probe` is a diagnostic acceptance op: booleans/counts/error codes
  only (token integrity/groups/privileges, process/file/registry readability,
  clipboard availability). It is capability-gated with capture and registered
  in the supervisor's request correlation, so it can be cancelled/timed out.
- Request rate is capped at 50/s per connection (`rate_limited`).
- The worker times out a request after 10 s (`timeout`); the supervisor's
  `requestWorker` timeout defaults to 5 s and sends `cancel` on expiry.
- A duplicate in-flight ID returns `duplicate_id`; a cancel before a request
  arrives returns `cancelled`.
- Inputs are bounded: `windows.limit` is clamped to 1..64, only boolean
  `includeCapture` is honored; the result is capped by the 1 MiB frame limit.
- Worker log messages are rate-limited (20/s) by the supervisor; the supervisor
  logs only an allow-listed subset of fields.

## Other bounds

| Control | Value |
|---|---|
| Pre-auth connection deadline | 8 s; several connections may wait, a failed handshake drops only that socket |
| Handshake timeout | 15 s (supervisor) |
| Heartbeat / timeout | 2 s / 7 s |
| Shutdown grace | 5 s (running worker); a starting worker is terminated immediately |
| Request timeout | 5 s supervisor / 10 s worker |
| Max frame body | 1 MiB |
| Failure policy | 1/2/4/8/16/30 s backoff; 5 consecutive → 5-minute circuit breaker |

## What this proves / does not prove

- **Proved** on this host: public pipe SDDL has only SYSTEM + the session user;
  a malformed, oversized, wrong-proof, wrong-session or wrong-SID connection is
  rejected without killing the worker; a valid handshake, correlated and
  concurrent requests, a privileged-op rejection, cancel ack and replay
  rejection all work end-to-end over the real guard.
- **Handshake replay residual:** the hello proof uses the per-spawn challenge
  and the secure frames are sequence-protected, but the handshake itself is not
  bound to a per-connection server nonce yet. A same-user process that can read
  the pipe and races the supervisor could replay a captured hello within the
  same worker lifetime. Next step: a server-challenge nonce per connection.
- **Not proved:** a second local user is denied (no second account/RDS host);
  `WTSQueryUserToken`/SYSTEM service path; the guard's internal pipe ACL (it is
  a random pipe with the default libuv DACL; only the HMAC protects it);
  `GetNamedPipeClientProcessId`/server PID binding (same-user residual).
- **Not a boundary:** the worker runs as the session user. A same-user process
  can read the worker environment before it clears the secret, open the public
  pipe (ACL grants the user) and connect to the internal pipe if it learns the
  name. The HMAC/secure channel prevents control without the secret, but a
  same-user attacker with the secret can impersonate the supervisor or the
  worker. This split is least privilege and correct capture location, not
  cross-user isolation.

## Open security hardening (independent review, 2026-12-10)

The review's remaining items (none of these are cross-user authentication
bypasses, but they block a SYSTEM-service release):

- **H-2 inbound flood (mitigated):** the supervisor caps buffered bytes
  (4x the max frame), inbound messages (500/s) and status logging (2/s), and
  parses at most 64 frames per drain before yielding. A compromised worker can
  still consume CPU inside that budget until the socket closes; no soak test
  has been run (service residual).
- **M-1 internal pipe:** the worker's internal named pipe is a random
  default-DACL pipe and pre-auth connections are not capped. The public pipe is
  ACL'd; the internal one relies on the HMAC.
- **M-3 direction binding:** the MAC covers length/seq/body but not the sender
  role; a frame sealed by one side can be reflected into the other parser.
- **M-4 pipe first instance:** `NamedPipeServerStream` does not expose
  `FILE_FLAG_FIRST_PIPE_INSTANCE`; a same-user squatter can race the public pipe
  name (HMAC still protects control).
- **L-1 handshake nonce:** the hello proof uses the per-spawn challenge, not a
  per-connection server nonce; a same-user replay within one worker lifetime is
  documented as residual.

Service enablement remains **FAIL** until these and the SYSTEM/cross-user runs
are addressed. The public pipe now denies Network/Anonymous, grants ReadWrite
instead of FullControl, and sensitive ops are capability-gated (default off).

## Deploying

The guard is built by `node scripts/build-pipe-guard.mjs` (in-box csc) and
placed in `apps/host-agent/dist/native/NetPlusPipeGuard.exe`. The deployed
host-agent `dist/native` must include it; the worker resolves it relative to
`worker.js` (no environment override exists). The worker exits 67 if the
guard is missing or dies before authentication.
