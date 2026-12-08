# Phase 5 media evidence — 2026-12-09

All runs used the real demo API and the real Windows host agent on this host
(Windows 11 22000, Intel i5-3360M). Browser runs used Google Chrome through
Playwright. No mock session or fabricated frame/PDF is included.

## Audio devices (`S5.1`)

| File | Conditions | Result |
|---|---|---|
| `audio-devices-real-mic.json` | HTTPS `:8443`, real Chromium microphone `Microphone (High Definition Audio Device)`, real host Speakers output | devices enumerated; `audio.state=active`; `mic.state=active`; 35 PCM16 chunks, peak RMS 137 (ambient) |
| `audio-devices-fake-input.json` | HTTPS `:8443`, Chromium fake audio device fed a 440 Hz tone, real host output | `audio.state=active`; `mic.state=active`; 27 chunks, peak RMS 5,792 (non-silent transport) |
| `audio-devices-http-secure-context.json` | HTTP `:8080`, no secure context | `audio.state=active` via ScriptProcessor fallback; microphone refused with "HTTPS only" (expected browser rule); no device labels |

These prove the browser device-selection/PCM/WebSocket path and the real host
audio loopback/render state. They are **not** an acoustic measurement, an
audible-routing test, a physical-unplug test, or an application virtual
microphone.

Reproduce (HTTPS is required for microphone capture):

```powershell
node scripts/bench/make-audio-tone.mjs
$env:NETPLUS_BASE_URL="https://192.168.1.74:8443"
$env:NETPLUS_IGNORE_HTTPS="1"
$env:NETPLUS_ADMIN_PASSWORD="<demo>"
node scripts/bench/audio-devices.mjs              # fake tone
$env:NETPLUS_REAL_MIC="1"
node scripts/bench/audio-devices.mjs              # real microphone
```

## Print (`S5.2`)

- `print-rerun-result.json` — disposable real API + real agent + real session,
  `NETPLUS_AGENT_ISOLATION=off NETPLUS_REAL_PRINT=1`, 2026-12-09.
- `print-rerun.pdf` — 6,738 bytes, produced by Microsoft Print to PDF from the
  session-view screenshot through the one-time transfer.

This is still a local screenshot-to-PDF slice, not an application print dialog
or a virtual printer driver.

## Not evidenced here

- Webcam: no camera is attached to this host on 2026-12-09; the historical
  2026-12-07 frames remain in `docs/evidence/phase5-media-2026-12-07/`.
- Drive redirection, physical multi-display and real TURN/WAN: blocked; see
  `docs/PHASE5_MEDIA_DEVICES.md`, `docs/TURN_DEPLOYMENT.md` and
  `docs/KNOWN_LIMITATIONS.md`.
