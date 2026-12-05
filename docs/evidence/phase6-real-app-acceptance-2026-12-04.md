# Phase 6 real application acceptance — 2026-12-04

**Scope:** installed NetPlus beta on HOST-01, real Windows 11 applications, real
Windows Graphics Capture, real browser-to-Windows input and the browser
RemoteApp desktop shell. This is one physical host and one physical display; it
is not a multi-host, multi-monitor or clean-VM acceptance.

**Build under test:** commits `f59aac3` (delegated job + letterbox input),
`2a5319d` (early quality/resize, visible-frame resize), `186eeff` (real WGC),
`20c4ba6` (installer includes the WGC helper). The hotpatch acceptance was
repeated on the final installer `41c7d019a5920dec5ca01bd1dfc0a4c3177572c75ac38050458405d3bfd379ad`
(111,318,798 bytes, unsigned) after an in-place upgrade; see
`docs/INSTALLATION_TEST_REPORT.md`.

## Host

- Windows 11 Pro build 22000, AMD Radeon HD 7570M, 1600×900 primary display.
- API `http://127.0.0.1:18080`, PostgreSQL local, HOST-01 agent mode
  `--isolation off`.
- Browser: local Chrome driven by Playwright at 1440×900, DPR 1.
- Quality preset: balanced, JPEG 70, scale 0.85, unless noted.

## Results

| Application | Capture | Initial frame | FPS | Non-black | Window controls verified | Cleanup |
|---|---|---|---|---|---|---|
| Firefox 145, fresh profile (`-profile <empty>`) | WGC | 904×489 | live frames; static welcome page | 56.3% (dark UI) | 128 px east resize → 768×404 frame; maximize/restore | process tree gone after session end |
| Chrome 158, local animated page + recorded video | WGC | 904×489 | **13.4** | 32.7% (page is mostly black by design) | resize → 796×489; maximize 1222×692; snap-left 610×692; minimize/taskbar restore | launched PID gone |
| VLC 3.x, raw 640×360 video loop | WGC | 904×489 | **8.6–10.2** | 86–100% | resize → 796×489; maximize 1222×692; restore; snap-left 610×692; minimize/taskbar | launched PID gone |
| OpenCode desktop (Electron), existing delegated window | WGC | 904×489 | **12.3–15.2** | 98.6% | resize → 796×489; maximize 1222×692; restore; snap-left 610×692; minimize/taskbar | session ended; pre-existing Electron window was not killed |
| Character Map (classic Win32) | WGC | 904×489 | 1–1.6 (static redraw dedupe) | 99.9% | resize → 796×489; maximize 1222×692; restore; snap-left 610×692; minimize/taskbar | launched PID gone |

The browser shell starts a normal window at 1066×613 on a 1440×900 stage and
resizes the real remote window to match its content area. The agent now adds
the DWM invisible-border difference, so a request for a visible 1064×575 frame
produces a 1064×575 captured frame; before this fix the resize/shell logic
oscillated by the 16×8 px border difference.

Evidence screenshots (not committed):

- `.data/beta-acceptance/wm-1796401025796-0-initial.png` — Firefox shell,
  initial window.
- `.data/beta-acceptance/wm-1796401025796-2-resized.png` — Firefox after
  keyboard edge resize.
- `.data/beta-acceptance/app-chrome-1796402334255-0-initial.png` — Chrome
  animated/video page over WGC.
- `.data/beta-acceptance/app-vlc-1796402996256-0-initial.png` — VLC video over
  WGC after `--no-qt-video-autoresize`.
- `.data/beta-acceptance/app-electron-1796403096439-0-initial.png` — live
  OpenCode Electron window showing this project.
- `.data/beta-acceptance/app-charmap-1796402918104-3-typed.png` — Character Map
  after two real mouse clicks selected the `Ö` glyph.
- `.data/beta-acceptance/multi-app-*.json` — raw measurements.

## What was actually exercised

- Server-authorized launch, signed ticket, agent-side HWND selection, WGC
  helper, sharp JPEG encoding, WebSocket frames, browser canvas.
- Shell drag, eight resize handles (keyboard verified; pointer drag verified
  separately), maximize, restore, snap-left, minimize, taskbar restore, close.
- Real remote mouse input via normalized coordinates, including the
  object-fit letterbox mapping for a fixed-aspect frame.
- Process-tree cleanup through the Job Object after close; Firefox and Chrome
  needed the delegated-launcher job-retention fix because their starter process
  exits 0 before the real window exists.
- Files and text clipboard were previously accepted against Explorer; this run
  did not repeat the clipboard round-trip.

## Failures and limits found in this run

- **Windows 11 packaged Notepad cannot be discovered.** `C:\Windows\System32\notepad.exe`
  is a launcher for the Store Notepad package; the real process runs from
  `C:\Program Files\WindowsApps\...` and the launcher exits. The agent waits for
  a window of the launched path/process tree and fails with
  `no_visible_window`. Classic Win32 apps (Character Map, VLC, Chrome) work.
  This is a real limitation of executable-name delegation for packaged apps.
- **Firefox's dirty default profile** showed the “Open Firefox in Troubleshoot
  Mode?” prompt after repeated force-kills and did not open the main window
  reliably. A fresh `-profile` directory starts normally. This is a test-profile
  condition, but users can hit the same prompt after crashes.
- **One physical display.** Multi-monitor switching is integration/fake-agent
  tested only.
- **No RDP, printing, audio, microphone or drive redirection.** The Guacamole
  scaffold remains fail-closed and has no browser route or runtime; see
  `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`.
- **Desktop sessions still use XCap GDI BitBlt.** WGC is per launched window;
  Desktop Duplication is not implemented.
- **WGC is software-encoded and CPU-bound** (roughly 8–15 FPS on this GPU at
  0.85 scale). protected/DRM surfaces may fail.
- **The WGC helper is an unsigned .NET Framework EXE** built locally with the
  in-box compiler; the installer is unsigned.

## Automated checks accompanying this evidence

- `pnpm typecheck` — pass.
- `pnpm exec vitest run tests/unit` — **165 passed / 24 files**.
- `pnpm test:integration` — **62 passed / 13 files**.
- `E2E_BASE_URL=http://127.0.0.1:18080 pnpm exec playwright test tests/e2e/desktop-shell.spec.ts`
  — **2 passed** (mocked control plane and mock session agent; UI/axe only).
- `pnpm build` — API, web and host-agent (including the WGC helper) pass.

These tests do not replace the real-host table above, and the real-host table
is not CI.
