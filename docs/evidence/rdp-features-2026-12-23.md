# RDP recording, shared-files, media/chat/call and autostart — 2026-12-23

Status: implemented, built, targeted tests passing, and hot-patched on the single Windows 11 lab
host. Real multi-user RDP/RAIL visual and hardware acceptance remains open; see limitations below.

## What changed

### RDP recording and video playback
- Browser captures the IronRDP shadow-DOM canvas with `captureStream` + `MediaRecorder`
  (WebM/VP8), uploading numbered chunks to `POST /api/v1/portal/rdp/launches/:id/recording-chunks`
  with cookie session, CSRF, launch ownership and `sessionRecording` policy enforcement.
- `apps/api/src/services/recording.ts` stores chunks (`chunk-NNNNNN.webm`), enforces the session
  recording cap, and concatenates chunks on read with HTTP `Range` support.
- `GET /api/v1/admin/sessions/:id/recordings` returns `{ frames, video }`; the admin dialog plays
  `video` in a native `<video>` player with download, and converts legacy JPEG recordings into a
  WebM video in the browser instead of showing a frame browser.
- RDP launches now expose `sessionId`, `wsToken`, `policy` (`audio`, `microphone`, `webcam`,
  `printing`, `fileTransfer`, `clipboard`) and `recording` in the launch response.

### RAIL moved-window transparency (WASM rebuild)
- Patched vendored IronRDP source (`.data/ironrdp-src`, ignored by git, upstream commit
  `afe191d7de457ec9766de6ac4097ee431f61ee73`):
  - `rail/desktop.rs`: uncovered frame background is transparent; window pixels copied from the
    desktop image are forced opaque.
  - `canvas.rs`: added `draw_preserving_alpha`; regular desktop draw still forces opaque.
  - `session.rs`: RAIL composition uses `draw_preserving_alpha`.
- Rebuilt `ironrdp_web.wasm` with Rust 1.94.1 (`x86_64-pc-windows-gnu`), wasm-bindgen 0.2.129 and
  a portable winlibs MinGW toolchain (`.data/tools`), and replaced
  `apps/web/src/vendor/ironrdp-master/pkg` (old package backed up at
  `.data/ironrdp-pkg-backup-20261223`). New wasm is 9,339,491 B (not wasm-opt stripped).
- Verified the new binary loads in Chrome and initializes the media/drive extensions in
  `tests/e2e/rdp-wasm-smoke.spec.ts`. **A real moved-window RAIL visual check was not performed**
  on this single-console-session host (starting an RDP session as another user risks disconnecting
  the active console session and the agent).

### Shared files redesign, host folder picker and per-user grants
- Removed `HostFoldersPanel` from Settings; added dedicated routes `/admin/shared-files` (admin
  sidebar) and `/files` (portal navigation). Replaced the old `DesktopFileExplorer` dialog on the
  portal with a clean VibeFarsi shared-files page.
- Host folder picker protocol: `host.folders.request` / `host.folders.result` in `@netplus/shared`,
  validated in `control-validation.ts`, handled by the agent's new
  `apps/host-agent/src/host-folders.ts` (real directories only, skips symlinks/junctions, drive
  roots on empty path, 300-entry picker limit, path validation), routed through `AgentHub` and
  `GET /api/v1/admin/hosts/:id/folders` (`files.manage`, online host, 12 s timeout, sanitized path).
- New `HostFolderPickerDialog` lets an admin browse the selected host's folders and select one
  without typing a path; grant creation still stores the explicit user + folder root and every
  launch/read is authorized per user by the existing host-folder grant service.
- Read-only virtual RDP drive **NetPlus Shared** (`apps/web/src/lib/rdp-drive.ts`) is announced via
  IronRDP `drives`/`drive_request_callback`; it lists the signed-in portal user's shared folders
  and host-folder grants through existing cookie-authorized portal APIs and serves file reads,
  so Windows Open/Save dialogs in RAIL can reach them without exposing arbitrary host paths.
  Drive stat replies use the WASM's expected `dir` field (vendor type corrected).
- Verified live against the real redeployed host agent: `GET /api/v1/admin/hosts/<HOST-LAN>/folders`
  returned 200 with 2 drive roots, 20 entries under `C:\`, 11 under `C:\Program Files\NetPlus`,
  and 88 under `C:\Windows`.

### RDP media, chat, support calls and printing (policy-gated slices)
- Audio output: `rdp.audioPlayback` -> `RdpPcmAudioPlayer` (Web Audio PCM16/volume/close) when
  `policy.audio` is true.
- Printing: `rdp.printers` + `printJobStreamCallbacks` announce **NetPlus PDF**; received job bytes
  become a downloadable Blob (PDF detected by `%PDF` magic, otherwise `.bin`) when
  `policy.printing` is true.
- Microphone: portal side-channel `/ws/session/:sessionId` sends PCM chunks using the launch
  `wsToken`; gateway enforces policy and forwards to the host agent which renders to host speakers
  as an RDP-only fallback (not an application virtual microphone).
- Chat: persisted in `session_events` as `chat.message` with portal/admin REST endpoints
  (`apps/api/src/routes/session-chat.ts`) and polling dialog UIs on both RDP and admin session
  pages.
- WebRTC support call: cookie-authenticated `/ws/call?session=<id>` relays SDP/ICE between the
  session owner and an admin with `sessions.manage` (`apps/api/src/ws/call.ts`); portal and admin
  UIs open a camera/mic dialog and use a direct `RTCPeerConnection` with no ICE servers. Media is
  peer-to-peer and not stored; no TURN/WAN path is configured.

### Branding image uploads
- Added `ImageUploadField` (PNG/JPEG/WebP file picker, preview, remove, ≤1 MB) and switched
  settings branding logo/footer logo and application icon editors from URL/base64 text inputs to
  file upload. Shared schema limits raised to 1,600,000 chars for raster data URLs; `BrandingTheme`
  applies colors/favicon across login, portal and admin.

### Elevated autostart
- Launcher (`installer/windows/launcher/NetPlusHostAgentLauncher.cs`) now migrates legacy HKCU Run
  / Startup shortcut to a Scheduled Task `NetPlusHostAgent`:
  `schtasks /Create /TN "NetPlusHostAgent" /TR "\"C:\Program Files\NetPlus\NetPlusHostAgent.exe\" --autostart" /SC ONLOGON /RL HIGHEST /RU "MOBIN\khattesabz" /IT /F`.
- `start-host-agent.ps1`, `install-server.ps1`, `uninstall-server.ps1` updated for the task; old
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\NetPlusHostAgent` value and Startup shortcut
  removed live.
