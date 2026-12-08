# Worker IPC security foundation

**Status:** pure protocol/handshake/framing foundation implemented and tested
(2026-12-09). The Windows Session-0 service, WTS token adapter, named pipe and
per-user worker are **not** wired. This is not HOST-009 acceptance.

## Implemented

`apps/host-agent/src/worker-protocol.ts`:

- `WorkerContext` with strict validation: UUID host/session, HTTP(S) control
  origin, public control key only, Windows SID, random pipe name, 256-bit
  per-spawn secret, challenge, allowed portal users and isolation roots.
- `encodeWorkerContext` / `decodeWorkerContext`: rejects tampering, missing
  fields, wrong lengths and private-key-shaped values.
- `workerHandshakeProof` / `verifyWorkerHandshake`: HMAC-SHA256 bound to role,
  PID, Windows session id, remote session id and user SID; constant-time compare.
- `encodeWorkerFrame` / `decodeWorkerFrames`: 4-byte length-prefixed JSON,
  1 MiB cap, split/coalesced stream handling, malformed-length rejection.

Tests: `tests/unit/worker-protocol.test.ts` — 5 passed (context tampering,
handshake binding, wrong PID/session/SID/role, split/coalesced/oversized frames).

## Not implemented (explicit)

- `WTSEnumerateSessionsW` / `WTSQueryUserToken` and
  `CreateProcessAsUserW` native adapter.
- Named pipe/AF_UNIX endpoint with a restrictive DACL and peer-PID binding.
- `service.ts` (Session 0 supervisor) and `worker.ts` (user-session worker).
- Service lifecycle, crash backoff, logoff/reboot cleanup, worker routing.
- Import guard, clean-VM/multi-user acceptance, AppContainer-in-worker test.

## Security notes

The context contains a per-spawn secret; it must be cleared after the handshake
and must not be inherited by launched applications. The supervisor must verify
the ticket/JTI and the `sub`→SID mapping; the worker repeats the checks. The
host private key never enters `WorkerContext`. A LocalSystem supervisor
compromise remains host compromise.

## Next executable

1. Native WTS/IPC adapter with a measured pipe DACL/peer PID.
2. `service.ts`/`worker.ts` with an import guard and backoff state machine.
3. Clean-VM two-user acceptance, logoff/reboot and cross-user denial.
