# FreeRDP adapter design (build-only)

## Scope

A server-side, process-isolated launcher for a **configured** RDP target. It is
not a browser transport: `sdl-freerdp.exe` opens its own window on the machine
that runs it. Browser delivery needs a gateway (see
`research/transports/RDP_FREERDP.md`).

## Inputs

```ts
freeRdpTargetSchema = {
  host, port = 3389, username, domain?,
  width = 1920, height = 1080,
  security = "nla" | "tls" | "rdp" | "negotiate",
  certificate = "tofu" | "deny" | "ignore",
  extraArgs?: string[]  // validated, max 32, may not override managed options
}
password  // separate argument, never persisted, never logged
binaryPath
```

Everything is server-side configuration. No value comes from a browser request
without explicit authorization and validation.

## Launch

1. Validate with Zod (host/user/domain reject control characters; `extraArgs`
   reject `-p:`, `-v:`, `-u:`, `-d:`, `-args-from:`, `-from-stdin`).
2. `existsSync(binaryPath)` — fail closed with `freerdp_binary_missing`.
3. `spawn(binaryPath, argv, { shell: false, windowsHide: true, stdio: "pipe" })`.
4. Write `password + "\n"` to stdin and close it. FreeRDP reads it when the
   server asks for credentials (`FreeRDP_CredentialsFromStdin`).
5. Drain stdout; keep only the last 16 KiB of stderr for diagnostics.
6. `stop()` → `taskkill /PID <pid> /T /F` on Windows, SIGTERM then SIGKILL
   elsewhere, with a timeout.

## Invariants (covered by `tests/transport/freerdp-adapter.test.ts`)

- password absent from `argv`, stderr and thrown messages;
- `-from-stdin` always present;
- extra args cannot smuggle credentials or a different target;
- missing binary fails closed with a typed error;
- the real binary reports `3.34.2-dev0`;
- a dead target produces a connection error and exits without leaking the
  password (opt-in: `NETPLUS_FREERDP_LAUNCH_TEST=1`, because FreeRDP waits out
  a ~20 s connect timeout).

## Threat model

| Risk | Mitigation |
| --- | --- |
| Credential exposure via process list / crash dump | stdin only; no `-p:`/`/p:` support |
| Credential in logs | adapter never logs; stderr ring is data, not interpolated with secrets |
| Shell injection | `shell: false`; argv array; strict value validation |
| Argument injection overriding target/creds | blocked patterns in `extraArgs` |
| Orphaned client process | job-tree kill via `taskkill /T /F`, timeout fallback |
| Silent success claim | no transport registration; status stays `build-only` |

Residual risks: the child runs as the API account (no sandbox), a compromised
FreeRDP binary is game over, and memory containing the password cannot be
reliably zeroed in Node.

## Why acceptance is blocked

No RDS host or licensed Windows VM is available here. The only observed
behaviour is a TCP connect failure against `127.0.0.1:3399`. Do not mark RDP
COMPLETE until a licensed host authenticates, renders, accepts input, handles a
resize/clipboard check, and is torn down without leaking processes.

## Next steps if RDP becomes a priority

1. Spike Apache Guacamole `guacd` behind the existing ticket authorization and
   audit trail; measure latency against the WebRTC POC numbers.
2. If a custom bridge is chosen: FreeRDP decode → H.264/VP8 encode → the WebRTC
   media path, plus virtual-channel mapping for clipboard/audio/printing.
3. Add per-session resource limits and recording policy before exposing it.
