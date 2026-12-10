# Performance mission

**Goal:** the fastest, smoothest, most responsive remote desktop NetPlus can
deliver end to end on real hardware and networks, with correctness, security
and stability intact. No absolute "fastest in the world" claim; only measured
statements about this hardware, resolution, network and scenario.

## The loop

1. Measure the current path (capture -> encode -> transport -> decode -> paint).
2. Rank the bottleneck from evidence, not intuition.
3. Pick the cheapest high-yield experiment; check host resources first.
4. Implement one variable; test correctness; benchmark; record.
5. Keep or roll back on evidence; move to the next bottleneck.

## Pipeline under test

```
desktop/window
  -> WGC (default) or DXGI (opt-in)
  -> helper RGB/BGRA readback over a named pipe
  -> agent (Node): sharp JPEG encode, hash/dedup, bounded WS send
  -> API gateway: policy check, recording, relay to owner/observer
  -> browser: ordered binary-frame queue, createImageBitmap, canvas draw
  -> input: browser -> WS -> agent -> SendInput
```

Every stage is a candidate copy/convert/encode/queue. The task is to find the
one that costs the most wall-clock per frame and remove it.

## Current hardware profile (acceptance host)

| Item | Value |
|---|---|
| OS | Windows 11 22000 |
| CPU | Intel i5-3360M, 2 cores / 4 threads, 2.8 GHz |
| GPU | AMD Radeon HD 7570M, no usable hardware video encoder |
| RAM | 8 GB (commit 17.6 GB / 20.5 GB during measurement, paging) |
| Display | 1600x900 |
| Network | one LAN, browser on 192.168.1.74 |

This profile is a **low-end stress case**, not a product ceiling. The
architecture must also be valid on hardware with NVENC/Quick Sync/AMF.

## Cycle status (2026-12-10)

- Baseline: WGC full-frame, JPEG, WebSocket. Contaminated by host load.
- Found and fixed: WGC helper byte-wise reads from uncached D3D11 staging
  memory; bulk copy first. Helper-only motion went 1.16-1.49 -> 3.49 fps
  (steady interval ~110 ms) on the still-loaded host. See `E-013`.
- Tile partial is **off** for default use: correctness not accepted.
- Next: WGC end-to-end re-measure, then the readback/transport ceiling
  (4.3 MB RGB per frame) via a tested partial path.
