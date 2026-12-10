# Session acceptance tests

Run on Windows 11 Pro 22000, console session 2, real desktop app
(`WGC monitor`, JPEG, WebSocket). Evidence: `E-014`, screenshots under
`.data/desktop-probe/` (local; contain the operator desktop, not committed).

| Test | What was done | Result | Evidence |
|---|---|---|---|
| A. Desktop experience | Real desktop streamed; Win/Alt+Tab buttons inject the keys the local OS would swallow; remote Win+Down minimized Notepad (iconic=True); Alt+Space/M/arrows moved it | **PARTIAL PASS** (real desktop + input + minimize/move); maximize and pointer drag still unverified; Win+R was initially swallowed by a client bug, now fixed | E-014 |
| A. Window drag | Pointer drag on the Notepad title bar | **INCONCLUSIVE** — the target was behind another window and the host-side state query can steal focus; keyboard move passed instead | E-014 |
| B. Host separation | Remote input observed on the host console | **FAIL** — Win/Alt+Tab buttons changed the host; stream showed the host's own windows | E-014 |
| C. Multi-application | Multiple real windows present (OpenCode, Chrome, Notepad); taskbar and Alt+Tab work | **PASS** (Windows-managed, not simulated) | a3/a4/a5 |
| D. Reconnect | Closed the browser page, reopened the same session; Notepad window rect unchanged (156,156 1176x505) | **PASS** | a5 |
| E. Multi-user isolation | Two concurrent users with separate desktops | **BLOCKED_EXTERNAL** — client OS, one interactive session | `qwinsta` |
| F. Security boundary | Private desktop ACL/capture/input; cross-session access | **PARTIAL** — private desktop capture/input fail (good); cross-session untestable here; existing AppContainer/IPC tests remain | E-014, existing suites |

## Follow-ups

1. Repeat the drag test with the target window in the foreground; verify
   minimize/maximize/restore and window activation.
2. Reconnect while a video/drag is active; verify no stale canvas.
3. Test lock/unlock, display resolution change and monitor switch on the shared
   console path.
4. Run the same acceptance on a Windows Server RDS host with two users; that is
   the only valid multi-user acceptance.
5. Verify the named-pipe DACL and real client PID in a service/worker run.

## Honesty rules

- A shared-console run is never "isolated desktop acceptance".
- A single-user run is never "multi-user verification".
- A private desktop screenshot is never proof of a separate Windows session.
