# P-001 — Session cursor, edge mapping and end-session acceptance (2026-12-05)

Status: **review-ready**. Automated suites pass; real-host evidence collected on
the installed HOST-01 beta at `http://192.168.1.74:18080` with the live agent
(`agentsOnline=1`). The browser used the local modified web bundle served at the
real origin; API and WebSocket traffic went to the installed control plane and
agent. No mock frames were used for this evidence.

## Reported symptoms and root causes

1. **Two cursors over the remote canvas.** The canvas kept the browser's local
   pointer (`cursor: default`) while the agent cursor metadata was drawn as an
   SVG overlay. The overlay arrow was dark-filled with a white outline, unlike
   the Windows pointer.
   - Root cause: the local pointer was never suppressed over live frames, and the
     arrow glyph colors were inverted.
2. **Unreachable remote pixels in restored/normal mode, correct when
   maximized.** The eight resize handles were absolutely positioned on top of
   the canvas content and only became `pointer-events: none` when the shell was
   maximized. `document.elementFromPoint` at 99%/50%, 50%/99% and 1%/1% returned
   `remoteapp-resize-handle` separators, and no `input` message reached the
   WebSocket. A maximized window was unaffected.
3. **Stale remote cursor after a fast move.** The pointer handler used a fixed
   16 ms trailing throttle that dropped the last pointer event of a burst. A
   deterministic two-event burst test forwarded the first (0.2) instead of the
   final (0.9) position.
4. **Misleading letterbox in restored mode.** The shell re-measured only when
   the content ResizeObserver fired, not when the captured frame later settled
   at a different aspect ratio (application minimum size / refused resize). The
   real host produced content 641×661 with a 546×577 frame, leaving a 625.5 px
   canvas inside a 641 px content box (black pillarbox bars).
5. **End session blocked by the DELETE request and popups stayed open.** The
   handler awaited `DELETE /portal/sessions/:id` before navigating; a
   `window.open` child navigated to the portal instead of closing.

## Fixes

- `apps/web/src/lib/remote-pointer.ts` (new): pure `fitFrame`,
  `drawnFrame` and `mapPointerToRemote` helpers. Pointer/wheel mapping uses the
  actual `object-fit: contain` drawn rectangle and clamps to 0..1.
- `apps/web/src/pages/SessionPage.tsx`:
  - `.remote-canvas--connected` hides the local cursor while connected;
    overlays, the resize frame and disconnected/error states keep the default
    pointer.
  - Standard Windows white arrow: white fill, dark outline. Other shapes use a
    light stroke over a dark halo.
  - Pointer moves are coalesced with `requestAnimationFrame`; the latest point
    always wins. Pending moves are cancelled before down/up/wheel.
  - End session closes its socket, removes the token, fires the DELETE with
    `keepalive` in the background and does not await it. A `window.opener`
    child closes itself (300 ms portal fallback if the browser refuses);
    otherwise the SPA navigates to the portal.
- `apps/web/src/components/RemoteAppDesktop.tsx`:
  - An 8 px resize frame now surrounds remote pixels; the eight handles live in
    the frame and can never intercept remote input. Content margins and
    fixed-size fit math include the frame. Minimum window size is 360×300 so
    the content stays above the gateway's 320×240 floor.
  - When a frame settles at a different aspect ratio after a resize, the shell
    fits to the actual frame (debounced, skipped while a resize is pending or
    the user is interacting) instead of leaving letterbox bars.
  - With native Windows controls, only duplicate minimize/close are hidden.
    The snap menu and maximize/restore stay: those size the remote window to the
    browser stage, which the native host-screen maximize cannot do.
- `apps/web/src/lib/api.ts`: `del()` accepts request options so the session
  DELETE can use `keepalive`.
- `apps/web/src/styles.css`: local cursor suppression, 8 px content frame and a
  grip that fits inside the frame.

## Automated verification

Commands run from the repository root on 2026-12-05:

```powershell
pnpm --filter @netplus/web typecheck
pnpm exec vitest run tests/unit/remote-pointer.test.ts
pnpm exec vitest run tests/unit
pnpm --filter @netplus/web build
# tests start a local preview on 4180 and run with --trace=off in an isolated output dir
bash .data/beta-acceptance/run-desktop-shell.sh
```

Results:

- Typecheck: exit 0.
- `remote-pointer`: 11 passed.
- Full unit suite: **234 passed / 30 files** (run after the mapping helper
  landed; the final React-only frame/control changes are covered by the E2E
  suite and the web typecheck).
- `tests/e2e/desktop-shell.spec.ts`: **9 passed** (portal/window controls,
  fixed-size fitting, native-control layout availability, frame-aspect fitting,
  edge mapping in maximized/normal/snapped/resized modes, burst coalescing,
  cursor de-duplication/white arrow/end-state recovery, popup close, immediate
  end navigation with a hung DELETE).

Regression tests added:

- `tests/unit/remote-pointer.test.ts` — corners, edges, pillarbox, letterbox,
  clamping and invalid sizes.
