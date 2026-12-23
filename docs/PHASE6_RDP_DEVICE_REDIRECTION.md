# Phase 6 — RDP gateway and device redirection: server scaffold + lab plan

**Status:** SERVER-SIDE SCAFFOLD IMPLEMENTED AND TESTED — **END-TO-END BLOCKED**

**Date:** 2026-12-04

**Worktree:** `phase6-rdp`

**Audience:** engineering, security, operations, and legal/licensing review

**Related:** `AGENTS.md`, `docs/PHASE5_RDP_AND_DEVICE_REDIRECTION.md`,
`docs/KNOWN_LIMITATIONS.md`, `docs/LICENSING_REQUIREMENTS.md`,
`docs/THREAT_MODEL.md`, `docs/FILE_TRANSFER.md`,
`apps/api/src/transport/rdp-gateway/`, `tests/transport/rdp-gateway-*.test.ts`.

> **Non-claim.** This increment implements a real server-side Guacamole
> protocol scaffold: one-time tickets, a bounded instruction codec, the guacd
> `select`/`args`/`connect`/`ready` handshake, policy-to-parameter mapping, and
> a fail-closed WebSocket tunnel bridge. It does **not** deliver a browser RDP
> session. There is no vendored browser client, no Fastify route, no admin RDP
> target model, no real guacd/RDS acceptance, no rendered frame from a Windows
> host, no printed PDF, no audio, no microphone, no virtual drive and no true
> RDP multi-monitor. The admin capability endpoint and feature matrix stay
> false/blocked. Do not turn this scaffold into a UI label, a `COMPLETE` row or
> a customer claim.

---

## 1. What this increment actually adds

### 1.1 Code

```
apps/api/src/transport/rdp-gateway/
  errors.ts             typed fail-closed errors; no upstream message/secrets
  guac-instruction.ts   UTF-8 byte-length codec, incremental parser, limits, log redaction
  guacd-params.ts       target/credential/policy -> Guacamole RDP parameters
  gateway-ticket.ts     HMAC-SHA-256 one-time tickets + in-process JTI store
  guacd-client.ts       real TCP handshake with guacd RDP; live argument probe
  session-bridge.ts     Guacamole WebSocket tunnel UUID/ping/relay/limits
  gateway.ts            authorization order, session accounting, open tunnel
  config.ts             resolved gateway config and strict validation
  capabilities.ts       explicit truth table (scaffold true, product false)
  index.ts              barrel
```

Configuration was added to `apps/api/src/config.ts`. The transport registry now
lists `rdp-gateway` as `build-only`, `available: false`. No `package.json` or
lockfile change was made.

### 1.2 Tests (targeted, no database)

```
tests/transport/rdp-gateway-protocol.test.ts    codec/parser/limits/redaction
tests/transport/rdp-gateway-params.test.ts      policy/channel/parameter mapping
tests/transport/rdp-gateway-ticket.test.ts      mint/verify/binding/expiry/replay
tests/transport/rdp-gateway-guacd.test.ts       real TCP fake guacd handshake
tests/transport/rdp-gateway-tunnel.test.ts      UUID/ping/limits/close/audit
tests/transport/rdp-gateway-gateway.test.ts     authorization order/session limits
tests/transport/rdp-gateway-guacd-live.test.ts  opt-in live guacd probe (skipped)
tests/unit/rdp-gateway-config.test.ts           defaults and fail-closed config
tests/helpers/fake-guacd.ts                     isolated protocol fake, test-only
```

The fake guacd is a loopback TCP server that implements only the 1.6.0 RDP
handshake. It is not production code and is not acceptance evidence. The live
probe is real when `NETPLUS_GUACD_LIVE=1` and a guacd sidecar exists; it stops
after `args` and does not attempt RDP authentication.

### 1.3 What is deliberately absent

- `apps/api/src/routes/rdp.ts` and any `/ws/rdp/:sessionId` route.
- Database migration/table for RDP targets, `applications.execution_mode`, or
  admin screens.
- Vendored `guacamole-common-js` and `apps/web/src/session/RdpSession.tsx`.
- Any image, tile, audio, print or file payload decoding in Node.
- Any fallback that labels the existing JPEG frame stream as RDP.

This is intentional: a route with no target model or browser client would be a
placeholder that looks complete. The scaffold is the part that can be built and
proved without inventing a lab.

