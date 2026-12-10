# IPC security tests

Real Windows, current interactive session (2), non-elevated. Worker + native
pipe guard + supervisor. Evidence: `E-017-secure-ipc-2026-12-10.log`.

## Required scenarios

| # | Scenario | Where | Result |
|---|---|---|---|
| 1 | Allowed connection | `secure-ipc` steps 6–7: real hello/hello-ok over the guard, `identity` request | PASS |
| 2 | Unauthorized connection (wrong HMAC proof) | `secure-ipc` step 3 | PASS: socket closed, worker alive |
| 3 | Wrong session ID | `secure-ipc` step 4 (valid proof for a different session id) | PASS: closed, worker alive |
| 4 | Wrong user SID | `secure-ipc` step 5 (valid proof for a different SID) | PASS: closed, worker alive |
| 5 | Malformed message | `secure-ipc` step 1: valid length, `{{{` body | PASS: closed, worker alive |
| 6 | Oversized message | `secure-ipc` step 2: 2 MiB declared length | PASS: closed, worker alive |
| 7 | Timeout | Unit `session-supervisor`: 100 ms request → `request_timeout` + `cancel` frame; worker-side 10 s request timer | PASS (unit; the live worker answers too fast for a deterministic timeout) |
| 8 | Disconnect | `secure-ipc` step 12: replay closes the channel and the worker exits; supervisor `connection_closed` tests | PASS |
| 9 | Worker crash | `session-supervisor`: `process.kill(worker)` → controlled restart | PASS |
| 10 | Reconnect | `session-supervisor`: forced supervisor kill → job kills worker; restart cleans the record and spawns | PASS |
| 11 | Concurrent requests | `secure-ipc` step 9: two requests, responses correlated by UUID (also unit) | PASS |
| 12 | Unauthorized privileged request | `secure-ipc` step 8: `service.elevate` → `forbidden_op` | PASS |
| 13 | Capture/input without capability | `security-acceptance`: `frame`, `capture`, `security.probe`, `input`, `window` → `capability_denied`; `status.includeCapture` returns `capture: null` | PASS |

## Additional assertions

- **Pipe ACL**: the guard reports
  `D:P(D;;0x1f019f;;;NU)(D;;0x1f019f;;;AN)(A;;0x12019b;;;SY)(A;;0x12019b;;;S-1-5-21-...-1001)`.
  The security-acceptance test asserts the exact `D:P` prefix, the SYSTEM and
  session-user **ReadWrite** masks, both NU and AN denies, and that no other
  allow ACE exists (a FullControl regression fails). The SDDL is the guard's
  live readback of the pipe it created; an external second open is impossible
  while the single instance is connected (`ERROR_PIPE_BUSY`). PASS for the
  applied DACL; independent cross-process read remains open (S-03).
- **Replay**: `secure-ipc` step 12 resends the last sealed frame; the worker
  rejects the sequence, closes the channel and exits. PASS.
- **Concurrent/handshake**: unit secure-channel tests cover replay,
  out-of-order, tampered MAC, wrong key and oversized framing.
- **Rate limits**: worker request rate 50/s (`rate_limited`); supervisor log
  rate 20/s. The live tests stay below the limit; the limit is code-reviewed,
  not stress-tested.
- **Pre-auth**: several unauthenticated connections, 8 s deadline each; a
  failed handshake does not exit the worker (rows 2–6).

## Commands and counts (2026-12-10)

```
pnpm vitest run tests/unit/worker-protocol.test.ts tests/unit/session-supervisor.test.ts
  31 passed

NETPLUS_WINDOWS_SUPERVISOR=1 NETPLUS_WINDOWS_WORKER=1 NETPLUS_WINDOWS_IPC=1 \
  pnpm exec vitest run --config vitest.windows.config.ts \
  tests/windows/session-supervisor.test.ts \
  tests/windows/worker-diagnostics.test.ts \
  tests/windows/secure-ipc.test.ts
  14 passed (5 supervisor + 8 worker diagnostics + 1 secure-IPC flow)
```

The secure-IPC flow contains the twelve numbered steps above in one `it` so a
single worker can survive the hostile inputs and then serve a valid channel;
the failure of any step fails the test.

## Not tested / limits

- **A second local user is denied access**: not empirically tested; there is no
  second account or RDS host. The guard's explicit SDDL is the evidence, not a
  live cross-user attempt.
- **SYSTEM service path**: `WTSQueryUserToken`, service install/start/stop and
  the supervisor's `Global` mutex are unverified (no elevation).
- **Guard internal pipe**: it is a random named pipe with the default libuv
  DACL; the guard is the only intended client, but a same-user process that
  learns the name could connect. The HMAC/secure channel is the protection; it
  is not an ACL.
- **Same-user boundary**: a same-user process can read the worker environment
  before the secret is cleared, open the public pipe (the ACL grants the user)
  and impersonate after learning the secret. The channel is not a cross-user
  security boundary.
- **Timeout**: the live worker responds quickly; the supervisor timeout and
  cancel are proven in unit tests with a fake connection, and the worker's
  timer is code-reviewed.
- **Worker input/frame**: cycle 03.5 adds capability-gated `frame`/`input`/`window` ops (supervisor flags default off); browser/control-plane streaming and browser input routing are not attached.
