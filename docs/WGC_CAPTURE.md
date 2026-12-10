# Windows Graphics Capture (WGC) for the host agent

**Status:** IMPLEMENTED for agent-mode window sessions and (since 2026-12-10)
full-desktop monitor sessions via `CreateForMonitor`; **NOT** a claim of RDP,
Desktop Duplication, OS isolation, audio or protected-content capture.

**Date:** 2026-12-04

**Implementation commits:** `186eeff`, `20c4ba6`, `2a5319d`, `f59aac3`

**Real-host acceptance:** `docs/evidence/phase6-real-app-acceptance-2026-12-04.md`

**Related:** `apps/host-agent/native/wgc/NetPlusWgcCapture.cs`,
`apps/host-agent/src/wgc-capture.ts`, `apps/host-agent/src/wgc-protocol.ts`,
`apps/host-agent/src/capture.ts`, `docs/KNOWN_LIMITATIONS.md`.

---

## 1. What changed

Before this work the agent captured a launched window with
`node-screenshots`/XCap (PrintWindow or GDI window DC). For GPU-composited
surfaces that path can return black, stale or incomplete frames; the only
fallback was a **primary-monitor** DWM crop that ran only when the first frame
was ≥99.5% black.

Now:

| Session type | Preferred path | Fallback |
|---|---|---|
| Window app | **Windows Graphics Capture** (real per-window WGC) | DWM composited-desktop crop while the window is foreground; otherwise XCap window capture |
| Full desktop | **Windows Graphics Capture monitor** (`CreateForMonitor`, source `wgc-monitor`); opt-in DXGI Desktop Duplication dirty-rect path (`dxgi-monitor`) | XCap monitor capture (GDI BitBlt); see `docs/DXGI_DUPLICATION.md` |

The DWM crop is no longer limited to black frames or the primary monitor. It
selects the monitor with the largest overlap with the target window, handles
negative-origin secondary monitors and maps DPI-scaled bitmap pixels back to the
agent's coordinate space. It is still a stopgap, not WGC, and is labelled
`composited-screen` everywhere.

The agent reports the actual source (`wgc`, `wgc-monitor`, `composited-screen`,
`window` or `desktop`) in `session.metrics.captureSource`; the browser session
header and the agent log show it. The label is derived from the code path that produced the
frame, not from a static configuration flag.

## 2. Architecture

```
Node host agent (trusted)
  │  owns the launched process and its HWND (never from the browser)
  │  creates a random named pipe + spawns the helper
  ▼
NetPlusWgcCapture.exe (C#, in-box .NET Framework, GUI subsystem)
  │  window mode: validates HWND belongs to the expected PID
  │  monitor mode: accepts an HMONITOR supplied by the agent (never the browser)
  │  Windows.Graphics.Capture (CreateForWindow / CreateForMonitor)
  │  D3D11 staging texture -> compact RGB
  │  u32 headerLen | u32 payloadLen | JSON | RGB
  ▼
named pipe \\.\pipe\netplus-wgc-<agentPid>-<random>
  │
  ▼
Node: WgcMessageParser -> latest-frame slot -> sharp JPEG/WebP -> WebSocket
```

The helper is a real WGC component, compiled from C# with the in-box
`csc.exe`. It is **not** a renamed PrintWindow/GDI path. `/target:winexe` is
used so the helper has no console window.

The helper process is per session. It is stopped when the session ends, when the
window handle changes, or when the pipe/helper fails. The agent then uses the
composited/window fallback and logs `WGC unavailable (<code>)`.

### Protocol

Every message: little-endian `u32 headerLength`, `u32 payloadLength`, UTF-8 JSON
header, payload. Headers are `ready`, `frame`, `status`, `closed` or `error`.
Frames carry compact RGB (`stride = width * 3`); the helper converts BGRA to RGB
so the Node process can use sharp's faster encoder. A 64 MB payload cap and a
16 KB header cap are enforced before allocation. The parser copies each byte
once and never concatenates a growing frame buffer.

### Build

```powershell
pnpm --filter @netplus/host-agent build          # tsup + helper
pnpm --filter @netplus/host-agent build:native   # helper only
```