---

## 2. Why the scaffold is real, not a mock

The implementation was checked against upstream source, not memory:

| Fact | Upstream evidence (checked 2026-12-04) |
|---|---|
| guacd accepts `select` with one protocol argument | `src/guacd/connection.c` (`parser->argc != 1`) |
| guacd sends `args`, then waits for handshake instructions ending in `connect` | `src/libguac/user-handshake.c` |
| `connect` has one leading protocol-version argument plus the advertised parameter values | `src/libguac/user-handshake.c` (`argc == num_args + 1`, `argv + 1`) |
| `ready` carries the connection id | `src/libguac/user-handshake.c` |
| RDP 1.6.0 parameter list includes `enable-printing`, `enable-drive`, `disable-upload`, `disable-download`, `enable-audio-input`, `cert-fingerprints`, `disable-copy`, `disable-paste` | `src/protocols/rdp/settings.c` tag `1.6.0` |
| Browser WebSocket tunnel expects an internal UUID first and pings every 500 ms | `guacamole-common-js` `Tunnel.js` |
| Guacamole 1.6.x has no true RDP multi-monitor | `GUACAMOLE-288` is **Open**, no fix version, updated 2026-07-20 |

The tests assert the wire order, the exact `select` protocol, required parameter
presence, error-status preservation, replay rejection, reserved-opcode
rejection and audit redaction. They do not assert that RDP pixels appeared.

---

## 3. Architecture of the scaffold

```
Browser (NOT IMPLEMENTED)
  └─ guacamole-common-js + one-time ticket (NOT IMPLEMENTED)
       └─ /ws/rdp/:sessionId (NOT IMPLEMENTED)
            └─ authorizeRdpLaunch()          [implemented]
                 ├─ gateway enabled?         else rdp_gateway_disabled
                 ├─ target allow-listed?     else rdp_target_denied
                 ├─ one-time ticket valid?   else rdp_ticket_*
                 ├─ policy -> parameters     else rdp_policy_denied
                 └─ registered session slot  else rdp_session_limit
                      └─ openRdpGateway()    [implemented]
                           └─ guacd TCP :4822 (private network)
                                └─ RDP/NLA/TLS -> Windows RDS (NOT PRESENT)
```

The intended route remains a later increment because it needs:

1. an authenticated portal session and CSRF-protected ticket mint;
2. a database target record selected server-side;
3. a browser client that renders Guacamole instructions;
4. Origin/subprotocol checks and per-user/IP limits;
5. audit rows and a kill switch.

The scaffold already accepts only server-side target/credential/policy values.
No function takes a host, port, username, password, drive path or monitor from a
browser request.

---

## 4. Implemented server-side behavior

### 4.1 One-time gateway tickets

- HMAC-SHA-256 over a compact payload; key derived with HKDF-SHA-256 from
  `SESSION_SECRET` plus a per-process boot nonce.
- Claims: `v`, `typ = "rdp-gateway"`, `jti`, session, user, application, target,
  gateway, `iat`, `exp`.
- TTL is bounded to **5–60 seconds**; the default is 30.
- The JTI is consumed only after signature, type, timestamp and every binding
  check pass. Replay, expiry, tampering, wrong user/session/app/target/gateway
  and restart (new boot nonce) are rejected.
- The token contains no password, host address, portal cookie or clipboard
  content. The payload field list is asserted by a test.
- The JTI store is in-process and bounded. Multi-instance gateways are not
  supported until a transactional shared store exists.

### 4.2 Guacamole instruction codec

- Length prefixes are **UTF-8 byte counts**, not JavaScript character counts;
  Persian/Arabic text is covered by a test.
- Incremental parsing across arbitrary TCP/WebSocket chunk boundaries.
- Default limits: 1 MiB per instruction, 128 elements, 4 MiB pending buffer.
- Rejects bad lengths/separators, invalid UTF-8, NUL, oversized elements and
  excessive element counts. The parser stays failed after an error.
- Log summaries never include arguments (`clipboard(1 args redacted)`).

### 4.3 guacd RDP handshake

`connectToGuacd()`:

1. Opens a plain TCP socket to the configured private/loopback guacd.
2. Sends exactly `select("rdp")`.
3. Requires an `args` instruction; validates required names and duplicates.
4. Sends `size`, `audio` (`audio/L16`, `audio/L8`), `image`
   (`image/png`, `image/jpeg`, `image/webp`), optional `timezone`, `name`, and
   `connect("", values...)` in guacd's advertised order.
