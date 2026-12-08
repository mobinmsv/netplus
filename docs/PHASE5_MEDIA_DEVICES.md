# Phase 5 — media and devices: delivered slice

**Date:** 2026-12-07. **Status:** partial, lab-verified; no RDP/TSplus parity
claim.

## Delivered

| Slice | What is real | Evidence |
|---|---|---|
| **WebRTC (LAN/same-host)** | Owner-only session WS signaling; API bridge decodes real agent screen JPEGs to I420 and sends a VP8 track via `@roamhq/wrtc`; Chromium `<video>` overlay; WS canvas fallback; `WEBRTC_ENABLED=1`, default off | `docs/WEBRTC_TRANSPORT.md`; combined smoke: Chromium 5 VP8 frames/15,794 bytes/412px; Node peer 11 frames/14,562 bytes; `webrtc-browser.png` |
| **Host webcam preview** | In-box DirectShow/AVICap32 helper, 640×480 JPEG frames, owner-only, 3 distinct frames | `docs/HOST_MEDIA.md`; `webcam-frame.jpg` |
| **Host audio output** | WASAPI loopback (MIT NAudio 2.2.1), float32 PCM over WS, same-origin browser AudioWorklet with HTTP fallback | `docs/HOST_MEDIA.md`; combined smoke 5 non-silent chunks/122,880 bytes; 2026-12-09 browser audio state active over HTTP/HTTPS |
| **Microphone monitor** | Browser `getUserMedia` → PCM16 chunks → agent render helper → host speakers; not an application mic | `docs/HOST_MEDIA.md`; 2026-12-09 real Chromium HTTPS real mic: 35 chunks/RMS 137; fake tone 27 chunks/RMS 5,792; HTTP correctly refused (secure-context-only) |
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
- **Browser E2E:** Chromium WebRTC probe is real; the SessionPage audio
  device selection/playback and microphone capture are browser-E2E on HTTPS
  (and HTTP playback via ScriptProcessor). Webcam/print dialogs are not fully
  browser-E2E; webcam uses the slower AVICap32 path (~3–5 fps) and no camera is
  attached on 2026-12-09.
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

## 2026-12-09 re-verification and additions

- **S5.1 audio devices:** browser input/output selection, devicechange and
  track-ended recovery, secure-context error handling, same-origin AudioWorklet
  (CSP fix) and a `ScriptProcessorNode` fallback for plain-HTTP ports.
  - `tests/unit/audio-devices.test.ts` — 16 passed.
  - `tests/integration/session-media.test.ts` — 3 passed (policy, denial,
    bounded microphone chunks).
  - Real Chromium HTTPS: real microphone device selected, `mic.state=active`,
    35 chunks (RMS 137 ambient); fake tone 27 chunks (RMS 5,792); real speaker
    endpoint selected and host audio active. HTTP: audio active, microphone
    correctly refused with an HTTPS-only message.
  - Evidence: `docs/evidence/phase5-media-2026-12-09/`.
- **S5.2 print:** re-ran the disposable real-host smoke with
  `NETPLUS_AGENT_ISOLATION=off NETPLUS_REAL_PRINT=1`: real app launch, frame,
  input sentinel, process-tree reap, **PDF 6,738 bytes**. Still not an app print
  dialog or virtual driver.
- **S5.5 TURN:** coturn REST credential generation implemented in
  `apps/api/src/transport/webrtc/ice.ts` + 7 unit tests; deployment architecture
  in `docs/TURN_DEPLOYMENT.md`. Real TURN/TLS/WAN remains **BLOCKED** (no public
  endpoint, Docker daemon off).
- **S5.7 branding/custom domain/roles:** `tests/integration/branding-roles.test.ts`
  — 3 passed. Branding validation + audit, backend settings permissions, custom
  role create/edit/delete, user inheritance of role permissions, system-role
  immutability, `ROLE_IN_USE`. Custom domain = `PUBLIC_ORIGIN` network setting +
  TLS reverse proxy (already tested in `tests/integration/network-settings.test.ts`).
- **S5.3 webcam:** no camera attached to this host; a fresh real-webcam run is
  **BLOCKED**. The existing preview and 2026-12-07 frames remain the only
  evidence. Webcam device selection is not implemented.
- **S5.4 drive redirection:** **BLOCKED**. Shared folders/file transfer are not
  a drive letter, WebDAV/SMB or Open/Save redirection.
- **S5.6 multi-monitor:** existing unit/API/protocol slice still passes
  (6 unit + 5 integration). This host has one display, so real multi-display
  acceptance is **BLOCKED**.
- **Gate:** Phase 5 is **NOT PASSED** while S5.2/S5.3/S5.4/S5.5/S5.6 have
  hardware/driver/network blockers. No full media-redirection or TSplus parity
  claim.
