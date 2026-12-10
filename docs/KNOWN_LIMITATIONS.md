# Known limitations (explicit, current build)

This is the authoritative non-claim list. If a feature is here, it is not complete even if a schema or control exists.

## Critical / security
1. **No OS-level desktop isolation.** A measured AppContainer token/file/privilege boundary exists for compatible apps (`docs/APPCONTAINER_ISOLATION.md`), but it runs on the interactive desktop, has no per-desktop worker, and AppContainer alone does not block child processes — the Job active-process limit (production default 4) only caps their count, and the intended AppLocker executable control is **lab-tested only**, not deployed. WDAC and production policy distribution are missing. App-only capture is privacy/presentation only. `B-05`.
2. **No production multi-user Windows sessions.** The agent runs in one interactive session. Concurrent independent users require RDS/VM isolation and Microsoft licensing. `B-06`. A Windows Server 2022 **Evaluation** VM (`NP-LAB-BASE`) now runs `RDS-RD-Server` and demonstrated two concurrent independent RDP sessions (`labuser1`, `labuser2`, both `Active`) in RDS **grace** on one host (2026-12-07, `clean-os` checkpoint). That is lab evidence with **no RDS CALs and no deployment/broker**; it is not production-ready and must not be reported as VERIFIED multi-user parity.
3. **No fully accepted filesystem/Open-Save isolation.** AppContainer launches get a protected per-session directory DACL; outside reads/writes and a junction to an ACL-protected parent secret were denied (2026-12-07). The ACL-only fallback shares the user SID, and Open/Save dialog authorization plus same-user access outside the directory remain unverified. On the RDS VM, two standard local users were measured unable to read/write/delete each other's profiles; that is OS-level lab evidence, not a NetPlus product boundary. Server-mediated file transfer writes only inside an agent-managed session folder (`docs/FILE_TRANSFER.md`).
4. **No built-in TLS/certificate manager.** Production must use a reverse proxy and HTTPS/WSS. Cookies are production-`Secure`, but HTTP dev must remain loopback.
5. **Clipboard is text plus Windows file-list (CF_HDROP), not a full clipboard.** Text uses a PowerShell bridge; browser → remote pastes files that were uploaded through the policy-checked transfer path, and remote → browser reads the policy-filtered file list for download. Image clipboard, HTML/rich formats, arbitrary CF formats and full real-browser Ctrl+V E2E acceptance are pending. Policy is enforced in the control plane and agent, and agent clipboard messages are host-bound.
6. **No maintained dependency CVE programme or independent penetration test is complete.** Current baseline (2026-12-09, after the i18next 26.3.4 override): `pnpm audit --prod` reports **0 advisories across 260 production entries**, the OSV scan reports **0 advisories across 192 components**, and the CycloneDX SBOM lists **192 production components** (lock `6a9c88fa6830bd11…`). The earlier `i18next` moderate advisory (CVE-2026-63402) is resolved; the `243f54e` RC includes the upgrade. These are point-in-time results; a green scheduled GitHub run has not been observed, and the independent read-only audit at `docs/INDEPENDENT_SECURITY_AUDIT.md` is not a penetration test.
7. **Single control-plane instance.** Agent/session socket registries are in memory; no Redis/NATS coordination, no gateway HA.
8. **Session recording is opt-in and limited; live shadowing requires explicit owner consent.** Policy-controlled throttled frame recording, retention, admin list/download and audit exist. Read-only live observation exists (one-time 60 s ticket, 15 min window, max 2 observers, pre-attach owner approve/deny, 60 s consent timeout, owner notice and instant stop, audit). The observer socket receives no ready/status/frame before approval; there is no hidden monitoring, input injection or recording of observed sessions. Multi-instance consent routing remains process-local.