5. Waits for `ready` and records the connection id.
6. Relays subsequent instructions; maps guacd `error` status codes to typed
   errors without copying the upstream message.

The password travels only inside the `connect` instruction over the private
guacd link. It is not in argv, logs, errors, tickets or audit summaries. TCP to
guacd is **not TLS**; isolation is a network control until a TLS guacd endpoint
is designed and tested.

`probeGuacdRdpArguments()` performs only `select` -> `args` and disconnects. It
can report whether the RDP plugin advertises printing/audio/microphone/drive
parameters. It cannot prove Ghostscript, audio devices, a printer, a drive root,
an RDS host or a CAL.

### 4.4 WebSocket tunnel bridge

- Sends the internal UUID instruction first: `0.,<len>.<uuid>;`.
- Answers internal `ping` instructions and does not forward them.
- Requires exactly one Guacamole instruction per WebSocket text message.
- Rejects browser-injected `select`, `args`, `connect`, `ready`, `error`,
  `argv` and USB opcodes. The server, not the browser, owns the guacd handshake.
- Enforces message size, instructions/second, peer backpressure, idle timeout,
  absolute maximum duration and clean close of both sides.
- Audit events contain event type/reason only; clipboard, file, print and
  credential content is never included.

### 4.5 Policy -> Guacamole parameter mapping

| NetPlus policy | Guacamole RDP parameter | Implemented behavior |
|---|---|---|
| `clipboard: disabled` | `disable-copy=true`, `disable-paste=true` | both directions denied |
| `clipboard: read` | `disable-copy=false`, `disable-paste=true` | remote -> browser only |
| `clipboard: write` | `disable-copy=true`, `disable-paste=false` | browser -> remote only |
| `clipboard: readwrite` | both false | both directions; text only in Guacamole |
| `fileTransfer: disabled` | `enable-drive=false` | no virtual drive |
| `fileTransfer: upload` | `enable-drive=true`, `disable-download=true` | browser -> drive only |
| `fileTransfer: download` | `enable-drive=true`, `disable-upload=true` | drive -> browser only |
| `fileTransfer: both` | both false | both directions |
| `printing: true` | `enable-printing=true`, `printer-name=NetPlus PDF` | only if deployment + licence ack + policy allow |
| `audio: true` | `disable-audio=false` | only if deployment + policy allow |
| `microphone: true` | `enable-audio-input=true` | only if deployment + policy allow |
| `multiMonitor: true` | **denied** | Guacamole 1.6.x cannot provide it |
| `sessionRecording: true` | **denied** | recording is not implemented |

Additional fixed values: `ignore-cert=false`, `disable-auth=false`,
`cert-tofu=false` (unless explicitly opted in), `create-drive-path=false`,
`read-only=false`, `resize-method=display-update`, `client-name=NetPlus`.
Certificate pinning is mandatory by default; a target with `certificateMode:
"pinned"` and no SHA-256 fingerprint fails validation. Legacy `rdp` security is
denied unless `RDP_ALLOW_LEGACY_SECURITY=true` for an isolated lab.

### 4.6 Configuration flags

All are default-off. A flag only *permits* a channel; policy must also allow it.

| Variable | Default | Effect |
|---|---|---|
| `RDP_GATEWAY_ENABLED` | `false` | every launch fails `rdp_gateway_disabled` |
| `RDP_GATEWAY_ID` | `netplus` | ticket audience/gateway binding |
| `GUACD_HOST` / `GUACD_PORT` | `127.0.0.1` / `4822` | private guacd endpoint |
| `RDP_GATEWAY_TICKET_TTL_SECONDS` | `30` | 5–60 only |
| `RDP_GATEWAY_MAX_SESSIONS` | `20` | global in-process slot cap |
| `RDP_GATEWAY_IDLE_SECONDS` / `MAX_SECONDS` | `900` / `28800` | tunnel timeouts |
| `RDP_ALLOWED_TARGETS` | empty | comma/space-separated target **ids**; empty denies all |
| `RDP_PRINTING_ENABLED` | `false` | requires the acknowledgement below |
| `RDP_PRINTING_LICENSE_ACKNOWLEDGED` | `false` | startup fails if printing is enabled without it |
| `RDP_AUDIO_ENABLED` | `false` | audio output permission |
| `RDP_MICROPHONE_ENABLED` | `false` | microphone permission |
| `RDP_DRIVE_ENABLED` / `RDP_DRIVE_ROOT` | `false` / empty | confined guacd-side POSIX root |
| `RDP_ALLOW_LEGACY_SECURITY` | `false` | lab-only RDP security |
| `RDP_ALLOW_TOFU_CERTIFICATES` | `false` | lab-only first-use certificate trust |
| `RDP_TIMEZONE` | empty | optional IANA timezone |
| `RDP_MAX_INSTRUCTION_BYTES` | `1048576` | codec ceiling |

