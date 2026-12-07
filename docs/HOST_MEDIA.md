# Host media preview and audio monitor (Phase 5)

**Status:** lab-verified vertical slice, not full device redirection.

This slice streams **real host media** over the existing authenticated session
WebSocket. It does not create virtual devices: a published application cannot
see the webcam or microphone yet. That requires signed Windows drivers and
remains BLOCKED (E2).

## What is implemented

| Channel | Path | Evidence |
|---|---|---|
| **Host webcam preview** | `NetPlusWebcamCapture.exe` (in-box DirectShow/AVICap32) → length-prefixed JPEG on stdout → agent `WebcamSession` → owner-only binary frame (`channel:"webcam"`) → browser dialog canvas | `docs/evidence/phase5-media-2026-12-07/result.json` (`webcam.frames=3`, `distinct=3`, 640×480); `webcam-frame.jpg` |
| **Host audio output** | `NetPlusAudioClient.exe --mode loopback` (WASAPI loopback, NAudio 2.2.1 MIT) → float32 PCM frames → agent `AudioCaptureSession` → owner-only `audio` binary header → browser `PcmPlayer` AudioWorklet | Same result: `audio.chunks` are non-silent (combined run: 5 chunks, 122,880 bytes, peak RMS 0.018; earlier run: 86 chunks, 2,146,560 bytes, peak RMS 0.115) while a real host WAV played |
| **Browser microphone monitor** | `getUserMedia` → inline AudioWorklet chunker → PCM16 48 kHz mono → `mic.chunk` → agent `AudioRenderSession` → host speakers | Code + typecheck only; **not browser-E2E or audibly verified**. It is a monitor, not an app microphone. |
| **Policy / consent** | `ApplicationPolicySchema.webcam|audio|microphone` default false, assignment overrides may only tighten, gateway and agent both enforce; owner-only binary delivery, observers never receive media; no recording | `tests/unit/access.test.ts`, real smoke, gateway code |

The real smoke (`tests/windows/real-agent-smoke.test.ts`, gated by
`NETPLUS_REAL_AGENT_TEST=1` and `NETPLUS_REAL_MEDIA=1`) launches a real Windows
app, captures its screen, starts/stops webcam and audio, sends input and reaps
the process tree. It runs with isolation off only because that smoke is not an
isolation test; pass `NETPLUS_AGENT_ISOLATION=off`.

## Protocol and security

- `media.start` / `media.stop` (`webcam|audio`) and `mic.start/stop/chunk` are
  accepted only on the session owner socket. The gateway checks the session
  policy, rate-limits starts/chunks, and forwards `session.media` to the agent.
- Webcam frames are `type:"frame"` with `channel:"webcam"`; audio is
  `type:"audio"` with `sampleRate`, `channels`, `encoding:"f32"`, `frames`.
  Both are sent with `sendBinaryToSessionOwners`; observers are skipped and the
  screen recording path is skipped.
- The webcam helper is preview-only and its ready line is on **stderr**; JPEG
  frames are length-prefixed on stdout. The helper exits on device loss.
- Audio is whole-system loopback, not per-application. A Windows 10 2004+
  per-process loopback path exists but is not implemented yet. The browser must
  start audio from a user gesture; `PcmPlayer` uses an AudioWorklet ring.

## Build

```powershell
node scripts/build-webcam-helper.mjs
node scripts/build-audio-helper.mjs   # vendors NAudio 2.2.1 (MIT) next to the EXE
```

Helper binaries are built at pack time; no compiler is needed on a customer
host. NAudio license: `apps/host-agent/native/audio/lib/NAudio-LICENSE.txt`.

## Limits / blockers

- **No virtual camera or microphone driver.** Applications cannot consume the
  remote camera/mic. App-level redirection needs signed AVStream/WaveRT/PortCls
  drivers, install/E2 and (for distribution) signing/attestation.
- Webcam is a **preview** at 640×480, ~3–5 fps on this host through the
  AVICap32 clipboard path. Media Foundation would be faster but is not built.
- Audio is **whole-system mix**, not app-scoped; it may capture unrelated
  system sounds. No Opus/encoder; PCM f32 is ~1.5 Mbps at 48 kHz stereo.
- Browser UI and microphone capture are typechecked, not browser-E2E tested.
- No recording, no observer media, no multi-session media budget, no WAN/TURN.
- Session-0 service capture is not supported; media runs in the interactive
  agent.

## Non-claims

Do not describe this as webcam/microphone redirection, virtual devices,
per-application audio, RDP/TSplus parity, or a hardware-validated browser
microphone. The real evidence covers host camera frames and host audio loopback
reaching an authenticated session client.
