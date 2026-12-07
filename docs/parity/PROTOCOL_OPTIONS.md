# Protocol and media options for TSplus-parity capabilities

**Status:** research / decision record — no implementation acceptance is claimed.

**Date:** 2026-12-05

**Scope:** Windows host agent + browser client for NetPlus 0.1.0.

**Covers:** `TR-003` (HTML5 RDP-compatible browser client), `TR-005` (WebRTC media/input), `TR-006` (audio output), `TR-007` (microphone), `REF-005` (universal/virtual printer), `REF-008` (webcam bridge), `ENF-009`/`REF-016` (multi-user Windows/RDS), `ENF-010` (VM isolation), `HOST-010`/`SEC-012` (code signing and updates).

**Non-claim:** This document does not turn any blocked matrix row into a delivered feature. It describes options, upstream constraints, what can be built in this repository without new infrastructure, what needs a lab/certificate/hardware, effort ranges and the evidence that would be required. Every number that comes from NetPlus is from the existing evidence in the repository; no new benchmark was invented. Upstream facts were checked against the cited pages on **2026-12-05**.

---

## 0. Executive summary

1. **Two delivery modes must stay separate.** RDP-compatible delivery means a gateway (recommended: Apache Guacamole 1.6.0 `guacd` + `guacamole-common-js`) terminating RDP to a real Windows RDP server. The existing agent-mode transport (Windows Graphics Capture → JPEG/WebP over an authenticated WebSocket) is not RDP and must not be labelled RDP.
2. **RDP compatibility requires a native RDP server.** Guacamole, FreeRDP, IronRDP and Myrtille are clients/gateways; Windows Pro/Enterprise supplies one interactive RDP session, and multi-user access requires Windows Server + RDS roles + RDS CALs. No gateway removes that requirement or the CAL obligation.
3. **Agent-mode media is asymmetric.** Audio output is feasible with WASAPI process loopback + Opus; webcam-to-remote-app is feasible on Windows 11 with a user-mode Media Foundation virtual camera; a remote-app **microphone** is not feasible in user mode — it needs a signed kernel-mode virtual audio driver and should be deferred.
4. **Printing should not be built as a legacy print driver.** Windows is removing third-party v3/v4 print drivers and will enable Windows Protected Print Mode by default at a future date. The future-proof agent-mode path is a signed MSIX **Print Support App v4 virtual printer**, which can produce PDF without Ghostscript; the RDP-mode path is Guacamole's virtual printer + Ghostscript, with AGPL/commercial licence review.
5. **Multi-user/RDS and VM isolation are blocked by licensing and lab, not by a missing code trick.** Code signing/update is buildable now at the manifest/signature-verification level, but Authenticode and clean-VM acceptance need a certificate/Artifact Signing account and a clean Windows VM.

---

## 1. Baseline: what actually exists in this repository

| Area | Current truth (2026-12-05) | Evidence |
|---|---|---|
| Browser transport | Authenticated WebSocket JPEG/WebP stills; real host measured 13–17 FPS on a 2-core test host. This is **not RDP and not WebRTC**. | `docs/FEATURE_MATRIX.md` (`TR-001`, `PERF-001`), `docs/KNOWN_LIMITATIONS.md` |
| RDP | Server-side Guacamole protocol scaffold only: one-time ticket, bounded codec, `select`/`args`/`connect`/`ready` against a fake guacd, fail-closed WebSocket bridge. No route, target model, browser client, real guacd or RDS acceptance. | `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`, `apps/api/src/transport/rdp-gateway/`, `TR-003` BLOCKED |
| WebRTC | Lab proof only: Chromium ↔ Node, real ICE/STUN/DTLS, VP8 640×360 at 43–63 ms p50 in the final 640×360 runs, data channel, reconnect. 720p on the same 2012 CPU buffered ~1 s and is not a product claim. No TURN, no media bridge, no agent integration. | `research/transports/WEBRTC_POC_REPORT.md`; `TR-005` BLOCKED |
| Audio output / microphone | Absent. No WASAPI capture, no Opus path, no browser playback/mic UI. | `TR-006`, `TR-007` BLOCKED |
| Printing | Absent. `print_jobs` table exists but is unused; no virtual printer or PDF delivery. | `REF-005` BLOCKED; `docs/PHASE6_RDP_DEVICE_REDIRECTION.md` |
| Webcam / USB | Absent. No camera capture, virtual camera, USB or smart-card redirection. | `REF-008` BLOCKED |
| Multi-user Windows | Single interactive session. The agent launches apps in the signed-in session; it does not create Windows user sessions. | `ENF-009`, `REF-016` BLOCKED; `HOST-009` BLOCKED |
| VM isolation | Design not implemented; blocked by 8 GB host, disk, nested virtualization and the no-snapshot-reset rule on the eval VM. | `ENF-010` BLOCKED |
| Signing / updates | Installers and the WGC helper are unsigned; no Authenticode, no signed update manifest, no rollback. | `HOST-010`, `SEC-012` BLOCKED |

Existing primitives that can be reused instead of rebuilt:

- Ed25519 host identity and signed launch tickets; pinned control-plane key; replay-checked tickets (`ENF-002`, `ENF-003`).
- Authenticated agent WebSocket and session sockets; per-session browser ownership; CSRF-protected cookie sessions (`HOST-002`, `SES-003`).
- Deny-by-default access policy, assignment overrides, schedules, audit (`ENF-001`, `PUB-009`, `PUB-010`).
- Server-mediated file transfer with one-time tokens and agent path confinement (`FILE-001`), and text/CF_HDROP clipboard (`HOST-007`).
- Windows Graphics Capture helper compiled with the in-box .NET Framework compiler (`docs/WGC_CAPTURE.md`).
- Desktop-session monitor selection (`TR-008`; capture placement only, not virtual multi-monitor).

The practical consequence: **the control plane already has the policy, ticket, session, audit and WebSocket plumbing** that a new media or RDP surface must bind to. The hard parts are native media, Windows sessions, drivers and licensing — not another login system.

---

## 2. The two delivery modes (read this before choosing a transport)

### Mode A — RDP gateway

```
Browser (guacamole-common-js / IronRDP / FreeRDP WASM)
  │  HTTPS/WSS, one-time gateway ticket, Origin check
  ▼
NetPlus API gateway / policy bridge
  │  private TCP (guacd 4822 or RDCleanPath)
  ▼
guacd (Linux)  ──RDP/TLS/NLA──►  Windows RDP server
                                   (Windows Pro/Enterprise: one session
                                    Windows Server + RDS: multi-session + CALs)
```

- The Windows side is a **real RDP server** (`TermService` / RD Session Host). The gateway is a client-side protocol translator.
- Clipboard, audio output, microphone, printing, drive and RemoteApp are RDP virtual channels or Guacamole protocol features. They are negotiated by the gateway, not by the NetPlus agent.
- The NetPlus agent may still provide inventory, health, enrollment and host policy, but it is **not** the pixel source in this mode.
- Multi-user is a Windows Server/RDS licensing decision, not a gateway feature.

### Mode B — Agent-mode (current product)

```
Browser canvas  ◄── authenticated WebSocket ──  NetPlus API  ◄── WSS ──  Windows agent
                                                                         ├─ launch app in Job Object
                                                                         ├─ WGC/GDI capture
                                                                         ├─ input injection
                                                                         └─ clipboard / files
```

- No RDP server is involved. The agent captures the window/desktop and sends encoded frames.
- Audio, microphone, webcam and printing need separate native bridges because there is no RDP virtual-channel layer.
- OS isolation is not provided by app-only capture; WGC is a privacy/presentation control, not a security boundary.
- This mode is the only one with real end-to-end NetPlus acceptance today.

**Do not mix the claims.** An agent-mode session with a canvas and keyboard is not "RDP-compatible". An RDP gateway session is not the existing JPEG frame transport. The UI and capability endpoint must state which mode produced the session.

---

## 3. TR-003 — HTML5 RDP-compatible browser client

### 3.1 The short answer: a native RDP server is required

A browser cannot speak RDP directly; RDP is a stateful binary protocol with graphics orders, bitmap caches, virtual channels and its own security negotiation. Something server-side must terminate RDP and render/translate it for the browser. More importantly, **something must be the RDP server**: a Windows RDP listener with a session, desktop and applications.

- Windows 10/11 Pro/Enterprise includes an RDP server for **one interactive session** [S41]. It is not a multi-user RDS host.
- Windows Server with the **RD Session Host** role can host multiple sessions, but every user/device needs an **RDS CAL** and the deployment needs a licensed RD Licensing server (120-day grace is evaluation only). See [S39].
- Guacamole/FreeRDP/IronRDP/Myrtille do **not** replace the Windows RDP server. They are clients/gateways.
- Implementing an RDP server in the Node agent would mean implementing the server half of RDP plus a Windows desktop/session host. That is a multi-year protocol project and still does not avoid Windows session licensing. It is not a realistic shortcut.

So: **yes, a native RDP server is required for RDP compatibility.** If the goal is only browser access to an agent-captured app, no RDP server is required — but that is Mode B, not RDP.

### 3.2 Options compared

| Approach | Browser delivery | Channel coverage | Licence | Maturity / fit | Effort | Verdict |
|---|---|---|---|---|---|---|
| **Apache Guacamole 1.6.0** (`guacd` + `guacamole-common-js`) | WebSocket Guacamole protocol; canvas client | RDP graphics, text clipboard, audio output, audio input, virtual printer (Ghostscript), drive (guacd-side directory), RemoteApp; **no true multi-monitor** | Apache-2.0 (server/client); Ghostscript AGPL/commercial for printing | Mature, widely deployed; extra Linux daemon and protocol hop; CPU/latency higher than native | 5–8 engineer-weeks with lab (route/client/target/policy/tests) | **Recommended first complete RDP path**; builds directly on the existing Phase 6 scaffold |
| **IronRDP** (Rust core + WASM web component) | Browser WASM RDP via RDCleanPath gateway | RDP, NLA/Kerberos, TLS, CLIPRDR, RDPSND, RDPDR, display control; printing not listed; camera not listed | MIT OR Apache-2.0 | Active; used by Devolutions/Teleport/Cloudflare; Rust/WASM toolchain and a gateway implementation required | 8–12 engineer-weeks + Rust gateway work | Credible **second** path; lower protocol overhead/no guacd, but channel and gateway work is larger |
| **FreeRDP 3.33+ WASM** + WebSocket-to-TCP bridge (e.g. websockify) | Browser WASM client; needs a TCP bridge because browsers cannot open raw RDP sockets | Depends on FreeRDP client; browser WebCodecs H.264/AV1 decode, Web Audio; channel/policy integration is yours | Apache-2.0 | New (3.33.0 released 2026-11-02), explicitly a client, not a multi-tenant gateway; raw RDP exposure risk | 2–3 engineer-days for a lab spike; not production | **Lab spike only**; do not ship as the product gateway |
| **FreeRDP + custom encoder** (decode RDP server-side, re-encode WebRTC/tiles) | WebRTC media track or WS frames | You implement clipboard/audio/print/drive/RAIL channels | Apache-2.0 + your code | Maximum control, maximum work; `freerdp-proxy` can help intercept but is not a browser transport | 3–6 engineer-months | Not first; only if Guacamole/IronRDP are rejected for measured reasons |
| **Myrtille** | HTTP(S)/WebSocket HTML5 client | RDP and SSH; file transfer; older HTML4 fallback | Apache-2.0 | C#/.NET gateway; less active than Guacamole; multi-monitor support must be verified; needs security review | 4–8 engineer-weeks | Fallback if a .NET/IIS stack is mandatory; verify maintenance before adoption |
| **noVNC + xrdp** | WebSocket VNC | VNC, not RDP; Windows apps would need a Linux/RDS virtualization layer | noVNC MPL-2.0; xrdp GPLv3 | Mature but wrong OS path for Windows-native apps | — | Not a Windows-native answer |
| **Microsoft AVD web client / RD Web Access** | Microsoft-hosted AVD web client; RD Web Access downloads `.rdp` | AVD service only; RD Web Access is not an HTML5 RDP client | Microsoft service/licence | Not a self-hostable on-prem gateway | — | Not a substitute for Guacamole/IronRDP |

### 3.3 Recommended path: Guacamole 1.6.0, building on the Phase 6 scaffold