Empty `RDP_ALLOWED_TARGETS` is not a startup error; every launch is denied. This
makes the fail-closed state observable instead of silently allowing a target.

---

## 5. Guacamole 1.6.0 support: actual, not assumed

This section describes **Apache Guacamole's** capabilities, not NetPlus delivery
status. All NetPlus rows remain blocked until lab acceptance.

| Capability | Guacamole 1.6.0 reality | NetPlus status |
|---|---|---|
| RDP graphics | FreeRDP inside guacd; canvas image/tile updates | no browser client, no acceptance |
| Text clipboard (CLIPRDR) | yes, direction flags | parameters tested; no E2E |
| Remote printing | yes, virtual printer; guacd needs `gs` on PATH; browser receives PDF | gate tested; no print/PDF |
| Audio output (RDPSND) | yes | gate tested; no playback |
| Microphone (`AUDIO_INPUT`) | yes via `enable-audio-input`; 1.6.0 includes the 1.5.5 regression fix (`GUACAMOLE-1940`) | gate tested; no capture |
| Drive (RDPDR) | yes via `enable-drive`; per-session `drive-path`; upload/download flags | gate tested; no virtual drive |
| RemoteApp/RAIL | yes via `remote-app`, `remote-app-dir`, `remote-app-args` | parameters tested; no RemoteApp |
| RD Gateway | yes via `gateway-*` | not implemented |
| Session recording | yes via `recording-*` | denied; not implemented |
| USB/webcam/smart-card/serial | not part of this design; newer protocol has USB instructions, but no product support here | blocked |
| **True RDP multi-monitor** | **No.** `GUACAMOLE-288` is Open with no fix version (updated 2026-07-20). A pre-release patch must not be used as a product claim. | denied; capability false |
| Browser client | Apache `guacamole-common-js`, Apache-2.0 | not vendored |

**Multi-monitor conclusion:** do not promise TSplus-style multi-monitor through
Guacamole 1.6.0. NetPlus agent-mode monitor selection (capture a chosen
physical monitor) is a separate, smaller feature; it is not implemented in this
increment and the current agent still captures the primary monitor only. A
composited "all monitors" canvas is not true multi-monitor either.

---

## 6. Printing (PDF / virtual printer)

**Target pipeline**

```
Remote Windows app
  -> redirected printer "NetPlus PDF" (RDPDR)
  -> guacd receives PostScript
  -> Ghostscript (`gs`) converts to PDF
  -> Guacamole file/blob stream
  -> browser download (no auto-open, no silent local print)
```

**What this increment does:** maps `enable-printing` and `printer-name` only
when deployment printing, the licence acknowledgement and application policy
all allow it. It does not install Ghostscript, create a Windows printer driver,
receive a print job, convert a PDF, deliver a download, track page counts or
write `print_jobs`.

**Hard gates**

- `RDP_PRINTING_ENABLED=true` fails startup unless
  `RDP_PRINTING_LICENSE_ACKNOWLEDGED=true`.
- The acknowledgement is an operator/legal statement, not proof that `gs` is
  installed. The live probe only reports that guacd advertises `enable-printing`.
- A print attempt with `gs` missing must fail visibly; it must not produce an
  empty PDF or a fake success. That behavior is untested because no print path
  exists yet.
- `print_jobs` in `001_init.sql` is still unused. Do not cite the table as a
  feature.

**Ghostscript licensing:** AGPL-3.0 or Artifex commercial. Do not bundle the
AGPL build in a proprietary installer/SaaS without legal review. Options:
commercial licence; operator-provided Ghostscript with explicit AGPL acceptance
(which may still be unacceptable for a commercial service); or a licensed PDF
printer SDK/driver. See `docs/LICENSING_REQUIREMENTS.md`.