- Live verification: task created (`State=Ready`, `Principal.LogonType=Interactive`,
  `Principal.RunLevel=Highest`), legacy agent stopped via launcher `--stop`, `Start-ScheduledTask`
  launched the new agent (cmd PID 3692, node PID 3884), task last result `0`, agent logged
  `host 20b95331-... authenticated`; admin hosts API showed `HOST-LAN` online with
  `reportedAt=2026-12-23T05:01:40.163Z` and a 51-application inventory scan.

## Deployment evidence (live host)

- API build hash: `4fbff1969a738dc2a21f88ff7199bbd723da560335d53833646bc3bda5834174`
- Web entry asset: `assets/index-1KxCXaWv.js` (new WASM chunk `assets/ironrdp_web_bg-DiX0upxH.wasm`)
- Host-agent dist hash: `d16a3dbffde0899fd3ac01dea6354dda28ac63b372c8438767d40af465e8c95d`
- Launcher hash: `d79df29999d5f7d9f386c525be1e975b9b7e3b3116ebde37653867ec040d0241`
- Pre-deploy backup: `.data/live-backup-20261223-features` (API/web dist and host-agent dist)
- Live `/health` 200; service `NetPlusAPI` Running; host agent online and reconnected after
  deploy.

## Verification run in this change

- `pnpm -r typecheck` — all workspaces passed.
- Unit: `tests/unit/host-folders.test.ts`, `host-rdp.test.ts`, `windows-provisioning.test.ts` — 14 passed.
- Integration (disposable PostgreSQL 16rc1 cluster on 127.0.0.1:55446):
  - `tests/integration/rdp-launch.test.ts` — 8 passed (wallpaper, per-host presence, relay lifecycle,
    WebM chunk recording + Range 206, portal/admin chat, WebRTC call signaling + outsider denial,
    fail-closed policy, instance caps).
  - `tests/integration/host-folders.test.ts` — 9 passed (grant/read/escape/cap/audit, admin picker
    via fake agent, picker error propagation and `files.manage` check).
- Builds: `pnpm --filter @netplus/api build`, `pnpm --filter @netplus/web build`,
  `pnpm --filter @netplus/host-agent build` all passed.
- Playwright (Chrome, mocked APIs against the rebuilt live frontend at `http://127.0.0.1:8080`):
  - `tests/e2e/rdp-ironrdp-page.spec.ts` — 9 passed.
  - `tests/e2e/shared-files.spec.ts` — 2 passed (admin host-folder picker; portal files page).
  - `tests/e2e/rdp-wasm-smoke.spec.ts` — 1 passed (new WASM 200, extensions initialize, rejected
    relay surfaces an honest error).

## Not verified / remaining limitations

- Real moved-window RAIL transparency visual acceptance has not been run; only build, WASM
  instantiation, and mocked UI checks. The old WASM package is preserved for rollback.
- Live RDP recording upload/playback, media audio, printing, microphone and virtual drive access
  in a running RemoteApp/Windows session were not exercised on this host (single interactive
  session; starting a second RDP user session can disconnect the console and agent). Existing RDP
  can take up to two users only with RDS/CALs, which are still BLOCKED_EXTERNAL.
- Printing is a received-bytes download slice, not a local printer driver; the actual bytes emitted
  by Windows Print to PDF were not verified live.
- Microphone is a host-speaker fallback (not an application virtual microphone) and requires a
  secure context; webcam hardware is absent on the host. WebRTC calls have no TURN/STUN config and
  were only verified at the signaling/protocol level; real audio/video call quality is unverified.
- Shared folders are exposed to RAIL as a read-only virtual drive; write-back/upload from inside
  Windows apps and shell integration beyond Open/Save pickers are not implemented.
- Branding upload was built and typechecked but not re-tested live through a real settings save;
  prior mocked tests cover settings UI generally.
- Installers were not rebuilt; production signing, clean-VM install/upgrade/rollback, full
  `pnpm test`, full Playwright suite, independent pentest, RDS/CAL isolation, TURN/WAN and F-001
  remain open. Temporary super-admin `tempadmin` is still present for user checks; delete when the
  user confirms.
