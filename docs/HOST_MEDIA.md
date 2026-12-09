# Host media preview and audio monitor (Phase 5)

**Status:** lab-verified vertical slice, not full device redirection.

This slice streams **real host media** over the existing authenticated session
WebSocket. It does not create virtual devices: a published application cannot
see the webcam or microphone yet. That requires signed Windows drivers and
remains BLOCKED (E2).

## What is implemented

| Channel | Path | Evidence |
|---|---|---|
| **Host webcam preview** | `NetPlusWebcamCapture.exe` (in-box DirectShow/AVICap32) → length-prefixed JPEG on stdout → agent `WebcamSession` → owner-only binary frame (`channel:"webcam"`) → browser dialog canvas; numeric device index 0–9 is passed end-to-end | `docs/evidence/phase5-media-2026-12-07/result.json` (`webcam.frames=3`, `distinct=3`, 640×480); `webcam-frame.jpg`; 2026-12-09 device selection is typechecked/unit-tested and **not hardware-tested** (no camera) |
| **Host audio output** | `NetPlusAudioClient.exe --mode loopback` (WASAPI loopback, NAudio 2.2.1 MIT) → float32 PCM frames → agent `AudioCaptureSession` → owner-only `audio` binary header → browser `PcmPlayer` (same-origin AudioWorklet; ScriptProcessor fallback on HTTP) | `docs/evidence/phase5-media-2026-12-07/result.json` (5 chunks/122,880 B, peak RMS 0.018; earlier 86 chunks/2,146,560 B, peak RMS 0.115) and `docs/evidence/phase5-media-2026-12-09/audio-devices-*.json` (audio state active over HTTP and HTTPS) |
| **Browser audio devices** | `enumerateDevices()` → input/output selects → `getUserMedia({deviceId})` / `AudioContext.setSinkId` → device-change and track-ended recovery | `docs/evidence/phase5-media-2026-12-09/audio-devices-real-mic.json` (real mic, 35 chunks, RMS 137; speaker selected in UI, routing not asserted), `audio-devices-fake-input.json` (tone, 27 chunks, RMS 5,792), `audio-devices-http-secure-context.json` (HTTP audio active; mic correctly reports HTTPS-only) |
| **Browser microphone monitor** | `getUserMedia` → same-origin AudioWorklet or ScriptProcessor fallback → PCM16 48 kHz mono → `mic.chunk` → agent `AudioRenderSession` → host speakers | Real Chromium microphone device selected → `mic.state active` → non-silent when the input has signal; fake tone 27 chunks, RMS 5,792. **Not an app microphone and not acoustically measured.** |
| **Policy / consent** | `ApplicationPolicySchema.webcam|audio|microphone` default false, assignment overrides may only tighten, gateway and agent both enforce; owner-only binary delivery, observers never receive media; no recording | `tests/unit/access.test.ts`, `tests/integration/session-media.test.ts` (3), real smoke, gateway code |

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
  start audio from a user gesture; `PcmPlayer` uses a same-origin AudioWorklet
  and falls back to `ScriptProcessorNode` on plain-HTTP origins where
  AudioWorklet is unavailable.
- **Device selection is verified over HTTPS only.** On a plain-HTTP LAN origin
  `navigator.mediaDevices` is absent, so only the injected default output option
  and ScriptProcessor playback work; the UI reports that the microphone needs
  HTTPS. On this host the HTTPS demo `:8443` is required for the microphone and
  real device labels.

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
  No camera is currently attached to this host, so a fresh real-webcam run is
  BLOCKED; the 2026-12-07 frames remain historical evidence.
- Audio is **whole-system mix**, not app-scoped; it may capture unrelated
  system sounds. No Opus/encoder; PCM f32 is ~1.5 Mbps at 48 kHz stereo.
- Audio device selection is browser-side; the webcam helper now accepts a numeric
  DirectShow driver index (0–9) through the protocol/UI, but there is no in-product
  camera-name enumeration and the selection is untested on hardware.
- No physical unplug/device-loss E2E; the track-ended/devicechange recovery
  path is implemented and unit-covered only for device normalization/error
  mapping.
- Socket reconnect does not explicitly renegotiate media: the page keeps the
  PCM player/capture, drops chunks while the socket is closed and relies on
  the host session staying alive. Media resumption across a real reconnect is
  not E2E tested.
- No recording, no observer media, no multi-session media budget, no WAN/TURN.
- Session-0 service capture is not supported; media runs in the interactive
  agent.

## Non-claims

Do not describe this as webcam/microphone redirection, virtual devices,
per-application audio, RDP/TSplus parity, or an acoustically validated browser
microphone. The real evidence covers host camera frames (2026-12-07), host audio
loopback, browser audio device selection, and a real microphone device reaching
the host render helper.
