# Phase 5 — RDP gateway, printing, audio, multi-monitor, and device redirection

**Status:** DESIGN ONLY (Phase 5) — Phase 6 adds a tested server-side scaffold; **END-TO-END STILL BLOCKED**

**Date:** 2026-12-04

**Worktree:** `phase5-rdp`

**Audience:** engineering, security, operations, and legal/licensing review
**Related documents:** `AGENTS.md`, `docs/KNOWN_LIMITATIONS.md`, `docs/THREAT_MODEL.md`,
`docs/FILE_TRANSFER.md`, `docs/LICENSING_REQUIREMENTS.md`,
`research/transports/RDP_FREERDP.md`, `research/transports/WEBRTC_POC_REPORT.md`,
`apps/api/src/transport/rdp/DESIGN.md`, `specs/008-rdp-transport/spec.md`,
`specs/013-file-redirection/spec.md`, `specs/014-printing/spec.md`.

> **Non-claim.** This document is a design, not evidence of a working feature. Nothing in
> this repository currently delivers browser RDP, remote printing, audio output,
> microphone redirection, true multi-monitor RDP, drive redirection, or file clipboard
> (CF_HDROP) support. The verified transport remains the authenticated WebSocket
> JPEG/WebP frame stream. The FreeRDP adapter is build-only. Do not turn any statement in
> this document into a UI label, feature-matrix `COMPLETE`, or customer claim until the
> acceptance criteria in §8 are met and recorded.
>
> **Phase 6 update (2026-12-04).** A server-side Guacamole protocol scaffold now exists in
> `apps/api/src/transport/rdp-gateway/`: one-time tickets, a bounded instruction codec,
> the guacd RDP handshake, policy-to-parameter mapping for clipboard/printing/audio/
> microphone/drive, and a fail-closed WebSocket tunnel bridge, with targeted tests against
> a protocol-accurate fake guacd and an opt-in live guacd argument probe. It is **not**
> browser RDP: there is no route, browser client, admin target model, real guacd/RDS
> acceptance, PDF delivery, audio, microphone, virtual drive or multi-monitor. See
> `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`. The capability endpoint and feature matrix
> remain false/blocked.

---

## 1. Executive decision

### 1.1 Recommended path

Build Phase 5 as **two separate tracks**, not one transport:

| Track | Purpose | Browser delivery | Status after this design |
|---|---|---|---|
| **A — RDP mode** | Publish full desktops or RemoteApps from a Windows RDS/Windows Server host | Apache Guacamole `guacd` decodes RDP; a new Node/Fastify WebSocket tunnel relays the Guacamole protocol; the browser uses a vendored Guacamole JS client | **BLOCKED** until a licensed lab, guacd build, gateway code, and acceptance tests exist |
| **B — Agent mode** | Keep the existing app-only capture path for single applications | Existing authenticated WebSocket JPEG/WebP frames | **VERIFIED** for the existing scope; Phase 5 additions are limited to monitor selection and, later, a narrowly scoped file-clipboard bridge |

The recommended RDP architecture is:

```
Browser (Guacamole JS client on canvas)
  │  WSS, one-time gateway ticket, Origin check
  ▼
NetPlus API (Fastify)
  │  ticket validation, session ownership, policy, audit
  │  WebSocket ↔ TCP relay + Guacamole WebSocket tunnel envelope
  ▼
guacd (Apache Guacamole proxy, Linux sidecar, private/loopback network)
  │  RDP + NLA + TLS, virtual channels
  ▼
Windows Server RDS host / Windows desktop
```

**Do not implement RDP in Node.** RDP is a stateful binary protocol with graphics
orders, bitmap caches, channel multiplexing (clipboard, audio, drive, printer, RAIL) and
its own security negotiation. A Node/Fastify process can authorize, relay, audit and
orchestrate; it cannot realistically decode RDP and re-encode it for a browser. That is
why the existing FreeRDP adapter launches a native client instead of pretending to be a
browser transport.

### 1.2 Why Guacamole first

- **Channels already exist.** Guacamole's RDP plugin supports clipboard, audio output,
  microphone input, printing to PDF (via Ghostscript), and a virtual drive. Rebuilding
  those channels around a custom FreeRDP bridge is a multi-month native project.
- **License-compatible core.** Apache Guacamole and FreeRDP are Apache-2.0. The
  exceptions are **Ghostscript** (AGPL-3.0 or commercial) and Microsoft RDS CALs; both
  are gated in §7.
- **No Java web application required.** `guacd` speaks the Guacamole protocol over TCP.
  A Node gateway can perform the select handshake and relay the protocol; the browser
  uses `guacamole-common-js`. This keeps the existing Fastify control plane and avoids
  deploying Tomcat/Guacamole's Java auth stack.
- **Honest failure mode.** If guacd is absent, unhealthy, or unlicensed, the RDP
  capability is false and the route fails closed; the existing frame transport remains
  available.

### 1.3 Why not put guacd inside the Windows installer

`guacd` is a **Unix-native daemon**. The official Guacamole server and Docker images are
Linux. There is no supported Windows build in this repository, and the Windows
all-in-one installer (`installer/windows/NetPlus-Server.iss`) currently bundles Node.js,
PostgreSQL, Caddy and WinSW only. Embedding guacd would require WSL2 or a Linux
container runtime on every Windows host, with its own update, networking and support
burden. That is a product decision, not an installer tweak.

**Decision:** run guacd as a separate Linux sidecar/appliance (Docker Compose for
evaluation; a dedicated Linux VM or container platform for production) and let the
NetPlus API connect to it over a private network. The Windows installer may later accept
an external gateway address; it must not pretend to install guacd.

### 1.4 What remains blocked after this document

Everything in §9. In particular: no browser RDP session, no RDS acceptance, no print
pipeline, no audio or microphone, no true RDP multi-monitor, no drive redirection, and no
CF_HDROP file clipboard. This document defines how to build and prove them; it does not
implement them.

---

## 2. Current verified state and exact blockers

### 2.1 Capability snapshot (2026-12-03)

| Capability | Current state | Evidence | What it is not |
|---|---|---|---|
| Browser frame transport | **VERIFIED** | `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`, `docs/WINDOWS_REAL_AGENT_TEST.md`; 13–17 FPS on the test host | Not RDP, not WebRTC, no audio |
| RDP protocol client | **BUILD-ONLY** | `tools/freerdp/VERSION.txt` (FreeRDP 3.34.2-dev0; the unsigned binary is gitignored); `apps/api/src/transport/rdp/freerdp-adapter.ts`; `tests/transport/freerdp-adapter.test.ts` | The client opens its own native window; it is not reachable from the portal and has no browser delivery |
| Browser RDP gateway | **ABSENT / BLOCKED** | `TR-003` in `docs/FEATURE_MATRIX.md`; B-02 in `.project-state/BLOCKERS.md` | No guacd, no Node tunnel, no RDS host |
| WebRTC media | **POC-VERIFIED, NOT INTEGRATED** | `research/transports/WEBRTC_POC_REPORT.md`; 640×360@15: 13.5 fps, 769 kbps, 50/95th percentile glass-to-glass 44/79 ms | No agent encoder, no RTP bridge, no TURN, no audio, not the product transport |
| Remote printing | **ABSENT** | `print_jobs` table exists in `apps/api/migrations/001_init.sql`, but no service/route/agent code uses it | A schema is not a print pipeline; no PDF, no virtual printer, no queue |
| Audio output | **ABSENT** | `websocket-frames` capabilities set `audio: false`; no audio capture/playback path | Policy fields exist; they are not enforcement of a real channel |
| Microphone | **ABSENT** | No `getUserMedia`, no audio input channel, no agent capture | Policy fields exist; no device is exposed |
| Multi-monitor | **ABSENT** | `apps/host-agent/src/capture.ts` uses `primaryMonitor()` only; `Monitor.all()` exists but is not used for selection | Desktop capture is primary-monitor only; no true RDP multi-monitor |
| Drive redirection | **ABSENT** | `docs/FILE_TRANSFER.md` documents server-mediated upload/download only | Not a virtual drive, not a drive letter, not file-dialog integration |
| File clipboard (CF_HDROP) | **ABSENT** | `apps/host-agent/src/win32.ts` is text-only via PowerShell | Not image/file clipboard |
| RDS / multi-user Windows | **ABSENT / BLOCKED** | B-06; the agent runs in one interactive session | No Windows user creation/linkage, no RDS CALs, no per-session worker |
| Packaging of the gateway | **ABSENT** | `installer/windows/NetPlus-Server.iss` has no guacd; `docker/docker-compose.yml` has no guacd and is BUILD_ONLY | No supported Windows guacd; Docker stack has not been run |

### 2.2 Exact code and documentation facts

1. **The transport that ships is a frame stream.** `apps/api/src/transport/websocket-frames/websocket-frames-transport.ts`
   declares `video: "frame-stream"`, `audio: false`, `multiMonitor: false`,
   `fileTransfer: false`. The browser canvas consumes JPEG/WebP stills, not RDP orders.
2. **The FreeRDP adapter is a process launcher, not a gateway.** It validates a configured
   target, writes the password to stdin (`-from-stdin`), launches `sdl-freerdp.exe` with
   `shell: false`, and kills the process tree. It never registers as a browser transport
   (`apps/api/src/transport/registry.ts` says `status: "build-only"`, `available: false`).
3. **No licensed RDS host exists in this environment.** The FreeRDP acceptance test is opt-in and
   only proves a dead-target TCP failure, not authentication, rendering, input, or
   teardown against a real host. `NP-LAB-BASE` now boots Windows Server 2022 Evaluation with
   RDS in grace (2026-12-07), but it is a ~1–1.5 GiB dynamic guest, has no NetPlus agent, and has no RDS
   CALs/broker; production RDS remains `BLOCKED_EXTERNAL_COST`. See
   `docs/WINDOWS_LAB_STATUS.md` and `docs/PHASE4_COMPATIBILITY_BENCHMARK.md`.
4. **The WebRTC POC is not a product path.** It proves Chromium ↔ Node ICE/STUN/DTLS and a
   VP8 video track in `tools/webrtc-poc`; it does not prove WAN/TURN, audio, hardware
   encoding, multi-session load, or integration with the agent. The agent has no
   NV12/I420 encoder and no RTP path.
5. **Printing is schema-only.** `print_jobs` was added in `001_init.sql` with
   `document_name`, `page_count`, `size_bytes`, `status`; there is no insert, no route, no
   worker, no PDF generation, no download, no cleanup. Do not cite the table as a feature.
6. **Printing/audio/microphone policy fields are carried but not enforced as a channel.**
   `packages/shared/src/protocol.ts` includes `printing`, `audio`, `microphone` in
   `AgentLaunchApp.policy`; `apps/api/src/services/sessions.ts` copies them into the launch
   message. The agent ignores them because no print/audio channel exists. A policy value
   alone is not enforcement of a capability.
7. **There is a fail-open default to fix before audio work.** `apps/api/src/services/session-policy.ts`
   returns `audio: Boolean(p.audio ?? true)` while `packages/shared/src/access.ts`
   (`DEFAULT_APPLICATION_POLICY`) sets `audio: false`. If an older or partial policy lacks
   the key, the session policy currently widens to `true`. No audio channel exists today,
   so this is latent rather than exploitable, but it violates the deny-by-default
   invariant and must be changed to `?? false` before any audio implementation.