`scripts/build-wgc-helper.mjs` uses
`%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`. No .NET SDK, NuGet,
CMake, MSVC or Visual Studio is required. On non-Windows hosts, or when the
in-box compiler is absent, the build prints a warning and exits 0; the agent
then reports `helper_missing` and falls back. The built EXE is gitignored; its
source and build script are committed.

## 3. Measured evidence (this host)

Host: Windows 11 Pro build 22000, AMD Radeon HD 7570M, primary display
1600×900, agent process not DPI-virtualized. Measurements use the production
`WgcCaptureSession` + `encodeRawFrame` path at JPEG quality 70, scale 0.85.
"FPS" is encoded frames delivered to the agent per wall-clock second, not a
synthetic benchmark.

| Application | Window | Result |
|---|---|---|
| Google Chrome 158, local video window | 1266×793 | **8.0 FPS**, 40 frames/5.00 s (raw helper and encoded rates matched), live video, no black frame |
| VLC 3.x, video playing and **occluded by VS Code** | 1600×900 | **7.6 FPS**, 38 frames/5.00 s, avg 40,055 B; WGC kept capturing while another app was foreground |
| Electron: OpenCode desktop | 1602×861 | **5.6 FPS**, 18 frames/3.21 s, avg 55,243 B |
| VS Code (Electron, static welcome) | 1200×800 | WGC ready 318 ms; one frame, 23,503 B |
| Mozilla Firefox (static) | 1280×766 | WGC ready 6.5 s cold (Defender/process start); one frame, 11,726 B |

Cold helper start was 3–6.5 s in some runs (Windows Defender scanning the new
EXE); warm starts were 0.3–1.2 s. This is a process-start cost, not capture
latency.

### Baseline and the black-frame premise

On this host, the XCap/PrintWindow window path did **not** reproduce black
frames for Chrome, Firefox, VLC, VS Code, OpenCode or a Chrome `<video>` window.
Measured XCap window capture was about 13.3 FPS and produced recognizable
content; the browser/video windows were not black even when occluded. We
therefore do **not** claim "PrintWindow is always black" or a measured
black-frame fix for those exact windows on this machine.

What is verified is that the WGC path produces live, correctly colored frames
for those applications and keeps working when the target window is not
foreground. The composited-screen fallback was improved from primary-monitor
only / first-black-frame only to any monitor / foreground window. If a future
host or driver does return black from PrintWindow, the agent now has a real WGC
path and an honest label instead of silently presenting a black frame.

### Cursor, DPI, resize and minimize

- Cursor metadata continues to be sent as normalized position/visibility/shape
  at ≤10 Hz. WGC cursor embedding is explicitly disabled to avoid a double
  cursor; the browser overlay draws the cursor.
- WGC returns physical-pixel frames. The agent maps normalized input and cursor
  coordinates against its window rectangle, so 100/125/150/200% display scaling
  does not change the browser mapping. The composited crop has an explicit
  DPI mapping and a regression test for 125%.
- Window resize: the helper checks the WGC item size every 500 ms and calls
  `Direct3D11CaptureFramePool.Recreate`; if the OS rejects it, the helper exits
  and the agent falls back.
- Minimize/restore: the helper pauses and sends a `minimized` status; WGC
  frames resume after restore. The agent does not capture a minimized window.
- Secondary monitor: composited fallback selects by overlap, including
  negative-origin monitors. WGC itself is monitor-independent (per-window).

## 4. Security boundary

- The browser never supplies an HWND, PID, executable, module, pipe name or
  helper path. The agent passes the HWND/PID it obtained from its own launched
  process and its own window enumeration.
- The helper validates `IsWindow(hwnd)` and
  `GetWindowThreadProcessId(hwnd) == expectedPid` before creating a capture item.
- The helper accepts only bounded numeric arguments, a local pipe name and the
  HWND/PID. It has no network listener and no arbitrary file/process API.
- The pipe name contains 96 random bits and is created by the agent in the
  current user session. The helper streams only to that pipe.
- App-only capture remains a privacy/presentation control, not an OS isolation
  boundary. WGC per-window capture is at least as narrow as the previous
  app-only path: it captures the target HWND, not the whole desktop.
- The composited-screen fallback still requires the target window to be visible
  and foreground; it is never used while another app covers it.

