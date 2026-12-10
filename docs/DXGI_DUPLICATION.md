# DXGI Desktop Duplication and partial frames

**Status:** **IMPLEMENTED and LAB-TESTED, opt-in only.**
WGC remains the product default. The partial path was exercised end-to-end on
one Windows 11 host on 2026-12-10; the benchmark is **not clean/verified**
because the host was in active use.

## Modes

| Mode | How | Status |
|---|---|---|
| WGC window / monitor | existing `NetPlusWgcCapture.exe`, full frames | default |
| DXGI full | `NETPLUS_ENABLE_DXGI=1` on the agent | opt-in; measured slower than WGC |
| DXGI partial | `NETPLUS_DXGI_PARTIAL=1` on the agent | opt-in; union dirty-rect crop |

Fallback chain for a desktop: DXGI partial (when allowed) → WGC monitor → GDI.
A DXGI helper failure or `DXGI_ERROR_ACCESS_LOST` starts WGC; a display switch
stops the native helper and starts it for the new monitor.

## Native path

```
IDXGIOutputDuplication::AcquireNextFrame
  -> GetFrameDirtyRects / GetFrameMoveRects before ReleaseFrame
  -> union of dirty rects + move source/destination
  -> CopySubresourceRegion into a union-sized staging texture
  -> Map + convert only the union
  -> update the persistent full RGB buffer + crop payload
  -> named pipe: JSON header + RGB crop
  -> agent encodes the crop with sharp (small crops allowed)
  -> session WS binary frame
  -> browser draws the crop at (x, y) on a persistent full-size canvas
```

- Full frames are sent on the first frame, after 2 s, on a large union
  (≥60% of the screen), on resize/access loss and on timeout keepalive.
- Move rectangles union both source and destination; the client does not blit
  moves, so a missed delta cannot leave permanent garbage.
- Partial crop metadata: `partial:true`, `x`, `y`, `fullWidth`, `fullHeight`,
  `width`, `height`, `seq`, `dirty`, `move`.
- The helper uses a bounded metadata buffer, a reusable crop buffer, a reusable
  partial staging texture and a persistent full RGB buffer.
- `CopySubresourceRegion` is declared `void` (it is not an HRESULT); declaring
  `int` produced a false failure and full-frame fallback.

## Agent and browser correctness

- The Node wrapper keeps full frames latest-only and partials in a bounded
  order (8). Overflow discards partials and waits for a full frame.
- The agent scales crop offsets and full dimensions by the adaptive pixel
  budget. After a scale change it ignores partials until a full frame.
- H.264 and server WebRTC require full frames. The agent restarts a partial
  DXGI helper as full WGC if H.264 is selected later; the API gateway also
  refuses to feed partial crops to the WebRTC bridge (defence in depth).
- Recording with partial is supported by sending a **full keyframe every 1 s**
  on the same screen channel. The gateway records only those complete frames
  and forwards the partials to the browser. This is an audit-rate recording
  (~1 fps), not the old 30 fps full-frame recording; that is the explicit
  trade-off. H.264 recording remains full-only.
- The browser keeps the full canvas, checks `seq === last + 1` for partials,
  ignores partials until the next full after any gap, and composites the owner
  and observer pages. A full frame clears the await state.
- Input mapping remains based on the native monitor/window rectangle; partial
  crops never change the coordinate space.

## Measured on 2026-12-10 (host under load)

Partial session (`sessionRecording` temporarily false for the test):

- `captureSource=dxgi-monitor`, agent `fps=10.2`, `encodeMs=7`,
  browser page **14 FPS**, 111.1 KB/s, canvas 1414×795, visually correct.
- The same page on the WGC fallback under similar host load had shown 1–2 FPS;
  this is not a clean same-harness A/B.

Harness run with the 30 fps motion fixture:

- rendered 2.73 FPS (31 draws / 11.35 s), draw P50 248.6 ms, P95 714.7 ms;
- frame age P50 11 ms, P95 34 ms; agent fps 3.2, encode 17 ms, 73.8 KB/s;
- CPU ~97% of one core, 2.1 GB working set across 32 processes; host active.

The host was actively used (OpenCode/Chrome), so the absolute FPS is
contaminated. The partial page result is real but not a verified benchmark.
Evidence: `research/competitive/evidence/E-009-dxgi-partial-2026-12-10.log`.