- `pointer mapping reaches every remote edge…` — 8 points × 4 layout modes,
  asserts the target is the canvas and the outgoing normalized coordinate
  matches the requested point.
- `a burst of pointer moves forwards the final position…` — two moves in one
  task; the final 0.9/0.8 must win.
- `a frame that settles at a different aspect ratio is fitted…` — late taller
  frame; content and canvas must agree and match the frame aspect.
- `native window controls keep the shell layout controls available` — snap and
  maximize/restore remain; duplicate minimize/close are gone.
- `connected canvas hides the local pointer…` — `cursor: none`, exactly one
  remote overlay, white/dark arrow, placement, and local cursor return on end.
- `ending a popup session closes…` and `end session exits the session view
  immediately even when the DELETE request hangs`.

## Real-host acceptance

Agent: node PID 20832, installed host agent, `--isolation off --allow-http`.
Host screen 1600×900, work area 1600×852. Browser viewport 1440×900, DPR 1,
quality `balanced` (capture scale 0.85), Character Map as the published app.
The browser loaded the local build; the document was served by the installed
server and only the hashed entry JS/CSS were replaced. API/WebSocket were real.

| Mode | Shell window | Content | Canvas box | Captured pixels | Edge probes |
|---|---|---|---|---|---|
| Saved normal (661×739) | 661×739 | 643×693 | 643×692.4 | 547×589 | 8/8 CANVAS, coords ±0.001 |
| Maximized | 1440×852 | 1422×806 | 1422×805.7 | 1209×685 | 8/8 CANVAS, coords ±0.003 |
| Snapped left | 720×852 | 702×806 | 702×805.5 | 597×685 | 8/8 CANVAS, coords ±0.002 |
| Browser resized to 1280×760 (maximized) | 1280×712 | 1262×666 | 1262×665.7 | 1073×566 | 8/8 CANVAS, coords ±0.003 |

Every probe reported:

- `target: "CANVAS"` — no resize separator or shell element intercepts input;
- outgoing `input` normalized x/y equal to the requested 0.002/0.5/0.998 point;
- agent `cursor` message `visible: true` at the same normalized point
  (within 0.0026), `shape: "arrow"`;
- canvas computed `cursor: "none"` and exactly **one**
  `[data-testid="remote-cursor"]` overlay.

Frame aspect matched the content aspect in every mode (max deviation < 0.001),
so the canvas filled the content box with no letterbox. Browser fullscreen was
entered successfully; the bottom-right edge remained reachable. See the
screenshots below.

End-session on the real host:

- Popup opened with `window.opener`; clicking End session closed it in **42 ms**.
- Top-level session: the DELETE was deliberately held unresolved; the page was
  already at `/` after 1.5 s (measured including Playwright's click action),
  before the request was released. The DELETE was then aborted and the session
  was cleaned up through the API.

## Evidence files

- `docs/evidence/p001-real-restored-20261205.png` — saved normal window, white
  arrow, no letterbox.
- `docs/evidence/p001-real-maximized-20261205.png` — maximized, white arrow, no
  letterbox.
- `docs/evidence/p001-real-restored-bottom-right-20261205.png` and
  `docs/evidence/p001-real-maximized-bottom-right-20261205.png` — pointer at the
  remote bottom-right edge.
- `docs/evidence/p001-real-snapped-left-20261205.png` — snapped-left layout.
- `docs/evidence/p001-real-resized-20261205.png` — resized browser viewport.
- Raw probe log (gitignored): `.data/beta-acceptance/p001-real-host.log`.
- E2E logs (gitignored): `.data/beta-acceptance/p001-desktop-shell-full-3.log`,
  `.data/beta-acceptance/p001-unit.log`.

Screenshots cannot capture the operating-system pointer; the absence of the
local pointer is proven by the computed `cursor: none` and the single remote
overlay assertion, and the remote arrow is visible in the screenshots. The host
cursor was made visible for the screenshots by a 1 px real mouse-event nudge
(the agent's `SetCursorPos` alone leaves `CURSOR_SHOWING` false in this automation
session).

## Honest limitations / remaining risks

- Cursor metadata is coarse and sampled at up to 10 Hz; custom application
  cursors collapse to the arrow. When Windows hides its cursor (typing,
  full-screen video, app request), no overlay is drawn — never a second local
  arrow.
- The 8 px shell frame is presentation chrome, not native RemoteApp. The size
  required to fit a frame can be clamped on very small browser viewports; the
  canvas then letterboxes by necessity.
- If the host application enforces a minimum/maximum window size that cannot
  fit the browser stage, the canvas scales down with `object-fit: contain`;
  pointer mapping remains correct but the frame cannot fill the content.
- The real-host acceptance uses the installed beta from 2026-12-05 plus the
  local web build; the final installer must be rebuilt and re-accepted after
  this change.
- Playwright's click action adds latency to the top-level end-session
  measurement; the popup 42 ms and the E2E hung-DELETE test are the precise
  prompt-exit evidence.
