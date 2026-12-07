# Compatibility matrix

Status meanings: VERIFIED (real evidence), PARTIAL (some evidence/limits), BLOCKED (no environment), NOT TESTED.

## Host operating systems
| OS | App launch/capture/input | Multi-user sessions | Status |
|---|---|---|---|
| Windows 11 Pro build 22000 (21H2) | Yes, real Character Map + input | Single interactive session only | VERIFIED (single user) |
| Windows 10 21H2/22H2 | Not tested | Not tested | NOT TESTED |
| Windows Server 2022 Standard Eval, Desktop Experience (index 2) | NetPlus agent **not tested** on Server | RDS role installed; **two concurrent RDP sessions** in eval grace, no CALs | **PARTIAL (OS/RDS only)** |
| Windows Server 2022 Datacenter Eval (index 4) | Available on the same ISO; not installed/tested | Requires RDS/CALs for production | NOT TESTED / BLOCKED_EXTERNAL_COST |
| Windows Server 2019/2025 | No legal media on this host | Requires RDS/CALs | BLOCKED (media/licence) |
| Windows Home | Not tested | Not supported for multi-user | BLOCKED |
| Linux/macOS host | Agent not built | N/A | NOT APPLICABLE |

## Browsers
| Browser | Portal | Live session | Input | Status |
|---|---|---|---|---|
| Chrome (current) | Yes | Yes (real frames) | Mouse + keyboard verified | VERIFIED |
| Edge | Not tested | Not tested | Not tested | NOT TESTED |
| Firefox | Not tested | Not tested | Not tested | NOT TESTED |
| Safari/iOS | Not tested | Not tested | Touch only code path | NOT TESTED |

## Applications
| Class | Status | Notes |
|---|---|---|
| Classic Win32 with own visible window | VERIFIED (Character Map) | app-only capture |
| Single-instance apps that reuse a process | PARTIAL/FAIL | Notepad produced `no_visible_window`; no unsafe fallback |
| Apps with child-process popups | PARTIAL | Only launched PID windows are captured |
| .NET/WPF/WinForms | NOT TESTED | expected to work if normal Win32 window, needs lab |
| Electron desktop apps | NOT TESTED | multi-process window ownership needs compatibility test |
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
  RDS CALs and a deployment/connection broker where needed. No CAL, activation,
  grace reset, termsrv patch or snapshot-based grace extension is used.
- VM capacity: 2 vCPU, dynamic memory. On 2026-12-07 a 1.5 GB start succeeded
  after earlier `0x8007000E` failures; the guest was assigned 1 GiB with ~139 MB
  free, which is not test-ready. The host has ~1.1–2.5 GB free depending on
  browsers/builds.
- **Evaluation-integrity warning:** `clean-os` was created before the first RDP
  logon. Restoring it removed the RDS grace key and reset the 120-day grace once.
  Do not restore `clean-os` again and do not open new RDP sessions to re-prove
  two-session capability. See `docs/WINDOWS_LAB_STATUS.md` §4.
- NetPlus agent on Windows Server, service lifecycle, reconnect and resource
  consumption remain **NOT TESTED**; the MSI lifecycle matrix was run on
  2026-12-07 but agent/capture evidence is still missing.
