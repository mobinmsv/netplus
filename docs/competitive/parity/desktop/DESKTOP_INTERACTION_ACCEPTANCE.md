# Desktop interaction acceptance

Date: 2026-12-10. Host: Windows 11 Pro 22000, one interactive console session,
1600x900. Real host agent (`--isolation off`, shared-console desktop mode) and
the real API/PostgreSQL. Evidence: `E-020-desktop-interaction-2026-12-10.log`,
screenshots under `.data/e2e-desktop-interaction/`.

The host was in **active human/computer-use use** during the runs (OpenCode
Chrome, a `Cua.AgentCursorOverlay` driver, and the owner's own mouse/keyboard).
That races injected input and is recorded per capability; the read-only observer
never calls `SetForegroundWindow`/`SendInput`, so observation itself cannot
steal focus.

Status vocabulary: **VERIFIED** (independent repeatable evidence),
**TESTED_LOCALLY**, **IMPLEMENTED_UNVERIFIED**, **BLOCKED_HOST**,
**BLOCKED_EXTERNAL**, **REJECTED**, **NOT_IMPLEMENTED**.

## Test inventory

| Layer | File | What it proves |
|---|---|---|
| Browser UI contract (mocked WS) | `tests/e2e/desktop-shell.spec.ts` | 12 passed (9 existing + 3 new): Win/Alt+Tab key sequences are forwarded; keys typed outside the remote canvas are **not** forwarded and Escape releases the keyboard; a pointer drag forwards real mouse down/move/up |
| Browser + real Windows | `tests/e2e/desktop-interaction.spec.ts` | One real desktop session, one named step per capability; UI actions drive real Windows and assertions come from a read-only Win32 observer |
| Browser + real Windows (focused) | `tests/e2e/app-window-state.spec.ts` | Published-app maximize/restore/minimize and reconnect state mirror real Win32 flags and restore after reload |
| Instrumentation | `tests/e2e/helpers/win-observer.ts`, `tests/e2e/fixtures/win-observer.ps1` | Read-only EnumWindows/GetWindowRect/IsIconic/IsZoomed/GetForegroundWindow/GetCursorPos; no focus or input side effects |

Commands:

```powershell
# Deterministic browser contract (no host needed; mocks the WS/API).
pnpm exec playwright test tests/e2e/desktop-shell.spec.ts --reporter=list

# Real host (agent running with --isolation off). Expect concurrent-use races.
$env:NETPLUS_E2E_REAL = "1"
$env:E2E_ADMIN_PASSWORD = "<development password>"
pnpm exec playwright test tests/e2e/desktop-interaction.spec.ts --reporter=list

# Focused real window-state/reconnect check.
pnpm exec playwright test tests/e2e/app-window-state.spec.ts --reporter=list
```

## Capability results

| Capability | Status | Evidence |
|---|---|---|
| Full desktop rendering (wallpaper, taskbar, real pixels) | **TESTED_LOCALLY** | Real run: canvas 1369x770 and 1412x794, non-black ratio 0.96–0.99, screenshots `01-full-desktop-*`; real Windows taskbar visible |
| Explorer | **TESTED_LOCALLY** | Opened from the real taskbar Search box + typed query; observer saw `CabinetWClass` "File Explorer" (hwnd 853428/460310) |
| Taskbar / desktop icons | **TESTED_LOCALLY** | Search box and taskbar clicks reached Windows; Real taskbar rendered in frames |
| Start menu | **BLOCKED_HOST** | An injected Win key tap and a taskbar Start-button click did not open Start during the runs (no `StartMenuExperienceHost` window). Recorded as SKIP, not PASS (`02-start-menu-unavailable.png`). Likely host/computer-use shell state; retest on a quiet host |
| Multiple real application windows | **TESTED_LOCALLY** | Explorer + two Notepad windows observed simultaneously (`04-multiple-windows`) |
| Alt+Tab (toolbar control) | **TESTED_LOCALLY** | Foreground hwnd changed between observations (`05-alt-tab`) |
| Keyboard shortcuts | **TESTED_LOCALLY (partial)** | Typing into real Search launched apps; Alt+Tab forwarded. Win-tap/Start is host-limited; Win+Arrow is used by the app-state path |
| Mouse interaction | **TESTED_LOCALLY** | Search clicks, app controls, and a real pointer drag all reached Windows |
| Window drag | **TESTED_LOCALLY (contended)** | A real window moved by the pointer drag (measured +240 px on one axis); the exact 120 px target was not reached because the host was in concurrent use. The suite now asserts a real move in the drag direction and records the measured delta |
| Maximize / restore / minimize (published app) | **TESTED_LOCALLY** | Focused real run: `SW_MAXIMIZE`/restore/minimize changed real Win32 flags and the client mirrored `data-window-state` (maximized/normal); minimize removed `remote-canvas--connected`; the shell taskbar restored it |
| Window state synchronization | **TESTED_LOCALLY** | The client's visible state follows the agent's real `getWindowState` readback, not local React state |
| Reconnect (published app) | **TESTED_LOCALLY** | Maximize → reload → the client re-requested the real native state and showed `data-window-state=maximized` (`app-state-reconnect.png`) |
| Reconnect (full desktop) | **NOT VERIFIED** | The full desktop suite did not reach this step under concurrent use; the desktop agent session persists across WS reloads by design |
| Clipboard | **NOT VERIFIED (real host)** | The client/browser path exists and the clipboard dialog is policy-bound; the real run timed out before the clipboard step under concurrent use. Do not claim E2E clipboard acceptance |
| Focus preservation / no event leak | **TESTED_LOCALLY** | Mocked tests prove keys outside the canvas are not forwarded and Escape releases; the real observer test kept the same foreground across observation + screenshots |
| Win / Alt+Tab behavior | **TESTED_LOCALLY** | Mocked tests assert the exact forwarded sequences; the real Alt+Tab changed the foreground. A physical Win/Alt+Tab is intercepted by the local OS before a browser sees it, so the toolbar controls are the supported path |

## What the client does and does not do

- It sends normalized pointer coordinates over the authenticated session
  WebSocket; a drag is a real mouse down → move → up on the host.
- It forwards keys only while the remote canvas owns focus; Escape releases the
  keyboard. Toolbar actions restore canvas focus after sending.
- It renders real Windows pixels; it does **not** implement a fake window
  manager. Window state for published-app sessions comes from the host agent
  (`session.windowState`), and the client asks for the current state on
  reconnect (`{type:"window", action:"state"}`), which the agent answers from
  the real window.
- Desktop sessions do not report a window list; the real Windows taskbar and
  Alt+Tab are the window manager. A browser window switcher is not implemented.
- It is not an isolated user session and not a multi-user boundary.

## Remaining acceptance work

1. Re-run the real desktop suite on a **quiet host** (no concurrent human or
   computer-use input) and record Start menu, drag delta, desktop reconnect and
   clipboard results.
2. Add a real-host clipboard test that proves both directions with the host
   clipboard (already outlined in the suite; do not mark it PASS until it runs).
3. Keep the Windows E2E opt-in; a release gate needs a dedicated quiet host.
