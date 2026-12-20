# Real Windows session worker

**Status: identity, desktop discovery, window/process observation, clipboard
availability and a capture probe are implemented and tested in the current
interactive session. Input injection and frame streaming to the control plane
are not wired in this cycle. The worker is not a security boundary between
users.**

## What the worker does

| Responsibility | Implementation | State |
|---|---|---|
| Session identity | `ProcessIdToSessionId(GetCurrentProcessId)` | TESTED_LOCALLY |
| User identity | `OpenProcessToken` + `GetTokenInformation(TokenUser)` → SID | TESTED_LOCALLY |
| Token inspection | `TokenElevation`, `TokenElevationType`, handle count | TESTED_LOCALLY |
| Desktop discovery | `GetProcessWindowStation`, `GetThreadDesktop`, `GetUserObjectInformation(UOI_NAME)` | TESTED_LOCALLY (`WinSta0\Default`) |
| Window enumeration | `EnumDesktopWindows` + title/class/rect/visible/iconic/zoomed/foreground | TESTED_LOCALLY (bounded at 64) |
| Window state observation | flags and rects from the same enumeration | TESTED_LOCALLY |
| Process lifecycle observation | Toolhelp32 snapshot + `ProcessIdToSessionId` | TESTED_LOCALLY (snapshot, not an event stream) |
| Clipboard | `IsClipboardFormatAvailable(CF_UNICODETEXT)` + sequence number | TESTED_LOCALLY (**never reads or logs contents**) |
| Capture integration | **WGC helper spawned by the worker**; bounded JPEG over IPC (`frame`); GDI monitor fallback | TESTED_LOCALLY (400×225, 6,437 B, `wgc-monitor`) |
| Input integration | `SendInput` keyboard/mouse and real window focus/move/minimize/maximize/restore/resize, session-guarded | TESTED_LOCALLY |
| Reconnect | worker exits when the authenticated supervisor pipe closes; the supervisor spawns a new worker | TESTED_LOCALLY (supervisor restart) |
| Structured diagnostics | JSON logs + authenticated `status` message | TESTED_LOCALLY |

It runs on `winsta0\default` in the user's session. It does **not** create a
private desktop and does not claim one.

## Status message

After a successful HMAC handshake the worker sends one `status` with a capture
probe, then a lighter status every 30 s:

```json
{
  "version": 1,
  "generation": "<uuid per worker process>",
  "startedAt": 1700000000000,
  "identity": {
    "pid": 1234,
    "windowsSessionId": 2,
    "userSid": "S-1-5-21-...-1001",
    "userName": "alice",
    "station": "WinSta0",
    "desktop": "Default",
    "tokenElevated": false,
    "tokenElevationType": 3,
    "foregroundPid": 15000,
    "handleCount": 229,
    "generation": "<uuid>"
  },
  "windows": [{ "hwnd": "0x...", "pid": 15000, "title": "...", "className": "...",
                "visible": true, "iconic": false, "zoomed": true,
                "foreground": true, "rect": { "x": 0, "y": 0, "width": 1600, "height": 900 } }],
  "windowsTruncated": true,
  "processes": { "sameSession": 135, "total": 288, "ownPid": 1234, "parentPid": 5678 },
  "clipboard": { "textAvailable": true, "sequenceNumber": 1293 },
  "capture": { "width": 400, "height": 225, "bytes": 6852, "source": "desktop" }
}
```

The supervisor logs only bounded fields (`station`, `desktop`, window count,
process count, clipboard **availability**, capture dimensions/bytes). It never
logs window titles or clipboard contents.

## Pipe and authentication

- The worker spawns `NetPlusPipeGuard.exe`; the guard creates the public named
  pipe with an explicit **SYSTEM + session user** ACL (no Everyone/Anonymous)
  and proxies bytes to the worker's private internal pipe. Node cannot set a
  pipe DACL, so the guard is the native adapter.
