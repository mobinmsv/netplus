# Decisions

Each entry: date, decision, evidence, consequence.

## D-013 2026-12-10 — WGC full-frame stays the default

- **Decision:** keep WGC full-frame as product default and automatic fallback.
- **Why:** it is the only path with accepted correctness. DXGI full was slower
  than WGC on this host (E-005/E-006); tile partial had observed stale regions
  (E-011/E-012) and the 10 fps observation was not repeatable under load (1 fps
  in the next run). Correctness outranks FPS.
- **Consequence:** tile stays opt-in (`NETPLUS_DXGI_PARTIAL=1`), marked
  REJECTED_UNVERIFIED for default use until a deterministic atlas test and all
  stale-region scenarios pass.

## D-012 2026-12-10 — Bulk-copy mapped staging memory in the WGC helper

- **Decision:** `Marshal.Copy` the mapped D3D11 staging surface once into a
  reused buffer, then hash and convert from cacheable RAM.
- **Why:** byte-wise reads from the mapped surface cost hundreds of ns on this
  driver; the helper alone capped the product at ~1.5 fps. Helper-only motion
  after the change: 3.49 fps including cold start, ~110 ms steady interval.
  Evidence E-013.
- **Consequence:** shipped in the helper; no protocol change.

## D-011 2026-12-10 — One ordered binary-frame queue in owner and observer

- **Decision:** full frames reset the canvas when reached in order; later
  partials are not discarded; a 64-frame overflow waits for a full.
- **Why:** the old split queues dropped partials that arrived after a full,
  causing sequence gaps and stale regions (E-012).
- **Consequence:** correctness fix only; not an FPS claim.

## D-010 2026-12-10 — No native agent-to-browser WebRTC on this host

- **Decision:** do not make native WebRTC the product path now.
- **Why:** no usable hardware encoder (AMF DLL missing, QSV absent, MF ~4.8 fps),
  software VP8 misses 720p latency by ~1 s, inbound UDP/firewall, TURN/WAN and
  unsigned 64-bit addon packaging are unresolved. See
  `../WEBRTC_NATIVE_BLOCKED.md`.
- **Consequence:** JPEG + WebSocket remains the measured path; WebRTC stays a
  lab bridge, default off.

## D-009 2026-12-10 — Do not claim FPS superiority from a loaded host

- **Decision:** every performance statement carries host load; contaminated
  runs are labelled.
- **Why:** the acceptance host was at 80-100% CPU, 0.36-1.4 GB free and paging
  during measurement; identical paths moved between 1 and 10 fps.
- **Consequence:** three-run clean matrices remain a gate for default changes.