The repository already contains the difficult server-side pieces: one-time gateway tickets, a bounded Guacamole instruction codec, the guacd `select`/`args`/`connect`/`ready` handshake, policy-to-parameter mapping, and a fail-closed WebSocket bridge (`apps/api/src/transport/rdp-gateway/`). The next increment is the product path that the scaffold deliberately omitted:

1. **Database/target model** — `rdp_targets` (host, port, domain, credential reference, certificate fingerprint, enabled), plus `applications.execution_mode` or an equivalent discriminator. Credentials must be server-side references, never browser input.
2. **Fastify route and WebSocket upgrade** — authenticated portal session + CSRF-protected ticket mint; `Origin`/subprotocol checks; per-user/IP limits; audit; kill switch. The browser receives a short-lived one-time ticket, not a password or target address.
3. **Browser client** — vendor the exact `guacamole-common-js` release matching guacd 1.6.0, with `LICENSE`/`NOTICE`; render into a canvas; attach `Guacamole.Keyboard`, `Guacamole.Mouse`, clipboard, audio player and file streams. Do not write a new RDP renderer.
4. **Policy mapping** — reuse the scaffold's mapping: clipboard direction, drive, printing, audio, microphone; deny multi-monitor because Guacamole 1.6.x cannot provide it (`GUACAMOLE-288` is open, updated 2026-07-20) [S6].
5. **Lab acceptance** — Windows Server 2022/2025 RDS host + RD Licensing in grace, two non-admin users, guacd 1.6.0 pinned by digest on a private Linux host, real browser session. Record CAL/grace state; never reset grace or patch `termsrv.dll`.

**Why not IronRDP first?** IronRDP is technically attractive and is used in production browser RDP by others [S10]. But it would add a Rust/WASM build and an RDCleanPath gateway to a TypeScript monorepo, and its advertised channel list does not include printing; Guacamole already has the channel breadth and the server scaffold. Keep IronRDP as a measured alternative if Guacamole's latency/CPU is unacceptable.

**Why not FreeRDP WASM?** FreeRDP 3.33.0 added WebAssembly support [S7], but a browser WASM client still needs a WebSocket-to-TCP bridge and has no multi-tenant policy/ticket layer. Putting raw RDP behind `websockify` would expose a protocol endpoint and bypass the NetPlus authorization model. It is a useful lab spike, not a product gateway.

### 3.4 Windows host and gateway requirements

| Component | Requirement |
|---|---|
| Windows RDP server | Windows 11 Pro/Enterprise for one interactive session, or Windows Server 2022/2025 with RD Session Host for multi-session. NLA enabled; valid TLS certificate (or pinned internal CA); RDP 3389 reachable **only** from guacd over a private network; no public 3389. |
| RDS licensing | Windows Server CALs + RDS CALs (per user or per device); RD Licensing server activated in production; 120-day grace only for evaluation, state recorded, never reset. RDS CAL version must match/exceed the session host [S39]. |
| RemoteApp (if used) | RDS session collection and published RemoteApp; Guacamole `remote-app` parameters. Not the same as the agent's browser-side RemoteApp shell. |
| guacd host | Linux (Ubuntu 22.04/24.04 or equivalent), Apache Guacamole Server 1.6.0 built with FreeRDP and the RDP plugin; pinned image/source digest; low-privilege user/container; no public 4822; read-only root where possible; CPU/memory/pids limits; health check. |
| Network | Browser → API: HTTPS/WSS 443 only. API → guacd: TCP 4822 on loopback/private network (guacd TLS is not implemented in the scaffold). guacd → RDS: TCP 3389 (or configured) private only. No browser route to guacd/RDS. |
| Certificate validation | `ignore-cert=false` by default; pin SHA-256 fingerprint server-side; `cert-tofu=false`; no legacy RDP security unless an isolated lab explicitly opts in. |
| Browser | Chrome/Edge/Firefox with WebSocket, canvas, Web Audio and clipboard support; test Safari separately. No plug-ins. |

Guacamole architecture and parameters are documented in [S3] and [S4]. The current official release is 1.6.0 (2025-06-22) [S2].

### 3.5 Input, clipboard, audio, printing and drive integration

| Surface | Guacamole mechanism | Product notes |
|---|---|---|
| Keyboard/mouse/touch | `Guacamole.Keyboard`, `Guacamole.Mouse`, display canvas; keyboard events translated to RDP scancodes by guacd/FreeRDP | Test IME/dead keys, keyboard layout, touch and pointer capture. Input must be sent only on the authenticated session socket; no parallel unvalidated path. |
| Text clipboard | Guacamole clipboard stream (CLIPRDR) with `disable-copy`/`disable-paste` flags | Text only. Do not claim image/HTML clipboard parity. Policy is enforced server-side by parameter mapping and audit. |
| Audio output | RDPSND; `disable-audio=false`; browser `Guacamole.AudioPlayer` (Web Audio) | Browser autoplay requires a user gesture; show an explicit "Enable sound" control. No silent autoplay claim. |
| Microphone | `AUDIO_INPUT`; `enable-audio-input=true`; browser `getUserMedia` | Requires HTTPS (except localhost) and user permission. Guacamole 1.6.0 contains the 1.5.5 audio-input regression fix (`GUACAMOLE-1940` per Phase 6 notes). Still needs real RDS acceptance. |
| Printing | `enable-printing=true`, `printer-name=NetPlus PDF`; guacd receives PostScript and uses Ghostscript `gs` to produce PDF; browser downloads the file | AGPL/commercial Ghostscript decision; no auto-open; no silent local printing; PDF is untrusted. See §7. |
| Drive | `enable-drive=true`; `drive-path` is a directory on the **guacd host**, not the user's local disk; `disable-upload`/`disable-download` | This is a gateway-side virtual drive, not client drive redirection. A browser file manager/upload/download UI is still needed. Do not call it "your C: drive". |
| RemoteApp/RAIL | `remote-app`, `remote-app-dir`, `remote-app-args` | Requires an RDS RemoteApp collection; not the same as the agent's single-window shell. |
| Multi-monitor | **Not available** in Guacamole 1.6.x; `GUACAMOLE-288` is open with no fix version [S6] | Deny `multiMonitor` in policy. Do not use a pre-release patch as a product claim. |
| Session recording | Guacamole `recording-*` parameters exist, but the NetPlus scaffold denies recording because gateway recording is not implemented/audited | Do not enable until policy, retention, consent and storage are designed. |

Security notes:

- The browser must never receive the RDP password, target host or arbitrary guacd parameters. The server owns target selection and the guacd handshake.
- The gateway ticket is short-lived, one-time, bound to user/session/application/target/gateway. Keep the existing 5–60 s TTL and fail-closed JTI store; a multi-instance gateway needs a shared transactional JTI store (not present).
- guacd TCP is plaintext in the current scaffold; isolate it on loopback/private networking. Do not expose 4822.
- Guacamole is a native parser of untrusted RDP/Guacamole data. Pin versions/digests, build from reviewed sources, isolate the container, maintain CVE monitoring and produce an SBOM.

### 3.6 Licensing: Apache-2.0 and AGPL implications

- **Apache Guacamole** server and `guacamole-common-js` are **Apache-2.0**; Guacamole's own page explicitly says it can be embedded in commercial/proprietary projects under the Apache terms [S5]. Keep `LICENSE`/`NOTICE`, do not use Apache trademarks to imply endorsement, and record the exact release/tag.
- **FreeRDP** is **Apache-2.0** [S9]. Keep notices; the Windows nightly used by the build-only adapter is unsigned and not a product component.
- **IronRDP** is **MIT OR Apache-2.0** [S10]. If adopted, keep the chosen licence notices and the Rust/WASM dependency SBOM.
- **Myrtille** is **Apache-2.0** [S11]; it uses a FreeRDP fork, so review the fork's notices too.
- **Ghostscript** (only if Guacamole printing is enabled) is **AGPL-3.0 or Artifex commercial**. The AGPL has network-use/source-disclosure obligations; a separate process does not automatically avoid them. Do not bundle the AGPL build in a proprietary installer/SaaS without legal review. This is engineering guidance, not legal advice. See §7 and `docs/LICENSING_REQUIREMENTS.md`.
- **GPLv3** components (e.g. Janus, if it were used as an SFU) are not AGPL but still impose distribution/source obligations. Avoid mixing them into a proprietary bundle without review.
- **H.264** is not covered by Apache/BSD licences; patent-pool licensing is separate. See §4.
- **Windows/RDS** licensing is separate from all open-source licences: Windows Server CALs + RDS CALs; no termsrv patch or session-limit bypass.

### 3.7 Decision box — TR-003

| Question | Answer |
|---|---|
| **Recommended path** | Continue the Phase 6 Guacamole scaffold to a complete Guacamole 1.6.0 gateway + vendored browser client; keep IronRDP as a measured alternative; do not ship FreeRDP WASM/websockify as the product gateway. |
| **Libraries / licences** | guacd + `guacamole-common-js` Apache-2.0; FreeRDP Apache-2.0; Ghostscript AGPL/commercial only if printing; Windows RDS CALs separately. |
| **Buildable in this repo without new infrastructure** | Fastify route, DB target model, ticket mint/upgrade, vendored browser client, policy mapping, audit, negative tests against the existing fake guacd. The scaffold and tests already cover the protocol skeleton. |
| **Needs lab / certificate / hardware** | Windows Server 2022/2025 RDS host + RD Licensing (grace), two non-admin users, Linux guacd 1.6.0 pinned, internal/valid TLS certificate, real browser + speakers/mic/two displays for channel tests. |
| **Effort (1 senior engineer, ±50%)** | 5–8 engineer-weeks with lab for a complete first vertical slice; 2–3 engineer-weeks without lab for route/target/browser against fake guacd. IronRDP alternative: 8–12 engineer-weeks. FreeRDP WASM spike: 2–3 engineer-days. |
| **Acceptance evidence** | Real browser RDP session renders and accepts mouse/keyboard; text clipboard both directions; audio plays after a gesture; mic reaches a remote recorder only with policy/permission; a real app prints Persian + Latin text to a valid PDF; drive upload/download SHA-256 matches; negative tests for wrong ticket/target/origin/policy; RDS CAL/grace record; no public 3389/4822; latency/FPS measured and reported. |
| **Main risks** | RDS CAL cost/audit; native parser CVEs in guacd/FreeRDP; guacd plaintext TCP; credential handling; no multi-monitor; CPU/latency vs native RDP; Ghostscript AGPL; browser clipboard/audio permissions; session recording not implemented; in-process ticket store prevents HA. |

---

## 4. TR-005 — WebRTC media/input transport

### 4.1 P2P vs SFU vs relay

| Topology | How it works | Strengths | Costs / risks | Fit |
|---|---|---|---|---|
| **P2P** browser ↔ agent | Direct `RTCPeerConnection`; signaling over the existing authenticated WebSocket | Lowest hop; no SFU CPU; good on a LAN/lab | Agent needs an inbound-reachable candidate or TURN; exposes agent network identity; no central recording/shadowing/policy; every viewer adds host upload; NAT/firewall pain | **Lab only**, or a single trusted LAN |
| **SFU** (recommended) | Agent publishes one media stream to an SFU; browser subscribes; SFU forwards RTP without transcoding | Central policy/auth/TURN/recording; multiple viewers/shadowing possible; agent only uploads once; congestion control and simulcast | Extra hop/latency; SFU CPU/bandwidth/ops; media is decrypted at the SFU (no end-to-end claim) | **Product path** |
| **TURN relay only** | Both peers relay through coturn; no SFU | Simple NAT traversal; keeps DTLS-SRTP peer-to-peer | Still needs signaling/auth; no recording/multi-viewer; TURN bandwidth cost; no adaptive layer routing | Useful fallback for 1:1; not a full media architecture |
| **MCU / transcoding** | Server decodes and mixes/re-encodes | Lowest client CPU; heterogeneous codecs | Highest server CPU; quality loss; not needed for 1:1 remote desktop | Avoid |

For a remote-desktop product, an SFU with one publisher and one subscriber is still useful: it gives a stable public media endpoint, TURN, per-session policy, bitrate caps, recording and a clean fallback. P2P is acceptable only as a lab proof because it cannot provide those controls.

### 4.2 Codecs