**Acceptance (not met):** a real app prints Persian and Latin text; the remote
print dialog shows `NetPlus PDF`; the browser receives a valid PDF with the
expected page count; printing disabled or `gs` missing fails clearly; spool
cleanup and audit work; no local printer is silently used; PDFs are treated as
untrusted and scanned/sandboxed if the deployment handles hostile documents.

---

## 7. Audio output and microphone

**Guacamole path:** RDPSND for output, `AUDIO_INPUT` for microphone, PCM
streams inside the Guacamole tunnel. This is not WebRTC and needs no TURN.

**What this increment does:** maps `disable-audio` and `enable-audio-input`
from deployment + policy. It does not implement browser playback, `getUserMedia`
capture, audio encoding, a mute indicator, consent UI or recording.

**Rules**

- Both channels are off by default and are visible/auditable when enabled.
- Browser autoplay requires a user gesture; do not claim sound starts silently.
- Microphone requires HTTPS (except localhost) and explicit browser permission.
  A denied permission leaves the session usable without a microphone.
- Do not record audio by default. Recording needs consent, retention and audit.
- Agent-mode audio (WASAPI loopback/mic, WebRTC or PCM transport) is a separate
  media project and is not covered by the Guacamole path.

**Acceptance (not met):** a remote system/application sound plays after a user
gesture; mute works; policy denial produces silence and an audit event; mic
audio reaches a remote recorder only with policy + permission; no capture when
disabled; latency/quality measured honestly.

---

## 8. Drive redirection

**Guacamole path:** RDPDR virtual drive backed by a directory on the **guacd
host**, not the user's local disk and not the API host.

**What this increment does:** generates a per-session path under
`RDP_DRIVE_ROOT`, requires an absolute confined POSIX root, rejects traversal
and invalid session ids, sets `create-drive-path=false`, and maps upload/
download direction flags. It does not create the directory, enforce quota,
scan files, clean up, or expose a browser file manager.

**Operational rules**

- The guacd host must provision `<root>/<sessionId>` with restrictive ownership
  before launch. A missing/unwritable root must fail the launch; do not fall
  back to a world-writable temp directory.
- The remote session sees `NetPlus Session` as a virtual drive. It is not a
  drive letter on the user's machine and does not integrate with the browser's
  Open/Save dialogs.
- Treat every file as untrusted: no auto-open/execute; no antivirus/DLP claim
  unless a scanner is installed and tested.
- This is different from `docs/FILE_TRANSFER.md` (server-mediated upload to a
  session folder and one-time downloads). Do not merge the implementations or
  advertise one as the other.
- Persistent/cross-session drives, quota, encryption, malware scanning and
  admin transfer browsing are not implemented.

**Acceptance (not met):** a file uploaded through the session appears in the
remote virtual drive; a file saved there downloads with identical SHA-256;
traversal/symlink/quota/extension/size violations fail closed; disconnect
cleanup removes the directory; a disconnected session cannot access it; audit
records the transfer without content.

---

## 9. Licensing

### 9.1 Apache Guacamole and FreeRDP

- Apache-2.0. If the browser client is vendored, keep `LICENSE`/`NOTICE` and
  third-party notices; record the exact Guacamole client tag/hash.
- Do not use Apache trademarks to imply endorsement.
- Pin guacd/FreeRDP versions and image digests; build from source or a reviewed
  image; produce an SBOM. Native parsers of untrusted RDP/Guacamole data must be
  isolated and patched.
- The current repository does not ship guacd or FreeRDP as a signed product
  component. The FreeRDP Windows nightly is unsigned and build-only.

### 9.2 Microsoft Windows / RDS

- Windows 10/11 is single-session; it is not a multi-user RDS host.
- Concurrent users on Windows Server require a Windows Server licence **plus**
  RDS CALs (per user or per device), and an RD Licensing server in production.
- The 120-day RDS grace period is for evaluation only. Record the state; never
  reset it to extend testing.
- Do not patch `termsrv.dll`, bypass session limits/activation or use unlicensed
  concurrent sessions. NetPlus does not implement or endorse this.
- The current agent runs in one interactive session and does not create Windows
  user sessions.

