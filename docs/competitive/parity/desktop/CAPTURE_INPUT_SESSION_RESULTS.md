# Capture and input from the session worker — results

Date: 2026-12-10. Host: Windows 11 Pro 22000, current console session **1**
(2 in earlier cycles after a session change), 1600x900, non-elevated.
Evidence: `research/competitive/evidence/E-018-worker-capture-input-2026-12-10.log`.

## Capture paths

| Path | Executed by | Session / station / desktop | Result |
|---|---|---|---|
| WGC monitor (NetPlusWgcCapture.exe) | **worker process** | worker's session / WinSta0 / Default | **PASS** — 400×225 JPEG, 6,437 bytes, source `wgc-monitor` |
| Monitor capture fallback (GDI) | worker process | same | fallback path implemented; used only if WGC fails |
| DXGI Desktop Duplication | existing agent (opt-in) | agent's session | not wired to the worker; not tested |
| WGC window capture | existing agent | agent's session | worker only enumerates/controls windows, not per-window capture |
| Existing agent WGC/desktop pipeline | per-user agent | agent's session | unchanged; browser path not moved |
| Capture after worker/session reconnect | new worker | same session | **PASS** — new worker + frame, session id unchanged |
| Disconnected session | — | — | **BLOCKED** — supervisor accepts only WTSActive sessions |

The worker's capture is real and in its own session: the helper is spawned by
the worker, not by Session 0 or the host agent. JPEG magic and dimensions were
verified; the raw frame is not the host agent's image.

## Input paths

| Operation | Mechanism | Result |
|---|---|---|
| Keyboard (Win+R, text, Enter) | `SendInput` in worker session | **PASS** — launched cmd/Windows Terminal |
| Mouse move | `SetCursorPos`/`SendInput` | **PASS** — OS cursor matched within 2 px |
| Mouse click | `SendInput` left down/up | **PASS** |
| Window focus | `SetForegroundWindow` | **PASS** |
| Minimize / maximize / restore | `ShowWindow(SW_*)` | **PASS** |
| Move | `SetWindowPos` (no size/z-order) | **PASS** — (18,26) → (118,106) |
| Resize | `SetWindowPos` with chrome compensation | **PASS** — 834×627 |
| Alt+Tab | `SendInput` Alt down, Tab, Alt up | **PASS** — foreground hwnd changed 0xc0466 → 0x1034e |
| Clipboard | existing agent bridge, not the worker | not changed in this cycle |
| Input to another session | — | **BLOCKED** — one interactive session on Windows 11 Pro |

## Session identity and guards

- Every frame/identity response carries the worker's `windowsSessionId`.
- Window operations resolve `GetWindowThreadProcessId` + `ProcessIdToSessionId`
  and reject a handle outside the worker's session (`foreign_session`) or a
  nonexistent handle (`invalid_window`).
- `SendInput` targets the worker's input desktop; Windows does not deliver it to
  another session.
- The worker refuses Session 0 and validates its SID/session/pipe before
  listening.
- A frame/input request is accepted only over the authenticated supervisor IPC
  with the per-spawn secret; a bogus window handle is rejected without killing
  the worker.

## Test mapping (required scenarios)

| # | Scenario | Result |
|---|---|---|
| 1 | Capture from worker | PASS (WGC, 400×225) |
| 2 | Input from worker | PASS (keyboard + mouse) |
| 3 | Window enumeration | PASS |
| 4 | Keyboard | PASS |
| 5 | Mouse | PASS |
| 6 | Minimize | PASS |
| 7 | Maximize | PASS |
| 8 | Restore | PASS |
| 9 | Move | PASS (+ resize) |
| 10 | Alt+Tab | PASS |
| 11 | Reconnect | PASS (new worker, same session) |
| 12 | No effect on a non-target session | **BLOCKED** — single session; session guard + SendInput boundary implemented; live cross-session test needs RDS/VM |

## What is not implemented / not proven

- Frame/input are capability-gated (`capabilities.capture`/`capabilities.input`);
  the supervisor entry defaults both **off** (`--allow-capture`/`--allow-input`).
  The test rig enables them. Capture is full-desktop, not app-only.

- **Browser/control-plane streaming** of worker frames: the frame is returned
  as a bounded base64 JPEG over the authenticated IPC; the existing per-user
  agent still serves the browser. The worker engine behind the pipe is the next
  integration step.
- **Browser input routing** through the supervisor: the worker can execute
  authorized input requests, but the API/portal does not yet route browser
  events to it. The existing agent input path remains.
- **Multi-session isolation**: no RDS/VM; a user in another session cannot be
  tested. The worker is on the shared console desktop, not a private desktop.
- **Disconnected session capture** and **multi-monitor** are not supported by
  the current worker/supervisor.
- **Clipboard** content is not moved to the worker; only the agent's existing
  bridge.
- A packaged Notepad launched via Win+R produced a system-error dialog on this
  host; the test used cmd/Windows Terminal. This is an app/host artifact, not a
  NetPlus input failure, and is recorded for honesty.

## Verdict

The worker now performs **real WGC capture and real input/window operations in
its own Windows session**, bound to the authenticated, ACL-scoped IPC channel.
The remaining gap is the control-plane/browser wiring and multi-session
isolation, not the worker's ability to capture or control its desktop.
