# Desktop capture compatibility

Measured on Windows 11 Pro 22000 with the Radeon HD 7570M driver and the NetPlus
WGC helper (`E-013`, `E-014`). "Private desktop" = `CreateDesktop` in the same
session.

| API / path | Default input desktop | Visible window | Window on private desktop |
|---|---|---|---|
| WGC monitor (`CreateForMonitor`) | WORKS | n/a | n/a (monitor is input desktop) |
| WGC window (`CreateForWindow`) | WORKS | WORKS | **FAILS**: helper exits `target window is not valid` |
| DXGI Desktop Duplication | WORKS (whole output) | included | not visible; no dirty updates |
| GDI `PrintWindow` | WORKS | WORKS | **black bitmap** (avg 0.0) |
| GDI `BitBlt` screen crop | WORKS | WORKS if visible | not displayed; black/stale |
| Composited-screen fallback (XCap) | WORKS | WORKS if focused/visible | not displayed |

## Implications

1. Capture follows the **visible/input desktop** of the session. There is no
   supported API here to capture an arbitrary inactive desktop.
2. A private desktop can only be captured after `SwitchDesktop`, which replaces
   the physical console view; that is secure-desktop behavior, not a hidden
   per-user session.
3. DXGI dirty-rect partial updates only describe the output desktop.
4. WGC window capture is the right path for published applications (real
   visible windows), not for hidden desktops.

## Status by capability

- Full desktop stream from the console session: **INTEGRATION_VERIFIED**.
- Published window stream and input: **INTEGRATION_VERIFIED** (existing).
- Private desktop stream: **REJECTED** (measured failure; not a product path).
- Capture after reconnect: **INTEGRATION_VERIFIED** (desktop persisted).
- Capture during lock/unlock, display change, monitor switch: **NOT_STARTED**
  for the isolated-session claim; the shared console path inherits the host's
  behavior.