8. **Multi-monitor enumeration exists but selection does not.** `apps/host-agent/src/capture.ts`
   has `primaryMonitor()` and a `CaptureTarget` of kind `desktop` holding one `Monitor`.
   `Monitor.all()` is available. There is no `monitorIndex` in the launch message, no
   monitor picker, no DPI normalization and no test matrix.
9. **Drive redirection and session file transfer are different things.** The existing
   `docs/FILE_TRANSFER.md` slice uploads to a per-session directory and downloads from
   policy-allowed host directories through one-time HMAC URLs. It gives the remote
   application **no virtual drive**, no drive letter, and no Open/Save dialog integration.
   It also has no antivirus/DLP scanning.
10. **Clipboard is text-only.** `apps/host-agent/src/win32.ts` uses a PowerShell bridge for
    text. There is no `CF_HDROP`, no image format, no file-list format, and no size/type
    policy for file payloads.
11. **The capability API is hardcoded false for all Phase 5 features.**
    `apps/api/src/routes/system.ts` returns `rdpCompatibilityTransport: false`,
    `remotePrinting: false`, `virtualPrinter: false`, `multiMonitor: false`,
    `microphoneRedirection: false`, `audioRedirection: false`. That is honest today. Any
    future implementation must change these only after acceptance evidence, not when a
    flag is flipped.
12. **The Windows installer cannot host guacd.** `installer/windows/NetPlus-Server.iss`
    copies Node/PostgreSQL/Caddy/WinSW payloads; there is no guacd, FreeRDP, Ghostscript,
    Linux runtime or WSL2 provisioning. The Docker stack is explicitly BUILD_ONLY and has
    never been run (`docker/README.md`).

### 2.3 Exact blockers

| ID | Blocker | Consequence |
|---|---|---|
| **B-02** | No vetted browser-to-RDP gateway and no licensed RDS/Windows host | RDP remains build-only; no end-to-end acceptance |
| **B-04** | No signed virtual printer driver or validated PDF pipeline | Printing remains absent; `print_jobs` is unused |
| **B-12** | No drive redirection, virtual drive, file-dialog integration or malware scanning | Existing file transfer must not be advertised as drive redirection |
| **B-13** | No audio output, microphone, multi-monitor or WebRTC media | Audio/mic/multi-monitor remain absent |
| **B-06** | No multi-user Windows sessions or RDS CALs | Concurrent users require RDS or VM isolation; no licensing bypass |
| **B-01** | Lab VM has not booted; free RAM below floor | No real-host RDP/printing/audio performance evidence |
| **New: gateway packaging** | guacd is Unix-native; the Windows installer has no supported way to run it | A Windows-only deployment needs WSL2/container runtime or an external Linux sidecar |
| **New: RDP execution identity** | NetPlus identity is separate from the Windows account used by RDP | Need a credential model (prompt, vault or domain SSO) before launch |
| **New: Ghostscript licensing** | Guacamole printing requires Ghostscript; AGPL/commercial gate | Printing cannot ship bundled without a license decision |
| **New: true multi-monitor** | Guacamole 1.6.x does not provide true RDP multi-monitor; `GUACAMOLE-288` is open | Do not promise TSplus-style multi-monitor through Guacamole; agent-mode monitor selection is a separate, smaller feature |

---

## 3. Requirements and non-goals

### 3.1 Functional requirements (target state)

- **FR-1 RDP launch authorization.** Every RDP session is authorized server-side against
  the requesting user, group, application/desktop, host, schedule, policy and instance
  limits. Hiding a UI control is never enforcement.
- **FR-2 No browser-supplied target.** The browser never supplies an RDP host, port,
  username, domain, executable, drive path or guacd address. Those are server-side
  configuration selected from an admin-managed record.
- **FR-3 One-time gateway ticket.** A short-lived, single-use, signed ticket binds the
  gateway connection to session, user, application/desktop, target host and gateway. It
  carries no password.
- **FR-4 Policy mapping.** Clipboard, file transfer, printing, audio, microphone,
  multi-monitor and recording policies map to explicit gateway/guacd parameters and are
  enforced at the gateway and, where applicable, the RDS host. An absent or malformed
  policy denies.
- **FR-5 Audit.** Request, allow, deny, connect, disconnect, auth failure, print, file
  transfer, audio/mic enable/disable, monitor switch and gateway error are audited without
  secrets or content.
- **FR-6 Printing.** A remote application can print to a redirected printer; the user
  receives a PDF in the browser, with size/page limits, retention cleanup and audit. No
  silent local printing is claimed.
- **FR-7 Audio/microphone.** Authorized sessions can play remote audio and, when policy
  and browser permission allow, send microphone audio. Both are explicit, visible and
  auditable.
- **FR-8 Multi-monitor selection.** The agent can enumerate monitors and capture a
  selected monitor for a desktop session, with correct input mapping and DPI handling.
  True RDP multi-monitor is a separate, currently unsupported capability.
- **FR-9 Drive redirection.** An authorized RDP session sees a per-session virtual drive
  backed by a confined server-side directory, with upload/download direction controls,
  quota, cleanup and audit. It is not the user's local disk.
- **FR-10 File clipboard.** A narrowly scoped CF_HDROP bridge may let a user move files
  between an agent-mode session and the browser via explicit upload/download actions. It
  is not a native browser clipboard and not a drive.
- **FR-11 Fail closed.** Missing guacd, missing target, missing credential, missing
  Ghostscript, missing drive root, unhealthy gateway, invalid ticket, replay, wrong
  origin, disabled policy or missing acceptance flag all deny or fail with a typed error.
- **FR-12 Honest capabilities.** The admin capability endpoint and feature matrix report
  false/blocked until the corresponding acceptance evidence exists. A configuration flag
  alone cannot turn a capability true.

### 3.2 Non-goals