| Codec | Licence / patent note | WebRTC role | Notes |
|---|---|---|---|
| **VP8** | libvpx BSD-3; royalty-free | Mandatory-to-implement for WebRTC browsers/non-browsers; RTP payload RFC 7741 | Best compatibility baseline; lower compression efficiency; software encode is CPU-heavy at high resolution |
| **VP9** | libvpx BSD-3; royalty-free | Optional; widely supported | Better compression for screen content; higher encode CPU; test browser/GPU support |
| **AV1** | libaom/SVT-AV1 BSD-3; royalty-free (AOMedia) | Optional; increasingly supported in 2026 browsers/hardware | Best compression and screen-content modes; encode cost/hardware availability varies; test Safari/mobile |
| **H.264** | OpenH264 BSD-3 with Cisco binary patent terms; x264 GPLv2; Media Foundation hardware MFT | Mandatory-to-implement for WebRTC browsers (Constrained Baseline); required for some Safari/hardware paths | **Patent-pool licensing is separate from the source licence.** Do not ship x264 in a proprietary product without a commercial licence. Use hardware MFT only after legal review. |
| **Opus** | BSD-3; royalty-free [S23] | Mandatory WebRTC audio codec; 48 kHz | Use 20 ms frames; mono for mic, stereo for app audio; FEC/PLC where available |
| **HEVC/H.265** | Patent pools; inconsistent browser support | Not needed | Avoid for this product |

The WebRTC specification requires browsers to implement VP8 and H.264 Constrained Baseline; Opus is the audio baseline [S12][S13]. A safe product baseline is **VP8 + Opus**, with VP9/AV1 as negotiated improvements. H.264 is a compatibility lever, not a free default.

For screen content, set `contentHint = "text"`/`"detail"` where supported and prefer lossless/high-quality modes for sharp UI text. This is an encoder/browser behaviour, not a guarantee; measure legibility at the target resolution.

### 4.3 NAT, ICE, STUN and TURN

- **ICE** (RFC 8445) gathers host, server-reflexive (STUN) and relay (TURN) candidates; the browser and agent/SFU select a candidate pair [S16].
- **STUN** (RFC 8489) discovers the public reflexive address; it does not relay media [S15].
- **TURN** (RFC 8656) relays media when direct connectivity fails (symmetric NAT, restrictive firewall). Use **TURN over TLS on 443** for enterprise networks that block UDP; coturn supports UDP/TCP/TLS/DTLS [S14][S20].
- **Do not put static TURN credentials in the browser.** Use short-lived HMAC credentials derived from a shared secret (TURN REST-style), scoped to user/session and expiry; rotate the secret; rate-limit allocations and bandwidth per session.
- **Agent-side NAT:** if the agent publishes to a public SFU, it makes an outbound DTLS connection and needs no inbound port. If the SFU is on the same private network, host candidates are enough; remote browsers may still need TURN.
- **Security:** DTLS-SRTP protects each hop. If an SFU terminates the media, the SFU can see plaintext RTP; do not claim end-to-end encryption. Bind the media session to the existing signed launch ticket/session id, verify the DTLS fingerprint through the authenticated signaling channel, and reject replayed/foreign session ids.
- **Abuse:** TURN is an amplification/relay service. Authenticate every allocation, cap bandwidth and lifetime, log allocations without credentials, and monitor for open-relay behaviour.
- **Observability:** collect candidate-pair type, selected pair, RTT, jitter, packet loss, bitrate, frames decoded/dropped, encoder CPU and fallback events per session. Do not call browser RTT "input-to-photon latency".
- **Input:** send keyboard/mouse over an ordered reliable SCTP data channel; pointer moves may be coalesced, but key down/up and button transitions must be reliable and sequenced. Reuse the existing `InputEvent` validation, session ownership, rate limits and audit; do not create a second unvalidated input path.

### 4.4 Packaging with the existing Node agent

The agent is a Node 22/TypeScript process bundled with `tsup`, using `ws`, `sharp`, `koffi` and `node-screenshots`; the installer is unsigned and the agent runs in the interactive user session (`apps/host-agent/package.json`, `AGENTS.md`).

