# RemoteApp desktop shell (browser)

Status: **implemented and verified against a real Windows host** (Phase 6). The automated shell suite still mocks the control plane and agent; the real-host table in `docs/evidence/phase6-real-app-acceptance-2026-12-04.md` is manual/scripted evidence, not CI.

## What it is

When the portal launches a published **application** (not a full desktop), the session page renders a NetPlus desktop shell around the single captured application window:

- product wallpaper and a "NetPlus · assigned application only" mark;
- a single application window with titlebar, app icon/title and minimize / maximize-restore / close;
- accessible snap-layout menu (left half, right half, maximize) plus drag-to-edge snapping;
- pointer drag on the titlebar, double-click titlebar to maximize/restore, keyboard arrow-key movement;
- eight resize handles (edges and corners), pointer and arrow-key resizing;
- taskbar with Apps/Start button, app item with active/inactive/minimized state, clipboard/files/keyboard/fullscreen/end-session controls, and a localized clock;
- Start panel with the running app, image-quality selection, portal link, end-session action and an explicit "one application per session" note;
- window position and size persisted per published application in `localStorage` (`np.remoteapp.window.v1.<appId>`);
- fullscreen via the browser Fullscreen API.

A **desktop** session (`kind=desktop`) deliberately does **not** get this shell: it shows the real host desktop capture with the existing session header. Adding a NetPlus taskbar/wallpaper over a real Windows desktop would be a fake Explorer and would obscure the actual OS surface.

This is not native RemoteApp. It is a browser window manager around one server-authorized, agent-launched application. Windows itself still owns the real application window and its non-client chrome.

## Sizing protocol

1. The desktop shell keeps an 8 px clear frame around the remote pixels. The
   eight resize handles live in that frame instead of on top of the canvas, so
   no application pixel is covered by a resize separator. The frame is part of
   the window chrome, not letterboxing: the canvas itself still uses the
   frame's exact aspect ratio.
2. The desktop shell measures its window **content box** in CSS pixels after every drag, resize, snap, maximize/restore, fullscreen change or browser resize.
3. It converts that to physical pixels with `devicePixelRatio` and sends the existing client message:
   `{ type: "resize", width, height }`.
   The gateway forwards it as `session.window` with `action: "resize"` only to the host that owns the session. The agent calls `SetWindowPos` on the HWND it launched; the browser cannot provide an HWND or path. The agent stores early resize messages that arrive while the process is still launching and applies the last one as soon as the window exists. It adds the DWM extended-frame border difference, so the requested visible frame and the captured frame agree instead of shrinking by the invisible 16×8 px border on every step. The gateway enforces 320×240 … 3840×2160 physical pixels; the shell's minimum window size (360×300) keeps the content box above that floor on 1× displays.