### 9.3 Ghostscript / printer driver

- Ghostscript is AGPL-3.0 or commercial. The AGPL has network-use and
  source-disclosure obligations; a separate process does not automatically
  avoid them. Treat distribution/SaaS as a legal-review item.
- Do not add Ghostscript to the installer or Docker image as a convenience
  before the decision.
- Alternative: a signed/licensed PDF printer driver; it needs distribution
  rights, per-session configuration and real print tests.

This is engineering guidance, not legal advice.

---

## 10. Milestones

| ID | Milestone | Status | Exit criterion |
|---|---|---|---|
| **M0** | Server scaffold (this document) | **DONE for code/tests** | Codec, ticket, handshake, bridge, policy mapping pass targeted tests; no product route/UI |
| **M1** | Licensed lab baseline | **BLOCKED** | Windows Server RDS host boots, NLA login works, 2 non-admin users, snapshots, grace/CAL state recorded |
| **M2** | guacd sidecar | **BLOCKED** | Pinned guacd 1.6.0 + FreeRDP starts; live probe passes; loopback/private only; version/hash recorded |
| **M3** | Route + target model + browser client | **BLOCKED** | Real browser RDP session renders and accepts input through a one-time ticket; negative tests pass |
| **M4** | Printing | **BLOCKED** | Real app prints to a valid PDF in the browser; limits/cleanup/audit; negative tests |
| **M5** | Audio + microphone | **BLOCKED** | Sound plays after gesture; mic works only with policy/permission; mute/deny tests |
| **M6** | Drive redirection | **BLOCKED** | Per-session virtual drive upload/download; path/quota/cleanup tests |
| **M7** | Hardening + acceptance | **BLOCKED** | Security tests, load/latency report, docs, feature matrix; no open critical findings |

### M0 exit evidence

- **Verified 2026-12-04:** the targeted suite reports **74 passed + 1 skipped
  (75 tests, 9 files)**; the skipped test is the opt-in live guacd probe. The
  wider `tests/unit` + `tests/transport` run passed **212 + 3 skipped** after
  adding the final gateway test (the extra skips are the absent FreeRDP binary
  and opt-in Windows suites). `pnpm typecheck` passes for all workspaces.
- `npx vitest run tests/transport/rdp-gateway-*.test.ts tests/unit/rdp-gateway-config.test.ts`
- `pnpm typecheck`
- No database, no guacd, no RDS host required for M0.
- The live guacd probe is skipped unless explicitly enabled.

### M3 file boundaries (next implementation PR)

| Area | Path | Responsibility | Must not |
|---|---|---|---|
| Gateway ticket | `apps/api/src/transport/rdp-gateway/gateway-ticket.ts` | mint/verify/one-time JTI | store credentials |
| guacd client | `.../guacd-client.ts` | TCP/handshake/relay | accept browser target/credential |
| Tunnel bridge | `.../session-bridge.ts` | UUID/ping/limits/close | raw pipe or unbounded buffers |
| Parameters | `.../guacd-params.ts` | server-side target/policy -> args | read host/password from request |
| Orchestration | `.../gateway.ts` | auth order/session slots | own the HTTP session |
| Route | `apps/api/src/routes/rdp.ts` (future) | auth, CSRF mint, WSS upgrade, Origin, audit | trust UI state |
| Target model | migration + `packages/shared/src/rdp.ts` (future) | `rdp_targets`, `execution_mode` | overload agent `executable_path` |
| Browser client | `apps/web/src/vendor/guacamole-common-js/` + `RdpSession.tsx` (future) | canvas/input/clipboard/audio UI | bypass gateway policy |
| Docker | `docker/guacd/` + compose (future) | pinned sidecar/health/isolation | publish 4822 publicly |

---

## 11. Lab topology and exact infrastructure

### 11.1 Topology

```
[Isolated virtual switch 10.50.0.0/24, no internet after setup]
  NP-API      Windows 11 dev host or Windows Server    10.50.0.10
  NP-GUACD    Ubuntu 22.04/24.04, 2 vCPU / 4 GB / 40 GB  10.50.0.20
  NP-RDS      Windows Server 2022 Eval, Desktop Experience,
              4 vCPU / 8 GB / 60 GB, RD Session Host + RD Licensing  10.50.0.30
  Client      Chrome/Edge/Firefox, speakers + mic, two displays  10.50.0.40
```