- A from-scratch RDP client/server or a Node implementation of the RDP graphics pipeline.
- Direct exposure of TCP 3389 or guacd port 4822 to the internet.
- Native local drive mapping (the browser cannot see the user's `C:` drive).
- USB, webcam, smart-card, serial or TWAIN redirection. Guacamole documents audio,
  printing and disk redirection only; these other devices need native drivers and are out
  of scope.
- Silent printing to the user's local printer. Browsers cannot reliably enumerate or
  print to local printers without a dialog; Guacamole's documented model is PDF delivery.
- True multi-monitor RDP through Guacamole 1.6.x. The upstream feature is not released.
- Per-user Windows account provisioning or password synchronization with the portal.
- Windows licensing bypass, `termsrv.dll` patching, RDS grace-period resets or unlicensed
  concurrent sessions.
- A claim of TSplus parity or performance superiority. This document defines a path to
  measure, not a result.

### 3.3 Assumptions

- The operator can provide a licensed Windows Server RDS host and a separate Linux
  sidecar (or a container runtime) for guacd.
- The RDS host is patched, on a private network, and reachable only from the gateway.
- The operator accepts that the gateway and RDS host are new high-value attack surfaces
  and will fund hardening, monitoring and periodic review.
- Legal review resolves Ghostscript and any printer-driver licensing before distribution.
- The existing WebSocket frame transport remains the fallback for app-only sessions and
  is not removed by Phase 5.

---

## 4. Architecture options and recommendation

### 4.1 Option A — Apache Guacamole `guacd` + Node gateway (recommended)

> **Version note.** The parameter and feature statements in this document were checked
> against Apache Guacamole 1.6.0 (released 2025-06-22). Re-check the latest stable release,
> release notes and security advisories before pinning; do not assume that a future 1.7
> release is compatible with this design or that it includes multi-monitor support.

```
Browser
  └─ guacamole-common-js (vendored Apache source)
       └─ WSS /ws/rdp/:sessionId (one-time ticket, Origin, subprotocol)
            └─ Fastify gateway
                 ├─ validates ticket/session/user/app/policy
                 ├─ selects target and credentials server-side
                 ├─ opens TCP to guacd (private network; loopback where possible)
                 ├─ sends the Guacamole `select` instruction
                 ├─ relays Guacamole instructions + tunnel UUID/ping envelope
                 └─ audits and enforces limits
                      └─ guacd (Linux sidecar)
                           └─ RDP/TLS/NLA → Windows Server RDS / desktop
```

**Strengths**

- Mature RDP client (FreeRDP inside guacd) with clipboard, audio, microphone, printing and
  disk redirection.
- Apache-2.0 core; no per-connection royalty.
- The browser client is a known canvas renderer; no custom video codec.
- The Node gateway fits the existing Fastify/WS authorization and audit model.
- A missing guacd fails closed without affecting the existing frame transport.

**Costs and risks**

- New Linux sidecar and a second network hop; packaging and operations change.
- Guacamole protocol/tunnel implementation in Node is non-trivial (see §4.9).
- Guacamole's rendering is image/tile-based, not a low-latency video codec; measure it.
- No true multi-monitor in 1.6.x.
- Ghostscript licensing for printing.
- guacd/FreeRDP are native parsers of untrusted protocol data; isolation and patching are
  mandatory.
- Credentials must reach guacd; the gateway becomes a credential-handling component.

### 4.2 Option B — FreeRDP decode + custom WebRTC encoder bridge

```
RDP host → FreeRDP (native) → decoded surface → NV12/I420 → H.264/VP8 → WebRTC → browser
```

**Strengths:** lowest measured latency path; WebRTC audio/microphone is natural; no
Guacamole protocol.

**Costs:** we must build capture/encode, RTP/RTCP, ICE/STUN/TURN, congestion control,
input mapping, and every virtual channel ourselves. The WebRTC POC proves a 640×360 VP8
track, not a product media service. This is the largest engineering option and should not
be first.

### 4.3 Option C — FreeRDP decode + WebSocket tile encoding

Reuse the existing frame gateway shape: FreeRDP decodes, the bridge diffs tiles and sends
them over the authenticated WebSocket. **Strengths:** fits the current auth model and
client; no new media stack. **Costs:** no clipboard/audio/print/drive channels; bandwidth
and latency worse for video-like content; still requires a native FreeRDP integration.

### 4.4 Option D — Native FreeRDP sidecar on the user's machine

`sdl-freerdp.exe` runs locally and renders its own window. **Strengths:** full RDP
fidelity, zero browser work. **Costs:** not browser delivery; bypasses the portal's
server-side authorization and audit; cannot be the product's remote-access path. It is
only a trusted-desktop fallback, not Phase 5.

### 4.5 Option E — Commercial browser RDP gateway/SDK

A vendor product (for example a commercial HTML5 gateway or an OEM RDP SDK) could provide
channels and support. **Strengths:** support contract, possibly true multi-monitor.
**Costs:** procurement, per-user licensing, vendor lock-in, integration and security
review. Not evaluated here; keep as a fallback if Guacamole operations are unacceptable.

### 4.6 Decision matrix

Scores are relative engineering judgments, not benchmark results.

| Criterion | A Guacamole | B FreeRDP+WebRTC | C FreeRDP+WS | D Native sidecar | E Commercial |
|---|---|---|---|---|---|
| Browser delivery | Yes | Yes | Yes | No | Yes |
| RDP channels (clipboard/audio/print/drive) | Built-in | Must build | Must build | Native | Vendor-dependent |
| Time to first real session | Medium | High | High | Low | Medium |
| Latency potential | Medium | Best | Medium | Best | Vendor-dependent |
| Windows installer fit | Poor (Linux sidecar) | Medium (native) | Medium | Good | Vendor-dependent |
| License complexity | Medium (Ghostscript) | Medium (codecs) | Medium | Medium | Commercial |
| Maintenance burden | Medium | High | High | Low | Vendor |
| Multi-monitor | Not in 1.6 | Custom | Custom | Native | Vendor-dependent |
| Recommendation | **First** | Later if latency demands | Fallback | Not product | Fallback |

### 4.7 Recommendation

1. **Adopt Option A for the first RDP vertical slice.** Pin a Guacamole release, build
   guacd from source in a controlled Linux image, and integrate it behind the existing
   ticket/policy/audit model.
2. **Keep the WebSocket frame transport as the verified app-only path.** Do not replace it
   with Guacamole or WebRTC until a measured comparison exists.
3. **Do not start Option B until Option A is accepted or rejected on measured latency,
   channel fidelity and operational cost.** If Option B starts, reuse the ticket/policy
   model and the existing input protocol rather than creating a parallel authorization
   path.
4. **Keep Option D out of the product.** A native client may be an admin troubleshooting
   tool, but it must not bypass portal authorization.

### 4.8 Deployment topology

| Environment | guacd location | API location | Notes |
|---|---|---|---|
| Development | Docker Desktop/WSL2 container on the Windows dev host, or a small Linux VM | Windows dev host | Never expose guacd beyond loopback/private bridge |
| Lab acceptance | Dedicated Ubuntu 22.04/24.04 VM (2 vCPU, 4 GB RAM) on an isolated virtual switch | Windows host (existing) | This is the first supported topology for evidence |
| Production (small) | Dedicated Linux VM/appliance or container platform | Windows or Linux API host | Private network; no public 3389/4822 |
| Windows all-in-one installer | Not bundled | Existing Windows installer | Add an optional external gateway configuration later; do not claim guacd installation |

**Network rules (minimum):**

- Browser → API: HTTPS/WSS only (443).
- API → guacd: TCP 4822 over a private network or loopback; never public.
- guacd → RDS host: TCP 3389 (or the configured RDP port) over a private network.
- RDS host → internet: denied by default; only patching/approved egress.
- No route from browser to guacd or RDS.
- Egress allowlist on the API/gateway to the configured guacd and target hosts only.

### 4.9 Guacamole WebSocket tunnel: the part that is easy to get wrong

`guacd` speaks the Guacamole protocol over plain TCP. The browser's
`Guacamole.WebSocketTunnel` expects the **Guacamole WebSocket tunnel envelope**, not a raw
TCP byte pipe:

- The browser constructs `new WebSocket(tunnelURL + "?" + data, "guacamole")` and expects
  the first internal instruction to carry the tunnel UUID (`""` opcode, one argument)
  before it transitions to `OPEN`.
- The tunnel sends periodic internal `ping` instructions; the server must answer or the
  client marks the connection unstable/timed out.
- The server-side tunnel normally performs the `select` handshake with guacd using
  server-selected connection parameters and then relays instructions.

The stock `Guacamole.WebSocketTunnel` sends only the `guacamole` subprotocol and places
`data` in the query string. A product implementation should subclass the tunnel to carry
the one-time ticket in a WebSocket subprotocol (the repository already uses the
`npv1.<token>` pattern for session sockets) or use a very short-lived query token with
reverse-proxy query redaction. Do **not** put a reusable session cookie or a long-lived
token in the URL, and do not disable Origin checks just because the ticket is present.

A Node implementation therefore needs:

1. A ticket-authenticated WebSocket endpoint (`/ws/rdp/:sessionId`) with Origin checks and
   a short-lived, one-time ticket. Do not put a reusable session cookie in the URL.
2. A `select` instruction built **only** from server-side state; the browser cannot inject
   host/port/username/password/security/drive path.
3. A tunnel envelope layer that sends the UUID, handles internal ping/pong, enforces
   message size/rate limits, and closes cleanly.
4. A parser/relay that never concatenates untrusted strings into instructions and never
   logs instruction arguments that may contain clipboard or print data.
5. A guacd connection per session with an idle/absolute timeout and a kill path on
   revocation.

A raw `net.connect(4822).pipe(ws)` is not sufficient and must not be merged as a
"working" gateway.

### 4.10 Credential model

NetPlus portal identity is separate from the Windows identity that RDP authenticates.
There is no Windows account creation/linkage today (`docs/KNOWN_LIMITATIONS.md` item 20).
Options:

| Option | How it works | Pros | Cons | Recommendation |
|---|---|---|---|---|
| **A. Per-launch prompt** | The user enters the Windows username/password/domain in a dedicated dialog after portal authorization; the API passes them to guacd for that connection only | No stored Windows password; simple to reason about; works with local or domain accounts | A second credential prompt; password exists in API/guacd memory; phishing/UX risk | **First lab slice** |
| **B. Encrypted credential vault** | An admin or user stores Windows credentials encrypted with a KEK; the gateway decrypts per session | No prompt; automation-friendly | High-value secret store; rotation, recovery and audit complexity; DPAPI/KEK handling | Only after security review |
| **C. Domain SSO / Kerberos** | AD-integrated logon or certificate-based auth | Best UX and no password in the gateway | Requires AD/domain design, SPNs, delegation; not implemented | Long-term, separate project |
| **D. Reuse portal password** | Pass the portal password to RDP | No new prompt | Couples identities; leaks portal secret to another system; often wrong account | **Forbidden** |

Rules for any option:

- Never put a password in a URL, query string, ticket, audit row, browser storage or log.
- guacd connection parameters travel over a private/loopback link, not the public internet.
- Rate-limit credential attempts; lockout is enforced by the RDS host/AD, not only by the
  portal.
- Show the Windows account name and target host in the session UI so the user knows which
  identity is in use.
- Never use `disable-auth`, anonymous RDP, or `ignore-cert` in production.

### 4.11 Proposed application/host model (design only)

The existing `applications` table is agent-oriented (`executable_path`, `arguments`,
`working_directory`). RDP needs a separate execution mode rather than overloading those
fields:

- `applications.execution_mode`: `"agent"` (default) or `"rdp"`.
- For `rdp`:
  - `rdp_target_id` (server-side target record) or a normalized `rdp_host`/`rdp_port`
    owned by an admin.
  - `rdp_mode`: `"desktop"` or `"remoteapp"`.
  - `remote_app_program`, `remote_app_directory`, `remote_app_args` for RemoteApp.
  - `rdp_security`: `"nla"` (default), `"tls"`, `"negotiate"`; `"rdp"` only in an isolated
    lab with a written exception.
  - `rdp_cert_fingerprints`: pinned SHA-256 fingerprints; `ignore-cert` is forbidden in
    production.
- A separate `rdp_targets` table (or a typed `hosts.kind`) stores host, port, certificate
  fingerprints, RDS farm/gateway settings, and target health. Do not reuse the agent
  `hosts` row as if it were an RDS host.
- Existing assignments, schedules, deny precedence, instance limits and audit apply to
  the `rdp` application/desktop exactly as they do to agent applications.
- The launch response never returns the RDP host or credentials; it returns a one-time
  gateway URL/ticket.

### 4.12 Policy mapping (target)

| Policy | Guacamole RDP parameter | Enforcement point | Notes |
|---|---|---|---|
| `clipboard: disabled/read/write/readwrite` | `disable-copy`, `disable-paste` (and clipboard normalization) | Gateway builds params; RDS-side policy | Text only in the first slice; no image/file clipboard |
| `fileTransfer: disabled/upload/download/both` | `enable-drive`, `drive-path`, `disable-upload`, `disable-download` (confirmed in Guacamole 1.6.0 `settings.c`) | Gateway + per-session drive ACL | Not local drive; server-side directory |
| `printing` | `enable-printing`, `printer-name` | Gateway + guacd/Ghostscript | PDF download only; no local printer |
| `audio` | `disable-audio` (audio is enabled by default; set true when policy is false) | Gateway | Browser autoplay/consent still required |
| `microphone` | `enable-audio-input` | Gateway + browser permission | Default false; explicit consent |
| `multiMonitor` | Not supported in Guacamole 1.6.x | — | Agent-mode monitor selection only; do not map |
| `sessionRecording` | `recording-path`, `recording-name` | Gateway/guacd | Optional; storage/retention/consent must be designed |
| `allowedDirectories` | `drive-path` (single per-session path) | Gateway creates the path | Do not pass arbitrary host paths |
| `network: allow/deny` | RDS host firewall/network policy | Host/network | The gateway cannot enforce a remote app's network policy by itself |

---

## 5. Capability-specific designs

### 5.1 Browser RDP gateway and RDS host integration

**Target host baseline (lab):**

- Windows Server 2022 Evaluation, Desktop Experience, fully patched.
- RD Session Host role for multi-user tests; RD Licensing role with a documented grace
  period or purchased RDS CALs.
- NLA enabled; a valid TLS certificate for the RDS listener; no self-signed certificate
  in production unless pinned and explicitly accepted.
- Two non-admin test users; no domain admin; no local admin for daily use.
- RemoteApp collection for app publishing tests; full desktop for baseline tests.
- RDS host on an isolated VLAN; only guacd can reach 3389.

**Session flow:**

1. User opens the portal and selects an RDP-published application/desktop.
2. API evaluates access (deny by default; explicit deny wins; schedule; instance limit)
   and creates a `sessions` row with `transport = "rdp-gateway"`.
3. API mints a one-time gateway ticket bound to session/user/app/target/gateway, TTL
   ≤ 60 seconds, stores its JTI, and returns a gateway URL (no host, no credentials).
4. Browser opens the WSS endpoint with the ticket (subprotocol or one-time query; see
   §4.9). The gateway validates the ticket, origin, session state and host/gateway health.
5. Gateway resolves the credential model (§4.10), builds the `select` parameters from
   server-side records, connects to guacd, and relays the Guacamole protocol.
6. guacd connects to the RDS host with NLA/TLS, authenticates, and renders.
7. Input, clipboard, audio, print and drive channels are enabled only if policy allows;
   each action is audited.
8. On disconnect, revocation, timeout or policy change, the gateway closes the guacd
   socket, marks the session ended, and audits the reason. A reconnect requires a new
   ticket; transparent guacd reconnect is not assumed.

**RDS farm / RD Gateway:**

- First slice: one RDS host (or one RemoteApp collection) per target record.
- Later: Guacamole's `load-balance-info`/gateway parameters or an external broker. Do not
  claim farm support until tested.
- Do not confuse the Guacamole gateway with Microsoft RD Gateway. Microsoft RD Gateway is
  a separate RDP-over-HTTPS role; Guacamole connects to the RDS host directly in this
  design.

**Licensing:** see §7.2. The lab must record the RDS grace-period state and must not reset
it to extend testing. Production requires Windows Server CALs and RDS CALs (per user or
per device) or an appropriately licensed VDI/VM isolation model.

**Acceptance:** a real browser session to a licensed Windows Server host authenticates,
renders the desktop/RemoteApp, accepts mouse/keyboard, handles a resize, copies text in
both directions within policy, disconnects cleanly, leaves no guacd/RDP process, and
produces audit events. A dead target, bad credential, expired ticket, replayed ticket,
wrong user, wrong origin, disabled policy and missing guacd must all fail closed.

### 5.2 Remote printing (PDF/virtual printer pipeline)

**Recommended pipeline (RDP mode):**

```
Remote app prints → redirected Guacamole printer (RDPDR) → guacd receives PostScript
→ Ghostscript converts to PDF → Guacamole file stream → browser download
```

Guacamole's documented behavior: printing is disabled by default; `enable-printing` turns
on a virtual printer; the RDP server sees `printer-name`; guacd requires `gs` on `PATH`;
the user receives a PDF, not a job on a local printer. This is the closest lawful match to
the TSplus "universal printer" idea without writing a Windows printer driver.

**Design decisions:**

- Printing is opt-in per application and per deployment. The default is false.
- PDFs are delivered as a browser download; no automatic open, no automatic local print,
  no silent print. The UI explains that it is a PDF.
- Enforce maximum PDF size, page count (where available), per-session print count and
  retention. Store PDFs only in a short-lived spool, not in PostgreSQL.
- `print_jobs` may be used for metadata/status/audit, but it is not evidence of a working
  pipeline until rows are written by a real print path and the PDF is delivered.
- Persian text, right-to-left layout, fonts and paper sizes must be in the acceptance
  matrix; a PDF that loses Persian shaping is a failure.
- Scan or sandbox PDFs if the deployment handles hostile documents. Guacamole/Ghostscript
  are parsers of untrusted print data; keep them patched and isolated. Do not claim
  antivirus/DLP unless it is installed and tested.

**Alternative (agent mode, not first choice):** install a PDF printer driver on the
Windows host with a fixed output folder, watch the folder in the agent, and upload the PDF
through the existing file-transfer token flow. This needs a signed/licensed driver,
per-session output configuration, cleanup, and a real application print test. It does not
use Guacamole and is not part of the RDP gateway slice.

**Licensing gate:** Ghostscript is AGPL-3.0 or commercial. Do not bundle the AGPL build in
a proprietary installer or SaaS without legal review. Options: (a) purchase an Artifex
commercial license; (b) require the operator to install Ghostscript separately and accept
the AGPL obligations; (c) use a licensed PDF-printer SDK instead. See §7.3.

**Acceptance:** Notepad and a real word processor print a document with Persian and Latin
text; the browser receives a valid PDF with the expected page count; the remote print
dialog shows the redirected printer name; a print when `enable-printing=false` or `gs` is
missing fails with a clear error, not a fake success; audit records the job without
document content; spool cleanup runs.

### 5.3 Audio output and microphone

**RDP mode (recommended first implementation):**

- Audio output: Guacamole's RDP audio channel (RDPSND) sends PCM to the browser; the
  browser plays it through Web Audio. This is not WebRTC and does not need TURN.
- Microphone: `enable-audio-input=true` uses the RDP `AUDIO_INPUT` channel. The browser
  captures PCM with `getUserMedia` (HTTPS required except localhost) and sends it through
  the Guacamole tunnel. Guacamole 1.5.5 had a microphone regression; 1.6.0 fixed it
  (`GUACAMOLE-1940`). Pin a version with the fix.
- Both are off by default. Policy must allow them; the user must grant browser permission;
  the session UI shows a clear microphone/audio indicator and a mute control.
- Audio autoplay is blocked by browsers until a user gesture; provide an explicit
  "Enable sound" control rather than assuming playback.
- Do not record audio by default. If recording is ever added, it needs explicit consent,
  retention and audit, like screen recording.

**Agent mode (non-RDP):**

- There is no audio channel today. Adding one requires WASAPI loopback capture in the
  agent, an encoder/packetizer, a media transport (WebSocket PCM or WebRTC) and browser
  playback. That is a separate media project, not a policy flag.
- Do not reuse the Guacamole audio path for agent sessions; they are different transports.

**Acceptance:** a remote system sound and an application sound play in the browser within
a measured latency; the user can mute; disabling audio in policy produces silence and an
audit event; microphone input is audible in a remote recording app only when policy and
browser permission allow; denying permission leaves the session usable without mic; no
audio is captured when the policy is false.

### 5.4 Multi-monitor selection

**What is realistically implementable now (agent mode):**

- Enumerate monitors with `Monitor.all()` and expose a server-side/admin-selected
  `monitorIndex` for desktop sessions.
- Validate the index against the current monitor list; fail closed if the monitor is
  missing or changed.
- Capture only the selected monitor; keep input normalized to that monitor's rectangle.
- Handle negative coordinates, DPI scaling (100/125/150/200%), rotation, and monitor
  hot-plug. Test on real hardware and virtual displays.
- Do not capture all monitors by default. Capturing a second monitor can expose content
  the user did not intend to share; require explicit selection and show which monitor is
  being captured.

**What is not implemented / not claimed:**

- True RDP multi-monitor (the remote OS sees multiple independent monitors with correct
  taskbar/maximization behavior). Guacamole 1.6.x does not support it; `GUACAMOLE-288` is
  an open upstream issue, with a pull request targeted at a future release. Do not patch a
  pre-release fork into production to fake it.
- A composite "all monitors in one canvas" mode. It is technically possible to compose
  images, but input mapping, DPI, gaps and privacy make it a separate feature; it is not
  true multi-monitor either.
- Per-monitor browser windows/tabs.

**Acceptance (agent mode):** a desktop session can select monitor 1 and monitor 2; the
captured image matches the selected monitor; a click at a known coordinate lands on the
expected UI element; 125% and 150% DPI work; unplugging the selected monitor fails closed
or prompts reselection; the audit log records the selection. No RDP multi-monitor claim is
made.

### 5.5 Drive redirection

**Recommended RDP-mode design:**

- Use Guacamole's `enable-drive` with a **per-session** `drive-path` under a dedicated
  root, not a shared directory and not an arbitrary host path.
- The remote RDP session sees a redirected drive name (for example `NetPlus Session`); it
  is a virtual drive backed by the guacd host directory, not the user's local `C:`.
- Browser upload/download uses Guacamole's file transfer UI, with direction controls
  (`disable-upload`/`disable-download`; confirmed in Guacamole 1.6.0 `settings.c`).
- Enforce quota, filename/extension policy, size limits, active-transfer limits, cleanup
  on session end, and per-session ACLs. Reject traversal/symlinks using canonical paths.
- Treat all files as untrusted: no auto-execution, no auto-open, no macro execution. If
  antivirus/DLP is required, integrate a scanner and do not claim it until tested.
- Audit upload/download request, denial, completion, failure and cleanup without file
  content.

**Relationship to the existing file transfer:** both are server-mediated, but they are
different features. `docs/FILE_TRANSFER.md` uses API/agent one-time tokens and a
per-session folder; it gives the remote app no drive. Guacamole drive redirection uses the
RDPDR virtual channel and a guacd-side directory. Do not merge the two implementations or
advertise one as the other. They may share policy field names and audit categories, but
the code paths and threat models differ.

**Not implemented:** mapping the user's local drive, drive letters from the browser,
Open/Save dialog integration into the user's local filesystem, offline drive access,
cross-session persistent drives, and malware/DLP scanning.

**Acceptance:** a file uploaded through the session appears in the remote virtual drive;
a file saved to the drive can be downloaded; a path outside the session root is denied; a
quota overflow fails cleanly; a disconnected session cannot access the drive; cleanup
removes the directory; audit records the transfer.

### 5.6 File clipboard and CF_HDROP

**What CF_HDROP is:** a Windows clipboard format containing a list of file paths
(`HDROP`). It is how Explorer implements "copy files" and "paste files". It is not text,
not an image, and not a browser API.

**Browser reality:** the standard Clipboard API can read/write text and some image types;
it cannot reliably write an arbitrary file list to the operating system clipboard, and
browsers do not expose the local filesystem path of a pasted file. A web page can accept
`File` objects from a paste/drop event or a file picker, but it cannot silently place
those files into the OS clipboard for another application. Therefore a true
browser↔remote file clipboard is not a simple feature.

**Narrow, honest design (agent mode only, later):**

- **Remote → browser:** the agent reads `CF_HDROP` only for files inside policy-allowed
  directories or the per-session folder, verifies size/type, and offers them as downloads
  through the existing one-time transfer flow. This is a "download files copied in the
  remote session" action, not a native paste into the local desktop.
- **Browser → remote:** the user explicitly selects files in the session UI; the API
  uploads them to the per-session folder; the agent sets `CF_HDROP` to those confined
  paths so the remote application can paste them. The browser cannot trigger an OS-level
  `Ctrl+V` into the remote app; the user pastes in the remote app.
- Enforce filename/extension/size policy, no arbitrary paths, no symlinks, no overwrite
  without consent, audit, and cleanup. Do not auto-open or execute files.
- Do not claim image clipboard, rich-text clipboard, or native file copy/paste parity.

**RDP mode:** Guacamole's clipboard support is text; file exchange is the virtual drive
(§5.5), not CF_HDROP. Do not implement a parallel CF_HDROP channel into guacd unless a
real virtual-channel design is built and tested.

**Acceptance (if implemented):** copying a file in a remote app and choosing "download
copied files" yields the same bytes; selecting a local file and choosing "copy to remote
clipboard" lets the remote app paste it; a path outside policy is denied; a 100 MB file is
rejected by policy; audit records the action; no file content appears in logs.

### 5.7 What can be built in Node/Fastify vs what needs native/RDP gateway work

| Concern | Node/Fastify/WebSocket codebase | Needs native/RDP gateway or OS driver |
|---|---|---|
| Authorization, tickets, policy, audit | Yes | — |
| Session lifecycle and revocation | Yes | — |
| WebSocket relay and backpressure | Yes | — |
| Guacamole protocol `select` and tunnel envelope | Yes, but must be implemented and tested | guacd does the RDP decode |
| Browser canvas, input mapping, clipboard text | Yes (with vendored Guacamole client) | — |
| RDP graphics/orders/bitmap cache | No | FreeRDP inside guacd |
| Clipboard virtual channel (CLIPRDR) | No | guacd/FreeRDP |
| Audio output/microphone (RDPSND/AUDIO_INPUT) | Browser playback/capture only | guacd/FreeRDP |
| Printing (RDPDR + PostScript→PDF) | PDF delivery/audit only | guacd + Ghostscript |
| Drive redirection (RDPDR) | Per-session directory/quota/audit | guacd/FreeRDP |
| True multi-monitor RDP | No | FreeRDP/RDP display channel; not in Guacamole 1.6 |
| USB/webcam/smart-card/serial | No | Native drivers/vendor SDK |
| Windows user sessions / RDS CALs | No | Windows Server RDS + Microsoft licensing |
| CF_HDROP (agent mode) | API/agent orchestration possible | Win32 clipboard/HDROP handling in the agent |
| Audio in agent mode | Browser playback possible | WASAPI loopback/mic capture + media transport |

---

## 6. Threat model and security controls

### 6.1 Assets

- Portal user identity, session cookies, CSRF tokens, MFA secrets.
- RDP/Windows credentials and any credential-vault keys.
- Gateway tickets and guacd connection parameters.
- Remote screen pixels, clipboard text, printed documents, uploaded/downloaded files.
- Audio/microphone streams.
- RDS host integrity, domain/local accounts, and the private network.
- Audit trail and configuration.

### 6.2 Actors and trust boundaries

Actors: anonymous internet user, authenticated portal user, administrator, security
administrator, helpdesk, compromised RDP application, malicious user on the RDS host,
network attacker, insider administrator, dependency/upstream attacker.

Trust boundaries:

1. Browser ↔ TLS reverse proxy.
2. Reverse proxy ↔ NetPlus API.
3. API ↔ guacd (new).
4. guacd ↔ RDS host (new).
5. RDS host ↔ remote applications/files/devices.
6. API ↔ PostgreSQL.
7. Admin UI ↔ admin API.
8. Build pipeline ↔ gateway/guacd/FreeRDP/Ghostscript artifacts.

### 6.3 STRIDE summary (Phase 5 specific)

| Threat | Example | Controls | Residual |
|---|---|---|---|
| **Spoofing** | Stolen gateway ticket; fake guacd; rogue RDS host | One-time signed ticket bound to session/user/app/target/gateway; TLS to guacd or private network; RDS certificate pinning; NLA; host key/fingerprint allowlist | A compromised control plane can mint tickets; a compromised guacd is game over |
| **Tampering** | Browser changes select parameters; MITM on guacd link; malicious print job | Server-side select only; no browser host/port/credential input; private/loopback guacd link; TLS where supported; input validation; pinned versions | guacd/FreeRDP parser vulnerabilities; Ghostscript parser vulnerabilities |
| **Repudiation** | User denies printing/downloading a file; admin denies revocation | Audit every request/allow/deny/connect/print/file/audio/monitor/close; actor/IP/session; no content | No WORM/SIEM export yet |
| **Information disclosure** | Wrong monitor captured; clipboard leak; drive path traversal; print PDF to wrong user; audio hot mic | Explicit monitor selection; clipboard/drive/print/audio policy; per-session directory; owner-bound session/ticket; mute/consent indicators; no logs of content | A compromised RDS host can show any content the Windows user can access; no OS isolation |
| **Denial of service** | guacd fork bomb; huge print job; clipboard flood; many sessions | Per-user/IP/session limits; max sessions per gateway; message size/rate limits; print size/page caps; idle/absolute timeouts; health checks/kill switch | Native parser CPU/memory exhaustion; no global DDoS protection |
| **Elevation of privilege** | Browser selects a different RDP target; user accesses an unassigned desktop; drive path escape; shell escape in RDP | Deny-by-default authorization; server-side target; signed ticket; canonical path checks; RDS least privilege/AppLocker; no admin accounts | RDP gives the Windows user their full desktop privileges; OS isolation is separate (B-05) |
| **Session hijacking** | Steal WSS ticket; reuse after disconnect; CSRF on ticket mint | Short TTL, one-time JTI, origin check, no URL cookie, session revocation, bind to auth session, rate limit | Open WSS may survive logout until closed; test force-close |
| **Supply chain** | Compromised guacd/FreeRDP/Ghostscript build | Build from pinned source, verify hashes/signatures, SBOM, CVE monitoring, least-privilege container, no unsigned nightly in production | No maintained CVE programme/pentest yet |

### 6.4 Mandatory controls

1. **Deny by default.** No assignment = no launch. Explicit deny beats allow. An RDP app
   with no RDP target or no credential model cannot launch.
2. **Server-side target selection.** The browser cannot choose host, port, username,
   domain, security mode, drive path, printer name or monitor. The gateway loads these
   from admin-managed records.
3. **Ticket binding and replay defense.** Signed ticket with `v`, `typ`, session, user,
   app, target, gateway, `iat`, `exp`, `jti`. One-time JTI store. TTL ≤ 60 seconds.
   Reject wrong session/user/target/gateway/origin/expiry/replay.
4. **No credentials in URLs, tickets, logs or audit.** Password only in the guacd
   connection path; redact instruction arguments that may contain secrets or content.
5. **Guacd isolation.** Run as a dedicated low-privilege user/container; no shell; read-only
   root filesystem where possible; seccomp/AppArmor; no public port; egress only to
   configured RDS targets; CPU/memory/process limits; restart policy; health check.
6. **RDS hardening.** NLA, TLS certificate validation/pinning, no `ignore-cert` in
   production, least-privilege users, no local admin, AppLocker/WDAC, patching, session
   timeouts, restricted logon, separate VLAN, firewall allowlist.
7. **Clipboard policy.** Text-only first; size cap; direction control; no image/file
   clipboard claim; audit enable/disable; do not log clipboard content.
8. **Printing policy.** Off by default; size/page/session caps; PDF only; no auto-open/auto-
   print; scan/sandbox if hostile documents are in scope; Ghostscript patched/isolated.
9. **Drive policy.** Per-session directory; canonical path containment; no symlinks;
   quota; extension/size limits; cleanup; no auto-execution; malware disclaimer.
10. **Audio/mic privacy.** Off by default; explicit policy and browser permission; visible
    indicator; mute; audit start/stop; no background capture; no recording by default.
11. **Monitor privacy.** Explicit selection; show which monitor; do not capture all by
    default; fail closed on hot-plug ambiguity.
12. **Rate/size limits.** Max concurrent RDP sessions per user/IP/gateway; max instruction
    size; input rate; print/file quotas; idle/absolute timeouts; credential attempt rate.
13. **Audit.** Every sensitive action with actor, IP, session, app/target, decision, reason
    and timestamp. Never content/secrets.
14. **Kill switch.** An admin can disable the RDP gateway globally or per host; new
    sessions fail closed and existing sessions are terminated with audit.
15. **Capability honesty.** `rdpCompatibilityTransport`, `remotePrinting`, `audioRedirection`,
    `microphoneRedirection`, `multiMonitor` remain false until evidence is recorded. A
    config flag cannot flip them.

### 6.5 Credential-handling rules

- Prefer per-launch prompt for the first slice; do not store Windows passwords by default.
- If a vault is added: envelope encryption with a KEK outside the database; per-record
  nonce; key rotation; access audit; no plaintext backups; no secrets in logs/crash dumps;
  memory zeroization is best-effort only in Node and must be documented as residual.
- Do not pass credentials through guacd command-line arguments. Guacamole's protocol
  parameters are sent over the guacd socket; keep that socket private.
- Never allow `disable-auth`; never allow anonymous RDP; never use `ignore-cert` in
  production.
- Show the Windows account and target in the UI; do not silently use a shared service
  account for multiple users unless the product explicitly offers that weaker model.

### 6.6 RDS host hardening checklist

- Windows Server (not Windows 11) for multi-user RDS; correct RDS CALs.
- NLA required; TLS certificate valid and pinned; no RDP security layer downgrade.
- Users are non-admin; no domain admin; restricted groups; local logon rights reviewed.
- AppLocker/WDAC allowlists for published apps; no PowerShell/cmd for ordinary users.
- Windows Firewall: 3389 only from guacd; no inbound from browser network.
- Session timeouts: idle/disconnect/active; forced logoff; no orphan sessions.
- Patching and EDR; no internet browsing profile; separate VLAN.
- Printer redirection, drive redirection, clipboard and audio controlled by policy.
- Audit log forwarding to a central collector; time sync.
- No `termsrv.dll` patch, no activation bypass, no license grace reset.

### 6.7 Audit events (minimum)

`rdp.launch_requested`, `rdp.launch_allowed`, `rdp.launch_denied`, `rdp.ticket_rejected`,
`rdp.gateway_connected`, `rdp.gateway_failed`, `rdp.session_ended`, `rdp.auth_failed`,
`rdp.print_requested`, `rdp.print_completed`, `rdp.print_failed`, `rdp.file_uploaded`,
`rdp.file_downloaded`, `rdp.file_denied`, `rdp.audio_enabled`, `rdp.audio_disabled`,
`rdp.microphone_enabled`, `rdp.microphone_disabled`, `rdp.monitor_selected`,
`rdp.policy_changed`, `rdp.gateway_disabled`.

Never log clipboard content, file content, document text, audio, passwords, tickets or
guacd instruction arguments that may contain them.

### 6.8 Residual risks

- guacd/FreeRDP/Ghostscript are native parsers of untrusted data; a memory-safety flaw can
  compromise the gateway. Isolate, patch and monitor.
- RDP gives the authenticated Windows user their full desktop privileges. This is not
  OS-level application isolation; B-05 remains open.
- The gateway holds credentials/decrypted secrets briefly in memory; Node cannot reliably
  zeroize.
- The control plane is a single high-value target; a compromise can mint tickets. HA and
  separation of duties remain future work.
- No independent penetration test or maintained CVE programme exists yet.
- Browser canvas and clipboard behavior vary by browser; test the matrix.
- Audio/mic consent depends on browser/OS indicators; the product must not claim more.

---

## 7. Licensing and legal constraints

### 7.1 Component licenses

| Component | License | Obligations / decision |
|---|---|---|
| Apache Guacamole (`guacd`, `guacamole-common-js`) | Apache-2.0 | Include LICENSE/NOTICE; do not use Apache trademarks to imply endorsement; review bundled third-party notices |
| FreeRDP (inside guacd) | Apache-2.0 | Include license/notices; build from a pinned source/tag; the current Windows nightly is unsigned and build-only |
| Ghostscript (printing) | AGPL-3.0 **or** Artifex commercial | **Do not bundle AGPL Ghostscript in a proprietary installer/SaaS without legal review.** Buy a commercial license, require operator-provided Ghostscript with AGPL acceptance, or use a licensed PDF printer SDK |
| Windows Server / RDS | Microsoft commercial | Windows Server licenses + RDS CALs (per user/device) for multi-user; 120-day grace period before CALs are enforced; no bypass |
| Windows client OS | Microsoft commercial | Windows 10/11 is single-session; not an RDS host for multiple independent users |
| Printer driver (alternative path) | Vendor | Signed driver, distribution rights, per-session configuration |
| WebRTC codecs (future) | Opus/VP8 royalty-free; H.264 patent pool | Review before shipping H.264/AAC; prefer Opus/VP8 where possible |
| Fonts (Persian PDFs) | OFL/vendor | Embedding/redistribution terms; test PDF embedding |
| VibeFarsi components | Vendor terms | Existing project obligation; not changed by Phase 5 |

### 7.2 Microsoft RDS licensing

- Each user/device connecting to an RD Session Host on Windows Server needs an RDS CAL
  (per user or per device), in addition to the Windows Server CAL.
- There is a **120-day licensing grace period** during which no license server is required.
  Once it ends, clients must have a valid RDS CAL. The lab may use the grace period for
  evaluation, but must record the grace state and must not reset it to extend testing.
- A production deployment must install/activate an RD Licensing server and configure the
  session host to use it. The customer's Microsoft agreement is the operator's
  responsibility.
- Windows 10/11 client OS is single-session; it is not a multi-user RDS host. Use Windows
  Server for concurrent users, or VM-per-user isolation with correct licensing.
- Do not patch `termsrv.dll`, bypass session limits, bypass activation, or use unlicensed
  RDS. NetPlus does not implement or endorse such modifications.
- The Windows Server 2022 Evaluation ISO already downloaded for `NP-LAB-BASE` is for
  isolated evaluation; do not present it as a production license.

### 7.3 Ghostscript: the printing blocker

Guacamole's RDP printing requires `gs` (Ghostscript) to convert PostScript print jobs to
PDF. Artifex's published terms:

- AGPL-3.0 is for open-source use; distributing it in a closed-source/proprietary product
  or providing it as a SaaS generally requires a commercial license.
- The AGPL has network-use and source-disclosure obligations. A separate-process call does
  not automatically avoid them; treat distribution/SaaS as a legal review item.
- Options:
  1. **Commercial Artifex license** — cleanest for a proprietary product; budget and
     contract required.
  2. **Operator-provided Ghostscript** — do not bundle; document the AGPL obligations and
     require the operator to accept them. This may still be unacceptable for a commercial
     offering; legal review required.
  3. **Alternative PDF pipeline** — a licensed virtual printer SDK or a PDF printer driver
     that outputs PDF directly, avoiding Ghostscript. This shifts the license/cost to the
     driver vendor and requires a signed driver and real print tests.
- Until a decision is recorded, `remotePrinting` and `virtualPrinter` remain false and
  printing must not be advertised. Do not add Ghostscript to the installer or Docker image
  as a "convenience" without the license decision.

### 7.4 Supply chain and code signing

- Pin Guacamole, FreeRDP and Ghostscript versions and hashes. Build from source in a
  controlled image; do not ship the unsigned FreeRDP nightly in production.
- Produce an SBOM for the gateway image and update it on dependency changes.
- Monitor CVEs for guacd/FreeRDP/Ghostscript; the current project has no maintained CVE
  programme (`docs/KNOWN_LIMITATIONS.md`).
- Sign gateway/agent artifacts where applicable. The current installers are unsigned;
  Phase 5 does not change that.
- Keep Apache LICENSE/NOTICE and third-party notices in the image and installer payloads.
- Do not copy TSplus proprietary code/assets. Runtime reference analysis remains isolated
  and license-compliant.

### 7.5 Legal review gate

Before any commercial distribution or public SaaS:

- [ ] Guacamole/FreeRDP notices reviewed.
- [ ] Ghostscript license decision recorded (commercial, operator-provided, or alternative).
- [ ] Windows Server/RDS CAL model documented for the target customer.
- [ ] Printer driver (if any) signed and redistributable.
- [ ] Codec patent review (if WebRTC/H.264/AAC is added).
- [ ] Privacy review for audio/microphone, clipboard, drive and session recording.
- [ ] Export/crypto review if the deployment crosses jurisdictions.

This is engineering guidance, not legal advice.

---

## 8. Milestones, file/module boundaries, test lab, and acceptance criteria

### 8.1 Milestone overview

Durations are relative (S/M/L), not commitments. Every milestone ends with evidence, not
just code.

| ID | Milestone | Size | Depends on | Exit criterion |
|---|---|---|---|---|
| **M0** | Design, legal, lab plan | S | This document | Decisions recorded for gateway option, credential model, Ghostscript, lab owner |
| **M1** | Licensed lab baseline | M | M0; RAM/disk/VM | Windows Server RDS host boots, NLA login works, 2 users, snapshots, license state recorded |
| **M2** | guacd sidecar | M/L | M1; Linux VM/container | Pinned guacd + FreeRDP build starts, health check, loopback-only, version/hash recorded |
| **M3** | Node gateway + browser client | L | M2 | Real browser RDP session renders and accepts input through ticket auth; negative tests pass |
| **M4** | App model, policy, admin, audit | M | M3 | RDP app/desktop publish/assign/launch/deny/audit works; capabilities still false until M10 |
| **M5** | Printing | M | M3; Ghostscript decision | Real app prints to PDF in browser; limits/audit/cleanup; negative tests |
| **M6** | Drive redirection | M | M3 | Per-session virtual drive upload/download; path/quota/cleanup tests |
| **M7** | Audio output + microphone | M/L | M3; audio devices | Sound plays; mic works with consent/policy; mute/deny tests; latency measured |
| **M8** | Multi-monitor selection | S/M | M1 (agent mode) | Monitor 1/2 selection, DPI, input mapping, hot-plug fail-closed |
| **M9** | CF_HDROP file clipboard (optional) | M/L | M6/M8; security review | Remote→browser and browser→remote file actions confined to policy; no native clipboard claim |
| **M10** | Hardening and acceptance | L | M1–M9 | Security tests, load/latency report, docs, feature matrix, no open critical findings |

### 8.2 M0 — Design, legal, lab plan

**Deliverables**

- This document approved by engineering/security/ops.
- Decision record: Option A vs B vs E; credential model A/B/C; Ghostscript path; Linux
  sidecar ownership.
- Lab topology and budget (VMs, RAM, disk, licenses, test devices).
- Threat model review; data-retention/privacy review for print/drive/audio.
- No product code changes beyond documentation/flags that fail closed.

**Exit criteria**

- Named lab owner and test host.
- Written acceptance that no RDP/printing/audio claim is made until M10.
- Legal review ticket opened for Ghostscript and RDS CALs.

### 8.3 M1 — Licensed lab baseline

**Lab topology**

```
[Isolated virtual switch 10.50.0.0/24, no internet after setup]
  ├─ NP-API (Windows 11 dev host or Windows Server) 10.50.0.10
  ├─ NP-GUACD (Ubuntu 22.04/24.04, 2 vCPU/4 GB/40 GB) 10.50.0.20
  ├─ NP-RDS (Windows Server 2022 Eval, 4 vCPU/8 GB/60 GB) 10.50.0.30
  └─ Test client (Chrome/Edge/Firefox) 10.50.0.40
```

**Requirements**

- Windows Server 2022 Evaluation, Desktop Experience, patched; RDS Session Host role;
  RD Licensing role; NLA; TLS certificate; two non-admin users.
- RDS grace period recorded (`GetGracePeriodDays`); no reset. Production CALs not required
  for the isolated evaluation, but the limitation is documented.
- Snapshots: `clean-os`, `post-rds`, `pre-test`; restore between destructive tests.
- Network: only API→guacd:4822 and guacd→RDS:3389 allowed; no browser→guacd/RDS; no
  internet; DNS/time sync.
- Test apps: Notepad, a word processor with Persian support, an audio player, a
  print-capable app, a file manager.
- Audio: physical headset/speakers and microphone; a virtual audio cable only if licensed
  and documented.
- Multi-monitor: two virtual/physical displays; 100/125/150% DPI; negative coordinates.

**Current blocker:** the existing host has ~1.9–2.4 GB free RAM, below the 2.5 GB floor for
`NP-LAB-BASE`; running Windows Server + Linux + host concurrently needs more RAM. Use a
separate lab machine/cloud lab or free resources; do not claim lab acceptance on the
current host until it boots and is snapshotted.

**Exit criteria**

- `mstsc`/FreeRDP native client logs in with NLA from the lab network.
- Two users can have independent sessions, or the single-session limitation is recorded
  and the test scope is reduced honestly.
- License/grace state and snapshots recorded in `docs/` evidence.

### 8.4 M2 — guacd sidecar

**Build**

- Ubuntu 22.04/24.04; build Guacamole server from a pinned release/tag with FreeRDP 3.x
  and the RDP plugin; include `libguac-client-rdp`.
- Install only required protocol plugins; disable SSH/VNC/Telnet if not needed (reduce
  attack surface).
- Run as a dedicated user/container; read-only root; no shell; CPU/memory limits; health
  check; log to stdout with no credentials.
- Bind to loopback or a private interface; firewall allowlist API only.
- Pin hashes and record versions in `docs/PHASE5_GUACD_BUILD.md` (future evidence doc).
- Printing: do not install Ghostscript until the license decision; if installed for lab,
  mark it lab-only and do not bundle.

**Exit criteria**

- `guacd -v` reports the pinned version; a TCP health check from the API succeeds.
- API can open a TCP connection; no public port; `nmap` from the browser network cannot
  reach 4822.
- A malformed/oversized instruction does not crash guacd; restart policy works.
- Build provenance/hashes recorded.

### 8.5 M3 — Node gateway and browser client

**Proposed files (not created by this design):**

```
apps/api/src/transport/rdp-gateway/
  gateway-ticket.ts          # mint/verify one-time ticket; JTI store
  guacd-client.ts            # TCP connect, select, instruction parser/relay
  tunnel-envelope.ts         # WebSocket tunnel UUID, ping/pong, limits
  connection-params.ts       # server-side target/credential/policy -> guacd args
  session-bridge.ts          # WS <-> TCP lifecycle, backpressure, close
  errors.ts                  # typed fail-closed errors
apps/api/src/routes/rdp.ts   # WSS route + ticket mint endpoint
apps/web/src/session/RdpSession.tsx
apps/web/src/vendor/guacamole-common-js/   # vendored Apache source + LICENSE/NOTICE
packages/shared/src/rdp.ts   # proposed schemas/types
tests/unit/rdp-gateway-*.test.ts
tests/integration/rdp-gateway.test.ts
```

Do not add an unmaintained npm repack as the primary client. Vendor the Apache
`guacamole-common-js` source/artifact from the pinned Guacamole client tag, record its
version/hash and license, and keep it under the project's review process (similar to the
vendored VibeFarsi components). This design intentionally does not modify
`package.json`/`pnpm-lock.yaml`.

