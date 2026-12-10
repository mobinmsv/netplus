# Current parity status

**Mission:** `MISSION_ACTIVE`
**Branch:** `competitive/tsplus-parity-autonomous`
**Base HEAD:** `5156486`
**Latest release baseline:** RC2 `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09`

## NetPlus baseline (verified)

- Full suite: **829 passed + 3 skipped / 106 files, 0 failed** (771.35 s, 2026-12-10).
- RC2: 66 files, 65/65 checksums, SBOM 192, 0 advisories; unsigned.
- Windows isolation opt-in suite: **6/6 passed** (restricted token, Job,
  private desktop launch, ACL, foreground query, AppContainer health).
- guacd 1.6.0 user-local build; live capability probe **1/1 passed**.
- H.264 P50 ~397 ms; JPEG ~104 ms.
- F-001: **OPEN / partially mitigated**; S0 private-desktop PrintWindow capture
  succeeded (18,854 non-black), screen BitBlt was black, OpenInputDesktop still
  opens, input posting and WGC/GPU capture are untested.
- Real RDP target: **BLOCKED**.
- TSplus runtime: **not observed**.

## Parity progress

- Reference: TSplus Remote Access 19.50.0.0 / Advanced Security 7.5.0.0.
- Inventoried features: **128**.
- Evidence levels: mostly Level 1–2 (unit/integration); no Level 3 product
  acceptance for RDP, multi-user, devices or identity.
- Verified parity percentage: **not computed**; the matrix is not yet reconciled
  with runtime evidence.
- No `FEATURE_PARITY_VERIFIED` claim.

## REA static findings

- Installers are PE32 .NET IL-only x86; CLI runtime 2.5; metadata malformed
  (duplicate `#GUID`), so assemblies could not be enumerated.
- Remote Access setup: WinForms, requireAdministrator, long-path/DPI aware,
  embedded 7-Zip, language INIs, `RemoteAccessInstallation`,
  `AdvancedSecurityEmbeddedInstallation/Update`.
- Security setup: WinForms downloader/installer with `BaseSetupUrl`,
  `downloadSetupUrl`, `LicenseFilePath`, update-code UI, embedded 7-Zip.
- 2FA artifact is a 976-byte HTML 404 page, not a PE.
- Runtime process/service/network/protocol behavior remains **UNKNOWN**.

## Blockers

See `blockers.json`; critical: real RDP target, TSplus lab host, RDS/CAL, F-001,
signing, pentest, real IdP, devices.

## Next

1. S0 private-desktop capture/input go/no-go.
2. Real RDP target acceptance with guacd 1.6.0.
3. Continuous-motion H.264 trace and direct-raw path.
4. TSplus runtime lab on a 16 GB/4-core host.

## Admin RDP panel (2026-12-10)

- Added `/admin/rdp` (permission `applications.write`) with target list, create/
  edit/delete, capability badges and a preconfigured test preset for
  `151.233.49.87:5374`.
- The page explicitly states it is configuration, not proof of working RDP;
  `productAvailable=false`, no server-side credential provider, so a launch
  returns `credential_unavailable` until credentials are supplied securely.
- Browser check: page loads, warning visible, preset fills host/port (screenshot
  `research/competitive/evidence/rdp-panel.png`).

## One-click host pairing (2026-12-10)

- Requested because token enrollment kept failing for the operator. The host
  agent now supports `--pair`: it generates its key, archives any previous
  config, starts a 10-minute pairing request and opens the admin approval link.
- `/admin/host-pairings` (`hosts.enroll` + fresh step-up) lists requests and
  approves/denies them. Migration `024_host_pairings.sql`.
- Approval of a hostname that already exists replaces the host in place: same
  host ID (assignments preserved), new public key; the old key is rejected on
  the next handshake.
- The installed Start Menu launcher now starts pairing mode on every manual
  run; `-Autostart` reuses the saved config and never re-pairs.
- Verified: integration test 3/3; real installed launcher against the demo API
  approved in the browser and connected (`agentsOnline=1`), replacing the
  existing `Mobin` host row. Evidence:
  `research/competitive/evidence/host-pairing-2026-12-10.log`,
  `research/competitive/evidence/host-pairings-page.png`.