| Option | What it adds | Packaging impact | Verdict |
|---|---|---|---|
| **`werift`** (MIT) | Pure TypeScript ICE/DTLS/SRTP/SCTP; RTP packetizers; no encoder | No native binary; easiest installer; you must supply encoded H.264/VP8/AV1 and Opus frames | Good for signaling/data channel and a lab; requires an encoder helper |
| **`@roamhq/wrtc`** (BSD-2-Clause; libwebrtc BSD-3) | Native libwebrtc; real video/audio tracks from Node | Prebuilt `win32-x64` N-API binary; must be bundled/signed; platform-specific; AV/SmartScreen friction; larger installer | Fastest video proof; production acceptable only with signed native dependency and clean-VM packaging tests |
| **Separate native helper EXE** (C#/C++), Node only signals | Helper captures/encodes and sends RTP/Opus over a local pipe; Node owns signaling/SFU | Reuses the WGC helper pattern; isolates crashes; helper must be signed; IPC protocol must be bounded/authenticated | **Recommended long-term packaging**: keeps native code out of the main agent bundle and matches the existing helper precedent |
| **`@discordjs/opus`** (MIT) | Native libopus bindings for Node | Prebuilt Windows x64; Node 22+; must be bundled/signed | Viable for Opus if not using a helper; still a native addon |

Session 0 warning: a Windows service cannot access the interactive user's camera/microphone or desktop. WASAPI endpoint loopback in Session 0 can capture **all** sessions, which is a privacy problem [S24][S46]. Media capture must run in a per-user session worker (currently blocked under `HOST-009`), not in a LocalSystem service.

### 4.5 Browser support (expected, must be tested)

| Browser | Video | Audio | Data channel | Notes |
|---|---|---|---|---|
| Chrome / Edge (Chromium) | VP8/VP9/AV1/H.264; WebCodecs | Opus | Yes | Primary target; best codec/hardware coverage |
| Firefox | VP8/VP9/AV1; H.264 via OS | Opus | Yes | Test H.264 availability and AV1 encode/decode |
| Safari (macOS/iOS) | H.264/VP8/VP9/AV1 depending on version/hardware | Opus | Yes | Highest risk: autoplay, backgrounding, codec/hardware differences; lab-only until tested |
| Mobile Chromium/Firefox | Device-dependent | Opus | Yes | Touch/keyboard/IME not certified; background restrictions |

`getUserMedia` requires a secure context (HTTPS or localhost) and explicit user permission; `navigator.mediaDevices` is undefined in insecure contexts [S17]. Audio playback is subject to autoplay blocking; start it from a user gesture and handle `NotAllowedError` [S18].

### 4.6 Decision box — TR-005

| Question | Answer |
|---|---|
| **Recommended path** | For 1:1 product sessions: agent publishes to an SFU (mediasoup ISC if staying in Node, or LiveKit Apache-2.0 as a separate service), browser subscribes; VP8 + Opus baseline; TURN (coturn BSD-3) for NAT; existing WebSocket frame stream remains the fallback. P2P only for lab. |
| **Libraries / licences** | mediasoup ISC [S19]; LiveKit Apache-2.0 [S21]; coturn BSD-3 [S20]; werift MIT; `@roamhq/wrtc` BSD-2; libwebrtc BSD-3; Opus BSD-3; VP8/VP9/AV1 BSD-3 codec implementations; avoid Janus GPLv3 [S22] and x264 GPLv2 without review. |
| **Buildable in this repo without new infrastructure** | Signaling contract, data-channel input using the existing validated `InputEvent`, ticket/session binding, a lab-only WebRTC transport behind a flag, loopback tests using `tools/webrtc-poc`, capability truth, fallback switch. No real TURN/SFU/public-network acceptance. |
| **Needs lab / certificate / hardware** | Public/private TURN server, network impairment (loss/jitter/bandwidth), Chrome/Firefox/Safari/mobile matrix, multi-session load, hardware encoder (Media Foundation/GPU), security review, clean-VM installer test. |
| **Effort (1 senior engineer, ±50%)** | Audio-only Opus over the existing WebSocket: 2–4 engineer-weeks. 1:1 WebRTC video + input + auth + fallback on LAN: 6–10 engineer-weeks. Add TURN/SFU/ops: +4–6. Add hardware encode/multi-session: +4–6. Full product path: 12–20 engineer-weeks. |
| **Acceptance evidence** | Two browsers (Chromium + Firefox, then Safari) establish a session; ICE uses a nominated UDP pair; forced `iceTransportPolicy: relay` works through TURN; 30-minute soak; packet loss/jitter test; input RTT and decoded FPS reported; DTLS fingerprint bound to the ticket; unauthorized/foreign session rejected; fallback to WS frames works; no end-to-end encryption claim when the SFU terminates media. |
| **Main risks** | Native addon supply chain/packaging; TURN abuse/cost; codec patent licensing (H.264); CPU software encode; Session 0 device access; browser autoplay/background behaviour; SFU DoS/scale; media recording consent; no multi-session load evidence. |

---

## 5. TR-006 — Audio output redirection

### 5.1 WASAPI: endpoint loopback vs process loopback

Windows has two relevant WASAPI capture modes:

| Mode | API / flag | What it captures | Availability | Privacy |
|---|---|---|---|---|
| **Endpoint loopback** | `IMMDevice` for a render endpoint + `IAudioClient::Initialize` with `AUDCLNT_STREAMFLAGS_LOOPBACK`; shared mode only | The mix of **all** audio rendered to that endpoint, regardless of process/session | Windows 10 1703+ supports event-driven loopback clients; earlier versions need a render-stream workaround [S24] | Captures every app on the endpoint; can capture all Terminal Services sessions when run in Session 0 [S24] |
| **Process loopback** | `ActivateAudioInterfaceAsync` with `VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK` and `AUDIOCLIENT_ACTIVATION_PARAMS` (`INCLUDE`/`EXCLUDE_TARGET_PROCESS_TREE`) | Audio rendered by the target process and its children (or all except them), independent of a physical endpoint | Microsoft documents Windows 10 build 20348 in the enum/sample; one page says 20438. Treat **Windows 11 22000+ / Server 2022+** as the practical floor and validate the exact build [S25][S26] | Matches the agent's launched process tree; best app-only privacy control |

The agent already owns the launched process tree and Job Object. Process loopback with `INCLUDE_TARGET_PROCESS_TREE` is therefore the natural audio analogue of WGC per-window capture. It is **not** a security boundary: a compromised target can render whatever it wants, and a child/audio-host process outside the tree may be missed. Chrome/Electron audio services are a specific test case; verify per application before claiming app-only audio.

If process loopback is unavailable (for example Windows 10), the safe default is **fail closed**. An optional "host audio mix" policy may be offered only with an explicit warning that it captures all audio on the endpoint (and potentially all sessions if run in Session 0). Do not silently use endpoint loopback as a fallback.

### 5.2 Encoding and delivery

Recommended pipeline:

```
Target process tree
  │ WASAPI process loopback (shared mode; 48 kHz mix format; float32)
  ▼
PCM frames (20 ms) → resample/convert → Opus encoder (48 kHz, mono/stereo, 64–128 kbps)
  ▼
WebRTC audio track (preferred)  or  binary Opus frames over the authenticated WebSocket
  ▼
Browser Web Audio / <audio> playback (user gesture, mute, volume)
```

- **Opus** is BSD-3 and royalty-free [S23]. Use 20 ms frames, 48 kHz, mono for a single app or stereo for media; enable FEC/PLC only where the transport supports it. Do not claim a latency number until measured.
- **WebRTC** gives jitter buffering, congestion control, packet loss concealment and AEC integration; it is the preferred delivery once `TR-005` exists. **WebSocket** Opus is simpler and fits the existing auth/session socket, but needs a jitter buffer, sequence numbers, loss concealment and a bandwidth cap; it is a reasonable first vertical slice.
- **PCM over WebSocket is not a product path** at 48 kHz stereo (≈1.5 Mbps uncompressed) and lacks loss handling.
- **Browser playback** requires a user gesture (autoplay policy) [S18]; expose a sound/unmute control and handle `NotAllowedError`. Do not autoplay remote audio silently.
- **Echo cancellation is not needed for output-only audio.** It becomes relevant for `TR-007`: cancel the remote playback from the microphone capture. Browser `getUserMedia({audio:{echoCancellation:true}})` is best-effort; host-side AEC3 (libwebrtc/webrtc-audio-processing, BSD-3) would be needed only if the agent captures the mic itself.
- **Protected/DRM audio** may be silenced or blocked by the audio engine; document the failure instead of claiming capture of protected content.
- **Device changes**: default endpoint changes, Bluetooth/headset switches and sample-rate changes must restart the capture stream cleanly; do not crash the session.

### 5.3 Licensing and libraries

| Component | Licence | Note |
|---|---|---|
| WASAPI / Windows audio APIs | Windows SDK; OS component | No extra runtime licence; COM interop or C#/C++ helper |
| Opus reference/libopus | BSD-3-Clause; royalty-free [S23] | Safe for commercial distribution with notices |
| Concentus (pure C# Opus) | BSD-3-Clause (same Opus terms) | Useful if the helper is C#; verify .NET target/compiler |
| NAudio | MIT | Convenient WASAPI wrapper for .NET; vendor the DLL/source with licence |
| `@discordjs/opus` | MIT | Native libopus bindings; Windows x64 prebuilt; bundle/sign |
| WebRTC AEC3 / libwebrtc | BSD-3-Clause | Patent grants for WebRTC codecs are separate; legal review |

### 5.4 Decision box — TR-006

| Question | Answer |
|---|---|
| **Recommended path** | Agent-mode: WASAPI **process loopback** of the launched process tree → Opus → WebRTC audio track when available, otherwise authenticated WebSocket Opus frames → browser playback after a user gesture. RDP-mode: Guacamole RDPSND (`disable-audio=false`). |
| **Buildable in this repo without new infrastructure** | Protocol messages, policy flags (`audio`), browser playback UI/mute/volume, synthetic PCM/Opus fixture tests, audit events, fallback logic. A C# WASAPI helper can be prototyped on Windows with the in-box compiler if it uses COM interop; a real device is needed for acceptance. |
| **Needs lab / certificate / hardware** | Windows 11 22000+ host with speakers/headphones, a target app that plays known audio, a second app for isolation testing, process-loopback build validation, browser autoplay tests, and (for RDP mode) an RDS/guacd lab. |
| **Effort (1 senior engineer, ±50%)** | Agent-mode output: 3–5 engineer-weeks (capture helper, Opus, protocol, playback, policy, tests). RDP-mode output: 1–2 engineer-weeks after the RDP M3 route. Multi-session/device-change hardening: +2–3. |
| **Acceptance evidence** | A known tone/speech from the target app is audible in Chrome after a gesture; mute/volume work; policy deny produces silence + audit; a second app's audio is excluded under process loopback (or the limitation is documented); protected content failure is visible; latency/CPU/bitrate measured; no capture when policy is off; no Session 0 capture. |
| **Main risks** | Process-loopback build floor and per-app audio-host behaviour; privacy of endpoint fallback; protected/DRM audio; Session 0 capture-all; CPU/bandwidth; browser autoplay; device changes; no multi-session evidence. |

---

## 6. TR-007 — Microphone redirection

### 6.1 Two very different problems

| Mode | Mechanism | Feasibility | Why |
|---|---|---|---|
| **RDP gateway (Mode A)** | Guacamole `enable-audio-input=true`; browser `getUserMedia` → Guacamole `AUDIO_INPUT` virtual channel → RDP session's audio input device | Feasible with Guacamole 1.6.0 + a real RDS host; needs lab acceptance | RDP provides an audio-input virtual channel; the Windows session sees a redirected capture device without a custom driver |
| **Agent-mode (Mode B)** | Browser mic → NetPlus agent → remote Windows application as a microphone device | **Not feasible in user mode** | Windows has no user-mode API to create an audio **capture** endpoint that other applications can select. Every virtual microphone is a kernel-mode audio driver (WDM/ACX/SysVAD) [S31]. |

This asymmetry is the key finding. Do not promise "microphone redirection" for agent-mode sessions until a signed kernel-mode virtual audio driver exists.

WASAPI capture of a physical microphone (`IAudioCaptureClient`) is straightforward and can be used for a local level meter/preview. It does **not** make the remote application see a microphone; only a kernel-mode virtual audio endpoint does that.

### 6.2 RDP-mode microphone

- Guacamole's RDP `AUDIO_INPUT` support was fixed in the 1.5.5/1.6.0 line (`GUACAMOLE-1940` per the Phase 6 notes). The gate is `enable-audio-input` plus the application policy.
- Browser capture: `navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, deviceId } })`; requires HTTPS (or localhost) and explicit permission [S17].
- Audio format: Guacamole uses `audio/L16`/`audio/L8` PCM in the tunnel; guacd converts to the RDP audio-input format. Keep 48 kHz/16-bit mono as the baseline and resample only at the edge.
- **Echo cancellation**: the browser's AEC can cancel remote audio played in the same page; test with speakers and headset. Host-side AEC is not normally needed in RDP mode because the browser captures the mic and guacd forwards it. If the remote app also plays audio back, the browser's AEC reference should include that playback; verify rather than assume.
- **Permission/consent**: denied permission leaves the session usable without a mic; show the state; audit start/stop; no capture when policy is off; no recording by default.
- **Device selection**: enumerate devices only after permission; handle unplug/change; release tracks on session end.

### 6.3 Agent-mode microphone (blocked)

To make an arbitrary Windows application see the browser microphone in agent-mode, you need a **virtual audio capture endpoint**. Microsoft's virtual audio device samples (SysVAD/ACX) are WDM/ACX **kernel-mode** drivers [S31]. Windows driver policy requires new kernel-mode drivers to be signed by the Microsoft Hardware Dev Center; Windows Server 2016+ only loads HLK/dashboard-signed device/filter drivers, and attestation signing is not accepted there [S32][S33]. The practical requirements are:

- EV code-signing certificate for the Hardware Dev Center account.
- Driver package + INF/catalog + HLK testing (Server) or attestation (client) — not a small side project.
- A signed driver installed on every host, plus distribution/licensing rights.
- A user-mode service/helper to feed PCM into the driver; per-session isolation; uninstall/upgrade.
- Security review: a kernel audio driver is a high-value attack surface.

Commercial virtual-audio-cable products exist, but bundling them requires redistribution rights and still installs a kernel driver. Do not silently depend on a user-installed third-party cable; do not claim it as a NetPlus feature.

**Recommendation:** defer agent-mode microphone. Deliver RDP-mode microphone with Guacamole when the RDS lab exists. If agent-mode mic becomes a release gate, scope it as a separate driver project with legal/signing/HLK budget, not as a Node feature.

### 6.4 Decision box — TR-007

| Question | Answer |
|---|---|
| **Recommended path** | RDP-mode: Guacamole `AUDIO_INPUT` + browser `getUserMedia`, policy-gated. Agent-mode: **do not claim** until a signed kernel-mode virtual audio driver exists; if required, treat it as a separate driver programme. |
| **Libraries / licences** | Guacamole Apache-2.0; browser Media Capture API; Opus/PCM codecs BSD-3; SysVAD sample is Microsoft sample code (review its licence/redistribution terms); any commercial virtual audio driver needs a redistribution licence. |
| **Buildable in this repo without new infrastructure** | Browser mic permission/consent UI, device selection, mute/level meter, policy flags, protocol messages, audit, synthetic PCM tests. No virtual microphone device. |
| **Needs lab / certificate / hardware** | RDP-mode: RDS/guacd lab, microphone/headset, speakers, remote recorder, acoustic echo test. Agent-mode: Windows Driver Kit/Visual Studio, EV certificate, Hardware Dev Center account, HLK/attestation, test-signed driver lab, real apps. |
| **Effort (1 senior engineer, ±50%)** | RDP-mode: 2–3 engineer-weeks after RDP M3. Agent-mode: 10–16 engineer-weeks for a minimal signed driver + helper, excluding certification delays and legal review; high uncertainty. |
| **Acceptance evidence** | RDP-mode: browser mic speech reaches a remote recorder only with policy + permission; denied permission leaves the session usable; mute/level meter work; echo test; no capture when disabled; audit. Agent-mode: app lists "NetPlus Microphone", audio matches, driver signed/HLK record, uninstall clean, no cross-session capture. |
| **Main risks** | Agent-mode is blocked by kernel-driver signing/certification; privacy/consent; echo; device changes; Session 0; no recording default; commercial driver licensing; driver attack surface. |

---

## 7. REF-005 — Universal/virtual printer

### 7.1 Two modes, two pipelines

| Mode | Pipeline | Driver? | Ghostscript? | Status |
|---|---|---|---|---|
| **RDP gateway (Mode A)** | App → redirected printer "NetPlus PDF" (RDPDR) → guacd receives PostScript → Ghostscript → PDF blob → browser download | No Windows printer driver on the RDS host; RDP provides the redirected queue | **Yes**, `gs` on the guacd host | Feasible; gate exists in the scaffold; no real print acceptance |
| **Agent-mode (Mode B)** | App → "NetPlus PDF" virtual printer (MSIX Print Support App v4) → PDF written to per-session spool → agent uploads → API queue → browser download | **No legacy v3/v4 driver**; a signed MSIX app, not a kernel driver | **No**; PSA v4 can use the built-in XPS→PDF converter | Preferred future path; requires Windows SDK/MSIX build/signing |

### 7.2 Why a legacy print driver is the wrong investment

Microsoft is retiring the third-party v3/v4 print-driver model:

- From **2026-01-15**, for Windows 11+ and Windows Server 2025+, new printer drivers are not published to Windows Update by default; submissions go through a manual review/exception process [S36].
- From **2026-07-01**, Windows prefers the inbox **Microsoft IPP Class Driver** for new printer installations [S36].
- From **2027-07-01**, third-party driver updates are limited to security fixes [S36].
- **Windows Protected Print Mode (WPP)** removes printers that use third-party drivers and blocks their reinstallation while enabled; it uses Windows Ready Print / the IPP class driver and Mopria-certified devices [S34][S35][S57][S58]. Microsoft says WPP will be enabled by default at a future date; it is not the default today [S35].
- New printer driver submissions need Microsoft signing; kernel-mode drivers need Microsoft signing and, on Windows Server 2016+, HLK/dashboard signing (attestation is not accepted for device/filter drivers) [S32][S33].

Therefore: **do not build a custom v3/v4 PDF printer driver.** Even if it works in a lab, WPP and the driver-servicing roadmap make it a dead end. The modern supported path is a **Print Support App v4 virtual printer**: a packaged MSIX app that registers a software print queue, receives PDL data, and produces PDF without a legacy driver [S37][S38].

### 7.3 Recommended agent-mode design: PSA v4 virtual printer

Manifest shape (abridged; see [S38] for the full schema):

```xml
<Extensions>
  <printsupport2:Extension Category="windows.printSupportVirtualPrinterWorkflow"
                              EntryPoint="Tasks.PrintSupportWorkflowBackgroundTask">
    <PrintSupportVirtualPrinter DisplayName="NetPlus PDF"
                                 PrinterUri="netplus:pdf"
                                 PreferredInputFormat="application/oxps"
                                 PdcFile="Config\PRINTER_PDC.xml">
      <SupportedFormats>
        <SupportedFormat Type="application/pdf" MaxVersion="1.7" />
      </SupportedFormats>
    </PrintSupportVirtualPrinter>
  </printsupport2:Extension>
  <printsupport:Extension Category="windows.printSupportExtension"
                          EntryPoint="Tasks.PrintSupportExtensionBackgroundTask"/>
  <printsupport:Extension Category="windows.printSupportSettingsUI" EntryPoint="PrintSupportApp.App"/>
  <printsupport:Extension Category="windows.printSupportJobUI" EntryPoint="PrintSupportApp.App"/>
</Extensions>
```

Key points:

- `PreferredInputFormat` is `application/oxps` or `application/postscript`; `OutputFileTypes` is **omitted** so the user does not get a Save As dialog — the app receives the job and routes it to the NetPlus spool. If `OutputFileTypes` is present, Windows marks the queue as a file printer and shows Save As [S38].
- The background task receives `PrintWorkflowVirtualPrinterDataAvailableEventArgs`; it can call `GetPdlConverter(PrintWorkflowPdlConversionType.XpsToPdf)` and write PDF to a per-session spool file [S37]. This uses the Windows-provided converter; no Ghostscript.
- The app is an MSIX package; Windows requires MSIX packages to be signed [S49]. For production use Azure Artifact Signing (recommended) or an OV certificate; self-signed only for lab/test with the certificate trusted on the device.
- PSA v4 is a modern Windows 11-era feature; the official docs do not state a single minimum build in the pages reviewed. Treat **Windows 11 24H2+** as the practical validation floor and test on the exact target builds; do not claim Windows 10 support.
- The virtual printer is installed per user/app package, not as a machine-wide kernel driver. That is better for least privilege, but it still must be provisioned and updated like an app.
- If WPP is enabled, PSA v4 is the supported customization path; legacy PDF drivers may be removed [S34][S57].

### 7.4 Server queue and client download

The database already has an unused `print_jobs` table (Phase 6 notes). A minimal production slice:

```
PSA app / guacd
  │ writes PDF to a per-session spool file (random name, restrictive ACL)
  ▼
Host agent / gateway
  │ authenticates, validates %PDF- header, size/page cap, SHA-256
  │ uploads via the existing authenticated control/session channel
  ▼
API
  │ stores metadata in print_jobs + file in a private spool (not PostgreSQL)
  │ enforces per-user/session/app policy, quota, retention, audit
  ▼
Browser
  │ lists jobs, previews optionally (sandboxed PDF.js), downloads via one-time token
  │ Content-Disposition: attachment; X-Content-Type-Options: nosniff
```

Rules:

- Treat every PDF as untrusted: no auto-open, no shell execution, no local printer fallback, no inline HTML. If preview is offered, use a sandboxed PDF viewer and a strict CSP; PDF.js is Apache-2.0 but has its own CVE history — keep it patched or skip preview.
- Enforce max size, max pages (parse with a bounded PDF library), per-user/session quota, expiry and cleanup. Do not store print jobs forever.
- Audit request/completion/download/delete without document content. Never log the PDF bytes or print-spool path.
- A print job is not proof of delivery; the browser download is the delivery event. Do not claim "printed" until the user downloads or the policy explicitly defines completion.
- Malware/DLP scanning is **not** implemented; extension/MIME checks are not content scanning. Say so.
- For RDP mode, guacd's PDF blob is the input to the same queue; the difference is where the PDF came from, not the queue contract.

### 7.5 Alternatives and why they are not first

| Alternative | What it is | Why not first |
|---|---|---|
| **Microsoft Print to PDF** | Built-in Windows optional feature; app prints and a Save As dialog asks for a path | Interactive dialog is not server-grade; automating the dialog is fragile/unsafe; WPP may remove software printers. Could be a manual fallback, not a product pipeline [S56]. |
| **Commercial PDF printer driver/SDK** (Amyuni, PDF-XChange, novaPDF, Black Ice, etc.) | Signed/licensed PDF driver or PSA printer | Requires redistribution rights and per-session licensing; legacy driver variants are exposed to WPP/driver deprecation. A commercial **PSA v4** printer is worth evaluating if build-vs-buy favours it. |
| **Local IPP virtual printer** (Microsoft IPP Class Driver pointing at a local IPP server) | Driverless queue that sends IPP jobs to our service | Architecturally attractive and WPP-compatible, but unproven for this use case; needs an IPP server, PDL handling and Windows queue installation tests. Lab spike only. |
| **Universal Print** | Microsoft 365 cloud print service | Designed for physical/cloud printers and organizational print management, not per-session PDF download; adds a cloud dependency/licence. |
| **Ghostscript in agent-mode** | Convert PostScript/XPS to PDF on the host | AGPL/commercial licensing and an extra native dependency; PSA v4's built-in converter avoids it. Keep Ghostscript for the Guacamole RDP path only if legally cleared. |

### 7.6 Licensing

- **PSA v4 / Windows print stack**: OS component; MSIX package signing is required. No Ghostscript.
- **Ghostscript** (RDP mode): **AGPL-3.0 or Artifex commercial**. AGPL network-use/source-disclosure obligations; separate process is not an automatic shield. Do not bundle without legal review. `RDP_PRINTING_ENABLED` must remain fail-closed until the licence acknowledgement and a real `gs` check exist.
- **PDF libraries**: PDF.js Apache-2.0; pdf-lib MIT; both need notices and patching. A commercial PDF SDK needs a licence.
- **Windows driver signing** (only if a legacy/commercial driver is chosen): EV certificate for Hardware Dev Center; WHQL/attestation; Server 2016+ HLK-only for device/filter drivers [S32][S33].

### 7.7 Decision box — REF-005

| Question | Answer |
|---|---|
| **Recommended path** | Agent-mode: signed MSIX **PSA v4 virtual printer** → per-session PDF spool → API `print_jobs` queue → browser download. RDP-mode: Guacamole virtual printer + Ghostscript, gated by legal/licence and real `gs` validation. Do **not** build a v3/v4 driver. |
| **Libraries / licences** | Windows PSA v4/WinRT + MSIX signing; Ghostscript AGPL/commercial for RDP mode; PDF.js Apache-2.0 / pdf-lib MIT if used; Windows SDK for the packaged app. |
| **Buildable in this repo without new infrastructure** | `print_jobs` schema/API, spool storage, one-time download tokens, policy/quota/retention/audit, browser list/download UI, synthetic PDF tests, cleanup tests. No PSA app build (needs Windows SDK/MSIX) and no real print acceptance. |
| **Needs lab / certificate / hardware** | Windows 11 24H2+ test host, Windows SDK/Visual Studio, MSIX signing certificate/Artifact Signing, real apps (Office/Adobe/Notepad) with Persian + Latin fonts, a PDF validator/page counter, WPP-enabled test, and an RDS/guacd+Ghostscript lab for RDP mode. |
| **Effort (1 senior engineer, ±50%)** | Guacamole RDP printing: 3–5 engineer-weeks after RDP M3, plus legal review. PSA v4 app + queue: 6–10 engineer-weeks. Legacy driver: 12+ engineer-weeks plus certification, **not recommended**. |
| **Acceptance evidence** | A real app prints Persian + Latin to "NetPlus PDF"; the browser receives a valid PDF with the expected page count and SHA-256; queue/list/preview/cancel/delete work; policy deny fails closed; `gs` missing fails visibly (RDP mode); WPP-enabled test passes with PSA; cleanup/retention/audit verified; no auto-open/local print; no malware-scan claim. |
| **Main risks** | WPP/driver deprecation; MSIX signing/provisioning; Ghostscript AGPL; malicious PDFs; print bombs/page limits; spool cleanup/PII; Persian font/rendering differences; no malware/DLP scanning; PSA v4 build complexity/minimum OS. |

---

## 8. REF-008 — Webcam bridge

### 8.1 Two meanings of "webcam bridge"

| Mode | What the remote app sees | Mechanism | Feasibility |
|---|---|---|---|
| **RDP gateway (Mode A)** | A redirected camera inside the RDP session | RDP camera redirection dynamic virtual channel (RDPECAM) | Depends on the gateway. FreeRDP has an `rdpecam` channel/camera backend in recent releases; Guacamole 1.6.0's documented RDP parameters do not include webcam redirection; IronRDP's advertised channel list does not list a camera. Treat as a **lab spike**, not a product claim [S4][S7][S10]. |
| **Agent-mode (Mode B)** | A camera device visible to Windows applications in the session | Windows 11 **Media Foundation virtual camera** fed by browser WebRTC video | Feasible in user mode on Windows 11 build 22000+; requires a C++ COM media source and packaging. No kernel driver. |

A browser-only camera preview is **not** webcam redirection. It does not let Word, Teams, Zoom or a custom app use the camera. Do not present a preview as parity.

### 8.2 Agent-mode: Windows 11 virtual camera

`MFCreateVirtualCamera` creates a user-mode software camera source that the Media Foundation frame-server pipeline exposes to applications as if it were a capture device:

- Minimum client: **Windows build 22000** [S29][S30].
- `MFVirtualCameraType_SoftwareCameraSource` is the supported type.
- `MFVirtualCameraLifetime_Session` removes the camera when the object is disposed/`Shutdown` is called; `System` persists across sessions/reboots. Use **Session** for a remote session so the camera disappears on disconnect.
- `MFVirtualCameraAccess_CurrentUser` creates a per-user camera; `AllUsers` requires administrator. Use CurrentUser.
- The friendly name gets "Windows Virtual Camera" appended by the pipeline; choose a clear name such as "NetPlus Camera".
- The caller supplies a CLSID for a custom **IMFMediaSource**; you must implement the media source/stream in C++ COM, produce RGB32/NV12 frames, handle start/stop, frame allocation and timestamps.
- The API is subject to the Windows camera privacy control: if camera access is denied, it returns `E_ACCESSDENIED`. Packaged/UWP apps need the webcam capability; do not call `MFCreateVirtualCamera` on the UI thread (deadlock risk) [S29].

So the minimal agent-mode design is:

```
Browser getUserMedia (camera)
  │ WebRTC video track (or encoded frames over the authenticated WS as a fallback)
  ▼
NetPlus media helper (C++/WinRT or C++ COM)
  │ decodes/accepts frames, converts to RGB32/NV12
  ▼
Custom IMFMediaSource (CLSID) ── MFCreateVirtualCamera(Session, CurrentUser)
  ▼
"NetPlus Camera" visible to Media Foundation apps (test DirectShow-only apps separately)
```

The virtual camera is process/user-scoped, but **all applications in that user session can open it while it is registered**. Register it only while the authorized session is active; stop/shutdown on session end, policy revoke, browser disconnect or idle timeout. Two concurrent sessions should not share one camera name; serialize camera sessions or use per-session unique names (and clean them up).

### 8.3 Capture: Media Foundation vs DirectShow

- **Media Foundation Source Reader** is the modern capture path for a physical webcam: enumerate devices with `MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID`, create a source reader, select a media type, read samples [S27][S28]. Prefer this for a host-side camera preview or a local camera source.
- **DirectShow** is legacy but still used by many virtual cameras and some apps; a DirectShow virtual camera is visible to DirectShow apps but may not appear in Media Foundation-only apps (Camera app, UWP). The Windows 11 virtual camera API avoids the split for Media Foundation apps; test both if the target app is DirectShow-only.
- **Browser capture** via `getUserMedia({video:...})` is the simplest way to get the user's camera into the session; it avoids host camera driver conflicts and gives the browser permission UI. It requires HTTPS and user consent [S17]. Use `MediaStreamTrack` over WebRTC; if WebRTC is not available, send encoded frames over the authenticated WebSocket.
- **Format**: negotiate 640×480/1280×720 at 15–30 fps based on link/CPU; RGB32 or NV12; do not claim 1080p/30 performance without measurement.

### 8.4 Privacy and consent controls

The camera is the most sensitive device in this document. Minimum controls:

- **Explicit consent**: a portal/session prompt that states which camera, which app, and that the remote app will see the video; default off.
- **Visible indicator**: a persistent "Camera active" badge in the session header; stop button; audit start/stop/deny. Do not hide capture in a background tab.
- **Per-session lifetime**: register the virtual camera only for the authorized session; unregister on end, revoke, disconnect, idle timeout or crash. Do not use `Lifetime_System` for a user session.
- **Device allowlist**: enumerate cameras after permission; let policy restrict by device id/name; never capture when policy is off.
- **No recording by default**: camera frames are not recorded unless a separate, explicit recording policy exists (not implemented). Do not reuse the camera stream for session recording silently.
- **OS/browser indicators**: the browser shows its own camera indicator; Windows shows the camera privacy indicator. A **virtual** camera may not light the physical camera LED; disclose that a virtual camera is in use. Do not promise a hardware LED.
- **App scope**: while registered, other apps in the same session can open "NetPlus Camera"; state this in the consent text. Do not claim per-app exclusivity unless enforced.
- **Network**: video is DTLS-SRTP hop-by-hop; if an SFU terminates it, the SFU can see frames. Do not claim end-to-end encryption.
- **Crash/cleanup**: if the helper crashes, the virtual camera may remain registered until the process/session ends; implement a watchdog and explicit `Shutdown`/`Remove` on recovery.
- **Multi-user**: a per-user virtual camera is correct for Session 0 isolation; a service cannot register a camera for an interactive user without a session worker.

### 8.5 Decision box — REF-008

| Question | Answer |
|---|---|
| **Recommended path** | Agent-mode: browser `getUserMedia` → WebRTC video track (or WS fallback) → C++ media helper → Windows 11 `MFCreateVirtualCamera` (Session lifetime, CurrentUser) → "NetPlus Camera". RDP-mode camera redirection is a lab spike until the chosen gateway proves RDPECAM support. |
| **Libraries / licences** | Windows Media Foundation/WinRT (OS); C++ COM media source (your code); WebRTC stack from §4; browser Media Capture API. No kernel driver for the virtual camera. |
| **Buildable in this repo without new infrastructure** | Consent UI, device enumeration, policy flags, protocol messages, browser preview, audit, cleanup state machine. The virtual camera itself needs C++/MSVC/Windows SDK; not buildable with the in-box C# compiler. |
| **Needs lab / certificate / hardware** | Windows 11 22H2+ (official API floor 22000; validate 22621 too), Visual Studio/MSVC + Windows SDK, a physical camera, Teams/Zoom/Chrome/Media Foundation test apps, code signing for the helper/MSIX, privacy review. |
| **Effort (1 senior engineer, ±50%)** | Browser camera preview only: 1–2 engineer-weeks (not parity). Virtual camera helper + packaging + tests: 6–10 engineer-weeks. RDP camera redirection: 4–6 engineer-weeks if the gateway supports it; otherwise blocked. |
| **Acceptance evidence** | Teams/Zoom/Chrome list "NetPlus Camera"; frames match the browser camera within a stated latency; stop/disconnect removes the device; policy deny returns no device; consent/indicator/audit work; no capture when disabled; no cross-session access; helper crash recovery; physical LED caveat documented. |
| **Main risks** | Camera privacy/consent; virtual camera visible to all apps in session; LED expectations; COM/media-source complexity; driverless API still requires native code/signing; no RDP gateway support in Guacamole; bandwidth/CPU; Session 0; multi-session serialization. |

---

## 9. ENF-009 / REF-016 / ENF-010 — Multi-user sessions, RDS and VM isolation

### 9.1 Architecture options

| Option | What it gives | Licensing | Hardware/lab | Fit |
|---|---|---|---|---|
| **Windows Server RD Session Host + RDS** | Multiple concurrent interactive sessions on one Windows Server; RemoteApp collections; central broker/licensing/gateway | Windows Server licence + Windows Server CALs + **RDS CALs** (per user or per device); RD Licensing server; 120-day grace only for evaluation [S39] | Windows Server 2022/2025 VM/host; RD Session Host, Connection Broker, Licensing, optional Gateway; domain/AD recommended for per-user CAL tracking | **Recommended compliant multi-user path** if the product must host concurrent Windows sessions |
| **Windows 11 Pro/Enterprise (current)** | One interactive session; RDP host for that one user | Windows 11 licence; no RDS CAL for the single session | Existing host works; no multi-user | Current product mode; not multi-user |
| **Windows 11 Enterprise multi-session** | Multiple concurrent sessions | Microsoft 365/Windows Enterprise or VDA per user; **only allowed in Azure Virtual Desktop**, not on-prem production [S41] | AVD service/Azure; not a self-hosted on-prem option | Not applicable to an on-prem NetPlus farm; do not use outside AVD |
| **VM-per-user / VM-per-session (Hyper-V)** | Strong isolation; each user gets a Windows VM | Windows VDA per user/device or Windows Enterprise E3/E5 virtual-desktop rights; confirm whether the access method also needs RDS CALs [S42][S43] | Hyper-V host, golden image, storage, networking, GPU (GPU-P/DDA), patching, profile management [S55] | **Recommended isolation path** for high-risk apps or single-user desktops; higher cost/complexity |
| **Windows Sandbox** | Disposable hypervisor-isolated desktop; state discarded on close | Windows 11 Pro/Enterprise feature; no multi-user RDS | Hyper-V-capable host; one lightweight sandbox; not persistent [S44] | Useful for **disposable high-risk app runs**, not a persistent user session host |
| **AppContainer / PSEC / WDAC** | Process/desktop isolation at the OS level | Windows feature | App-compat work; not a full desktop | Process isolation, **not** a multi-user or VM solution [S45] |

### 9.2 Licensing constraints (non-negotiable)

- **Windows 10/11 client editions are single-session.** Concurrent independent users require Windows Server RDS or VM isolation; no registry/GPO trick changes the licence [S41].
- **RDS CALs**: each user/device connecting to an RD Session Host needs an RDS CAL. Per-user CALs are tracked in AD and can be over-allocated (licence breach); per-device CALs are enforced/tracked by the licence server. A 2025 RDS CAL works with 2025 and earlier session hosts; a 2022 CAL cannot access a 2025 host [S39].
- **Windows Server CALs** are separate from RDS CALs; the customer's Microsoft agreements are the operator's responsibility.
- **120-day grace** is evaluation only; record the state, do not reset it, and do not claim production readiness on grace.
- **Windows 11 Enterprise multi-session outside AVD** is prohibited by the licensing agreement and will not activate against on-prem KMS [S41].
- **VDA/Enterprise virtual-desktop rights** are required for Windows client VMs accessed remotely; RDS CALs may also apply depending on the access method. This is a Microsoft licensing question; do not guess.
- **No bypass**: do not patch `termsrv.dll`, use RDP Wrapper, reset grace, or run unlicensed concurrent sessions. NetPlus does not implement or endorse this.

### 9.3 Why they are blocked in this environment

- No Windows Server/RDS lab, no RD Licensing server, no CALs. The current host is Windows 11 Pro with 8 GB RAM; the documented Windows lab VM could not boot within the RAM floor (`docs/KNOWN_LIMITATIONS.md`, `REF-004`, `docs/WINDOWS_LAB_STATUS.md`).
- No per-session worker: the agent runs in one interactive session. A Windows service in Session 0 cannot capture the user's desktop/camera/mic; endpoint loopback in Session 0 can capture all sessions (privacy) [S24][S46]. `HOST-009` is blocked.
- No Hyper-V images/golden VM, no VDA entitlement, no GPU partitioning lab.
- No isolation acceptance: AppContainer/restricted-token/WDAC enforcement, file-dialog safety and adversarial shell-escape tests are missing (`ENF-004`–`ENF-006`).
- No multi-user test accounts, no domain/AD lab for per-user CAL tracking, no load hardware.

### 9.4 Recommended path and sequencing

1. **Do not build multi-user into the current agent.** Keep the single-session product honest; document that concurrent users need RDS/VM.
2. **RDS lab first** if the product needs concurrent Windows sessions: Windows Server 2022/2025 RD Session Host + Connection Broker + Licensing + optional Gateway; two non-admin users; record CAL/grace state. Then connect the Guacamole gateway (Mode A) or a per-session worker (Mode B) to it.
3. **VM isolation** for high-risk apps: Hyper-V host + golden Windows 11 Enterprise image + per-user VM; VDA/Enterprise licensing; snapshot/revert; network/file isolation; GPU only if required. Do not claim parity with RDS; it is a different operating model.
4. **Windows Sandbox** only for disposable "run this untrusted app once" scenarios, not persistent sessions.
5. **Per-session worker** is required for any agent-mode multi-session/audio/camera future; design it with explicit session id, user token, desktop, device access and cleanup. It is not implemented.

### 9.5 Decision box — ENF-009 / REF-016 / ENF-010

| Question | Answer |
|---|---|
| **Recommended path** | Multi-user: Windows Server RDS + CALs (Mode A gateway or per-session worker). Isolation: Hyper-V VM-per-user/session with VDA/Enterprise licensing. Keep Windows 11 single-session as the current product. |
| **Buildable in this repo without new infrastructure** | Documentation, policy/capability truth, session model fields, licensing-state reporting, lab scripts. No real multi-user/RDS/VM acceptance; no per-session worker. |
| **Needs lab / certificate / hardware** | Windows Server 2022/2025, RD Session Host/Broker/Licensing, CALs, domain/AD, two users, sufficient RAM/CPU, Hyper-V host/images, VDA entitlement, GPU if required. |
| **Effort (1 senior engineer, ±50%)** | RDS integration + gateway/worker: 4–8 engineer-weeks after licensing/lab; VM isolation: 8–12 engineer-weeks; per-session worker/device isolation: 6–10 engineer-weeks. Procurement/legal separate. |
| **Acceptance evidence** | Two non-admin users have concurrent independent sessions; RDS CAL issued/recorded; no termsrv patch/grace reset; clipboard/print/audio policy per session; VM isolation: no cross-VM file/network/device access, snapshot/revert, licence record, app runs; teardown clean. |
| **Main risks** | Microsoft licensing audit/cost; CAL version mismatch; AD/domain complexity; hardware/RAM; GPU; per-session worker security; user profile/patching; no bypass allowed. |

---

## 10. HOST-010 / SEC-012 — Code signing and updates

### 10.1 Authenticode: what to sign and how

Authenticode signs PE files (EXE/DLL), MSI/MSIX, scripts and catalogs. Use SHA-256 and an RFC 3161 timestamp so signatures remain valid after the certificate expires. `SignTool` is part of the Windows SDK; `/fd` and `/td` are required in current SDK builds [S47].

Exact commands (placeholders only; never commit a PFX password):

```powershell
# Sign a PE/installer with a certificate in the user's store
signtool sign /fd SHA256 /tr https://timestamp.digicert.com /td SHA256 `
  /n "NetPlus" .\NetPlusHostAgent.exe

# Verify the default Authenticode policy, all signatures
signtool verify /pa /all .\NetPlusHostAgent.exe

# Inspect from PowerShell
Get-AuthenticodeSignature .\NetPlusHostAgent.exe | Format-List Status, StatusMessage, SignerCertificate
```

What must be signed:

- Host agent EXE/Node bundle wrapper and the `NetPlusWgcCapture.exe` helper (currently unsigned).
- Any native helper for WASAPI/webcam/PSA (future).
- MSI/MSIX installers and the Electron NSIS/portable EXEs.
- PowerShell/scripts shipped in the installer.
- Optional: catalog files for drivers (only if a driver is ever built).

Do not modify a signed file after signing (it breaks the signature). Sign every release with the **same publisher identity** so SmartScreen reputation can accumulate [S48].

### 10.2 Certificate options and SmartScreen reality

| Option | Cost / eligibility | Private key | Notes |
|---|---|---|---|
| **Azure Artifact Signing** (formerly Trusted Signing) | Basic ~$9.99/month for 5,000 signatures; Premium ~$99.99/month for 100,000; overage ~$0.005/signature. Organizations in the USA/Canada/EU/UK; individual developers currently USA/Canada. Identity validation required [S49][S50][S51] | Microsoft-managed, FIPS 140-3 Level 3 HSM; no hardware token | Microsoft's recommended non-Store option; CI/CD integration; short-lived certificates; timestamping supported |
| **OV code-signing certificate** | Typically ~$300–500/year from a CA [S49] | CA/Browser Forum requires a suitable hardware crypto module/HSM or token [S53] | Works for MSIX/EXE; no instant SmartScreen trust |
| **EV code-signing certificate** | Higher cost; hardware token/HSM | HSM/token | EV is **not** required for SmartScreen anymore; it no longer bypasses warnings. It may still be required for a Hardware Dev Center/driver account or enterprise procurement [S48]. |
| **Self-signed** | Free | Local | Lab/test only; the certificate must be trusted on every device; never ship as production. |
| **Microsoft Store** | Store submission | Microsoft re-signs | Best way to avoid SmartScreen warnings; not suitable for a line-of-business host agent unless Store distribution is acceptable. |

**SmartScreen:** even a valid OV/EV signature starts with a warning until the file hash/publisher builds reputation; this can take weeks and hundreds of clean installs. There is no manual consumer submission switch. Enterprise allowlists/Intune can mitigate. Do not promise "signed = no warning" [S48].

For MSIX, Windows requires a signed package; production should use Artifact Signing or an OV certificate, self-signed only with certificate trust for testers [S49]. Azure Artifact Signing command (from the official MSIX guide):

```powershell
signtool sign /v /fd SHA256 `
  /tr https://timestamp.acs.microsoft.com /td SHA256 `
  /dlib "C:\Program Files (x86)\Microsoft\ArtifactSigningClientTools\bin\Azure.CodeSigning.Dlib.dll" `
  /dmdf .\metadata.json `
  .\NetPlusPrinter.msix
```

The `metadata.json` contains the endpoint/account/profile names; authenticate with CI credentials or `az login`. Keep those values in secret storage, never in the repository.

### 10.3 App-level manifest signing (independent of Authenticode)

Authenticode protects the installer/binary; it does **not** define an update channel, version policy or rollback. Add a signed release manifest verified by the already-installed agent/updater:

```json
{
  "schema": 1,
  "product": "netplus-host-agent",
  "channel": "stable",
  "version": "0.2.0",
  "minVersion": "0.1.0",
  "rollbackTo": null,
  "createdAt": "2026-12-05T00:00:00Z",
  "expiresAt": "2027-01-05T00:00:00Z",
  "artifacts": [
    {
      "name": "NetPlusHostAgent-0.2.0.msi",
      "sha256": "<hex>",
      "size": 12345678,
      "authenticodeSubject": "CN=NetPlus, O=..., C=..."
    }
  ],
  "signature": {
    "alg": "Ed25519",
    "keyId": "release-2026",
    "sig": "<base64>"
  }
}
```

Rules:

- Canonicalize JSON before signing (stable key order/encoding); sign the canonical bytes, not a re-serialized object.
- Pin the release public key in the installed agent. Keep the **root key offline**; the online signing key is a delegated targets key. Key rotation must be signed by the old root and the new root (TUF-style).
- Verify **all** of: schema, product, channel, version monotonicity, expiry, artifact SHA-256/size, Authenticode signer subject/chain, and the manifest signature. Only then stage.
- **Anti-rollback:** persist the highest accepted version and snapshot hash. Refuse a lower version unless a separately signed rollback manifest explicitly authorizes it with a reason/expiry. Do not rely on file timestamps.
- **TUF** is the reference design for roles/thresholds/consistent snapshots and rollback/freeze/mix-and-match protection: root, targets, snapshot, timestamp [S52]. A single-key Ed25519 manifest is a valid first step, but plan for TUF roles if the update channel becomes internet-facing.
- **Install flow:** download to a private staging dir → verify signatures/hashes → stop service → backup DB/config → atomic replace/install → start service → health check → commit; on failure, restore previous version and report. Keep the previous installer and a signed rollback path.
- **Never** let the update server choose arbitrary commands/paths; the manifest lists artifacts, not shell commands. Do not execute a downloaded script before verification.

### 10.4 Installer/update options

| Technology | Signing | Auto-update | Notes |
|---|---|---|---|
| **MSIX + App Installer** | Required; Artifact Signing/OV; self-signed lab | Built-in `.appinstaller` update | Best for the PSA printer app/Electron? Test service/agent constraints; MSIX packaging of a Windows service is possible but needs care [S54]. |
| **WiX MSI** | Authenticode + timestamp | Custom updater | Current host-agent installer path (build-only); supports service install/repair/uninstall; needs clean-VM acceptance. |
| **Inno Setup** | Authenticode + timestamp | Custom updater | Current server/Electron installer path; simple; still needs signed update manifest and rollback. |
| **Electron NSIS/portable** | Authenticode + timestamp | electron-updater or custom | Existing Electron artifacts are unsigned; full parity/auto-update is incomplete (`REF-017`). |

The host agent is currently a Node process, not a Session 0 service; the installer/service/per-session worker is blocked under `HOST-009`. Do not claim a signed service update path until a clean-VM service install/start/stop/upgrade/rollback is recorded.

### 10.5 Decision box — HOST-010 / SEC-012

| Question | Answer |
|---|---|
| **Recommended path** | Sign every EXE/DLL/MSI/MSIX with SHA-256 Authenticode + RFC 3161 timestamp using Azure Artifact Signing (or OV cert if ineligible). Add an Ed25519-signed release manifest with pinned key, anti-rollback and staged install; evolve to TUF roles for an internet-facing channel. |
| **Libraries / licences** | Windows SDK `signtool`; Azure Artifact Signing service; Ed25519 via Node `crypto` (already used); TUF spec as design reference; no new runtime library is required for the first manifest. |
| **Buildable in this repo without new infrastructure** | Manifest schema, canonicalization, Ed25519 sign/verify, pinned-key verification, anti-rollback store, staged install/rollback state machine, tamper/downgrade tests, audit. Authenticode verification can be tested with self-signed certs; production signing needs a cert. |
| **Needs lab / certificate / hardware** | Azure Artifact Signing account/identity validation or OV certificate + HSM/token; Windows SDK; clean Windows VM; service install/start/stop; DB backup/restore; timestamp service; CI secret storage. |
| **Effort (1 senior engineer, ±50%)** | Manifest + verification + rollback: 3–5 engineer-weeks. Signing integration + clean-VM install/upgrade/rollback: 4–8 engineer-weeks, plus 1–20 business days identity validation. TUF multi-role/consistent snapshots: +2–4 engineer-weeks. |
| **Acceptance evidence** | `signtool verify /pa /all` returns 0 for every shipped binary; timestamp present; clean-VM install → enroll → upgrade → rollback; tampered manifest/hash/signature rejected; downgrade rejected unless signed rollback; wrong publisher rejected; key rotation tested; no secrets in repo/logs; SmartScreen behaviour recorded honestly. |
| **Main risks** | Key/certificate compromise; revocation/expiry; timestamp dependency; SmartScreen reputation delay; unsigned native helpers; CI secret leakage; eligibility/region restrictions; installer rollback/data migration; TUF operational complexity. |

---

## 11. Consolidated effort and evidence

Effort assumes one senior engineer, existing repo, no procurement/legal time, ±50%. It is an estimate, not a commitment.

| Capability (ID) | Current | Recommended path | Buildable now | Needs lab/cert/hardware | Effort |
|---|---|---|---|---|---|
| RDP browser client (`TR-003`) | BLOCKED; server scaffold only | Guacamole 1.6.0 gateway + vendored client | Route/target/ticket/client/policy/tests against fake guacd | Windows Server RDS + CALs/grace, Linux guacd, TLS cert | 5–8 wks with lab |
| WebRTC media/input (`TR-005`) | BLOCKED; POC verified | SFU + VP8/Opus + coturn; WS fallback | Signaling/data-channel/ticket binding/lab transport | TURN/SFU, network lab, browser matrix, hardware encode | 12–20 wks full |
| Audio output (`TR-006`) | BLOCKED | WASAPI process loopback + Opus + WS/WebRTC | Protocol/UI/policy/synthetic tests | Windows 11 audio host, target app, browser gesture | 3–5 wks agent; 1–2 wks RDP |
| Microphone (`TR-007`) | BLOCKED | RDP: Guacamole AUDIO_INPUT. Agent: defer (kernel driver) | Browser consent/UI/protocol; no virtual mic | RDS/guacd lab; driver kit/EV/HLK for agent mode | 2–3 wks RDP; 10–16 wks agent |
| Virtual printer (`REF-005`) | BLOCKED | PSA v4 MSIX + queue; Guacamole+Ghostscript for RDP | `print_jobs` API/UI/spool/cleanup/audit | Windows 11 24H2+, SDK/MSIX signing, real apps, WPP test | 6–10 wks PSA; 3–5 wks RDP |
| Webcam (`REF-008`) | BLOCKED | Windows 11 virtual camera + WebRTC track | Consent/UI/protocol/preview | MSVC/SDK, camera, Teams/Zoom/Chrome, signing | 6–10 wks; 1–2 wks preview only |
| Multi-user/RDS (`ENF-009`, `REF-016`) | BLOCKED | Windows Server RDS + CALs | Docs/policy/session model only | Server, CALs, AD, broker/licensing, RAM | 4–8 wks + procurement |
| VM isolation (`ENF-010`) | BLOCKED | Hyper-V VM-per-user/session + VDA | Docs/design only | Hyper-V host/images, VDA, GPU, storage; licensed disposable VM for reset | 8–12 wks |
| Signing/updates (`HOST-010`, `SEC-012`) | BLOCKED | Artifact Signing + Ed25519 manifest/TUF + staged rollback | Manifest/sign/verify/anti-rollback/tests | Cert/Artifact Signing, SDK, clean VM, CI secrets | 4–8 wks + validation |

### Recommended sequence

1. **Now (no new infrastructure):** add the RDP route/target model/browser client against fake guacd; implement the audio/print/webcam protocol/policy/UI with synthetic fixtures; implement Ed25519 release-manifest verification and anti-rollback tests. Do not flip capability flags.
2. **Lab A (RDS + guacd):** complete RDP M3; audio output RDP-mode; Guacamole printing only after Ghostscript legal review; microphone RDP-mode. Record CAL/grace state.
3. **Lab B (Windows 11 media):** WASAPI process-loopback audio; PSA v4 PDF printer/queue; Windows 11 virtual camera. Sign helpers/MSIX.
4. **Lab C (WebRTC):** SFU/TURN, network impairment, browser matrix, hardware encode; keep WS fallback. Only then consider product flag.
5. **Lab D (multi-user/VM):** only after licensing/procurement; do not start with a `termsrv.dll` workaround.
6. **Release engineering:** Authenticode + timestamp all artifacts; clean-VM install/upgrade/rollback; SmartScreen expectations documented.

---

## 12. What could not be verified

- **No live Guacamole 1.6.0/guacd run, no Windows Server RDS host, no RDS CALs.** All Guacamole/channel claims are upstream documentation + the repo's fake-guacd scaffold, not NetPlus acceptance.
- **No Ghostscript installation or print acceptance.** The printing licence gate is not proof that `gs` exists or that Persian PDF output is correct.
- **No PSA v4 build or MSIX signing.** The official PSA v4 docs do not state one minimum Windows build; Windows 11 24H2+ is a practical validation floor, not a verified claim.
- **No WASAPI capture on this host.** Process-loopback build floor is documented inconsistently (20348 vs 20438); the exact target build must be tested.
- **No WebRTC integration, TURN, SFU, multi-session load, or browser matrix.** The POC numbers are lab numbers on a 2012 CPU; they are not product benchmarks.
- **No virtual camera/Media Foundation helper.** Requires MSVC/Windows SDK and a real camera; not attempted here.
- **No kernel audio driver.** Agent-mode microphone is blocked by driver signing/certification; no driver was built.
- **No RDS/VM lab.** No CALs, no Windows Server VM, no Hyper-V images, no VDA entitlement; `ENF-009`/`ENF-010` remain blocked/discovered.
- **No Authenticode/Artifact Signing/clean-VM acceptance.** No certificate/account; the WGC helper and installers remain unsigned.
- **No security review/penetration test of any new media/RDP/print/webcam path.** Native parsers (guacd/FreeRDP/PDF/camera drivers) are high-risk and need fuzzing/CVE monitoring.
- **FreeRDP 3.33/3.34 status:** 3.33.0 added WASM on 2026-11-02; 3.34.1 was released 2026-12-01. The repo's build-only adapter uses an unsigned 3.34.2-dev0 nightly from 2026-12-02. This is tooling evidence, not product acceptance [S7][S8].
- **Guacamole release status:** 1.6.0 (2025-06-22) is the current official release listed on 2026-12-05; 1.6.1 was not listed on the official archive at that time. Do not assume 1.6.1 fixes multi-monitor; `GUACAMOLE-288` is still open [S2][S6].
- **IronRDP/Myrtille:** reviewed from upstream README/docs, not built or security-reviewed here.
- **Licensing/legal:** this document is engineering guidance, not legal advice. Microsoft RDS/VDA terms, Ghostscript AGPL/commercial terms, H.264 patent terms and code-signing eligibility must be confirmed by legal/procurement.

### Open decisions

1. Is the product priority **RDP compatibility** (Mode A, RDS lab) or **agent-mode parity** (Mode B, native media)? They have different infrastructure and licensing.
2. For RDP, Guacamole first or IronRDP first? Recommend Guacamole for channel breadth/scaffold; revisit if measured latency/CPU is unacceptable.
3. For WebRTC, mediasoup (Node) or LiveKit (separate Go service)? Decide based on ops/scale, not benchmarks we do not have.
4. For printing, PSA v4 build vs commercial PSA printer vs Guacamole+Ghostscript? Decide after legal review and a WPP test.
5. Is agent-mode microphone a release gate? If yes, budget a signed kernel audio driver programme; if no, defer and state the limitation.
6. RDS vs VM-per-user for multi-user? RDS is cheaper/denser; VM is stronger isolation but higher cost/complexity.
7. Code-signing route: Artifact Signing eligibility vs OV certificate + HSM; who owns the offline root and CI secrets?
8. What is the accepted RDP/WebRTC/audio latency/FPS gate, and who signs it off? No gate exists today (`PERF-002`, `PERF-003` blocked).

---

## 13. Sources

All URLs were accessed on **2026-12-05**. Page dates are the publisher's `ms.date`/`updated`/release date where shown; "accessed" means no reliable page date was visible.

**Repository evidence**

- **[S1]** Local baseline: `AGENTS.md`, `docs/FEATURE_MATRIX.md`, `docs/KNOWN_LIMITATIONS.md`, `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`, `docs/WGC_CAPTURE.md`, `docs/MULTI_MONITOR.md`, `docs/LICENSING_REQUIREMENTS.md`, `research/transports/WEBRTC_POC_REPORT.md`, `research/transports/RDP_FREERDP.md` (accessed 2026-12-05).

**RDP / gateways**

- **[S2]** Apache Guacamole release archive, current 1.6.0 (2025-06-22). https://guacamole.apache.org/releases/
- **[S3]** Apache Guacamole Manual v1.6.0, "Implementation and architecture". https://guacamole.apache.org/doc/gug/guacamole-architecture.html
- **[S4]** Apache Guacamole Manual v1.6.0, "Configuring Guacamole" (RDP, clipboard, audio, drive, printing). https://guacamole.apache.org/doc/gug/configuring-guacamole.html
- **[S5]** Apache Guacamole, "Open Source" (Apache-2.0). https://guacamole.apache.org/open-source/
- **[S6]** Apache JIRA GUACAMOLE-288, "Add support for multi-monitor connections", open, updated 2026-07-20. https://issues.apache.org/jira/browse/GUACAMOLE-288
- **[S7]** FreeRDP, "3.33.0 release", 2026-11-02 (WebAssembly support, CVE fixes). https://www.freerdp.com/2026/11/02/3_33_0-release
- **[S8]** FreeRDP releases (3.34.1, 2026-12-01; source archives). https://github.com/FreeRDP/FreeRDP/releases
- **[S9]** FreeRDP LICENSE, Apache-2.0. https://github.com/FreeRDP/FreeRDP/blob/master/LICENSE
- **[S10]** Devolutions IronRDP (MIT OR Apache-2.0; Rust/WASM; RDCleanPath; CLIPRDR/RDPSND/RDPDR). https://github.com/Devolutions/IronRDP
- **[S11]** Myrtille, Apache-2.0 HTML4/HTML5 RDP/SSH gateway. https://github.com/myrtille-rdp/myrtille

**WebRTC / codecs / NAT**

- **[S12]** RFC 7742, "WebRTC Video Processing and Codec Requirements", March 2016. https://www.rfc-editor.org/rfc/rfc7742
- **[S13]** RFC 7874, "WebRTC Audio Codec and Processing Requirements", May 2016. https://www.rfc-editor.org/rfc/rfc7874
- **[S14]** RFC 8656, "Traversal Using Relays around NAT (TURN)", July 2020. https://www.rfc-editor.org/rfc/rfc8656
- **[S15]** RFC 8489, "Session Traversal Utilities for NAT (STUN)", July 2020. https://www.rfc-editor.org/rfc/rfc8489
- **[S16]** RFC 8445, "Interactive Connectivity Establishment (ICE)", July 2018. https://www.rfc-editor.org/rfc/rfc8445
- **[S17]** MDN, `MediaDevices.getUserMedia()`, last modified 2025-11-30. https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia
- **[S18]** MDN, "Autoplay guide for media and Web Audio APIs", last modified 2026-09-10. https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay
- **[S19]** mediasoup license, ISC. https://mediasoup.org/license/
- **[S20]** coturn LICENSE, BSD-3-Clause. https://github.com/coturn/coturn/blob/master/LICENSE
- **[S21]** LiveKit, Apache-2.0. https://github.com/livekit/livekit
- **[S22]** Janus Gateway, GPLv3. https://github.com/meetecho/janus-gateway
- **[S23]** Opus codec license, BSD-3-Clause and royalty-free patent terms. https://opus-codec.org/license/

**Windows audio / camera**

- **[S24]** Microsoft Learn, "Loopback Recording", updated 2025-04-16 (shared mode; event-driven loopback from Windows 10 1703; Session 0 captures all sessions). https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording
- **[S25]** Microsoft Learn, `ActivateAudioInterfaceAsync` (process loopback; build 20348/20438 text). https://learn.microsoft.com/en-us/windows/win32/api/mmdeviceapi/nf-mmdeviceapi-activateaudiointerfaceasync
- **[S26]** Microsoft Learn, "Application loopback audio capture" sample, 2026-02-19 (process-tree include/exclude; Windows 10 build 20348+). https://learn.microsoft.com/en-us/samples/microsoft/windows-classic-samples/applicationloopbackaudio-sample/
- **[S27]** Microsoft Learn, "Audio/Video Capture in Media Foundation". https://learn.microsoft.com/en-us/windows/win32/medfound/audio-video-capture-in-media-foundation
- **[S28]** Microsoft Learn, "Source Reader". https://learn.microsoft.com/en-us/windows/win32/medfound/source-reader
- **[S29]** Microsoft Learn, `MFCreateVirtualCamera`, updated 2024-02-22 (Windows build 22000; Session/System lifetime; CurrentUser/AllUsers; privacy control). https://learn.microsoft.com/en-us/windows/win32/api/mfvirtualcamera/nf-mfvirtualcamera-mfcreatevirtualcamera
- **[S30]** Microsoft Learn, `IMFVirtualCamera`, updated 2024-02-22. https://learn.microsoft.com/en-us/windows/win32/api/mfvirtualcamera/nn-mfvirtualcamera-imfvirtualcamera
- **[S31]** Microsoft Learn, "SysVAD Virtual Audio Device Driver Sample", 2025-07-01 (kernel-mode WDM audio driver). https://learn.microsoft.com/en-us/samples/microsoft/windows-driver-samples/sysvad-virtual-audio-device-driver-sample/
- **[S32]** Microsoft Learn, "Driver Signing Policy", updated 2025-07-18 (Microsoft-signed kernel drivers; EV cert for dashboard). https://learn.microsoft.com/en-us/windows-hardware/drivers/install/kernel-mode-code-signing-policy--windows-vista-and-later-
- **[S33]** Microsoft Learn, "Driver Signing Options", ms.date 2026-03-23, updated 2026-04-14 (Windows Server 2016+ HLK-only; attestation limits). https://learn.microsoft.com/en-us/windows-hardware/drivers/dashboard/driver-signing-offerings

**Printing**

- **[S34]** Microsoft Learn, "Windows Protected Print Mode", updated 2026-09-02. https://learn.microsoft.com/en-us/windows/modern-print/windows-protected-print-mode/windows-protected-print-mode
- **[S35]** Microsoft Learn, "Windows Protected Print Mode FAQ", updated 2026-06-18 (future default; non-compatible printers removed). https://learn.microsoft.com/en-us/windows/modern-print/windows-protected-print-mode/windows-protected-mode-faq
- **[S36]** Microsoft Learn, "End of Servicing Plan for Third-Party Printer Drivers on Windows" (2026-01-15 / 2026-07-01 / 2027-07-01). https://learn.microsoft.com/en-us/windows-hardware/drivers/print/end-of-servicing-plan-for-third-party-printer-drivers-on-windows
- **[S37]** Microsoft Learn, "Print Support App v4 API Design Guide", updated 2025-03-25 (virtual printer without legacy drivers; XPS→PDF converter). https://learn.microsoft.com/en-us/windows-hardware/drivers/devapps/print-support-app-v4-design-guide
- **[S38]** Microsoft Learn, "MSIX Manifest Specification for Print Support Virtual Printer", updated 2025-07-18. https://learn.microsoft.com/en-us/windows-hardware/drivers/devapps/msix-manifest-specification-print-support-virtual-printer
- **[S57]** Microsoft Learn, "Windows Protected Print Mode for Enterprises" (third-party drivers blocked; PSA customization). https://learn.microsoft.com/en-us/windows/modern-print/windows-protected-print-mode/windows-protected-print-mode-for-enterprises
- **[S58]** Microsoft Learn, "More information on Windows Protected Print Mode for enterprises and developers". https://learn.microsoft.com/en-us/windows/modern-print/windows-protected-print-mode/more-information-on-windows-protected-print-mode-for-enterprises-and-developers
- **[S56]** Microsoft Q&A, "Microsoft Print to PDF" optional feature (community answer; used only as a pointer to the built-in feature). https://learn.microsoft.com/en-us/answers/questions/5968725/microsoft-print-to-pdf

**RDS / VM / Windows licensing**

- **[S39]** Microsoft Learn, "License Remote Desktop Services with Client Access Licenses (CALs)", ms.date 2025-06-16, updated 2026-04-02 (per-user/device; 120-day grace; version compatibility). https://learn.microsoft.com/en-us/windows-server/remote/remote-desktop-services/rds-client-access-license
- **[S40]** Microsoft Learn, "Supported Configurations for Remote Desktop Services", ms.date 2025-07-07, updated 2026-04-30. https://learn.microsoft.com/en-us/windows-server/remote/remote-desktop-services/rds-supported-config
- **[S41]** Microsoft Learn, "Windows Enterprise multi-session FAQ", ms.date 2025-03-25, updated 2025-06-21 (multi-session only in AVD; prohibited outside AVD). https://learn.microsoft.com/en-us/azure/virtual-desktop/windows-multisession-faq
- **[S42]** Microsoft Learn, "Windows Commercial Licensing Overview", ms.date 2026-05-27, updated 2026-05-29 (VDA per user/device; Enterprise E3/E5 virtual-desktop rights). https://learn.microsoft.com/en-us/windows/whats-new/windows-licensing
- **[S43]** Microsoft Learn, "Licensing Azure Virtual Desktop", updated 2025-06-20. https://learn.microsoft.com/en-us/azure/virtual-desktop/licensing
- **[S44]** Microsoft Learn, "Windows Sandbox" (hypervisor-based disposable desktop). https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox
- **[S45]** Microsoft Learn, "AppContainer isolation" (process/credential/device/window/network isolation, not a multi-user desktop). https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation
- **[S46]** Microsoft Learn, "Service Changes for Windows Vista" (Session 0 isolation; services cannot directly show UI). https://learn.microsoft.com/en-us/windows/win32/services/service-changes-for-windows-vista
- **[S55]** Microsoft Learn, "Hyper-V overview". https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/overview

**Signing / updates**

- **[S47]** Microsoft Learn, "SignTool", ms.date 2026-10-28, updated 2026-11-20 (sign/verify/timestamp; SHA-256; `/pa /all`). https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool
- **[S48]** Microsoft Learn, "SmartScreen reputation for Windows app developers", ms.date 2026-05-04, updated 2026-08-17 (signed OV/EV still warns until reputation; EV no longer bypasses). https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation
- **[S49]** Microsoft Learn, "Sign your MSIX package — end-to-end guide", updated 2026-04-20 (Artifact Signing/OV/self-signed; exact commands; costs). https://learn.microsoft.com/en-us/windows/msix/package/sign-msix-package-guide
- **[S50]** Microsoft Learn, "What is Artifact Signing?", ms.date 2026-01-02, updated 2026-08-03 (FIPS 140-3 Level 3 HSM; Basic/Premium). https://learn.microsoft.com/en-us/azure/artifact-signing/overview
- **[S51]** Microsoft Azure, "Artifact Signing pricing" (Basic $9.99/month, Premium $99.99/month; overage). https://azure.microsoft.com/pricing/details/artifact-signing/
- **[S52]** The Update Framework Specification, version 1.0.37, last modified 2026-10-08 (roles, thresholds, rollback/freeze/mix-and-match protection). https://theupdateframework.github.io/specification/latest/
- **[S53]** CA/Browser Forum, "Code Signing Baseline Requirements" (hardware crypto module for subscriber private keys). https://cabforum.org/working-groups/code-signing/requirements
- **[S54]** Microsoft Learn, "Choose a distribution path for your Windows app" (MSIX signing, Artifact Signing/OV). https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/choose-distribution-path

---

## 14. Document boundaries

This is a research/decision document. It does not add a transport, media path, printer, camera, RDS integration, VM isolation, signature or updater. The only authoritative completion evidence is a real implementation plus the acceptance evidence listed above, with the feature matrix and limitations updated. Until then, `TR-003`, `TR-005`, `TR-006`, `TR-007`, `REF-005`, `REF-008`, `ENF-009`, `REF-016`, `ENF-010`, `HOST-010` and `SEC-012` remain **BLOCKED**.

No secrets, credentials, PFX passwords, TURN shared secrets or API keys are included in this document. Commands use placeholders; keep real values in the deployment's secret store.
