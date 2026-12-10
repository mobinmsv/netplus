# Optimisation history

Chronological. Newest last. Each entry: baseline -> change -> measured result
-> decision -> evidence.

## 2026-12-09 — input latency and H.264
- JPEG input->canvas P50 75.3 ms / P95 92.0 ms (30 samples, 0 failures).
- H.264 stdin EPIPE fixed; AMF runtime missing, QSV no device, MF ~4.8 fps.

## 2026-12-10 — partial capture experiments
- Slice 5a: union readback 1.68-1.85x faster on animation, 2.36-2.39x on move
  attempts; driver emitted 0 move rects.
- Slice 5b union partial: live small-change session 14 fps / 111 KB/s; the
  motion harness under load 2.73 fps. E-009.
- Recording + partial: 50 full JPEGs (~1/s) while tile frames were skipped;
  user reported worse FPS. E-010.

## 2026-12-10 — tile atlas (option 3)
- 128x128 dirty tiles in one atlas, encoded once; browser composites.
- Live recording app: 10 fps / 60.3 KB/s, atlas 256x256, 3 tiles, encodeMs 4;
  272 recorded full frames. E-011.
- Next real session showed stale regions (only part of the screen updating).
- Ordering fix: one ordered queue; later partials no longer dropped. Screenshot
  correct, 12 tiles / 512x384 atlas; 1 fps under load. E-012.
- User reported the tile mode still has many bugs. Default is WGC again.

## 2026-12-10 — WGC helper staging readback (this cycle)
- Probe: helper alone produced 1.16-1.49 fps at 1600x900. `copy+hash`
  394-714 ms on changed frames.
- Root cause: byte-wise reads from mapped D3D11 staging memory (uncached on
  this driver).
- Change: one `Marshal.Copy` into a reused cacheable buffer, then hash and
  convert from RAM.
- Result: 3.49 fps including cold start; steady 102-113 ms per frame; copy+hash
  59-73 ms. E-013.
- Decision: ship the fix; WGC default; tile still rejected for default.
- Host state during measurement: 80-100% CPU, 0.36-1.4 GB free, 17.6 GB commit
  on 8 GB RAM. Contaminated but same-host before/after.

## Next candidate
- Reduce the 4.3 MB/frame full-frame cost with a tested partial path (B-2), or
  move JPEG encoding/scaling into the helper if encode becomes the top cost.
