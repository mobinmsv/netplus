# Performance limitations

## Host (acceptance machine)

- Intel i5-3360M, 2 cores / 4 threads, 2.8 GHz; Radeon HD 7570M; 8 GB RAM;
  1600x900. This is a low-end 2012 laptop, not representative of a modern
  server or workstation.
- No usable hardware video encoder: `h264_amf` cannot load the AMF runtime,
  `h264_qsv` has no Intel MFX device, `h264_mf` is ~4.8 fps.
- During the 2026-12-10 measurements the host was 80-100% CPU busy and
  memory-overcommitted: 17.6 GB commit on 8 GB RAM, 0.36-1.4 GB free,
  Pages/sec 195-255, vmmemWSL 3.3 GB private. Results are contaminated;
  three clean runs require a quiet host.
- 1600x900 full-frame raw RGB is 4.3 MB per frame. At 30 fps that is
  130 MB/s through the helper pipe plus a 5.76 MB uncached staging read per
  frame. This is a hard ceiling of the full-frame design on this class of
  hardware, independent of JPEG settings.

## Network

- All measurements are single-LAN with the browser on 192.168.1.74. No WAN,
  jitter, loss, TURN or NAT traversal evidence exists for the product path.
- WebRTC POC numbers used loopback/local peers; they do not predict WAN.

## External / infrastructure

- Native WebRTC: no hardware encoder, inbound UDP/firewall, TURN deployment
  unverified, unsigned 64-bit `wrtc.node` packaging, DTLS identity binding not
  designed. See `../WEBRTC_NATIVE_BLOCKED.md`.
- Real RDP acceptance: no credential provider or real target session.
- Clean-VM install/upgrade and signed release artifacts remain project-level
  blockers, not performance items.

## What would change the ceiling

1. A quiet host (kill WSL VM / close browsers) for valid three-run matrices.
2. A host with NVENC, Quick Sync or AMF for hardware H.264 and lower CPU.
3. A correct partial-update path (B-2) to avoid full-frame transfer for small
   changes; this is the only software-only route to a large win on the current
   hardware.
4. Lossy-WAN testing infrastructure to evaluate WebRTC where it could matter.