## Transport / remote experience
9. **RDP compatibility is absent end-to-end.** The verified browser transport is authenticated WebSocket JPEG/WebP frames with an optional H.264/WebCodecs path, not RDP. Phase 6 adds a tested server-side Guacamole protocol scaffold (`apps/api/src/transport/rdp-gateway/`), but there is no route, browser client, admin RDP target model, real guacd/RDS session, PDF delivery, audio, microphone, virtual drive or true multi-monitor. The capability endpoint remains false. See `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`.
10. **WebRTC WAN/TURN/virtual-device support is absent.** A LAN/same-host VP8 media bridge exists (default off), but there is no TURN/WAN, adaptive codec, hardware encoder, data-channel input or browser matrix.
11. **Audio output, microphone, webcam and USB/device redirection are absent. Multi-monitor is desktop-capture placement only:** a desktop session can choose and switch among the host's reported displays, but application windows are not moved between displays, there is no virtual desktop spanning monitors, no hot-plug refresh until the agent reconnects, and no per-monitor quality/DPI control.
12. **Drive redirection and malware scanning are absent.** Server-mediated upload/download to a per-session folder and policy-allowed host directories exists (`docs/FILE_TRANSFER.md`), but there is no virtual drive, no antivirus/DLP/content sniffing and no file preview. Treat transferred files as untrusted.
13. **Printing is absent.** No virtual printer/PDF pipeline or application print acceptance.
14. **Touch/mobile is not device-tested.** Pointer events, a text input panel and a simulated 390×844 QR handoff flow exist; pinch/zoom, IME behavior and a real phone camera/mobile browser are not certified. The handoff token is one-time and simulated in Playwright; physical-device acceptance is still missing.
15. **Session reconnect depends on the agent process surviving.** No live migration across servers; new-session failover only.
16. **Single-instance apps** may fail `no_visible_window` due process reuse. Child-process windows may not be captured in app-only mode.
17. **Frame encoding is software JPEG/WebP by default; H.264 is optional.** No hardware capture/encode pipeline is shipped; H.264 requires an operator-installed ffmpeg and a secure context, and CPU use is high on older hardware.
18. **Quality adaptation is a backlog-driven ladder** (browser preset is the ceiling; step-down when client socket backlog drops >20% of frames, step-up after two clean windows), not formal congestion control: no RTT/loss/fairness feedback, codec-agnostic but not codec-aware, and no P95 input-to-photon benchmark.
18a. **H.264/WebCodecs is secure-context-only and not a universal default.** On plain HTTP the browser exposes no `VideoDecoder`, so the agent stays on JPEG. H.264 requires TLS termination and an operator-provided ffmpeg (not bundled; licence is the operator's choice). The current encoder is software x264 (level 4.0), the source is a captured JPEG (extra decode), session recording is JPEG-only, and there is no input-to-photon or RDP/TSplus comparison. See `docs/H264_TRANSPORT.md`.
18b. **H.264 is not a latency win on this host.** A 20-sample input→software-display sample: JPEG P50 106.6 ms/P95 136.6 ms (0 failures) vs H.264 P50 448.9 ms/P95 595.9 ms (1 failure), while H.264 used far less bandwidth. Do not equate the H.264 badge with lower latency; no photon/RDP/TSplus claim.
19. **The RemoteApp desktop shell is one application per session.** The browser-side window manager has no multi-window/z-order support across different published applications and does not enumerate host programs; its taskbar/Start panel are NetPlus chrome, not Windows Explorer. Window buttons and snapping move the browser-side frame, not the Windows OS window manager. Closing ends the authorized session. See `docs/REMOTEAPP_DESKTOP.md`.
20. **Fixed-size application windows are fitted, not forced.** The agent may refuse `SetWindowPos` (fixed dialogs); after a grace period the shell resizes itself to the real captured frame and marks it "Fixed size". Capture can include the application's native titlebar/border; the NetPlus titlebar is not a native RemoteApp seamless frame. Real-host acceptance of drag/resize remains manual.

## RDP gateway scaffold (Phase 6, 2026-12-04)

- **The scaffold is server-side only.** `apps/api/src/transport/rdp-gateway/` implements one-time signed tickets, a bounded Guacamole instruction codec, the guacd RDP `select`/`args`/`connect`/`ready` handshake, policy-to-parameter mapping and a fail-closed WebSocket tunnel bridge. It is unit-tested against a protocol-accurate fake guacd; the opt-in live probe is skipped unless a real guacd sidecar exists. There is no Fastify route, browser client, admin target model or database migration.
- **No RDP pixel, input, print, audio, microphone or drive acceptance exists.** Parameter mapping is not a virtual channel. A real browser session, a valid printed PDF, audible sound, a working microphone and a mounted virtual drive all remain **BLOCKED** on a licensed RDS host and a Linux guacd sidecar.
- **Guacamole 1.6.x has no true RDP multi-monitor.** `GUACAMOLE-288` is open with no fix version (updated 2026-07-20); a `multiMonitor: true` policy is denied by the gateway. Agent-mode monitor selection is a separate feature and is not implemented here; the agent still captures the primary monitor.
- **Printing is gated on Ghostscript and a legal decision.** `RDP_PRINTING_ENABLED` cannot start without `RDP_PRINTING_LICENSE_ACKNOWLEDGED=true`; the acknowledgement is not proof that `gs` is installed. AGPL/commercial review is required before bundling.
- **The gateway ticket store is in-process.** A restart invalidates outstanding tickets (new boot nonce), but multi-instance gateways need a shared transactional JTI store. No HA claim is made.
- **guacd TCP is plaintext.** The design requires loopback/private networking; guacd TLS is not implemented.

## Identity / enterprise
21. **SAML, real AD/Entra acceptance and vendor-specific OIDC claims are absent.** Generic OpenID Connect Authorization Code + PKCE is implemented and verified against a local mock IdP (`docs/OIDC_SSO.md`), including discovery, JWKS, provisioning, linking, replay and signature rejection. LDAP/Active Directory simple bind is implemented with admin configuration, TLS policy, RFC 4515 escaping, explicit group-to-role mapping, JIT provisioning and local MFA/lockout refusal, tested against an injected fake directory client (`docs/LDAP_AD.md`); it is **not** accepted against a real AD/Entra domain, and Kerberos/WIA, nested/primary AD groups, SAML, OIDC group claims, IdP logout and commercial-IdP acceptance are not done. WebAuthn/passkeys are implemented and verified with a Chromium virtual authenticator, but there is no physical-authenticator acceptance, attestation/MDS trust policy, or admin management of other users' passkeys.
22. **No Windows local account creation/linkage.** Portal identity is separate from the Windows execution identity.
23. **No email delivery** for invites/reset; admin shows temporary passwords once.
24. **IP/geo/working-hours and trusted-browser policies are partial slices; EDR/firewall integration is absent.** SEC-002/003/004/005 are implemented/tested at policy/API level; there is no commercial EDR adapter/detection, no firewall enforcement/scheduler and no physical/attestation trust.
25. **Single organization** in practice; multi-tenant UI/onboarding/isolation testing is absent.
26. **Role management UI is limited**; custom role API exists but the full permission matrix editor is not built.
27. **No IdP-initiated login, single logout, back-channel logout or refresh-token policy.** Generic OIDC login exists, but logout remains local and SSO sessions are not propagated to the IdP.

## Product/ops
28. **The Electron client is partial.** A sandboxed shell (`apps/electron-client`) exists and unsigned NSIS/portable EXEs are included as optional artifacts. Source E2E covers setup-vs-portal preload separation, the portal print bridge, explicit admin/portal menu entries, anchored `netplus://` deep links and a sandboxed `window.open` child. Code signing, auto-update apply/rollback, tray acceptance, packaged protocol registration, cold-start protocol argv handling, real printer smoke and full admin/native multi-window/printing parity are incomplete.
29. **No signed installers and no per-desktop session worker.** The 0.1.0-beta.1 setup bundles Node.js and PostgreSQL but is unsigned. The host-agent MSI's WinSW service lifecycle (install, demand-start registration, enrollment, control-plane connection, automatic start, stop/start, uninstall) was accepted on one Windows 11 host on 2026-12-07; the x64 MSI clean lifecycle also passed on the Server 2022 Evaluation VM (install/reboot/upgrade/repair/uninstall), but that is not a clean-VM-image, trusted-signing or production acceptance. The Session 0 service still cannot capture or drive an interactive desktop, no per-user session worker exists, and clean-VM-image and trusted-signing acceptance remain missing (the Evaluation-VM install/reboot/upgrade/repair/uninstall cycle passed). HOST-009 stays BLOCKED. PostgreSQL and the API services run as LocalSystem in this beta.
30. **No signed updates/rollback.** Configuration export exists; DB backup/restore scripts, encrypted dumps and a restore row-count drill exist, but signed artifacts, scheduling and a full disaster-recovery drill are pending.
31. **No farm synchronization, gateway redundancy, certificate rotation or live migration.**
32. **No PDF reports, SMTP/webhook alerts, OpenTelemetry export or long-term retention scheduling.**
33. **Reference runtime parity is unverified.** No TSplus runtime/trial execution; the current 52.7% figure (68/129) is verified/tested tracked-scope evidence coverage, not TSplus parity. The Windows Server 2022 Evaluation VM was booted and the OS/RDS lab exists, but TSplus runtime comparison remains BLOCKED.
34. **No RDP/TSplus performance baseline.** No performance superiority claim is made.
35. **UI English copy is partial; accessibility/mobile verification is incomplete.** Playwright portal, Electron source and accessibility/mobile E2Es exist. The axe suite passed 5 tests + 1 gated skip with 0 serious/critical violations, and the supplemental 15-route admin sweep passes with `E2E_A11Y_FULL=1`; one mobile color-contrast "incomplete" on `.font-display` was manually checked. No screen-reader or physical-device audit is recorded.
36. **Maintenance mode** blocks non-super-admin launches, but other operational workflows are not paused.
37. **Host key rotation/re-enrollment** requires manual `--force-enroll`; no automatic rotation.
38. **Rate limiting is per-instance/in-memory** for the login route's plugin and DB-backed lockout; no distributed limiter.
39. **SQL migrations are checksum-protected**, but there is no automated schema drift/upgrade test yet.
40. **Hidden-console development agent launch can fail capture.** Starting the dev agent via `Start-Process -WindowStyle Hidden` produced `no_visible_window` for Character Map; the same run passed with a visible console. This is a development-launch limitation, not proof that service/session-worker packaging works.
41. **A second agent on the same machine cannot enroll while an old host row exists.** `hosts` is unique on `(org_id, hostname)` and the agent has no hostname override, so reinstalling on a machine whose host row survived returns 409 `HOSTNAME_EXISTS` until an administrator deletes the host. Re-enrolling the same host row uses `--force-enroll`.
42. **The shipped host-agent MSI predates its source.** The checked-in delivery MSI is still the 2026-12-03 32-bit build (`Intel;1033`, `379d0096…`) and lacks current payload/`NETPLUS_ENROLL_TOKEN`. The source build now passes WiX `-arch x64`, takes a numeric version variable, and restricts the config directory to SYSTEM/Administrators after elevation. The generated `service\NetPlusHostAgent.xml` is intentionally **not** removed by the MSI because that broke MajorUpgrade; it survives upgrades and is documented uninstall residue together with `ProgramData`. Current-payload x64 0.1.0/0.1.1 MSIs were built in `.data/installer-build`, statically verified, and the clean lifecycle (install 0.1.0, reboot, upgrade 0.1.1, repair, uninstall) passed on the Server 2022 Evaluation VM on 2026-12-07; this is not a clean-VM-image or trusted-signing acceptance, so replace the delivery artifact only after those gates.

## Capture / cursor (Phase 5 + WGC)

- **Window sessions use a real Windows Graphics Capture helper, and the Windows installer now bundles it.** `apps/host-agent/native/wgc/NetPlusWgcCapture.cs` is compiled with the in-box .NET Framework C# compiler (no SDK/NuGet) into a GUI-subsystem EXE. It captures only the HWND the agent itself launched, validates the owning PID, streams raw RGB over a random per-session named pipe, and Node encodes with sharp. If the helper is absent, WGC is unsupported, or the helper fails, the agent logs the exact reason and falls back; it never labels a fallback as WGC. See `docs/WGC_CAPTURE.md`.
- **Windows 11 packaged applications can fail window discovery.** `notepad.exe` in `System32` is a launcher for the Store Notepad package; the real process runs from `WindowsApps` and the launcher exits. The agent's process-tree/executable-path discovery returns `no_visible_window` for that launcher. Classic Win32 apps, Chrome, VLC, Firefox and Electron apps are unaffected. Do not claim universal application compatibility.
- **A dirty Firefox profile can block startup.** After repeated force-kills, the test profile showed “Open Firefox in Troubleshoot Mode?” and did not open the main window reliably. A fresh `-profile` directory starts normally. This is an application/profile condition, not a capture failure.
- **Delegated launchers need the Job Object kept open.** Firefox and some Electron launchers exit 0 immediately after handing off to a new process that inherits the job. The agent no longer disposes the job on that natural exit; it keeps the job while the delegated window is alive and terminates it with the session. If the real process is created outside the job, session-end cleanup can only kill the launched PID and cannot guarantee removal of the pre-existing app; closing a session that attached to an already-running Electron app does not kill that pre-existing app.
- **The composited-screen path is still a fallback, not Windows Graphics Capture.** For a foreground window it captures that window's monitor and crops exactly to the window rectangle, clamped to the monitor. It is no longer limited to the primary monitor or to frames that are already black; it selects the monitor with the largest window overlap (including negative-origin monitors) and maps DPI-scaled pixels back to agent coordinates. Capturing is refused unless the target window is visible and foreground, so pixels from a window underneath another app are not exposed. It can still contain whatever DWM draws inside that rectangle (child popups/overlays) and cannot guarantee protected/DRM surfaces.
- **The desktop app is the host's shared interactive console, not an isolated session.** It is a real Windows desktop with Explorer, taskbar, Start menu and input (verified end to end), but the remote user sees and controls the host's own windows. A Windows session is only created by Windows logon (console/RDP); `CreateDesktop` stays inside the same session and is not the input desktop, and its windows could not be captured (GDI black, WGC invalid, E-014). Per-user isolated desktops need Windows Server RDS + CALs or one VM per user and are BLOCKED_EXTERNAL on this host. Never label the shared console as isolated or a single-user run as multi-user.
- **Full desktop capture uses WGC monitor capture by default; DXGI is opt-in.** `kind: "desktop"` uses `CreateForMonitor` and reports `captureSource: wgc-monitor`; an opt-in DXGI `CreateForMonitor`/Desktop Duplication path (`NETPLUS_DXGI_PARTIAL=1`) sends dirty-rect union crops and reports `dxgi-monitor`. It falls back to WGC on access loss/failure, and WGC falls back to XCap GDI (`desktop`). The partial path is a 128×128 tile atlas (max 64 tiles, full-frame fallback); it stays off by default because live sessions showed stale regions and its correctness is not accepted; move rects were not emitted by the acceptance driver; it is disabled for H.264 and server WebRTC; recording is supported as a full-keyframe audit stream while the browser receives tiles. The default full-frame path is limited by the 4.3 MB/frame staging readback and helper pipe (~60 ms readback; ~8-9 fps helper ceiling at 1600×900 on the acceptance host), not by JPEG. It is not default and is not an RDP/multi-user/isolation claim. See `docs/DXGI_DUPLICATION.md`.
- **Black frames were not reproduced for the tested browsers/Electron apps on this host.** XCap/PrintWindow returned recognizable Chrome, Firefox, VLC, VS Code, OpenCode and Chrome-video frames in acceptance, including while occluded. WGC is still preferred for window sessions because it is the correct per-window GPU capture path and remains live when the window is not foreground; do not claim a measured black-frame fix for those exact windows here.
- **WGC frame rate is CPU-bound by design.** The helper reads back full frames, converts BGRA to RGB, and Node encodes software JPEG/WebP. Measured on the installed-beta acceptance host: Chrome animated page 13.4 FPS at 904×489, VLC video 8.6–10.2 FPS, Electron OpenCode 12.3–15.2 FPS, Character Map 1–1.6 FPS static, all at quality 70/scale 0.85. Cold helper startup was 3–6.5 s in some runs (Defender); warm starts 0.3–1.2 s. The helper EXE is unsigned.
- **Remote cursor metadata remains coarse and rate-limited.** The agent sends normalized position, visibility and one of eleven coarse shapes at no more than 10 Hz; custom cursors fall back to `arrow`, and only a synthetic overlay is drawn. WGC cursor embedding is disabled to avoid a double cursor. The local browser cursor stays visible.

## Reference uncertainty
TSplus trial/runtime behavior, exact UI, lockout defaults, printing internals, farm failover, SAML/AD flows and performance are **not verified**. Documentation-based inventory only. Do not infer parity from the reference name or from a matching UI label.

## Security working hours (SEC-004, added 2026-12-05)

- Enforced server-side at **launch** (`403 OUTSIDE_WORKING_HOURS`) and on **reconnect**,
  where the session is terminated. There is **no clock sweep**: a session that is already
  running when the window closes stays alive until its next reconnect, idle timeout or
  admin action.
- The portal still lists applications outside their working hours; the launch is refused.
  Hiding a tile is not treated as enforcement.
- One explicit IANA timezone per window; there is no tenant/user/host resolution order.
- Not an OS isolation or licensing control. See `docs/WORKING_HOURS.md`.

## Abuse controls (SEC-B, added 2026-12-05)

- Time-boxed IP denials are enforced server-side and expire automatically, but they are
  an application control, not a host firewall, and there is no admin UI section for them
  yet (API: `/api/v1/admin/security/denials`).
- There is still no connection-flood limiter for the WebSocket/gateway path and no
  honeypot listener. Login lockout and route rate limiting remain the only brute-force
  controls; progressive per-account/per-IP lockout beyond the existing threshold is
  unchanged.

## Compatibility lab (Phase 4, added 2026-12-07)

- The lab VM is Windows Server 2022 Evaluation with `RDS-RD-Server` in grace.
  **No NetPlus agent has been run on Windows Server**: launch/capture/input,
  reconnect, service lifecycle and resource stability are unverified there.
- The guest is currently 1 GiB (~139 MB free) on an 8 GB host. The MSI lifecycle
  matrix runs, but a live browser/agent session does not. Agent-on-Server needs
  2 GB guest and ≥2.5 GB free host RAM; Datacenter/2025 editions are not run.
- **Evaluation integrity:** restoring `clean-os` reverted the guest to before the first
  RDP logon, so the RDS grace key is absent; the next RDP logon would start a
  fresh 120-day grace. Do not restore it again, do not open new RDP
  sessions to re-prove two-session capability, and never reset/extend/rearm the
  evaluation.
- Production RDS (Server licence, RDS CALs, connection broker/deployment) is
  `BLOCKED_EXTERNAL_COST`. Two RDP sessions in grace are not licensed parity.
- TSplus runtime analysis is `BLOCKED_POLICY`: no trial was downloaded, installed
  or activated. The research is public-documentation/static only.
- The input-to-software-display benchmark was run on 2026-12-09 (JPEG P50 106.6 ms/P95 136.6 ms; H.264 P50 448.9 ms/P95 595.9 ms on this host). It is not input-to-photon, WAN or multi-user load, and makes no RDP/TSplus comparison; see `docs/PERFORMANCE_BENCHMARKS_2026-12-09.md`.
- VM-per-app isolation is not implemented and is blocked by RAM/disk/nested
  virtualization; snapshot-reset isolation is prohibited on the eval VM.

## Host media and shared folders (Phase 5, added 2026-12-07)

- **Webcam is a host preview, not a virtual camera.** `NetPlusWebcamCapture.exe`
  uses in-box DirectShow/AVICap32 at ~3–5 fps/640×480; applications cannot see
  the stream. A signed virtual-camera driver is required and not shipped. No
  camera is attached to this host on 2026-12-09, so a fresh real-webcam run is
  BLOCKED. Numeric webcam device selection (driver index 0–9) is implemented in
  the helper/agent/protocol/UI and unit-tested, but it is not hardware-tested and
  there is no camera-name enumeration.
- **Audio output is whole-system WASAPI loopback**, not per-application. It
  uses MIT-licensed NAudio 2.2.1 vendored under
  `apps/host-agent/native/audio/lib`; no Opus encoder, no WAN/bitrate work.
  Browser audio device selection and host audio state are browser-E2E verified
  over HTTP and HTTPS; audible routing/level is not measured.
- **Microphone is a monitor**, not application input: browser `getUserMedia`
  PCM can play on host speakers, but a published app cannot select it without a
  signed virtual audio driver. **Microphone capture requires HTTPS**; plain-HTTP
  LAN origins have no `navigator.mediaDevices` and the UI reports this. A real
  Chromium microphone device reached `mic.state=active` on 2026-12-09 (RMS 137
  ambient); no acoustic measurement or physical unplug test.
- **AudioWorklet needs a secure context and a CSP-safe module.** The worklets are
  now served same-origin from `/audio-worklets.js`; a `blob:` module was blocked
  by `script-src 'self'`. Plain-HTTP playback uses the deprecated
  `ScriptProcessorNode` fallback.
- Media is owner-only and never recorded; observers do not receive webcam/audio.
  There is no multi-session media budget, observer media or recording.
- **Shared folders are server-side storage**, not drive redirection: no drive
  letter, WebDAV/SMB, Explorer/Open-Save integration, grant-editing UI, trash
  restore, built-in AV/DLP or secure erase. Quota and ACLs are tested at the API
  level; the browser dialog is typechecked/built, not browser-E2E.
- WebRTC has a product API bridge (default off): real host screen frames → I420/VP8, owner-only authenticated signaling, Chromium/Node lab evidence. It is LAN/same-host only; TURN/WAN, >2 bridges, audio/webcam over WebRTC, data-channel input, cross-browser and a codec benchmark remain unverified. Short-lived coturn REST credentials and the deployment architecture exist (`docs/TURN_DEPLOYMENT.md`), but no real TURN/TLS/WAN session has been run.
- **Drive redirection is absent.** Shared folders/file transfer are not a drive
  letter, WebDAV/SMB or Explorer Open/Save redirection.
- **Multi-monitor is desktop-capture placement only.** The host here has one
  display; real multi-display hot-plug/DPI/orientation acceptance is BLOCKED.

## Print to PDF (Phase 5, added 2026-12-07)

- The implemented print path renders the **session view screenshot** through
  Microsoft Print to PDF and delivers the PDF via the existing one-time transfer.
  It is **not** an application print dialog, universal/virtual printer, print
  queue/preview/cancel, copies/page range, RDP/Guacamole printing or a signed
  printer driver. The helper is unsigned; Microsoft Print to PDF must exist.
- Evidence: `docs/PRINT_TO_PDF.md`;
  `docs/evidence/phase5-media-2026-12-07/print.pdf` (6,223 bytes, producer
  `Microsoft: Print To PDF`); re-run 2026-12-09 with a real disposable host
  produced a 6,738-byte PDF (`NETPLUS_REAL_PRINT=1`).