**Implementation notes**

- Reuse the existing auth context and audit helpers; do not create a second auth system.
- Use a dedicated ticket key or the existing control signing key with a distinct `typ`;
  do not reuse launch tickets verbatim.
- Enforce Origin, session ownership, policy, target allowlist and gateway health before
  opening guacd.
- Implement the tunnel envelope, not raw piping.
- Limit instruction size (e.g., 1 MB), input rate, idle time and session duration.
- Redact clipboard/print/file arguments from logs.
- Fail with typed errors: `rdp_gateway_disabled`, `rdp_ticket_invalid`, `rdp_ticket_replayed`,
  `rdp_target_denied`, `rdp_guacd_unavailable`, `rdp_auth_failed`, `rdp_policy_denied`.

**Exit criteria**

- Real browser session to the lab RDS host renders and accepts mouse/keyboard.
- Text clipboard both directions within policy; denied when policy disables.
- Disconnect/revocation closes the guacd connection; no orphan processes.
- Expired/replayed/wrong-user/wrong-origin tickets rejected.
- Direct guacd access from the browser network fails.
- No credential in logs/audit/URLs.

### 8.6 M4 — App model, policy, admin, audit

**Scope**

- Add `execution_mode`/RDP target model (migration + Zod schemas + admin UI).
- Publish an RDP desktop or RemoteApp; assign users/groups; deny/schedule/instance limits.
- Map policy to guacd params; enforce at launch and on change.
- Capability endpoint remains false for RDP until M10 acceptance; admin can see "blocked"
  reasons and prerequisites.