## 5. Installed-beta acceptance (2026-12-04)

After the helper was added to the installer payload, the installed beta on
HOST-01 was hotpatched and exercised through the browser at
`http://127.0.0.1:18080` with the balanced preset (JPEG 70, scale 0.85):

| App | Frame | FPS | Notes |
|---|---|---|---|
| Chrome 158, animated page | 904×489 | 13.4 | resize to 796×489, maximize 1222×692, snap-left 610×692 |
| VLC, 640×360 raw video loop | 904×489 | 8.6–10.2 | needs `--no-qt-video-autoresize` to accept arbitrary window sizes |
| OpenCode desktop (Electron) | 904×489 | 12.3–15.2 | existing delegated window; live while not foreground |
| Character Map | 904×489 | 1–1.6 static | mouse click selected a glyph; controls verified |
| Firefox 145, fresh profile | 904×489 | live | resize to 768×404; dirty default profile hit the Troubleshoot prompt |

The agent now:

- applies the browser's early quality and resize messages after the window
  exists instead of dropping them while the app is still launching;
- resizes the **visible** frame by adding the DWM extended-frame border
  difference (a 1430 px `SetWindowPos` request used to produce a 1414 px visible
  window and an oscillating shell fit);
- restores a maximized window before resizing it;
- prefers the largest visible window of the process tree over a small alert or
  splash dialog;
- keeps the Job Object alive when a browser/Electron launcher exits 0, because
  the real application inherits that job and would otherwise be killed before
  its window appears;
- terminates that job explicitly when no window appears or the session ends.

Detail: `docs/evidence/phase6-real-app-acceptance-2026-12-04.md`.

## 6. Honest limitations

1. **Desktop sessions use WGC monitor capture, not Desktop Duplication.**
   `apps/host-agent` starts `CreateForMonitor` for `kind: "desktop"` and labels
   the source `wgc-monitor`; if the helper is missing or fails, it falls back to
   XCap `Monitor.captureImage()` (GDI BitBlt) and labels it `desktop`. Desktop
   Duplication (dirty rectangles, GPU scaling) is still not implemented. WGC
   monitor is full-frame readback, so 1600×900 still costs CPU; measured
   capture+encode was 15.5 ms versus 65.6 ms for the GDI path on this host.
2. **WGC is Windows-only** and requires Windows 10 1809+ and a working D3D11
   device. It can fail on protected/DRM surfaces, some remote/virtual display
   drivers and unusual capture-blocking software.
3. **The helper must be built on Windows.** The release/installer pipeline builds
   it with the in-box .NET Framework compiler and includes
   `dist/native/NetPlusWgcCapture.exe`; a bare Linux CI checkout has no helper
   and the agent correctly reports `helper_missing` and falls back. The helper
   EXE is unsigned.
4. **No audio, printing, drive redirection or H.264/WebRTC.** This document only
   covers window pixels.
5. **Software JPEG/WebP remains.** The helper sends raw RGB and Node uses sharp;
   there is no usable hardware encoder on the acceptance host (AMF runtime DLL
   missing, no Intel QSV device, Media Foundation ~4.8 fps). WGC monitor removes
   the ~65 ms GDI monitor capture, but full-frame readback and RGB conversion
   still cost CPU; H.264/libx264 remains higher latency than JPEG here.
6. **WGC captures window content, not an OS security boundary.** A compromised
   target process can still draw whatever it wants; app-only capture does not
   isolate processes or desktops.
7. **No per-frame dirty rectangles.** Every changed frame is a full frame; the
   helper suppresses unchanged frames with a sampled RGB hash plus a two-second
   keepalive, so a tiny caret change cannot remain invisible forever. The
   agent's JPEG hash also suppresses duplicate output.
8. **No true multi-monitor RDP.** The composited fallback can crop a window on
   a secondary monitor; the desktop target is still one selected monitor.
9. **Window resize path is best-effort.** `Recreate` is tested manually, but a
   rapid resize may produce a few stale/blank frames before the next successful
   frame.
10. **No RDP claim for the WGC monitor path.** WGC monitor is a full-display
    capture source, not a per-user RDP session, not OS isolation and not a
    virtual display. Feature-matrix claims must keep those limits explicit.
