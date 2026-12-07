# TSplus compatibility baseline (documented)

**Source:** docs.tsplus.net (v19), TSplus download page. Runtime verification blocked.

## Server-side (documented)
- Windows 7–11 and Windows Server 2008R2–2025; Windows Home editions not supported for installation.
- **TSplus is not an RDS-role product.** Its prerequisites require the Microsoft
  RDS/Terminal Services and RDS licensing roles to be **absent** before
  installation. It uses Windows logon sessions and RDP clients, but its
  multi-session mechanism is its own stack, not an RD Session Host deployment.
  Microsoft marketing the product as an "RDS alternative" does not make its
  non-RDS multi-session model legally equivalent; CAL compliance is unresolved
  and must not be treated as verified. See
  `research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md`.
- The public marketing page mentions Pro/Home/Server, but the official
  prerequisites say Home editions are not supported. Treat Home as unsupported.
- OS must be on C:.
- Built-in web server requires Java OpenJDK 17+ (auto-download JRE by setup; offline zip workaround documented).
- Static private IP required; public IP/DNS for external access.
- Reboot required after installation.

## Client-side (documented)
- Windows 7–11 clients fully supported.
- macOS: Microsoft Windows App (formerly Remote Desktop) or any RDP client, or HTML5 client.
- Linux: any RDP client (FreeRDP/Remmina) or HTML5 client.
- HTML5: modern Chrome/Edge/Firefox/Safari, no plugin.
- PDF reader required for universal printing.
- PWA/Web App and mobile apps exist (Android/iOS).

## Reference compatibility claims to verify in a lab
- Windows 11 24H2/25H2/26H2 preview updates and Windows Server 2019/2022/2025 update compatibility (changelog).
- RemoteApp, printer, webcam bridge, SAML/Entra SSO, RDS gateway, FIDO/FIPS options.
- AD environments with differing DNS/NetBIOS names.
- Persian AdminTool translation (changelog 2026-09-03).

## NetPlus verified compatibility (actual)
| Component | Verified | Evidence / limitation |
|---|---|---|
| Windows 11 Pro 24H2 host, Node 22 | Yes | real app launch/capture/input |
| Chrome | Yes | real portal + live session + input |
| Firefox/Edge/Safari | Not tested | standards-based code, no claim |
| Classic Win32 app (Character Map) | Yes | real window capture |
| Notepad via System32 | Partially | single-instance reuse caused no_visible_window; deterministic test uses Character Map |
| .NET/WPF/Office/Electron apps | Not verified | need dedicated compatibility lab |
| Windows Server / RDS multi-user | Lab only | Server 2022 Evaluation + RDS-RD-Server in evaluation grace; two RDP sessions observed; NetPlus agent not tested on Server; production CALs/broker blocked (`docs/WINDOWS_LAB_STATUS.md`) |
| Mobile/touch | Not device-tested | responsive UI + touch pointer code only |

See `docs/COMPATIBILITY_MATRIX.md` and `docs/KNOWN_LIMITATIONS.md`.