- Audit all RDP actions.

**Exit criteria**

- Unassigned user cannot launch; explicit deny wins; outside schedule denied; instance
  limit enforced; revocation terminates.
- Admin cannot enter a browser-supplied target; validation rejects malformed host/port.
- A policy change (disable clipboard/printing) affects a new session and, where possible,
  terminates/re-evaluates the active one.
- No fake "connected" state: the UI only shows connected after the gateway reports ready.

### 8.7 M5 — Printing

**Scope**

- Decide Ghostscript path (§7.3).
- Enable Guacamole printing per app; per-session PDF delivery; size/page/count caps;
  retention cleanup; audit.
- Optionally write `print_jobs` metadata; never store document content in PostgreSQL.
- Browser UI: download PDF, no auto-open/auto-print; show printer name and policy.
- Persian/RTL/font test.

**Exit criteria**

- Real app print produces a valid PDF with correct pages and Persian text.
- Printing disabled or `gs` missing fails with a clear error.
- Oversize/too many jobs rejected; spool cleaned; audit rows contain no content.
- No local printer is silently used.

### 8.8 M6 — Drive redirection

**Scope**

- Per-session drive root; Guacamole `enable-drive`; direction policy; quota; cleanup.
- Canonical path containment; no symlinks; no arbitrary host paths; no auto-execution.
- Audit upload/download/denial/completion/failure.
- UI shows the virtual drive name and that it is server-side, not the local disk.

