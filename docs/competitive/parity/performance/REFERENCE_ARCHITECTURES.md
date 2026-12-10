# Reference architectures

Comparison of the three systems this mission learns from. Confidence tags:
**CONFIRMED** (public documentation or measured here), **STRONGLY_SUPPORTED**
(consistent indirect evidence), **INFERRED** (architecture reasoning),
**UNKNOWN** (not verified; do not build on it).

## Microsoft RDP (documentation-level)

| Area | What is documented | Confidence | Transferable to NetPlus |
|---|---|---|---|
| Graphics pipeline | EGFX dynamic virtual channel (`Microsoft::Windows::RDS::Graphics`) carries graphics commands; bitmap updates and drawing orders, not one JPEG per screen | CONFIRMED | Yes: region/tile commands instead of full frames |
| Codecs | RemoteFX AVC420/AVC444 (H.264), progressive codec, NSCodec, planar/bitmap cache paths | CONFIRMED | AVC444-style chroma/alpha split is only relevant with a hardware H.264 path |
| Caching | Persistent bitmap cache and cache orders so unchanged content is not retransmitted | CONFIRMED | Yes: an explicit client cache keyed by region, instead of only a 2 s full resync |
| Transport | RDP over TCP; RDP-UDP (multitransport) for lossy/interactive traffic; UDP falls back to TCP | CONFIRMED | Conceptually: a lossy-WAN transport can be added beside WS, but only with measurement |
| Input | Separate input virtual channel with priority over bulk graphics | CONFIRMED | Yes: keep input on its own lane; never queue it behind frame data |
| Encode | Server-side AVC encode, hardware when available; client GPU decode | STRONGLY_SUPPORTED | Yes: hardware encode/decode detection and fallback |
| Dirty regions | RDP tracks and sends only changed regions; move/copy orders avoid re-encoding moved content | STRONGLY_SUPPORTED | Yes: DXGI dirty/move rects are the same idea |
| Congestion | Adaptive bitrate/quality and frame dropping under backpressure | STRONGLY_SUPPORTED | Yes: bounded queues and stale-frame drop, already partly implemented |

RDP is a **reference for the update model** (regions, cache, input priority,
transport split), not something NetPlus can reuse as a library. Windows RDS
licensing and OS isolation remain out of scope; nothing here bypasses them.

## TSplus Remote Access

| Area | Finding | Confidence |
|---|---|---|
| Product model | RDP-based remote access with a web/HTML5 client and gateway in front of Windows sessions | DOCUMENTED (feature inventory, `research/feature-inventory/features.json`) |
| Runtime process tree / modules / network behavior | Not observed; analysis blocked (`research/reports/TSPLUS_RUNTIME_BEHAVIOR.md`) | UNKNOWN |
| Graphics codec and update flow | Not measured; documentation does not specify the internal pipeline | UNKNOWN |
| Transferable lesson | A gateway + browser client over RDP sessions is a viable product shape; exact encoding is not evidenced | INFERRED |

Do not copy implementation claims about TSplus internals from marketing pages
into benchmarks. The only confirmed statements are installer metadata and
documented features.

## NetPlus (measured here)

| Area | Current path | Evidence |
|---|---|---|
| Capture | WGC monitor/window helper, RGB over named pipe; DXGI opt-in | `docs/WGC_CAPTURE.md`, `docs/DXGI_DUPLICATION.md` |
| Encoding | JPEG via sharp in Node; H.264 via ffmpeg when configured | `docs/H264_TRANSPORT.md` |
| Transport | WebSocket binary frames through the API gateway | measured E-004..E-013 |
| Partial updates | 128x128 tile atlas, opt-in, correctness rejected for default | E-011/E-012 |
| Browser | ordered frame queue + createImageBitmap + canvas | `apps/web/src/pages/SessionPage.tsx` |
| Input | browser events -> WS -> agent -> SendInput | not yet end-to-end measured this cycle |

## What to copy next

1. **Region-based updates with a guaranteed full resync** (RDP's core idea):
   fix the tile path with a deterministic manifest test before enabling it.
2. **Input priority lane**: measure and, if input waits behind frames, split it.
3. **Adaptive quality based on measured encode time and client backlog**, not
   only on viewport scale.
4. **Hardware encode detection** with a clean software fallback; on this host
   it is absent, but the architecture must select it automatically on NVENC /
   Quick Sync / AMF machines.
