# Compatibility matrix

Status meanings: VERIFIED (real evidence), PARTIAL (some evidence/limits), BLOCKED (no environment), NOT TESTED. Suffixed statuses: `BLOCKED_EXTERNAL_COST` (needs a purchase/licence), `BLOCKED_RESOURCE` (RAM/disk/nested capacity), `BLOCKED_POLICY` (evaluation/licence/authorization rule), `BLOCKED_MEDIA` (no legal media).

## Host operating systems
| OS | App launch/capture/input | Multi-user sessions | Status |
|---|---|---|---|
| Windows 11 Pro build 22000 (21H2) | Yes, real Character Map + input | Single interactive session only | VERIFIED (single user) |
| Windows 10 21H2/22H2 | Not tested | Not tested | NOT TESTED |
| Windows Server 2022 Standard Eval, Desktop Experience (index 2) | NetPlus agent **not tested** on Server | RDS role installed; **two concurrent RDP sessions** in eval grace, no CALs | **NOT TESTED (NetPlus agent); OS/RDS lab only** |
| Windows Server 2022 Datacenter Eval (index 4) | Available on the same ISO; not installed/tested | Requires RDS/CALs for production | NOT TESTED / BLOCKED_RESOURCE; production CALs external cost |
| Windows Server 2019/2025 | No legal media on this host | Requires RDS/CALs | BLOCKED (media/licence) |
| Windows Home | Not tested | Not supported for multi-user | BLOCKED |
| Linux/macOS host | Agent not built | N/A | NOT APPLICABLE |

## Browsers
| Browser | Portal | Live session | Input | Status |
|---|---|---|---|---|
| Chrome (current) | Yes | Yes (real frames) | Mouse + keyboard verified | VERIFIED |
| Edge | Not tested | Not tested | Not tested | NOT TESTED |
| Firefox | Partial | Partial (real session evidence 2026-12-04) | Basic | PARTIAL (not re-run in 2026-12-09 pass) |
| Safari/iOS | Not tested | Not tested | Touch only code path | NOT TESTED |

## Applications
| Class | Status | Notes |
|---|---|---|
| Classic Win32 with own visible window | VERIFIED (Character Map) | app-only capture |
| Single-instance apps that reuse a process | PARTIAL/FAIL | Notepad produced `no_visible_window`; no unsafe fallback |
| Apps with child-process popups | PARTIAL | Only launched PID windows are captured |
| .NET/WPF/WinForms | NOT TESTED | expected to work if normal Win32 window, needs lab |
| Electron desktop apps | PARTIAL | OpenCode/Electron window ownership recorded 2026-12-04; packaged-client parity still incomplete |
| Microsoft Office | NOT TESTED | requires licensed lab, printing/file compatibility |
| UWP/Store apps | NOT TESTED | process/window model differs |
| Console-only apps | NOT APPLICABLE | no visible window; do not publish |
| Admin/elevated apps | RISKY/BLOCKED | UIPI and isolation implications; do not publish to restricted users |

## Reference TSplus compatibility (documented, not verified)
- Windows 7–11, Server 2008R2–2025, C: install, Java 17+ web server.
- **Not an RDS-role product:** TSplus requires the Microsoft RDS/Terminal
  Services roles to be absent; its multi-session mechanism is proprietary. Do
  not equate it with an RD Session Host or treat the vendor "no CALs" claim as
  legally verified.
- Chrome/Edge/Firefox/Safari HTML5; macOS/Linux via RDP/HTML5.
- HTML5 mobile, remote printing requires PDF reader.
See `research/reports/TSPLUS_COMPATIBILITY.md` and
`research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md`. Runtime verification
remains blocked.

## Browser feature requirements
- WebSocket, Canvas 2D, `createImageBitmap`, Pointer Events, `ArrayBuffer`, `navigator.clipboard` (clipboard requires permission/secure context).
- Microphone capture and `enumerateDevices` labels require a secure context (HTTPS). Audio playback alone works over HTTP via a ScriptProcessorNode fallback.
- AudioWorklet is secure-context-only in Chromium; the worklet module is same-origin (`/audio-worklets.js`) to satisfy `script-src 'self'`.
- PWA requires HTTPS/service worker for install; offline shell only.
- No Electron/native install needed for core portal/session.