**Exit criteria**

- Upload appears in the remote drive; download returns identical bytes (SHA-256).
- Traversal/symlink/quota/extension/size violations fail closed.
- Disconnect cleanup; cross-session access denied.
- No malware/DLP claim unless a scanner is installed and tested.

### 8.9 M7 — Audio output and microphone

**Scope**

- Guacamole `disable-audio=false` only when policy allows; `enable-audio-input=true` only
  when policy and user consent allow.
- Browser audio playback/unmute; `getUserMedia` mic capture; visible indicators; mute.
- Audit enable/disable; no recording by default.
- Measure latency/bandwidth; test Chrome/Edge/Firefox; test HTTPS (getUserMedia).

**Exit criteria**

- System/application sound plays after a user gesture; mute works.
- Mic audio is audible in a remote recorder only with policy + permission.
- Denied permission/policy leaves the session usable with no mic.
- No audio capture when disabled; no audio in logs.
- Latency/quality numbers recorded; no "CD quality" or "zero latency" claim.

### 8.10 M8 — Multi-monitor selection (agent mode)

**Scope**

- Add `monitorIndex` to the desktop launch/session request (server-validated).
- Enumerate monitors; validate index; capture selected monitor; input mapping; DPI.
- UI monitor picker; show selected monitor; fail closed on hot-plug mismatch.
- Do not claim RDP multi-monitor.

