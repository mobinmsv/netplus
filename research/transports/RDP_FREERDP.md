# FreeRDP on Windows — dependency, adapter, and browser-delivery reality

Status: **BUILD_ONLY / runtime acceptance BLOCKED**
Date: 2026-12-02 · Host: Windows 11 21H2, x64

## 1. Getting a maintained Windows build (honest trail)

What the official release channel actually contains (checked 2026-12-02):

- `https://github.com/FreeRDP/FreeRDP/releases` — newest tag `3.34.1`. Assets are
  **source only** (`freerdp-3.34.1.zip/.tar.gz` + signatures). No Windows MSI/ZIP.
- `https://pub.freerdp.com/releases/` — source archives only.
- `winget` has no FreeRDP package; the Chocolatey `freerdp` package is deprecated
  at 3.3.0.
- FreeRDP's own discussion (#11096) says there are no downloadable release
  builds for Windows; only CI nightlies.

So the maintained Windows binaries are the project's **own CI artifacts**:

```
https://ci.freerdp.com/job/freerdp-nightly-windows/arch=win64,label=vs2017/2140/
  install/bin/sdl-freerdp.exe      15.59 MiB
  install/bin/winpr-makecert.exe    4.34 MiB
  install/bin/freerdp-proxy.exe     9.28 MiB
```

Build #2140, SUCCESS, archived 2026-12-02 02:47 local time. Copied to
`tools/freerdp/`; hashes and provenance are in `tools/freerdp/VERSION.txt`.

### `wfreerdp /version` — the literal ask cannot be met on a current build

FreeRDP 3.x **does not ship `wfreerdp.exe`**; the Windows client is
`sdl-freerdp.exe`. The verifiable equivalent, captured in
`tools/freerdp/evidence/version.txt`:

```
$ tools/freerdp/sdl-freerdp.exe -version
This is FreeRDP version 3.34.2-dev0 (n/a)
```

The full option surface used by the adapter is captured in
`tools/freerdp/evidence/help.txt` (473 lines, `-?` output), including
`/from-stdin[: force]`, `/v:`, `/u:`, `/d:`, `/w:`, `/h:`, `/sec:`,
`/cert:`, `/timeout:` and `/log-level:`.

`/version` (slash form) is FreeRDP 1.0 syntax and is rejected by 3.x:
`"FreeRDP 1.0 style syntax was dropped with version 3!"`. We did not fall back
to an unmaintained 2.x binary to satisfy the flag; that would be a fake.
`Get-AuthenticodeSignature` reports **NotSigned** for the nightly, as expected.

## 2. Credentials and process isolation

Verified from FreeRDP 3.34.1 source (`client/common/client.c`):
`freerdp_passphrase_read(..., FreeRDP_CredentialsFromStdin)` reads **the
password** from stdin; username and domain stay command-line values. So the
adapter passes:

```
-v:<host>:<port> -u:<user> [-d:<domain>] -w:<w> -h:<h> -sec:nla -cert:tofu
-from-stdin -log-level:ERROR
```

and writes `<password>\n` to the child's stdin immediately after spawn, then
closes stdin. Consequences, enforced by code and tests:

- the password never appears in `argv` (visible in Task Manager / ETW / crash dumps);
- it never appears in logs, error strings or the returned stderr tail;
- `extraArgs` are validated and may not override `-p:`, `-v:`, `-u:`, `-d:`,
  `-args-from:` or `-from-stdin`;
- host/user/domain reject control characters, so no option injection through
  values;
- `spawn` uses `shell: false`, `windowsHide: true`, piped stdio; stderr is kept
  in a 16 KiB ring for diagnostics only;
- `stop()` uses `taskkill /PID <pid> /T /F` on Windows (whole tree) with a
  timeout, so a stuck client cannot leak.

This is process isolation in the "separate OS process, no shell, no ambient
credentials" sense. It is **not** a sandbox: the child runs as the API account
and can open windows, network sockets and files that account can.

Implementation: `apps/api/src/transport/rdp/freerdp-adapter.ts`.
Design and threat model: `apps/api/src/transport/rdp/DESIGN.md`.
Provenance: `tools/freerdp/VERSION.txt`, `node tools/freerdp/verify.mjs`.

Evidence (real binary, no RDS host):

```
npx vitest run tests/transport        # 10 passed, 1 skipped by default
$env:NETPLUS_FREERDP_LAUNCH_TEST="1"; npx vitest run tests/transport   # 11 passed
  FreeRDP target validation            5 tests
  FreeRDP version probe (real binary)  1 test   -> 3.34.2-dev0
  dead-target launch (opt-in)          1 test   -> connect error, no password leak
```

