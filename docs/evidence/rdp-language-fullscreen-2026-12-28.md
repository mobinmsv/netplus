# RDP input language indicator + image-only fullscreen — 2026-12-28

## Change

- `apps/web/src/pages/RdpSessionPage.tsx`
  - Added a connected-state language badge (`English` / `فارسی`) that toggles once per
    `Alt+Shift` chord (capture-phase keydown with latch, reset on keyup/blur).
  - On connect, detects the browser layout (`navigator.keyboard.getLayoutMap()` when
    available, otherwise `en`) and sends it as the RDP Client Info `keyboard_layout`
    (`0x409` / `0x429`) so the remote session starts in the same layout the badge shows.
  - Added fullscreen button for desktop and RemoteApp/RAIL; enters fullscreen on the page
    root, hides header, notices, print outputs, RAIL window toolbar and language badge, and
    exits via Esc or when the session disconnects. `ResizeObserver` re-dispatches `resize`
    so the RDP canvas fills the fullscreen viewport.
  - Removed the earlier client-side character-type detection/localStorage guess, which
    reset the badge using the local browser layout instead of the remote session layout.
- `apps/web/src/vendor/ironrdp-master/index.ts`: expose the existing
  `keyboard_layout` builder extension as `keyboardLayout(layoutId)`.
- `apps/web/src/lib/input-language.ts`: layout detection, label, toggle and layout-id helpers.
- `apps/web/src/styles.css`: `:fullscreen` fallback rule hides all direct page children
  except the RDP stage even before React reflects fullscreen state.

## Verification

- `pnpm --filter @netplus/web typecheck` — pass.
- `pnpm exec vitest run tests/unit/input-language.test.ts` — 4 passed.
- `pnpm --filter @netplus/web build` — pass; final assets `index-DL9GnTBm.js`,
  `index-BGiJDiLt.css`, chunk `ironrdp-master-BCcDfDhm.js`.
- Local Playwright against the real remote API/host (`netplustest` on `DESKTOP-N3F8IR1`):
  - RAIL Edge (`a8a066a8-27e8-4350-b18a-93b55693d848`) and desktop
    (`75b9ecd4-8e9f-4218-850f-f59fc8d657f9`) both connected:
    `languageInitial=English`, `Alt+Shift` → `فارسی`; dispatching a local Latin key does
    not override the badge; fullscreen button enters `rdp-page` fullscreen with
    `header=0`, `rdp-rail-toolbar=0`, `rdp-input-language=0`; Esc restores the header.
  - Scripts: `.data/rdp-ui-test.mjs`, `.data/rdp-desktop-test.mjs` (untracked scratch).
- Real remote Windows 10 Edge (InPrivate, `192.168.1.120:18080`, RAIL Edge):
  - After connect, badge `English`; typed `a` appeared as Latin `a` in the remote Edge
    address bar (keyboard layout synced to the badge).
  - After `Alt+Shift`, badge `فارسی`; typed `a` appeared as `ش` in the remote Edge address
    bar.
  - Fullscreen button hid all portal chrome and showed only the remote image; Esc restored
    the header. Paint/resize on the nested-RDP lab host lagged ~20–30 s after entering
    fullscreen (main-thread/canvas work), while the browser chrome switched immediately.

## Deployment

Hot-patched the already-installed remote server (`C:\Program Files\NetPlus\server\web\dist`)
without rebuilding/reinstalling the 362 MB installer; backup of the original `dist` was kept
on the host. Remote files (SHA-256 verified against the local build):

- `index.html` `340673bc3b44d62d7065647d56f6e81bed5ceaaa6e9e4f21db9a1373f4487e96`
- `assets/index-DL9GnTBm.js` `1c5171b0cd09ecb0a78de85360d1d43bcfcb259488f96134d75f7cde0984e4a9`
- `assets/index-BGiJDiLt.css` `a992ba717466201ef2e84810b6ea8a33442bc7b8ae60105d1bb40fa2c7b8ce74`
- `assets/iron-remote-desktop-Cprbkt7m.js`, `assets/ironrdp-master-BCcDfDhm.js`
  (`98c5dee954de470c21f2e59bb6d16418a1c96d2997c31ab23d4523fb1971e594`),
  `assets/ironrdp_web_bg-DiX0upxH.wasm` present and served HTTP 200.

## Limits / open items

- The badge is a client-side two-state indicator driven by the initial requested layout and
  `Alt+Shift`; a remote layout change made without `Alt+Shift` (e.g. via the remote
  taskbar, or >2 installed layouts cycling) is not reflected. The RDP protocol
  `LanguageImeInfo` push is not implemented.
- The hot-patch updates only the installed web build; the installer artifact still ships
  the prior web bundle until the next release build.
- Stale/disconnected `netplustest` sessions from earlier launches still cause the known
  `RpcInitiatedDisconnectByuser` admin-tool disconnect; sessions had to be logged off
  manually between test runs (cleanup automation still pending).
- Full `pnpm test` suite and browser E2E were not rerun for this slice.