## Limits / non-claims

- **Tile atlas, not per-tile independent messages.** A large dirty area or
  >64 tiles degrades to a full frame; the atlas is still one encoded image.
- `GetFrameMoveRects` returned 0 on this driver even while a window moved;
  dirty rects covered it. Move-rect emission is unverified on this hardware.
- No clean three-run comparison against WGC/full DXGI yet; no default change.
- No H.264/WebRTC partial frames by design. Recording+partial is a ~1 fps
  full-keyframe audit stream, not full-rate video.
- Not RDP, not OS isolation, no protected-content capture, no multi-monitor
  merged desktop.
- The DXGI helper is unsigned, like the rest of the current delivery.

## Reproduction

```powershell
pnpm --filter @netplus/host-agent build
pnpm --filter @netplus/web build
# agent environment (opt-in, test app with sessionRecording=false)
$env:NETPLUS_DXGI_PARTIAL="1"
# launch a desktop session and open it; verify the page badge says DXGI monitor
```

The 5a probe:
`powershell -File scripts/bench/build-dxgi-partial-probe.ps1` then
`.data/bench/DxgiPartialProbe.exe` while a motion fixture is visible.

The 5b helper check:
`NETPLUS_DXGI_PARTIAL=1 pnpm exec tsx scripts/bench/dxgi-helper.mjs`.

## Tile-level partial (2026-12-10, opt-in experiment only)

**Default status: OFF and REJECTED_UNVERIFIED.** A live session showed stale
regions (only part of the screen updating) before and after the ordering fix.
Until a deterministic atlas/compositing test and the stale-region scenarios
pass, the product stays on WGC full frames. The description below is the
current experiment, not an accepted default path. The full-frame readback
ceiling that motivates it is measured in `E-013` (4.3 MB/frame, ~60 ms
uncached staging read on this host).

The union-crop slice was replaced by a **128×128 tile atlas** for the partial
path:

- Dirty/move rectangles mark only affected tiles (max 64). A >60% area,
  >64 tiles, resize, access loss or the 2 s resync falls back to a full frame.
- Marked tiles are copied with `CopySubresourceRegion` into one atlas; the
  agent encodes the atlas **once**; the browser draws each tile from the atlas
  at its original screen position. A tile manifest travels in the frame header
  (`tiles:[{x,y,w,h,ax,ay}]`, `atlas:true`).
- The persistent full RGB buffer is updated per tile for the full resync and
  recording. Encoding is H.264/WebRTC full-only.

Measured on the acceptance host (active, so not a clean 3-run matrix):

| Path | Live page |
|---|---:|
| WGC full | ~2 FPS |
| union partial | ~6 FPS |
| **tile atlas** | **10 FPS**, 60.3 KB/s, 3 tiles, encodeMs 4 |

The helper-only tile test with a 30 fps motion fixture produced 36 tiles per
768×768 atlas (26 partial + 3 full in 6.3 s) on the loaded 2C/4T host. The
recording app had `sessionRecording=true`; 272 complete frames were recorded
over the session while tile frames were skipped by the gateway. Recording is
still an audit stream, not 30 fps. Evidence:
`research/competitive/evidence/E-011-dxgi-tile-atlas-2026-12-10.log`.

WGC remains the product default and the automatic fallback; the tile path is
opt-in (`NETPLUS_DXGI_PARTIAL=1`) and is not accepted for default use. No
clean 3-run cross-path benchmark or default change yet. The default WGC path
itself improved on 2026-12-10: the helper now bulk-copies the mapped staging
surface before hashing/converting (E-013), taking the end-to-end motion bench
from 1.3-1.4 fps to 6.36 fps on the loaded host.

### Partial ordering fix (2026-12-10)

The owner and observer browsers now use one ordered, bounded queue for all
binary frames. Earlier, applying a full frame cleared partials that had arrived
after it; those deltas were lost, the next partial had a sequence gap, and the
canvas waited for the next full, which looked like only part of the screen
updating. A 64-frame overflow drops the oldest frames and waits for a full;
the full resets the canvas in order and subsequent partials apply normally.
Evidence: `E-012-tile-ordering-fix-2026-12-10.log`.
