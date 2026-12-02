# Compatibility matrix

Status meanings: VERIFIED (real evidence), PARTIAL (some evidence/limits), BLOCKED (no environment), NOT TESTED.

## Host operating systems
| OS | App launch/capture/input | Multi-user sessions | Status |
|---|---|---|---|
| Windows 11 Pro build 22000 (21H2) | Yes, real Character Map + input | Single interactive session only | VERIFIED (single user) |
| Windows 10 21H2/22H2 | Not tested | Not tested | NOT TESTED |
| Windows Server 2019/2022/2025 | Not tested | Requires RDS/licensing | BLOCKED |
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
- Chrome/Edge/Firefox/Safari HTML5; macOS/Linux via RDP/HTML5.
- HTML5 mobile, remote printing requires PDF reader.
See `research/reports/TSPLUS_COMPATIBILITY.md`. Runtime verification blocked.

## Browser feature requirements
- WebSocket, Canvas 2D, `createImageBitmap`, Pointer Events, `ArrayBuffer`, `navigator.clipboard` (clipboard requires permission/secure context).
- PWA requires HTTPS/service worker for install; offline shell only.
- No Electron/native install needed for core portal/session.
