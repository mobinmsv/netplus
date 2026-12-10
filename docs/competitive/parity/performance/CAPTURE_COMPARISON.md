# Capture comparison

All numbers from the acceptance host (loaded unless noted). "Helper-only" means
the native helper writing frames to a probe over the named pipe, no agent, no
API, no browser.

| Path | Measurement | Result | Evidence |
|---|---|---|---|
| WGC monitor, full frame | helper-only, motion, before bulk-copy fix | 1.16-1.49 fps; copy+hash 394-714 ms | E-013 |
| WGC monitor, full frame | helper-only, motion, after bulk-copy fix | 3.49 fps incl. cold start; ~110 ms steady | E-013 |
| WGC monitor, full frame | end-to-end, live session | agent ~13 fps / browser ~10 fps in a lighter run; 1-2 fps under full host load | E-004, E-011 |
| DXGI Desktop Duplication, full frame | end-to-end | slower than WGC full on this host | E-005/E-006 |
| DXGI union partial | end-to-end | 6 fps / 102 KB/s (active desktop); 2.73 fps in the CPU-bound harness | E-009/E-010 |
| DXGI 128x128 tile atlas | end-to-end | 10 fps / 60 KB/s with 3 tiles; 1 fps in the next loaded run; stale regions observed | E-011/E-012 |

## What the numbers say

1. The full-frame cost is dominated by moving 4.3 MB RGB out of the capture
   helper on this host, not by JPEG quality.
2. Partial updates are the only software-only way to cut that cost for small
   changes; the atlas idea worked mechanically but is not correct enough yet.
3. WGC is the safest default; DXGI full is not a speed win here.

## Open capture work

- Deterministic atlas test: synthetic frame with uniquely coloured tiles,
  verify manifest and browser compositing pixel-by-pixel.
- Exercise sequence gap, dropped partial, reconnect, resize, rotation, monitor
  switch, access loss, overlapping dirty regions.
- Only after those pass: measure WGC-full vs tile on a quiet host, three runs.
- WGC does not expose dirty rects; DXGI does. If partial correctness is not
  reachable, keep full frames and attack encode/transport instead.