- Not verified: clean-VM installer upgrade, and pairing through a Caddy HTTPS
  origin (the demo used plain LAN HTTP).

## Desktop speed pass (2026-12-10)

- Full desktop sessions now use Windows Graphics Capture monitor capture
  (`CreateForMonitor`, source `wgc-monitor`) instead of GDI-only capture, with
  the GDI path as an explicit fallback.
- Measured on the acceptance host at 1600×900: GDI capture+encode P50 **65.6
  ms** vs WGC monitor encode P50 **15.5 ms**; a live desktop session reported
  `encodeMs 19` with source `wgc-monitor` (previous GDI run: 69).
- `focusWindow` no longer blocks 70 ms per input; it polls for foreground and
  returns early. The capture loop gets a 250 ms fast-poll burst after discrete
  input. A failed H.264 hardware encoder no longer crashes the agent (stdin
  EPIPE is handled and falls back).
- Measured JPEG input→canvas: **P50 75.3 ms / P95 92.0 ms** (30 samples, 0
  failures) versus the 2026-12-09 baseline of 106.6 / 136.6 ms. A run under
  load was P50 89.1 ms with 4/20 failed toggles; report both. Evidence:
  `research/competitive/evidence/E-006-input-latency-2026-12-10.log`.
- Hardware encoders were tested and are not usable here: `h264_amf` cannot load
  `amfrt64.dll`, `h264_qsv` has no MFX device, `h264_mf` is ~4.8 fps. `libx264`
  is bandwidth-optimal but latency-worse than JPEG; JPEG stays the interactive
  default.
- The existing WebRTC bridge re-encodes JPEG→VP8 in the API with a 15 fps cap,
  so it is not a latency win on this LAN and was not enabled. No native
  agent→browser WebRTC exists.
- Evidence: `research/competitive/evidence/E-004-wgc-monitor-2026-12-10.log`,
  `E-004-wgc-monitor-live-2026-12-10.log`, `E-005-h264-encoders-2026-12-10.log`.

## DXGI and adaptive probe (2026-12-10)

- DXGI Desktop Duplication is supported on the acceptance host and a real
  helper path was built (`--dxgi`, `dxgi-monitor`), but **full-frame DXGI is
  slower than WGC** (live encodeMs 412 vs 19–70 under the same host load).
  WGC stays the default; DXGI is opt-in with `NETPLUS_ENABLE_DXGI=1` until
  dirty-rect readback/partial frames are implemented.
- The client now derives a pixel budget from the actual canvas and DPR:
  a 1440×900 viewport produced a 1414×795 frame instead of 1600×900; a
  929×523 canvas computes to ~928×522. The agent applies the scale without a
  reconnect, and the desktop source/aspect stayed correct.
- The agent backs off to ~10 Hz capture after 1.5 s of quiet; not separately
  benchmarked under host load.
- Native agent→browser WebRTC is **BLOCKED** for full desktop on this host;
  see `docs/competitive/parity/WEBRTC_NATIVE_BLOCKED.md`.
- Evidence: `research/competitive/evidence/E-007-dxgi-adaptive-2026-12-10.log`.
- Next: DXGI dirty/move-rect readback (full wire), then tile partial updates and
  a quiet-host FPS matrix. No FPS objective is claimed as met.

## DXGI dirty-rect extraction (Slice 5a, 2026-12-10)

- The standalone DXGI partial probe gets dirty rectangles with
  `GetFrameDirtyRects` and move rectangles with `GetFrameMoveRects` before
  `ReleaseFrame`, unions them, and compares a union-sized staging readback with
  the full-frame readback on the same acquired frame.
- Three animation runs: full 602–728 ms vs partial 348–393 ms (**1.68–1.85×**);
  two window-move attempts: 588–642 ms vs 250–268 ms (**2.36–2.39×**). Host was
  active; absolute ms are contaminated, the ratio is the signal.
- `GetFrameMoveRects` returned 0 on this driver while a window moved; dirty
  rects described the change. Move handling is implemented but not verified on
  this hardware.
- Slice 5b (partial wire + browser compositing/gap recovery) is **not yet
  implemented**. DXGI remains opt-in; WGC remains the default. No FPS claim.
