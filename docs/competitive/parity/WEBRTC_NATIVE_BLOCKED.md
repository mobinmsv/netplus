# Native agent→browser WebRTC — verdict and blockers

**Date:** 2026-12-10
**Status:** **BLOCKED for a full-desktop product path on the current host.**
No native agent→browser peer was enabled. The existing server-side JPEG→VP8
bridge remains **default off**; JPEG + WGC stays the measured path.

## What was evaluated

- Existing bridge: agent JPEG → API → `sharp` decode → I420 → VP8 →
  browser (`apps/api/src/transport/webrtc/`). It is a server re-encode, not
  agent→browser, and is capped at 960×540 with two bridges.
- Existing native POC: `@roamhq/wrtc` 0.10 / libwebrtc M106, real Chromium
  `RTCPeerConnection`, real VP8 video and data channel, measured on this host
  (`research/transports/WEBRTC_POC_REPORT.md`).
- The agent already has raw WGC RGB frames and a reusable capture buffer; a
  native path would tap those frames before JPEG.

## Measured POC (same host, not a product path)

| Input | Decoded FPS | Glass latency P50 / P95 | Bitrate |
|---|---:|---:|---:|
| 640×360 @15 | 13.5–14.8 | **43–63 / 58–83 ms** | ~0.7–0.8 Mbps |
| 1280×720 @30 | 17.3 | **989 / 1386 ms** | ~1.8 Mbps |

The POC excludes WGC capture and RGB→I420. A full 1600×900 desktop at 30 fps
is far outside the measured envelope; 640×360 makes UI text unreadable.

## Decisive blockers

1. **No usable hardware encoder on this host.** `h264_amf` cannot load
   `amfrt64.dll`, `h264_qsv` has no Intel MFX device, `h264_mf` is ~4.8 fps.
   Software VP8 on the 2C/4T i5-3360M is the only codec; 720p already misses
   the latency target by ~1 second.
2. **Inbound UDP / firewall.** The agent is outbound-WS only. A native peer
   opens an inbound UDP listener; there is no program-scoped UDP rule, and the
   installed LocalSystem service gets no interactive Windows Firewall prompt.
3. **NAT/TURN/WAN.** TURN deployment has never been verified; cross-NAT media
   needs a TURN path, which reintroduces a relay and erodes the latency claim.
   The only case where WebRTC would clearly help (lossy WAN) is the blocked one.
4. **Packaging.** `wrtc.node` is a 15.5 MB unsigned win32-x64 native addon. The
   shipped delivery MSI is still the old 32-bit payload; the installed agent
   cannot load a 64-bit `.node` until the MSI is rebuilt. The addon would run
   in-process with LocalSystem privileges; clean-VM/AV testing does not exist.
5. **Feature loss / security surface.** Recording, observer shadowing, adaptive
   quality and bandwidth accounting depend on the JPEG stream. Native media
   bypasses the API, so these must keep a parallel JPEG stream or break
   silently. The agent would parse untrusted native media and expose new UDP
   attack surface; DTLS fingerprint binding to the agent Ed25519 identity is
   not designed.
6. **Browser evidence.** Real delivery is Chromium-only; Firefox/Safari/mobile
   are untested, and the existing bridge is default-off because negotiation can
   report connected without decodable frames on some browsers.

## Why this is a documented blocker, not a failed prototype

A 640×360 native VP8 peer is technically possible (the POC proves the engine),
but the mission requires a real full-desktop path with quality, stability,
security and measured FPS. The host cannot encode 1600×900 at 30 fps without a
hardware encoder, and the package/firewall/TURN gates are external. Calling a
640×360 peer "native WebRTC complete" would be a surface prototype and would
violate the mission's own rule.

## The one experiment that can change the verdict

Feed real WGC frames (not the POC test pattern) into the existing POC at
**960×540 @15** and measure encode time, decoded FPS and P50/P95 on this host.
Proceed only if it is comfortably under ~100 ms with CPU headroom, and only
after a x64 signed MSI and a program-scoped UDP rule exist. Until then:

- Keep `WEBRTC_ENABLED` unset.
- Keep the `<video>` overlay and browser signaling code; it is the future
  integration point.
- Use JPEG + WGC; it measured **P50 75.3 ms / P95 92.0 ms** at 30 samples.

## Scale thresholds that would justify revisiting

- A GPU with a working hardware encoder (AMF/QSV/NVENC) on the host.
- TURN/TLS/WAN acceptance.
- x64 signed MSI containing `wrtc.node`, clean-VM/AV acceptance.
- A 960×540@15 real-WGC POC under 100 ms P50, plus Firefox/Safari evidence.