**Exit criteria**

- Monitor 1 and monitor 2 selection works; image content matches; input lands correctly.
- 125%/150% DPI and negative coordinates tested.
- Unplug/reconfigure fails closed or prompts reselection.
- Audit records selection; no other monitor captured in single-monitor mode.

### 8.11 M9 — CF_HDROP file clipboard (optional, agent mode)

**Scope**

- Agent reads/sets `CF_HDROP` only for policy-allowed/session files.
- Remote→browser: download list via existing one-time transfer.
- Browser→remote: explicit upload + set clipboard in the remote session; user pastes.
- No native browser file clipboard claim; no RDP CF_HDROP.

**Exit criteria**

- Bytes round-trip; path/size/type policy enforced; audit; cleanup.
- No arbitrary path read/write; no auto-open/execute.
- UI copy clearly distinguishes "download copied files"/"copy files to remote" from native
  copy/paste.

### 8.12 M10 — Hardening and acceptance

**Security tests**

- Ticket replay/expiry/wrong user/wrong target/wrong origin.
- Direct guacd/RDS access from browser network denied.
- Malformed/oversized Guacamole instructions; input flood; clipboard flood; print bomb;
  drive traversal/symlink; mic permission denial; monitor hot-plug.
- RDS credential brute force/lockout; NLA downgrade attempt; certificate mismatch.
- Session revocation/force-close; gateway kill switch; guacd crash/restart.
- Log/audit secret scan; no credentials/content.

**Performance/quality**

- LAN and emulated WAN (20/50/100 ms, 0/1% loss) measurements for RDP gateway vs native
  `mstsc`/FreeRDP; do not claim superiority.
- 1080p text/scroll/video-ish content; CPU/RAM on guacd/RDS/API; concurrent sessions.
- Audio latency/quality; print time; file transfer throughput.
- Browser matrix: Chrome, Edge, Firefox, Safari (if available); mobile/touch as best effort.

**Documentation/traceability**

- Update `docs/FEATURE_MATRIX.json/.md`, `docs/REQUIREMENTS_TRACEABILITY.csv`,
  `docs/KNOWN_LIMITATIONS.md`, `docs/LICENSING_REQUIREMENTS.md`, `docs/THREAT_MODEL.md`.
- Evidence: test logs, screenshots, pcaps, hashes, license/grace records, signed-off
  acceptance report.
- Only then set the capability endpoint true for the specific verified feature; do not
  flip a global "RDP complete" flag.

### 8.13 File/module boundaries (proposed, not implemented)

| Area | Proposed path | Responsibility | Must not |
|---|---|---|---|
| Gateway ticket | `apps/api/src/transport/rdp-gateway/gateway-ticket.ts` | Mint/verify one-time ticket, JTI | Store credentials; reuse launch ticket blindly |
| Guacd client | `.../guacd-client.ts` | TCP connect, `select`, instruction parser/relay | Accept browser target params; log content |
| Tunnel envelope | `.../tunnel-envelope.ts` | UUID, ping/pong, limits | Raw pipe; unbounded buffers |
| Connection params | `.../connection-params.ts` | Server-side target/credential/policy → args | Read host/password from request |
| Session bridge | `.../session-bridge.ts` | WS↔TCP lifecycle, backpressure, close | Leak sockets/processes |
| RDP route | `apps/api/src/routes/rdp.ts` | Auth, CSRF for mint, WSS upgrade, Origin | Trust UI state |
| Shared schemas | `packages/shared/src/rdp.ts` | Zod schemas/types, capability descriptors | Contain secrets |
| Browser client | `apps/web/src/session/RdpSession.tsx` + vendored `guacamole-common-js` | Canvas, input, clipboard/audio UI | Bypass gateway policy |
| Agent monitor | `apps/host-agent/src/capture.ts` (+ agent.ts) | Monitor enumeration/selection | Capture all by default |
| Agent CF_HDROP | `apps/host-agent/src/clipboard-files.ts` (future) | File-list clipboard within policy | Arbitrary paths |
| Docker | `docker/docker-compose.yml` + `docker/guacd/` (future) | guacd sidecar, health, isolation | Publish 4822 publicly |
| Tests | `tests/unit/rdp-gateway-*.test.ts`, `tests/integration/rdp-gateway.test.ts`, `tests/windows/multi-monitor.test.ts` | Unit/integration/real-Windows | Fake success |

### 8.14 Feature flags and fail-closed behavior (design)

No environment variables, runtime modules or UI controls were added by this design. The
following names are a specification for the implementation PR; until that PR exists, the
admin capability endpoint remains hardcoded false for these features.

Proposed environment variables (not added by this document):

```dotenv
# RDP gateway (default off; no effect until the implementation exists)
RDP_GATEWAY_ENABLED=false
GUACD_HOST=127.0.0.1
GUACD_PORT=4822
RDP_GATEWAY_TICKET_TTL_SECONDS=60
RDP_GATEWAY_MAX_SESSIONS=20
RDP_GATEWAY_IDLE_SECONDS=900
RDP_GATEWAY_MAX_SECONDS=28800
RDP_ALLOWED_TARGETS=            # comma-separated server-side target ids, not hostnames
RDP_PRINTING_ENABLED=false
RDP_AUDIO_ENABLED=false
RDP_MICROPHONE_ENABLED=false
RDP_DRIVE_ENABLED=false
RDP_MULTIMONITOR_ENABLED=false  # reserved; not supported by Guacamole 1.6
```

Fail-closed rules:

- `RDP_GATEWAY_ENABLED=false` → every RDP route returns `rdp_gateway_disabled`; no guacd
  connection is attempted.
- Enabled but `GUACD_HOST`/`PORT` missing or health check failing → launch returns
  `rdp_guacd_unavailable`; never fall back to a fake local session.
- Empty `RDP_ALLOWED_TARGETS` → deny all RDP launches.
- Printing enabled but `gs` missing/license not accepted → print attempt fails with
  `rdp_printing_unavailable`; do not silently produce an empty PDF.
- Audio/mic enabled but policy false or browser permission denied → no channel; session
  continues without it; audit the denial.
- Drive enabled but root missing/unwritable → launch fails closed; do not use a temporary
  world-writable directory.
- A config flag **cannot** flip the admin capability to true; a code constant changes only
  after M10 evidence.

### 8.15 Test lab requirements (summary)

| Item | Requirement |
|---|---|
| Hypervisor | Hyper-V/VMware/KVM with nested virtualization if needed; isolated virtual switch |
| Windows RDS VM | Windows Server 2022 Eval, Desktop Experience, 4 vCPU/8 GB/60 GB, patched, snapshots |
| Linux guacd VM | Ubuntu 22.04/24.04, 2 vCPU/4 GB/40 GB, pinned guacd/FreeRDP build |
| API host | Windows 11/Server, Node 22, PostgreSQL 16, existing repo build |
| Client | Chrome/Edge/Firefox/Safari; camera/mic/speakers; two monitors or virtual displays |
| Network | 10.50.0.0/24, no internet after setup; API→guacd:4822; guacd→RDS:3389; deny all else |
| Accounts | 2 non-admin RDS users; 1 admin for setup only; no production credentials |
| Printing | Ghostscript decision; a print-capable app; Persian font; PDF reader |
| Audio | Headset/speakers + mic; optional licensed virtual audio cable |
| Multi-monitor | Two displays; 100/125/150% DPI; negative coordinate layout |
| Malware | EICAR only; no live malware; isolated restore |
| Evidence | Logs, screenshots, pcaps, hashes, license/grace records, test report |
| Safety | Snapshots; no destructive tests on shared hosts; no licensing bypass |

### 8.16 Global acceptance criteria / definition of done

A Phase 5 feature is **COMPLETE** only when all of the following exist:

- [ ] Real implementation (no mock/placeholder path).
- [ ] Server-side authorization and policy enforcement.
- [ ] Positive, negative and security tests.
- [ ] Real lab acceptance on a licensed/appropriate host.
- [ ] Evidence (logs/report/screenshots/hashes) in `docs/`.
- [ ] Known limitations disclosed in `docs/KNOWN_LIMITATIONS.md`.
- [ ] Traceability updated (`FEATURE_MATRIX.*`, `REQUIREMENTS_TRACEABILITY.csv`).
- [ ] License review recorded (Ghostscript, RDS CALs, drivers).
- [ ] Capability endpoint true only for the verified feature.
- [ ] No parity/performance claim beyond measured evidence.

**Global security gates:** no public 3389/4822; no credential in logs/URLs/tickets; ticket
replay rejected; wrong-origin/wrong-user denied; policy denial before bytes/pixels move;
audit for every sensitive action; kill switch works; no orphan processes.

**Global performance gate:** measure and report; do not invent. A go/no-go threshold must
be agreed before M10 (for example, interactive typing p95 and scroll FPS on LAN/WAN). The
existing WebRTC POC 640×360 numbers and the 13–17 FPS frame transport are baselines, not
RDP results.

### 8.17 Rollback / disable plan

- `RDP_GATEWAY_ENABLED=false` stops new RDP launches immediately; existing sessions are
  terminated by the admin kill switch with audit.
- The Windows installer remains functional without guacd; RDP capabilities stay false.
- The Docker stack can omit the guacd service; the API reports RDP unavailable.
- Existing agent frame sessions are unaffected by an RDP gateway failure.
- Database migrations for RDP targets must be additive and reversible/dark-launched; do not
  drop existing application/assignment data.

---

## 9. Explicit "not implemented" list

The following are **not implemented** and must not be claimed in UI, docs, sales material,
feature matrix, or acceptance reports:

### Transport / RDP
- Browser RDP gateway (Guacamole/FreeRDP-class) — no guacd, no Node tunnel, no browser
  RDP session.
- RDS host integration, RDS farm/broker, RD Gateway integration.
- Browser RemoteApp/RAIL delivery.
- RDP reconnect/resume, dynamic resize certification, multi-monitor RDP.
- RDP performance/latency baseline vs mstsc or TSplus.
- Signed/verified production guacd/FreeRDP build.

### Printing
- Remote printing/virtual printer, PDF pipeline, print queue, preview, cancellation.
- Local printer redirection/silent printing.
- Ghostscript/PDF-printer licensing decision.
- Persian/RTL PDF acceptance.
- Malware/DLP scanning of print jobs.

### Audio / microphone
- Audio output redirection.
- Microphone redirection.
- Audio/mic policy enforcement on a real channel.
- Audio recording, echo cancellation, noise suppression, device selection.
- Agent-mode audio (WASAPI/WebRTC).

### Multi-monitor
- True RDP multi-monitor.
- Composite all-monitor canvas.
- Monitor hot-plug certification.
- DPI/rotation test matrix.