## Windows Server/RDS evaluation facts (2026-12-07)

- Legal media: only the official **Windows Server 2022 Evaluation** ISO is present
  (`SERVER_EVAL_x64FRE_en-us.iso`, SHA-256 verified). Its four images are
  Standard/Datacenter, Core/Desktop Experience. Index 2 (Standard Desktop
  Experience) is installed in `NP-LAB-BASE`.
- The VM has `RDS-RD-Server` installed and demonstrated two concurrent
  `labuser1`/`labuser2` RDP sessions in **evaluation grace**. This proves OS/RDS
  session capability only, **not NetPlus agent compatibility** and not licensed
  production RDS.
- **BLOCKED_EXTERNAL_COST:** production RDS requires Windows Server licensing,
  RDS CALs and a deployment/connection broker where needed. No CAL/activation or
  `termsrv.dll` bypass is used. No **deliberate** grace reset is used; one
  snapshot restore inadvertently removed the RDS grace key once (below).
- VM capacity: 2 vCPU, dynamic memory. On 2026-12-07 a 1.5 GB start succeeded
  after earlier `0x8007000E` failures; the guest was assigned ~1–1.5 GiB with
  little free memory, which is not test-ready for a live agent/browser session.
  The host has ~1.1–2.5 GB free depending on browsers/builds.
- **Evaluation-integrity warning:** `clean-os` was created before the first RDP
  logon. Restoring it reverted the guest to that state, so the RDS `GracePeriod`
  key is absent; the next RDP logon would start a fresh 120-day grace. Do not
  restore `clean-os` again or open new RDP sessions to re-prove two-session
  capability. The 180-day Windows evaluation is date-based and was not extended.
  See `docs/WINDOWS_LAB_STATUS.md` §4.
- NetPlus agent on Windows Server, reconnect and resource/stability remain
  **NOT TESTED**. The x64 MSI lifecycle is **PASS (clean lifecycle)** on Server
  2022 Eval: install 0.1.0, reboot survival, upgrade 0.1.1, repair and uninstall
  all passed; only the documented generated service XML remains. The green confirmation (`ok=true`) is the primary evidence; the first clean
  file's `ok=false` came from the old preflight scoring.

## Current verification run — 2026-12-09

| Dimension | Actual evidence | Status |
|---|---|---|
| Windows 11 Pro client | Host agent, WGC/JPEG and H.264/WebCodecs session, input, Chromium | VERIFIED |
| Windows Server 2022 Eval / RDS | OS and two RDP sessions exist in the lab; the NetPlus agent has **not** run on Server | BLOCKED (agent/licensing) |
| Windows 10 / Server 2019/2025 | No test host/media | NOT TESTED |
| Chrome (desktop) | Portal, live session, pointer/keyboard, accessibility E2E, H.264 and JPEG paths | VERIFIED |
| Edge | Not run in this pass | NOT TESTED |
| Firefox / Safari / iOS | Not run in this pass | NOT TESTED |
| 1280×800 desktop | desktop-shell E2E 9/9 | VERIFIED |
| 390×844 mobile | mobile/QR E2E 3/3 simulated; no physical phone | PARTIAL |
| LAN HTTP | JPEG transport; H.264 unavailable (no WebCodecs); audio playback works via ScriptProcessor; microphone unavailable | VERIFIED fallback |
| LAN HTTPS | H.264/WebCodecs real session; audio playback and real microphone device capture active; self-signed demo cert | VERIFIED |
| Audio devices | Chrome input/output selection; real mic RMS 137, tone RMS 5,792; device loss path not physically tested | PARTIAL/VERIFIED |
| Print to PDF | Real disposable host smoke produced a 6,738-byte PDF; no app print dialog/virtual driver | PARTIAL |
| Multi-monitor | Unit/API/protocol 11 tests; this host has one display | PARTIAL; real multi-display BLOCKED |
| Drive redirection | No virtual drive/WebDAV/SMB/Open-Save path | BLOCKED |
| Slow proxy (:8082) | Existing slow-proxy demo path; not re-benchmarked in this pass | PARTIAL |
| WAN / TURN / RDP | TURN credential code + deployment doc; no public TURN/TLS/WAN run; no licensed RDS/guacd | BLOCKED |

No universal browser, OS, screen-size or WAN compatibility is claimed.

