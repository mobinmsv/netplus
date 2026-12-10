# Codec comparison

Scope: encoders actually available on the acceptance host or already wired in
the product. No synthetic codec benchmark is presented as end-to-end FPS.

| Codec / encoder | Where | Measurement | Status |
|---|---|---|---|
| JPEG (sharp / libvips) | agent, default | native 1600x900 q62: 29.3 ms p50, 139.6 KB; 1414x795 q62: 19.8 ms, 124.5 KB; native q45: 14.7 ms, 112.6 KB (microbenchmark, loaded host) | IN_USE |
| H.264 (Media Foundation) | agent | ~4.8 fps encode on this host | TESTED, too slow |
| H.264 (AMF) | agent | `amfrt64.dll` missing; cannot load | BLOCKED_EXTERNAL |
| H.264 (Quick Sync) | agent | no Intel MFX device (AMD platform) | BLOCKED_EXTERNAL |
| VP8 (server WebRTC bridge) | API | 640x360 43-63 ms P50 glass; 720p P50 989 ms; bridge is default off | TESTED, not product |
| VP9 | not wired natively | no measured path on this host | NOT_STARTED |
| AV1 | not available | no encoder/hardware; latency risk | NOT_STARTED |
| WebP/AVIF/PNG | not wired | not benchmarked end to end | NOT_STARTED |

## Notes

- JPEG is not the bottleneck at the current frame rate: encode is 15-30 ms in
  a ~110 ms helper interval. Lowering quality to 45 is available if encode
  becomes dominant; it roughly halves encode time in the microbenchmark.
- H.264 is attractive only with a hardware encoder. Software H.264 at
  1600x900 on two cores has no measured path that beats JPEG here.
- The browser must decode whatever is sent; JPEG decode measured 20-28 ms
  transport+decode when frames arrive. H.264 would move decode to the browser
  video pipeline but requires a new transport/recording design.
- Text clarity: 4:2:0 chroma subsampling blurs coloured text edges. Do not
  lower chroma further without a visual check on real UI text.
