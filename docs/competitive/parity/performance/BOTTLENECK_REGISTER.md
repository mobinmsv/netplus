# Bottleneck register

Ranked by measured wall-clock contribution on the acceptance host
(2026-12-10, loaded). Update after every cycle; do not reorder without
evidence.

| # | Bottleneck | Stage | Evidence | Status |
|---|---|---|---|---|
| B-1 | 4.3 MB RGB per frame + 5.76 MB uncached staging read over the helper pipe | capture -> agent | helper-only: ~60 ms copy+hash, ~110 ms steady interval at 1600x900 (E-013) | IN_PROGRESS |
| B-2 | Full-frame work when only a small region changed (encode, pipe, WS, decode, paint) | whole pipeline | union partial 6 fps, tile 10 fps vs full 2 fps in lighter runs; tile correctness rejected (E-009/E-011/E-012) | IN_PROGRESS |
| B-3 | Host is 2x overcommitted: 17.6 GB commit on 8 GB RAM, 80-100% CPU, vmmemWSL 3.3 GB | all | Pages/sec 195-255, 0.36-1.4 GB free (E-013) | BLOCKED_EXTERNAL |
| B-4 | JPEG encode + scale in Node (`sharp`) | agent | 19.8 ms p50 at 1414x795 q62, 29.3 ms native q62; q45 native 14.7 ms | MEASURED |
| B-5 | Browser JPEG decode + canvas draw | browser | transport+decode 20-28 ms p50 when frames arrive; draw interval follows arrival rate | MEASURED |
| B-6 | API gateway hop (policy, recording write, relay) | control plane | 1-2 recorded JPEG/s at 64 KB; not isolated yet | UNKNOWN |
| B-7 | Input path browser -> WS -> agent -> SendInput | input | no end-to-end input-to-paint run this cycle | UNKNOWN |
| B-8 | No hardware encoder | encode | AMF runtime missing, QSV no device, MF ~4.8 fps | BLOCKED_EXTERNAL |

## Notes

- B-1 and B-2 are the same design cost: the helper transfers full frames.
  Fixing B-2 correctly (tested partials) removes most of B-1 for small changes.
- B-4 is not currently the top cost: 20-30 ms encode in a ~110 ms helper
  interval. Lower quality presets are available if encode becomes dominant.
- B-3 must be reduced before any clean three-run baseline is meaningful.