Network rules:

- Browser -> API: HTTPS/WSS 443 only.
- API -> guacd: TCP 4822 over loopback/private network; **never public**.
- guacd -> RDS: TCP 3389 (or configured) over private network only.
- No browser route to guacd or RDS. No public 3389/4822.
- Egress allowlist on API/guacd; RDS internet denied except patching.

### 11.2 Required infrastructure

| Item | Exact requirement |
|---|---|
| Windows RDS host | Windows Server 2022/2025 with Desktop Experience, patched; RD Session Host role; NLA; valid TLS certificate; two non-admin users; RemoteApp collection for RemoteApp tests |
| RDS licensing | Evaluation grace for lab, state recorded and not reset; production Windows Server CALs + RDS CALs and an activated RD Licensing server |
| Linux guacd | Ubuntu 22.04/24.04; Apache Guacamole Server **1.6.0** (latest tag at time of writing) built with FreeRDP and the RDP plugin; no SSH/VNC/Telnet if unused; dedicated low-privilege user/container; read-only root where possible; no shell; CPU/memory/pids limits; health check; pinned hashes/digest |
| Ghostscript | Only after the licence decision; `gs` on `PATH` for guacd; lab-only if AGPL; never bundled by default |
| Certificates | Internal CA or pinned self-signed certificate for the lab RDS listener; production valid certificate; **no `ignore-cert`**; fingerprints stored server-side |
| guacd drive root | Confined POSIX directory on the guacd host, e.g. `/var/lib/netplus/drive`; per-session subdirectories; restrictive ownership; not `/` and not a world-writable temp |
| Print spool | Short-lived, size/page-capped directory on the guacd host; retention cleanup; not PostgreSQL |
| Browser | Chrome/Edge/Firefox; speakers/headset; microphone; two displays for the future agent-mode monitor test |
| Accounts | Two non-admin RDS users; admin only for setup; no production credentials |
| Evidence | Test logs, screenshots, pcaps, hashes, grace/CAL records, signed acceptance report |

### 11.3 Windows lab sketch (illustrative, not run here)

```powershell
Install-WindowsFeature RDS-RD-Server -IncludeManagementTools
Install-WindowsFeature RDS-Licensing -IncludeManagementTools
$ts = Get-CimInstance -Namespace root/CIMV2/TerminalServices -ClassName Win32_TerminalServiceSetting
$ts.GetGracePeriodDays()
Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp' `
  -Name UserAuthentication -Value 1
New-NetFirewallRule -DisplayName 'NetPlus RDP from guacd' -Direction Inbound `
  -Protocol TCP -LocalPort 3389 -RemoteAddress 10.50.0.20 -Action Allow
```

### 11.4 guacd sketch (illustrative; pin the digest and review writable paths)

```yaml
services:
  guacd:
    image: guacamole/guacd:1.6.0   # replace with a reviewed digest
    restart: unless-stopped
    read_only: true
    tmpfs: ["/tmp"]
    volumes:
      - guacd-drive:/var/lib/netplus/drive
      - guacd-spool:/var/lib/netplus/spool
    ports:
      - "127.0.0.1:4822:4822"      # or private container network only
    security_opt: ["no-new-privileges:true"]
    cap_drop: ["ALL"]
    mem_limit: 1g
    pids_limit: 256
```

The image must include `libguac-client-rdp`; the current compose stack has no
guacd and remains BUILD_ONLY.

---

## 12. Verification commands

```powershell
# M0 targeted suite (no PostgreSQL, no guacd)
npx vitest run tests/transport/rdp-gateway-protocol.test.ts `
  tests/transport/rdp-gateway-params.test.ts `
  tests/transport/rdp-gateway-ticket.test.ts `
  tests/transport/rdp-gateway-guacd.test.ts `
  tests/transport/rdp-gateway-tunnel.test.ts `
  tests/transport/rdp-gateway-gateway.test.ts `
  tests/unit/rdp-gateway-config.test.ts `
  tests/transport/transport-contract.test.ts

pnpm typecheck