- After the mutual HMAC hello, IPC protocol v3 uses authenticated ordered
  frames (sequence + HMAC-SHA256). s2w/w2s keys are HKDF-derived from the spawn
  secret, challenge and both connection nonces; replay/out-of-order/tamper
  closes the channel. There is no v2 fallback.
- Requests are UUID-correlated and allow-listed (`identity`, `windows`,
  `status`, `capture`); there is no privileged/service op. Requests are
  rate-limited (50/s), time-limited (10 s worker / 5 s supervisor) and
  cancellable.
- Up to several unauthenticated connections may wait, each with an **8 s**
  deadline; an invalid or silent connection is dropped without killing the
  worker. Only losing the **authenticated** connection exits the worker.
- Full protocol and threat notes: `SECURE_IPC_IMPLEMENTATION.md` and
  `IPC_SECURITY_TESTS.md`.

## Verification (2026-12-10)

`tests/windows/worker-capture-input.test.ts` — 1/1 end-to-end:
- worker WGC frame 400×225 / 6,437 bytes / source `wgc-monitor`, session-bound;
- Win+R + text + Enter launched a real cmd/Windows Terminal; host process id
  verified;
- minimize/maximize/restore/move/resize; mouse move/click; Alt+Tab;
- invalid window handle rejected; worker alive; reconnect spawns a new worker
  and captures again in the same session.
Evidence: `E-018-worker-capture-input-2026-12-10.log`.

`tests/windows/worker-diagnostics.test.ts` — 8/8:
- real identity: session 2, SID `S-1-5-21-...-1001`, `WinSta0\Default`,
  elevation false/type 3, handle count 229;
- 64 windows enumerated (truncated), valid HWND/PID/rect/flags;
- 135 processes in session 2, own PID/parent present;
- clipboard availability + sequence, no content;
- capture probe 400×225, 6852 bytes, source `desktop`;
- 20 repeated enumerations: **0 handle delta** (237 → 237);
- forged SID → exit 64 `worker_sid_mismatch`;
- wrong pipe session → exit 64 `worker_pipe_session_mismatch`.

`tests/windows/session-supervisor.test.ts` — 5/5 (worker status included):
the real worker authenticated, sent a status with `station=WinSta0` and
windows > 0, heartbeated, survived a kill/restart, stopped cleanly, and the
supervisor's forced kill left no worker.

Evidence: `E-016-worker-diagnostics-2026-12-10.log`.

## Limits (must be stated with the feature)

- The worker sees the **shared interactive console**; this is not a per-user
  isolated desktop. Real isolation needs a multi-session Windows host or a VM.
- Frames are returned as bounded base64 JPEGs for the authenticated diagnostic
  channel; the worker is **not yet streaming to the browser/control plane**.
  The existing per-user agent still serves the browser.
- Input ops (`input`, `window`) are privileged/sensitive and are accepted only
  from the authenticated supervisor. The API/portal does not route browser
  events to them yet; that authorization/wiring is the next cycle.
- Clipboard content is not moved to the worker; only availability is reported.
- Input injection, frame streaming, recording and browser routing are **not**
  attached to this worker yet. The capture probe discards the JPEG after
  reporting its size.
- The capture probe uses the monitor capture fallback (`source: "desktop"`),
  not the production WGC helper path.
- Process observation is a snapshot; start/exit events are not streamed.
- Clipboard content transfer remains in the existing agent clipboard bridge,
  not in the worker pipe.
- The SYSTEM/Session-0 `WTSQueryUserToken` and cross-session worker path are
  unverified on this non-elevated Windows 11 Pro host.
- `EnumDesktopWindows` enumerates the worker's thread desktop; it cannot
  enumerate a private desktop the worker is not on, and it must not be used to
  claim capture of an inactive desktop.
- Window titles are read with `SendMessageTimeoutW(WM_GETTEXT, 50 ms,
  SMTO_ABORTIFHUNG)` so a hung foreign window cannot block the worker event
  loop or its heartbeats; class names use `GetClassNameW`.
