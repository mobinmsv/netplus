# Hardware compatibility

The product must select capture, codec and quality per hardware class. This
table records what is detected/measured and what is still a design target.

| Class | Detection | Encode path | Status on this project |
|---|---|---|---|
| Low-end CPU, no hardware encoder (this host) | i5-3360M, Radeon HD 7570M | JPEG in Node; software only | MEASURED (E-013); main target of current tuning |
| Mid-range CPU, no hardware encoder | runtime CPU count/benchmark | JPEG; lower quality/FPS under backpressure | DESIGN_TARGET; not measured |
| Intel Quick Sync | ffmpeg `h264_qsv` probe | H.264 in helper/agent | Detection exists; no device here |
| AMD AMF | `h264_amf` probe / AMF runtime DLL | H.264 | Fails here: AMF runtime missing |
| NVIDIA NVENC | `h264_nvenc` probe | H.264 | No NVIDIA GPU here; unverified |
| Media Foundation | `h264_mf` probe | H.264 | Works but ~4.8 fps on this CPU |
| GPU decode in browser | WebCodecs / video element | H.264 hardware decode | Not measured on this host |

## Rules already implemented

- WGC is the default capture; DXGI and partial are opt-in.
- H.264 is opt-in and falls back to JPEG when the encoder is missing.
- The capture helper is built with the in-box C# compiler, so a host does not
  need the .NET SDK, NuGet or Visual Studio.
- The helper must run in the interactive user session; a Session-0 service
  cannot capture or drive the desktop.

## Required before claiming broad hardware support

- Real runs on one NVENC, one Quick Sync and one AMF machine.
- A documented capability matrix surfaced in the admin UI.
- Per-class quality/FPS defaults with hysteresis, not a single global preset.
- Verified browser hardware decode (WebCodecs) and fallback behavior.