# M2 live guacd probe (requires a running guacd; skipped by default)
$env:NETPLUS_GUACD_LIVE="1"
$env:NETPLUS_GUACD_HOST="127.0.0.1"
$env:NETPLUS_GUACD_PORT="4822"
npx vitest run tests/transport/rdp-gateway-guacd-live.test.ts
```

The live probe proves only that the RDP plugin advertises parameters. It does
not prove RDP authentication, pixels, printing, audio, microphone, drive or
multi-monitor.

---

## 13. Explicit not-implemented list

- Browser RDP session, canvas renderer, input mapping, vendored browser client.
- Fastify RDP route, WebSocket upgrade, ticket mint endpoint, Origin checks.
- Database `rdp_targets`, `applications.execution_mode`, admin target screens.
- RDS host integration, farm/broker, Microsoft RD Gateway, RDS CAL management.
- RDP rendering, remote resize certification, reconnect/resume.
- Remote printing/PDF delivery, print queue/preview/cancel, Persian PDF test,
  `print_jobs` writes, Ghostscript installation/bundling.
- Audio output, microphone, mute/consent UI, recording, latency measurements.
- Drive redirection UI, quota, cleanup, malware/DLP scanning, persistent drives.
- True RDP multi-monitor, composite all-monitor canvas, monitor hot-plug tests.
- USB/webcam/smart-card/serial/TWAIN/HID redirection.
- CF_HDROP file clipboard in RDP mode.
- Multi-instance gateway/HA, shared JTI store, gateway kill switch/route.
- Signed guacd/FreeRDP artifacts, SBOM attestations, maintained CVE programme.
- Any TSplus parity or performance claim.

---

## 14. Open decisions

1. **Gateway owner:** who operates the Linux guacd sidecar in development, lab
   and production?
2. **Credential model:** per-launch prompt (recommended first), encrypted vault,
   or domain SSO? The scaffold accepts a server-side credential object but no UI
   or vault exists.
3. **Ghostscript:** commercial Artifex licence, operator-provided AGPL with
   legal review, or a licensed PDF printer SDK?
4. **RDS licensing:** per-user vs per-device, license server ownership, VDI vs
   session host?
5. **Multi-monitor:** is agent-mode single-monitor selection sufficient near
   term, or is true RDP multi-monitor a release gate? If the latter, Guacamole
   1.6.0 is not enough; evaluate a vendor/FreeRDP path without faking it.
6. **Printing scope:** PDF download only, or queue/preview/cancel too?
7. **Drive:** per-session only, or persistent user drives? Persistent drives add
   quota, encryption, malware and data-loss requirements.
8. **Performance gate:** what p95 input-to-display/FPS is acceptable on LAN/WAN,
   and who signs off?
9. **Lab location:** current host RAM is below the Windows Server + Linux
   sidecar floor; a separate lab host/cloud is likely required.

---

## 15. References

Repository:

- `docs/PHASE5_RDP_AND_DEVICE_REDIRECTION.md` — prior design and non-claims.
- `docs/KNOWN_LIMITATIONS.md`, `docs/THREAT_MODEL.md`, `docs/FILE_TRANSFER.md`,
  `docs/LICENSING_REQUIREMENTS.md`.
- `apps/api/src/transport/rdp/freerdp-adapter.ts`, `tools/freerdp/VERSION.txt`.
- `apps/api/src/transport/registry.ts`, `apps/api/src/routes/system.ts`.

Upstream (checked 2026-12-04):

- Apache Guacamole Server 1.6.0 `src/guacd/connection.c`,
  `src/libguac/user-handshake.c`, `src/protocols/rdp/settings.c`,
  `src/libguac/guacamole/protocol.h`.
- Apache Guacamole Client `guacamole-common-js` `Tunnel.js`.
- Apache Guacamole manual, "Configuring Guacamole" (RDP device redirection,
  printing, audio, audio input, drive).
- `GUACAMOLE-288` multi-monitor issue:
  https://issues.apache.org/jira/browse/GUACAMOLE-288
- Apache Guacamole license: https://guacamole.apache.org/open-source
- FreeRDP license: https://github.com/FreeRDP/FreeRDP/blob/master/LICENSE
- Microsoft RDS CALs:
  https://learn.microsoft.com/en-us/windows-server/remote/remote-desktop-services/rds-client-access-license
- Microsoft RDS 120-day grace:
  https://learn.microsoft.com/en-us/troubleshoot/windows-server/remote/troubleshoot-rds-licensing-guidance
- Artifex Ghostscript licensing: https://artifex.com/licensing/ghostscript