4. The shell waits for actual frame dimensions instead of assuming success. Quality presets scale captured pixels, so the expected frame is `requested window size × capture scale` (the preset's `scale`).
5. If the frame matches within tolerance, the shell keeps its geometry and clears the "Fitting size…" state.
6. If the application refuses the resize (fixed-size dialogs, many utility windows), the shell waits a 1.6 s grace period and then fits itself to the **real frame**: window width = `frame.width / (devicePixelRatio × captureScale)` + side frame and borders, height analogously plus titlebar and bottom frame. A "Fixed size" badge explains why. After fitting it records the frame's own size as the last requested size, so the ResizeObserver does not immediately ask for another resize and enter an oscillating shrink/grow loop.
7. A frame can also settle at a different aspect ratio **after** the request was acknowledged (native titlebar/border layout, an application minimum size, or a late window layout change). The content ResizeObserver cannot see that, so the shell fits to the new frame once no resize is pending. The fit is debounced and skipped while the user is dragging/resizing, which avoids both permanent letterbox bars and jumps through intermediate frames.
8. The canvas is displayed with `object-fit: contain` and is centred inside the content box. The pure `apps/web/src/lib/remote-pointer.ts` helper maps pointer and wheel coordinates against the **drawn content rectangle** (excluding any letterbox bars) and clamps them to 0..1, so a click on a fixed-aspect remote window lands on the intended remote pixel instead of being stretched to the element box.
9. Pointer moves are coalesced with `requestAnimationFrame`, not a fixed trailing throttle. A fast flick or a high-polling mouse still forwards the final position; an earlier 16 ms throttle could drop the last event and leave the remote cursor at a stale point.
10. Frames are drawn to the declared header rectangle; a frame whose encoded pixels differ from its header cannot leave a permanent black band.

The agent-side resize remains owned by the native agent and was not modified by the web work. This document does not claim OS-level window-manager integration.

## Pointer and cursor

- While a session is connected, the canvas hides the local browser pointer
  (`cursor: none`) and the host cursor metadata is rendered as the only pointer
  over remote pixels. The local pointer returns over the taskbar, titlebar,
  resize frame, dialogs, drag hints and the disconnected/ended overlay.
- The remote pointer is the standard Windows white arrow: white fill, dark
  outline, with a shadow for dark backgrounds. Other shapes (I-beam, hand,
  resize, wait, crosshair, help, no) use a light stroke over a dark halo so
  they stay legible on both light application surfaces and dark desktops.
- The host sends coarse cursor state at up to 10 Hz. When Windows hides its
  cursor (typing, full-screen video, an application that hides it) the overlay
  is hidden too; there is never a second local arrow over the canvas.
- The overlay is `pointer-events: none`, so it can never intercept a click.
- The remote cursor is decorative coverage of host state. Custom application
  cursors collapse to the arrow; the browser never receives a native cursor
  handle.
- When the captured frame is a real Windows application, the shell hides only
  the duplicate minimize and close buttons. The snap menu and
  maximize/restore stay: they size the remote window to the browser stage,
  whereas the native host-screen maximize can exceed it and force scaling.

## Ending a session

- The page stops reconnecting and closes its WebSocket immediately.
- The server-side `DELETE /portal/sessions/:id` is sent in the background with
  `keepalive`, so it can outlive a popup close. The UI never waits for it.
- If the session page was opened by `window.open` (`window.opener` is set), it
  closes itself; navigating the child window to the portal would leave an
  orphaned popup. Browsers that refuse the close fall back to the portal after
  300 ms.
- Otherwise the SPA navigates to the portal immediately.


## Accessibility / RTL / themes

- All shell controls are real `<button>` elements with visible focus rings and localized labels.
- The window is a non-modal `role="dialog"` labelled by its titlebar. Taskbar and Start panel stay reachable.
- Minimizing moves focus to the taskbar item, so focus never remains inside an `aria-hidden` window.
- State changes (maximize, restore, minimize, snap, keyboard resize, fixed-size fitting) are announced through a polite live region.
- Resize handles are focusable `role="separator"` splitters with value/min/max and arrow-key support (Shift = larger step). The pointer handles occupy the 8 px frame so they never cover remote pixels; the same resize operation is available from the keyboard, which is the equivalent-control path for WCAG 2.2 target-size (2.5.8).
- The canvas keeps its own keyboard capture; Escape releases it. No document-level keydown listener is installed by the shell.
- Chrome uses logical CSS (`ms/me/ps/pe`, `start/end`) and mirrors in RTL. Remote pixels and the canvas stay `direction: ltr` and are never mirrored.
- Window and taskbar surfaces use VibeFarsi/NetPlus theme tokens; `prefers-reduced-motion` disables the shell transitions.
- Published icons follow the admin allowlist: HTTPS images or base64 PNG/JPEG/WebP data URLs only. `javascript:`, SVG data URLs, plain HTTP and arbitrary strings fall back to a generated category glyph.

## Verification

### Real-host verification (2026-12-04)

On HOST-01, with the installed beta and a real HOST-01 agent:

- Firefox, Chrome, VLC, OpenCode (Electron) and Character Map each produced
  real WGC frames in the shell.
- Initial 1066×613 shell window → real remote frame 904×489.
- Keyboard/pointer resize, maximize, restore, snap-left, minimize, taskbar
  restore, titlebar drag and close all changed the real remote window or the
  session state.
- Closing ended the session and the launched process tree was gone.
- Character Map accepted two real mouse clicks that selected the `Ö` glyph.
- Windows 11 packaged Notepad still fails window discovery because its real
  process path differs from the launched stub; this is a known limitation, not
  a shell failure.

Raw screenshots and measurements:
`docs/evidence/phase6-real-app-acceptance-2026-12-04.md`.

### P-001 pointer/cursor acceptance (2026-12-05)

On the installed HOST-01 beta with the live agent and the local web build served
at the real origin, Character Map was exercised in saved-normal, maximized,
snapped-left, browser-resized and fullscreen layouts. All eight corner/edge
probes in every mode targeted the canvas (not a resize handle), sent the
requested normalized coordinate, and received an agent cursor at the same
point with `visible: true`; the canvas reported `cursor: none` and exactly one
remote overlay. Normal 661×739 (content 643×693, frame 547×589), maximized
1440×852 (1422×806, 1209×685), snapped-left 720×852 (702×806, 597×685) and
resized 1280×712 (1262×666, 1073×566) all had matching content/frame aspect
ratios with no letterbox. A popup ended and closed in 42 ms; a top-level
session navigated away while its DELETE was deliberately held.

Screenshots: `docs/evidence/p001-real-restored-20261205.png`,
`docs/evidence/p001-real-maximized-20261205.png`,
`docs/evidence/p001-real-snapped-left-20261205.png`,
`docs/evidence/p001-real-resized-20261205.png` plus bottom-right edge shots.
Full log and root-cause detail:
`docs/evidence/p001-session-cursor-acceptance-2026-12-05.md`.


Browser smoke (mocked API + mocked session WebSocket, real binary JPEG frames):

```powershell
pnpm --filter @netplus/web typecheck
pnpm --filter @netplus/web build
pnpm --filter @netplus/web exec vite preview --host 127.0.0.1 --port 4173
$env:E2E_BASE_URL="http://127.0.0.1:4173"
pnpm exec playwright test tests/e2e/desktop-shell.spec.ts --reporter=list
```

The spec covers: frame decode and declared dimensions, at least one `resize` request, maximize/restore by double-click, accessible snap left, titlebar drag, corner resize, minimize/restore and taskbar active state, Start panel and quality group, localStorage persistence across reload, Persian RTL rendering, and a WCAG 2.2 A/AA axe scan with zero serious/critical findings. A second test proves fixed-size fitting to the real 640×480 frame.

P-001 regression coverage (2026-12-05):

- `pointer mapping reaches every remote edge…` probes the four corners and four
  mid-edges in maximized, normal, snapped and browser-resized modes, asserts
  the pointer target is the canvas (not a resize separator), and compares the
  outgoing normalized input with the requested point.
- `a burst of pointer moves forwards the final position…` dispatches two
  pointer moves in one task and proves the last position is the one sent.
- `connected canvas hides the local pointer…` asserts `cursor: none` over the
  live canvas, exactly one remote overlay, the white fill/dark outline arrow,
  overlay placement from normalized host coordinates, and the local cursor
  returning when the session ends.
- `ending a popup session closes the window…` opens a real script-created
  popup and proves it closes promptly; `end session exits the session view
  immediately even when the DELETE request hangs` proves navigation does not
  wait for the server request.
- Unit tests for the pure mapping helper: `tests/unit/remote-pointer.test.ts`.

```powershell
pnpm --filter @netplus/web typecheck
pnpm exec vitest run tests/unit/remote-pointer.test.ts
pnpm exec vitest run tests/unit
# build, then a preview server on any free port:
pnpm --filter @netplus/web build
pnpm --filter @netplus/web exec vite preview --host 127.0.0.1 --port 4173
$env:E2E_BASE_URL="http://127.0.0.1:4173"
pnpm exec playwright test tests/e2e/desktop-shell.spec.ts --reporter=list
```


Unit test for icon URL validation: `pnpm vitest run tests/unit/app-icon.test.ts`.

Screenshots: `docs/evidence/phase6-remoteapp-desktop-en-20261204.png`, `docs/evidence/phase6-remoteapp-desktop-fa-20261204.png`, `docs/evidence/phase6-remoteapp-fixed-size-20261204.png`.

## Honest limitations

- **One application per session.** The control plane/agent session model launches one app and one capture target. There is no multi-window/z-order between different apps inside one session. Opening another app creates another session (normally another tab). The Start panel states this explicitly.
- The taskbar and Start panel are NetPlus chrome, not Windows Explorer, and do not enumerate the host's programs.
- Window buttons move the browser-side frame. They do not minimize/maximize the real Windows window (except that resizing sets the target window's size); closing ends the authorized session.
- Fullscreen is browser fullscreen, not OS kiosk mode; pressing the browser escape exits.
- The agent may include the application's native titlebar/border in the captured pixels; the NetPlus titlebar is presentation chrome, not a pixel-exact native frame.
- App-only capture remains a privacy/presentation control, not an isolation boundary (see `docs/KNOWN_LIMITATIONS.md`).
- Real Windows acceptance (drag/resize on Character Map and a deliberately fixed-size dialog) must still be run on a host; the automated test uses a mock agent and a synthetic JPEG frame.
- Snapping uses halves of the browser stage. It does not read the host monitor layout or Windows Snap Assist.
- Touch resize on physical phones is not device-certified.