### Drive / device / clipboard
- Drive redirection/virtual drive/drive letters.
- Open/Save dialog integration with the user's local filesystem.
- USB, webcam, smart-card, serial, TWAIN, HID redirection.
- CF_HDROP file clipboard, image clipboard, rich-text clipboard.
- Native browser↔remote file copy/paste.
- Malware/DLP/content scanning of transferred files.
- Cross-session/persistent virtual drives.

### Identity / Windows
- Windows local/domain account provisioning or portal password synchronization.
- Per-user Windows execution identity.
- Multi-user Windows sessions without RDS CALs/VM isolation.
- RDS licensing management in the product.

### Operations / security
- HA/multi-instance gateway, shared session state, live migration.
- Independent penetration test, maintained CVE programme, signed SBOM attestations.
- Code signing of gateway/installer artifacts.
- OpenTelemetry/SIEM export for RDP events (audit exists; export pending).
- Production support/SLA for the Linux sidecar.

### Packaging
- guacd in the Windows all-in-one installer.
- Verified Docker stack (it is BUILD_ONLY and has not been run).
- Upgrade/rollback automation for guacd/FreeRDP/Ghostscript.

---

## 10. Open questions / decisions required

1. **Gateway option:** confirm Option A (Guacamole) or procure Option E. If A, who owns the
   Linux sidecar in development, lab and production?
2. **Windows identity:** per-launch prompt, vault, or domain SSO? Who provisions RDS
   accounts? What is the recovery path?
3. **Ghostscript:** commercial Artifex license, operator-provided AGPL with legal review, or
   an alternative PDF printer SDK?
4. **RDS licensing:** which customer model (per user/device, VDI, dedicated host)? Who
   manages the license server and audits?
5. **Printing scope:** PDF download only, or also print queue/preview/cancel? The latter is
   a larger product feature; do not promise it in the first slice.
6. **Multi-monitor:** is agent-mode single-monitor selection sufficient for the near term,
   or is true RDP multi-monitor a release gate? If the latter, Guacamole 1.6 is not enough;
   evaluate a vendor/patch path.
7. **Audio/mic privacy:** is consent per session, per app, or per user? Is recording ever
   allowed? What retention?
8. **Drive:** per-session only, or persistent user drives? Persistent drives add quota,
   encryption, malware and data-loss requirements.
9. **CF_HDROP:** is the explicit download/upload bridge valuable enough, given it is not
   native copy/paste? If not, keep it out and document the gap.
10. **Performance gate:** what p95 input-to-display and FPS thresholds are acceptable for
    LAN/WAN? Who signs off?
11. **Lab:** where will the Windows Server + Linux VMs run given the current host RAM
    constraint? A separate lab host/cloud is likely required.
12. **Capability reporting:** should the admin UI expose per-feature "blocked by" reasons
    and evidence links? If yes, extend the capability schema in a separate change.

---

## 11. References

Repository evidence read for this design:

- `AGENTS.md` — mission, invariants, honest reporting.
- `docs/KNOWN_LIMITATIONS.md` — explicit non-claims (RDP, printing, audio, multi-monitor,
  drive).
- `docs/THREAT_MODEL.md` — existing STRIDE model.
- `docs/FILE_TRANSFER.md` — server-mediated transfer, not drive redirection.
- `docs/LICENSING_REQUIREMENTS.md` — licensing guidance.
- `research/transports/RDP_FREERDP.md` — FreeRDP acquisition, adapter, browser-delivery
  options.
- `research/transports/WEBRTC_POC_REPORT.md` — measured POC, integration gap.
- `apps/api/src/transport/rdp/DESIGN.md` — FreeRDP adapter threat model.
- `apps/api/src/transport/registry.ts` — transport truth.
- `apps/api/src/routes/system.ts` — capability endpoint (all Phase 5 features false).
- `apps/api/src/services/session-policy.ts` — policy snapshot (audio fallback issue).
- `apps/host-agent/src/capture.ts` — primary monitor only.
- `apps/host-agent/src/win32.ts` — text-only clipboard.
- `apps/api/migrations/001_init.sql` — `print_jobs` schema only.
- `installer/windows/NetPlus-Server.iss` — no guacd.
- `docker/docker-compose.yml`, `docker/README.md` — no guacd; BUILD_ONLY.
- `specs/008-rdp-transport/spec.md`, `specs/013-file-redirection/spec.md`,
  `specs/014-printing/spec.md` — requirements/blockers.
- `docs/FEATURE_MATRIX.md` — TR-003/TR-006/TR-007/TR-008/REF-005/REF-008 blocked.

External references (checked 2026-12-03; re-check before implementation):

- Apache Guacamole 1.6.0 manual, "Configuring Guacamole" (RDP device redirection, printing,
  audio, audio input, drive): https://guacamole.apache.org/doc/gug/configuring-guacamole.html
- Apache Guacamole FAQ (printing produces PDF; local printers not directly accessible):
  https://guacamole.apache.org/faq
- Apache Guacamole architecture (guacd, protocol, client):
  https://guacamole.apache.org/doc/gug/guacamole-architecture.html
- Guacamole WebSocket tunnel source:
  https://guacamole.apache.org/doc/guacamole-common-js/main_webapp_modules_Tunnel.js.html
- Apache Guacamole license (Apache-2.0): https://guacamole.apache.org/open-source
- FreeRDP license (Apache-2.0): https://github.com/FreeRDP/FreeRDP/blob/master/LICENSE
- Guacamole multi-monitor issue `GUACAMOLE-288`:
  https://issues.apache.org/jira/browse/GUACAMOLE-288
- Microsoft RDS CAL licensing:
  https://learn.microsoft.com/en-us/windows-server/remote/remote-desktop-services/rds-client-access-license
- Microsoft RDS licensing troubleshooting / 120-day grace:
  https://learn.microsoft.com/en-us/troubleshoot/windows-server/remote/troubleshoot-rds-licensing-guidance
- Artifex Ghostscript licensing FAQ: https://ghostscript.com/faq/
- Artifex Ghostscript commercial licensing: https://artifex.com/licensing/ghostscript

---

## Appendix A — Proposed RDP target/launch schema (design sketch, not code)

```ts
// Proposed, not implemented. Do not treat as a compiled API.
type RdpExecution = {
  mode: "desktop" | "remoteapp";
  targetId: string;              // server-side rdp_targets row
  security: "nla" | "tls" | "negotiate";
  certificateFingerprints: string[]; // SHA-256; empty = fail closed in production
  remoteApp?: { program: string; directory?: string; args?: string };
  policy: {
    clipboard: "disabled" | "read" | "write" | "readwrite";
    fileTransfer: "disabled" | "upload" | "download" | "both";
    printing: boolean;
    audio: boolean;
    microphone: boolean;
    multiMonitor: false;         // reserved; not supported in 1.6
  };
};
```

The actual implementation must use Zod validation, database constraints and server-side
authorization; this sketch is only to show the boundary.

## Appendix B — Guacamole parameter mapping (verify in the pinned release)

| NetPlus intent | Guacamole RDP parameter | Default | Notes |
|---|---|---|---|
| Target host | `hostname` | — | Server-side only |
| Target port | `port` | 3389 | Server-side only |
| Username | `username` | — | Server-side or prompted |
| Password | `password` | — | Never logged/URL |
| Domain | `domain` | — | Server-side/prompted |
| Security | `security` | `any` | Set `nla` in production |
| Certificate | `cert-tofu`, `cert-fingerprints`, `ignore-cert` | — | `ignore-cert` forbidden in production |
| Desktop size | `width`, `height`, `dpi` | — | From browser viewport? Validate server-side |
| Resize | `resize-method` | — | `display-update` or `reconnect`; test |
| Clipboard | `disable-copy`, `disable-paste`, `normalize-clipboard` | — | Text only first |
| Audio out | `disable-audio` | false (audio on) | Set true when policy false |
| Microphone | `enable-audio-input` | false | Requires browser permission |
| Printing | `enable-printing`, `printer-name` | false / "Guacamole Printer" | Requires Ghostscript |
| Drive | `enable-drive`, `drive-name`, `drive-path` | false / "Guacamole Filesystem" / — | Per-session path required |
| Upload/download | `disable-upload`, `disable-download` | false | Confirmed in 1.6.0 `settings.c` |
| RemoteApp | `remote-app`, `remote-app-dir`, `remote-app-args` | — | RDS RemoteApp |
| Read-only | `read-only` | false | Optional view-only sessions |
| Recording | `recording-path`, `recording-name` | — | Optional; consent/retention |
| Client name | `client-name` | "Guacamole RDP" | Display name; no secret |
| Gateway | `gateway-hostname`, `gateway-port`, ... | — | Microsoft RD Gateway; not first slice |

## Appendix C — Glossary

- **guacd:** Apache Guacamole proxy daemon; translates RDP/VNC/SSH to the Guacamole
  protocol.
- **Guacamole protocol:** text-based remote-display/input protocol between guacd and the
  browser client.
- **RDPDR:** RDP device redirection virtual channel (drives, printers, smart cards, etc.).
- **RDPSND / AUDIO_INPUT:** RDP audio output and input virtual channels.
- **CLIPRDR:** RDP clipboard virtual channel.
- **RAIL / RemoteApp:** RDP application remoting rather than a full desktop.
- **NLA:** Network Level Authentication (CredSSP) for RDP.
- **RDS CAL:** Microsoft Remote Desktop Services client access license.
- **CF_HDROP:** Windows clipboard format containing a file list.
- **WASAPI:** Windows audio session API; needed for agent-mode loopback/mic capture.
- **TURN:** relay for WebRTC NAT traversal; not used by the Guacamole path.

## Appendix D — Lab setup sketch (illustrative, not tested by this design)

These commands are examples for the isolated lab only. They do not replace the vendor
documentation, licensing review or a change-control process.

```powershell
# Windows Server 2022 lab, elevated PowerShell. Verify the roles against your edition.
Install-WindowsFeature RDS-RD-Server -IncludeManagementTools
Install-WindowsFeature RDS-Licensing -IncludeManagementTools

# Record the RDS grace period; do not reset it to extend testing.
$ts = Get-CimInstance -Namespace root/CIMV2/TerminalServices -ClassName Win32_TerminalServiceSetting
$ts.GetGracePeriodDays()

# Require NLA on the RDP listener.
Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp' `
  -Name UserAuthentication -Value 1

# Allow 3389 only from the guacd lab address (example 10.50.0.20).
New-NetFirewallRule -DisplayName 'NetPlus RDP from guacd' -Direction Inbound `
  -Protocol TCP -LocalPort 3389 -RemoteAddress 10.50.0.20 -Action Allow
```

Illustrative guacd container shape (pin the image digest; do not publish 4822):

```yaml
services:
  guacd:
    image: guacamole/guacd:<pinned-version-or-digest>
    restart: unless-stopped
    read_only: true
    tmpfs: ["/tmp"]
    volumes:
      - guacd-drive:/var/lib/guacd
    ports:
      - "127.0.0.1:4822:4822"   # or a private container network only
    security_opt: ["no-new-privileges:true"]
    cap_drop: ["ALL"]
    mem_limit: 1g
    pids_limit: 256

volumes:
  guacd-drive:
```

The final compose file must be reviewed for the exact guacd version, writable paths for
printing/drive, user IDs, logging and health checks. This snippet is not a tested
deployment.

---

**End of design.** No feature in this document is implemented by the presence of this
file. The next executable action is M0: approve the option/credential/licensing decisions
and secure a lab with enough RAM for Windows Server and Linux sidecars.
