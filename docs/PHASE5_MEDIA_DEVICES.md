# Phase 5 — media and devices: delivered slice

**Date:** 2026-12-07. **Status:** partial, lab-verified; no RDP/TSplus parity
claim.

## Delivered

| Slice | What is real | Evidence |
|---|---|---|
| **WebRTC (LAN/same-host)** | Owner-only session WS signaling; API bridge decodes real agent screen JPEGs to I420 and sends a VP8 track via `@roamhq/wrtc`; Chromium `<video>` overlay; WS canvas fallback; `WEBRTC_ENABLED=1`, default off | `docs/WEBRTC_TRANSPORT.md`; combined smoke: Chromium 5 VP8 frames/15,794 bytes/412px; Node peer 11 frames/14,562 bytes; `webrtc-browser.png` |
| **Host webcam preview** | In-box DirectShow/AVICap32 helper, 640×480 JPEG frames, owner-only, 3 distinct frames | `docs/HOST_MEDIA.md`; `webcam-frame.jpg` |
| **Host audio output** | WASAPI loopback (MIT NAudio 2.2.1), float32 PCM over WS, browser AudioWorklet player | `docs/HOST_MEDIA.md`; combined smoke 5 non-silent chunks/122,880 bytes; earlier 86 chunks/2.15 MB |
| **Microphone monitor** | Browser `getUserMedia` → PCM16 chunks → agent render helper → host speakers; not an application mic | `docs/HOST_MEDIA.md` (code/typecheck; browser E2E pending) |
| **Print to PDF** | Session view → real Microsoft Print to PDF through the Windows spooler → existing one-time transfer → inline PDF | `docs/PRINT_TO_PDF.md`; `print.pdf` 6,238 bytes, producer `Microsoft: Print To PDF` |
| **Secure shared folders** | Persistent org-scoped blob store, ACL/grants/admin override, transactional quota, chunked upload/resume, preview/rename/soft delete/audit | `docs/SHARED_FOLDERS.md`; 10 integration + 8 policy tests; browser dialog built/typechecked |

## Verification

- Combined real smoke (`NETPLUS_REAL_MEDIA=1 NETPLUS_REAL_PRINT=1
  NETPLUS_REAL_WEBRTC_BROWSER=1 WEBRTC_ENABLED=1
  NETPLUS_AGENT_ISOLATION=off`): **PASS** — real Windows app + real agent +
  disposable API + Chromium; webcam/audio/print/WebRTC/screen/input/cleanup.
- `pnpm typecheck`: green (api, host-agent, web).
- `pnpm --filter @netplus/web build`: green (21.65 s; existing chunk-size warning).
- Full `pnpm test`: **669 passed, 2 skipped, 0 failed** (84 files, 264 s).
- Targeted tests: access 16, shared-folder policy 8, shared-folder integration 10,
  existing file-transfer integration 11 = **45 passed**.
- Real smoke is opt-in and not CI; it is evidence, not a production service.

## Blockers (honest)

- **TURN/WAN:** no coturn/TURN/TLS/public endpoint; WebRTC is LAN/same-host only.
  No NAT/impairment/multi-session/cross-browser matrix.
- **Virtual devices:** webcam/mic are preview/monitor only. Applications cannot
  see them without signed AVStream/WaveRT/PortCls drivers (E2).
- **Printing:** no arbitrary app print dialog, universal/virtual printer, queue,
  cancel, copies/page range, RDP/Guacamole printing or Ghostscript. `REF-005`
  stays BLOCKED; `PRINT-001` is the scoped local PDF slice.
- **Shared folders:** server-side storage only; no drive letter, WebDAV/SMB,
  Explorer/Open-Save redirection, grant-editing UI, trash restore or AV/DLP.
- **Browser E2E:** Chromium WebRTC probe is real; the full SessionPage
  webcam/audio/print UI and microphone capture are typechecked/built but not
  browser-E2E. Webcam uses the slower AVICap32 path (~3–5 fps).
- **Media policy:** `webcam/audio/microphone/printing` default false and
  assignment overrides only tighten; a fixed schema bug now prevents an empty
  override from silently denying allowed media (regression tested).

## Reproduction

```powershell
node scripts/build-webcam-helper.mjs
node scripts/build-audio-helper.mjs
node scripts/build-print-helper.mjs
WEBRTC_ENABLED=1 NETPLUS_AGENT_ISOLATION=off NETPLUS_REAL_MEDIA=1 `
  NETPLUS_REAL_PRINT=1 NETPLUS_REAL_WEBRTC_BROWSER=1 `
  pnpm test:windows:disposable
```

Evidence: `docs/evidence/phase5-media-2026-12-07/`.