- Evidence: `research/competitive/evidence/E-008-dxgi-dirty-rects-2026-12-10.log`.

## DXGI partial end-to-end (Slice 5b, 2026-12-10)

- Implemented union dirty-rect crops from the DXGI helper through the agent and
  a persistent browser canvas (owner + observer), with full-frame resync,
  sequence/gap handling, bounded partial queues and H.264/recording/WebRTC
  full-frame gating. The server gateway also refuses to record or feed partial
  crops to the WebRTC bridge.
- Live partial page on the acceptance host: **14 FPS**, 111.1 KB/s,
  `captureSource=dxgi-monitor`, encodeMs 7; a 30 fps motion-fixture harness
  under the same active host rendered 2.73 FPS at ~97% of one core. The host
  was busy; these are **not** clean comparison numbers.
- `GetFrameMoveRects` returned 0 on the driver while a window moved; dirty
  rects covered the change. Move-rect emission is not verified.
- WGC remains the default; DXGI partial is opt-in (`NETPLUS_DXGI_PARTIAL=1`)
  and refuses recording/H.264 sessions. No FPS win is claimed as verified.
- Evidence: `docs/DXGI_DUPLICATION.md`,
  `research/competitive/evidence/E-009-dxgi-partial-2026-12-10.log`.

## DXGI partial + recording (option 2, 2026-12-10)

- Recording no longer disables partial frames. The helper sends a full keyframe
  every 1 s, the gateway records only complete frames, and the browser keeps
  receiving partials.
- Live session with the real recording-enabled desktop app: DXGI partial
  active, 6 FPS / 102.2 KB/s at 1414×795, 50 full recorded JPEGs (~1/s); the
  active full-screen union was 1093×706, so the partial gain was small.
- The recording stream is ~1 fps complete frames (audit rate), not 30 fps.
  H.264/server WebRTC remain full-only. WGC remains default; fast path is
  opt-in (`NETPLUS_DXGI_PARTIAL=1`).
- Evidence: `E-010-dxgi-partial-recording-2026-12-10.log`.

## DXGI tile atlas (option 3, 2026-12-10)

- Partial mode is now a **128×128 tile atlas** (max 64 tiles) instead of one
  union crop. The agent encodes the atlas once; the browser composites each
  tile at its screen position; full resync every 2 s/large dirty area.
- Live real recording app: `captureSource=dxgi-monitor`, 3 tiles, atlas
  256×256, **10 FPS / 60.3 KB/s**, encodeMs 4, recording on with 272 complete
  recorded frames; screenshot correct.
- Host active; not a clean 3-run matrix. WGC remains default/fallback; tile
  path is opt-in (`NETPLUS_DXGI_PARTIAL=1`). H.264/WebRTC full-only.
- Evidence: `E-011-dxgi-tile-atlas-2026-12-10.log`.

## WGC readback fix (2026-12-10)

- The WGC helper now bulk-copies the mapped D3D11 staging surface into a
  cacheable buffer before hashing/converting. Byte-wise reads of uncached
  staging memory capped the default path at ~1.5 fps.
- Helper-only motion: 1.16-1.49 -> 3.49 fps (steady ~110 ms/frame). End-to-end
  motion bench: browser **6.36 fps**, agent 8.2 fps, frame age P50/P95
  **20/40 ms**, encode 21 ms, canvas 1414x795.
- Host was loaded (17-80% CPU, ~0.8 GB free): contaminated, one run.
- Tile partial stays off by default; WGC full remains default/fallback.
- Evidence: `E-013-wgc-staging-readback-2026-12-10.log`.

## Tile ordering bug fixed (2026-12-10)

- The browser cleared newer partials when applying a full frame; the next
  sequence gap made it wait for a full, leaving stale regions.
- Owner and observer now use one ordered bound queue for all binary frames; a
  full resets the canvas in order and later partials apply. 64-frame overflow
  waits for a full.
- Verified with a real tile session (12 tiles, 512×384 atlas): screenshot
  correct, no missing tile regions; FPS remained host-bound (1 FPS in the
  active run; 10 observed earlier). Tile path remains opt-in; WGC default.
- Evidence: `E-012-tile-ordering-fix-2026-12-10.log`.