The launch test is opt-in because FreeRDP waits out a ~20 s connect timeout,
matching the repo's convention for real-Windows suites.

Manual smoke:

```
printf 'fake-passphrase-not-real\n' | sdl-freerdp.exe \
  -v:127.0.0.1:3399 -u:probe -d:NP -from-stdin -log-level:WARN
[WARN] freerdp_tcp_connect_timeout: connect to 127.0.0.1:3399 failed ... [10061]
[ERROR] get_next_addrinfo: ERRCONNECT_CONNECT_FAILED [0x00020006]
```

The client parses the target, accepts the stdin path, and fails only at TCP
because no RDP listener exists. **Runtime acceptance is BLOCKED**: this
workstation has no RDS host, no Windows VM with Remote Desktop enabled behind a
licensed setup, and no multi-user licensing. Do not flip this to COMPLETE until
a real host authenticates, renders, accepts input, and is torn down cleanly.

## 3. Browser delivery: what actually works

A browser cannot speak RDP. RDP is a stateful binary protocol with graphics
orders, bitmap caches, channel multiplexing (clipboard, audio, drive, RAIL) and
its own security negotiation. Something server-side must terminate RDP and
re-encode pixels for the browser. The realistic options:

| Option | How it works | Browser transport | Strengths | Costs / risks |
| --- | --- | --- | --- | --- |
| **Apache Guacamole** (`guacd` + JS client) | `guacd` links FreeRDP, decodes RDP server-side, speaks the Guacamole protocol to a Java/Node gateway, JS client renders to canvas | WebSocket + Guacamole protocol | Battle-tested, clipboard/drive/audio/printing channels, per-connection auth hooks, Apache-2.0 | Extra daemon + protocol; latency and CPU higher than native; must integrate ticket auth and audit; still needs RDS licensing |
| **FreeRDP + custom encoder → WebRTC** | FreeRDP decodes into a surface; our bridge encodes H.264/VP8 and publishes over WebRTC | WebRTC media track | Lowest latency path we measured (46–61 ms at 640×360), no Guacamole dependency | We must build capture/encode/bridge, input mapping, congestion control, TURN, and security; `freerdp-proxy` helps intercept but is not a browser transport |
| **FreeRDP + VNC-style tile encoding** | Decode RDP, diff tiles, send over WS (similar to today's frame stream) | WebSocket frames | Fits the existing gateway and auth model; least new surface | Bandwidth/latency worse than WebRTC at video-like content; we already have this shape for GDI capture |
| **NoVNC + xrdp / Linux** | xrdp terminates RDP, VNC to noVNC | WebSocket VNC | Mature | Windows apps would need a Linux/RDS virtualization layer; not a Windows-native answer |
| **FreeRDP native client (sidecar)** | `sdl-freerdp.exe` on the user's machine | none (native window) | Zero browser work; full RDP fidelity | Not browser delivery; bypasses the portal's authorization; only a fallback for trusted desktops |

`freerdp-proxy.exe` (downloaded, 3.34.2-dev0) is worth a spike later: it can sit
between client and server and load modules, which is useful for brokering,
recording or interception. It still does not deliver pixels to a browser by
itself.

### Why the honest answer is "Guacamole/FreeRDP integration, not a weekend adapter"

1. **Protocol gravity**: RDP's drawing model is not a video stream; you need a
   full client (FreeRDP) to decode it, then a second encoder for the browser.
2. **Channels**: clipboard, audio, printing, drive redirection and dynamic
   resize are RDP virtual channels. A custom bridge must re-implement each one
   as an authorized, audited browser feature. Guacamole already does.
3. **Authorization**: today every launch is authorized server-side and bound to
   a signed ticket. A gateway must consume that ticket, not introduce a second
   credential path.
4. **Licensing**: none of this changes Windows licensing. Concurrent sessions
   still require RDS CALs or VM-per-user isolation.

## 4. Decision

- Keep `sdl-freerdp.exe` pinned by hash in `tools/freerdp` as build-only tooling.
- Keep the adapter limited to launching a configured target with stdin
  credentials; do not expose it as a browser transport and do not wire it into
  the portal.
- If RDP delivery becomes a priority, spike **Guacamole `guacd` + ticket auth +
  audit** first, and measure it against the WebRTC POC's latency baseline.
- Runtime acceptance stays **BLOCKED** until a licensed RDS/VM host exists.
