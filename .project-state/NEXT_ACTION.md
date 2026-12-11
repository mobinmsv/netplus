## Next executable — desktop/session isolation (2026-12-10)

- Shared console desktop is real and verified (Explorer/taskbar/Start/apps/
  input/reconnect) but NOT isolated. Private desktop is REJECTED as isolation
  (same session, not input, capture fails).
- Do not implement a fake session engine. Per-user isolated desktops require
  Windows Server RDS + CALs or one VM per user (BLOCKED_EXTERNAL here).
- Supervisor, secure IPC, worker capture/input and isolation acceptance are
  tested in-session (E-015..E-019). The public pipe ACL is explicit via
  NetPlusPipeGuard.exe; same-user/private-desktop isolation is rejected and
  per-user isolation is BLOCKED on RDS/VM. IPC v3 (per-connection nonce,
  directional HKDF/MAC, transcript, v2 rejected) is integrated and
  Windows-verified (E-031/E-032). Remaining IPC items: GetNamedPipeClientProcessId
  PID/creation/SID binding, worker pre-hello challenge, secret zeroization,
  secure-required, first-pipe-instance and the internal pipe DACL. Also add
  app-scoped API authorization for frame/input, install the supervisor as a
  Session-0 service, and run cross-user acceptance on RDS/VM.
- Acceptance matrix: `docs/competitive/parity/desktop/SESSION_ACCEPTANCE_TESTS.md`;
  evidence E-014.

## Next executable — remote desktop performance (2026-12-10)

- Default path: WGC full-frame, JPEG, WebSocket. The helper readback fix is in
  (bulk copy of mapped staging memory; E-013). Loaded-host motion bench:
  browser 6.36 fps, agent 8.2 fps, frame age P50/P95 20/40 ms.
- Tile partial is OFF for default use (stale regions not accepted). Do not
  re-enable until a deterministic atlas/compositing test passes and the
  sequence-gap/drop/resize/rotation/monitor-switch/access-lost matrix is green.
- Next: quiet-host 3-run matrix (WGC full vs tile only after correctness);
  then explain the ~8-9 fps helper ceiling (4.3 MB/frame readback+pipe) or
  remove it with a tested partial path.
- Host blockers: 17.6 GB commit on 8 GB RAM, vmmemWSL 3.3 GB; close WSL and
  extra browsers before any clean benchmark. Do not kill user work silently.
- Benchmarks/decisions: `docs/competitive/parity/performance/`.

## Next executable — parity program (2026-12-09)

- Master plan: `docs/superpowers/plans/2026-12-09-tsplus-parity-superiority.md`; Wave 0 plan: `docs/superpowers/plans/2026-12-09-parity-wave-0-truth-tools.md`.
- Done: `pnpm verify:matrix`; `pnpm bench:reference`; `docs/REFERENCE_LAB.md`; F-019 session-epoch mitigation; F-020 fresh step-up + UI dialog; i18next 26.3.4 (0 advisories); AppContainer real-host probe 5/5 (`docs/evidence/appcontainer-2026-12-09/`).
- Next: F-001 private desktop/session worker (HOST-009/P-041) and multi-user/RDS acceptance; then rebuild the RC with these changes.
- Blocked: same-host TSplus benchmark needs more RAM/second VM; see `docs/REFERENCE_LAB.md`.

## Next executable — release blockers (2026-12-09)

- Do not tag/GA. RC `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09` (commit `243f54e`, checksums 65/65 OK, 0 advisories) exists as an unsigned internal evaluation artifact.
- F-020 and F-019 are mitigated with tests; close F-001 (private desktop/session worker + multi-user acceptance) next.
- Obtain a CA certificate/HSM and sign all Windows artifacts; run clean-VM install/upgrade/rollback and updater apply/rollback.
- Run licensed RDS load/soak and an independent pentest; test real Entra/AD; upgrade the i18next moderate.
- Re-run docs/traceability and the GA audit only after every release-blocking item is closed.

## Next executable — Gate C (2026-12-09)

- Gate C is NOT PASSED. Do not claim enterprise identity, EDR/firewall enforcement, step-up completeness or GA.
- First close F-020 with a real step_up_at + UI reauth + federated-session test; close F-001 isolation and F-019 atomic revocation or record formal release blocks.
- Run an independent pentest, a licensed RDS load/soak, and a real Entra tenant/AD domain acceptance; upgrade the i18next moderate.
- S6.5 explicit consent is implemented and tested; HA observer registry remains process-local.

## Next executable — Phase 5 gate (2026-12-09)

- Phase 5 gate is NOT PASSED. Do not claim full media/device parity, app-level microphone/webcam, drive redirection, physical multi-monitor or TURN/WAN.
- First close Gate B/Phase 2 and the S5 blockers: signed virtual devices + camera, drive/WebDAV design, public coturn/TLS/WAN, multi-display/DPI lab.
- Then rerun the full media matrix and update the matrix/report. S5.1 audio device selection and S5.7 branding/roles are usable slices with documented limits.

# Next executable action

## Next executable — close Gate B, then HA/RDS (2026-12-09)

- Phase 4 gate is NOT PASSED; do not claim multi-user/HA/parity/performance superiority.
- First close Gate B/Phase 2: native WTS/IPC service/worker, WDAC/AppLocker production, trusted signing, clean-VM MSI/updater matrix.
- Then implement Postgres lease/fencing/routing + failure-injection for two-node HA; licensed RDS/CAL for S4.1; TURN/WebRTC or demote it.
- Extend the input benchmark to shaped/WAN/multi-user if hardware/network is available. H.264 default is a bandwidth choice, not latency.

## Next executable — Gate B prerequisites (2026-12-09)

- Phase 3 Gate B is NOT PASSED. Do not ship the unsigned candidate as GA.
- Required: trusted code-signing cert + timestamp, clean-VM MSI/updater matrix, real InstallerRunner/ServiceController for apply/rollback, and Phase 2 service/worker/isolation acceptance.
- Independent next work: rebuild the RC bundle with the i18next 26.3.4 override and the F-019/F-020/AppContainer changes; rebuild Electron artifacts from current source; run the clean-VM matrix when a disposable VM is available.
- Do not claim stable packaging/updates, WDAC, service isolation or multi-user until these gates pass.

## Next executable — finish Phase 1, then close S2.1 (2026-12-09)

- Phase 2 Gate is NOT PASSED. Do not start Phase 3 or claim service isolation/multi-user/clean install.
- Finish Phase 1 first: S1.1 raw-frame + NVENC/QSV/AMF runtime validation, S1.3 clipboard image/HTML, S1.6 SAML, S1.10 Electron/device parity. S1.4 remains BLOCKED on guacd/RDS.
- For S2.1: implement the native WTS/IPC adapter + `service.ts`/`worker.ts`, then run a clean-VM two-user/logoff/reboot acceptance. Pure protocol foundation is already tested 5/5.
- S2.2 open items: WDAC, AppLocker production, OpenInputDesktop; S2.3/S2.4/S2.6 need Windows token/DPAPI, clean VM and signing.

## Next executable — Phase 1 Stable 1.0 (2026-12-08)

- Phase 0 Gate A PASS at `adf394c`; ledger: `docs/execution/STABLE_RELEASE_LEDGER.json`; report: `docs/execution/PHASE_0_REPORT_FA.md`.
- Start S1.1 (H.264 raw-frame + hardware encoder benchmark) first; parallel E0 tasks S1.2 file transfer, S1.3 clipboard, S1.5 single-host HA, S1.6 SAML/OIDC, S1.7 mobile/QR, S1.9 E0 compatibility, S1.10 Electron parity. S1.4 RDP remains BLOCKED on guacd/RDS + licensing.
- Do not claim Stable/Parity: external gates (CALs, signing cert, signed drivers, real IdP, TSplus runtime, pentest) remain open; E2E is not yet in GitHub CI.

## Stable release master plan (2026-12-08)

- `docs/superpowers/plans/2026-12-08-netplus-stable-release.md`
- Start with Phase 0 (S0.1-S0.5). Start external procurement now (RDS CALs, code-signing cert, signed drivers, real IdP, pentest); no GA/parity claim before gates A-C.

## Performance slice — H.264/WebCodecs (2026-12-08)

- Implemented H.264 over the authenticated session WebSocket. The browser asks
  for `preferredFormat: "h264"` only in a secure context and when recording is
  off; the agent uses an operator-installed ffmpeg (`NETPLUS_FFMPEG_PATH` or
  PATH) to encode Annex B with x264 `ultrafast`/`zerolatency` (baseline, no
  B-frames, IDR every 30 frames, even dimensions).
- WebCodecs decodes in-band SPS/PPS (`avc: { format: "annexb" }`) and draws
  `VideoFrame` to the existing canvas. Static screens re-feed the last JPEG at
  ≤12.5 Hz so ffmpeg flushes and a late decoder still gets fresh frames.
- Fallbacks: no WebCodecs or plain HTTP → JPEG; recording on → JPEG; missing
  ffmpeg/encoder failure/decoder error → JPEG. The status bar shows the real
  codec from agent metrics.
- Evidence: real Chromium over `https://192.168.1.74:8443` showed 84 H.264
  frames (first two keyframes, delta frames ~51 B) and the `H.264` badge; a
  scripted mouse sweep measured 42 frames/206,886 B (~33 KB/s) versus JPEG
  25 frames/1,462,051 B (~210 KB/s) on the same app. Tests: H.264 parser plus a
  real-ffmpeg encoder test (skipped when ffmpeg is absent); full suite pending
  in this pass.
- Limits: ffmpeg is not bundled (licensing is the operator's choice); H.264
  needs TLS (the demo uses a self-signed `:8443` terminator); WebRTC VP8 remains
  opt-in and unproven for frame delivery; session recording is JPEG-only; no
  input-to-photon harness and no RDP/TSplus comparison, so PERF-002 stays
  BLOCKED/IN_PROGRESS.
- Next executable: finish the full `pnpm test` run on this change set, commit,
  and (only with a disposable/elevated lab) exercise the same flow through a
  trusted TLS reverse proxy and a hardware H.264 encoder.

## Phase 6 — advanced security / trusted devices / endpoint posture (2026-12-07, partial)

- Delivered as tested slices, not parity:
  - **SEC-005 trusted browsers:** migration 017, P-256 WebCrypto challenge/response,
    HttpOnly `np_device` identifier, MFA-assured + recent-auth enrollment, 60 s
    single-use challenge, `auth_sessions.device_id/assurance`, reciprocal
    revocation, per-org default-off policy, admin/user UI, audit. Software key;
    no attestation. `tests/unit/trusted-devices.test.ts` 24; integration suite
    on real PostgreSQL; `tests/e2e/device-key.spec.ts` 1 real-Chrome pass.
  - **SEC-006 Defender status:** read-only `Get-MpComputerStatus`/`Get-MpPreference`/
    SecurityCenter2; honest `protected|degraded|at_risk|unknown`; exclusions not
    collected; no mutation route. Real host is `degraded` (CFA/NP off, no ASR).
  - **SEC-007 firewall readback:** effective `ActiveStore`, per-rule filters,
    remote/duplicate/canonical/inactive/GPO/logging/profile drift; on-demand only;
    no runtime mutation. Lab script refuses non-elevated/no-Execute/Any/internet.
- Evidence: `docs/evidence/phase6-security-2026-12-07/`,
  `docs/TRUSTED_DEVICES.md`, `docs/SECURITY_AUTOMATION.md`.
- Next executable:
  1. Run the focused integration suites (`trusted-devices`, `security-posture`)
     serially on `netplus_test`, then the full `pnpm test` and web build.
  2. Add the remaining adversarial session-revocation WS test and an audit
     no-secrets scan; add browser login E2E (register → logout → password-only
     login skips TOTP; clear IndexedDB → TOTP returns).
  3. Lab-only (elevated, disposable VM): firewall Plan → Apply → Apply → rollback,
     verify one canonical rule and unrelated rules untouched. Do not run on this host.
  4. Keep SEC-006/007 IN_PROGRESS and REF-014 BLOCKED; no EDR integration,
     detection/response, ransomware guarantee or firewall enforcement claim.
  5. Optional hardening from the adversarial review: per-route registration rate
     limits, registration-failure audit, duplicate public-key rejection, and a
     periodic drift collector (only then may "drift detected" imply monitoring).
- Do not touch: `clean-os` VM restore, Defender/Firewall settings, paid EDR/CA
  resources, or the untracked vendor `skills/` catalog.

## Phase 5 — media/devices (2026-12-07, partial)

- Delivered: WebRTC LAN VP8 bridge (real Chromium 5 frames/15,794 bytes), host webcam preview (3 distinct 640×480 frames), host audio loopback (non-silent), print-to-PDF (6,238-byte real PDF), secure shared folders (10 integration + 8 policy tests), media/print policy hardening.
- Evidence: `docs/PHASE5_MEDIA_DEVICES.md`, `docs/WEBRTC_TRANSPORT.md`, `docs/HOST_MEDIA.md`, `docs/PRINT_TO_PDF.md`, `docs/SHARED_FOLDERS.md`, `docs/evidence/phase5-media-2026-12-07/`.
- Next executable:
  1. Browser E2E of the full SessionPage webcam/audio/print UI and microphone capture (the current Chromium proof uses the probe page).
  2. TURN/coturn free lab (WSL/pion) + relay candidate/selected-pair evidence; no paid TURN.
  3. Signed virtual camera/microphone driver (E2) and arbitrary app print driver (E2) remain external/blocked.
  4. WebRTC multi-session/codec benchmark (PERF-003) remains blocked by host capacity; full `pnpm test` already passed 669/2 skipped.
- Do not claim WAN/multi-user media, app-level device redirection, drive mapping or RDP/TSplus parity.

## Phase 4 — compatibility / RDS / benchmark (2026-12-07, partial)

- **MSI lifecycle matrix:** PASS on the Server 2022 eval VM (`NP-LAB-BASE`) with
  x64 0.1.0/0.1.1; green JSON `ok=true` at
  `.data/windows-lab/evidence/phase4-msi-matrix-2026-12-07-green.json` (committed
  `docs/evidence/phase4-msi-matrix-2026-12-07-green.json`). The VM is cleanly Off.
  The earlier bullet below is historical.
- **Agent on Server:** NOT RUN. The guest has 1 GiB (~139 MB free) and no Node;
  the API is loopback-only. To proceed: stop the VM, raise it to 2 GB startup
  (min 1.5, max 3), ensure host free RAM ≥2.5 GB, run the agent/API reachable on
  the lab switch (or in-guest), and use VMConnect/console — **not RDP** — to
  avoid starting a new RDS grace.
- **Do not restore `clean-os`.** It predates the first RDP logon; the earlier
  restore left the RDS grace key absent; the next RDP logon would start a fresh grace. Clean in place or use
  a fresh licensed lab. Do not open new RDP sessions just to re-prove two-session
  capability. See `docs/WINDOWS_LAB_STATUS.md` §4.
- **TSplus runtime remains BLOCKED_POLICY:** no trial was downloaded, installed
  or activated. Public-documentation delta:
  `research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md`. Production RDS
  (CALs/broker) and trusted signing remain BLOCKED_EXTERNAL_COST.
- **Benchmark:** the honest input-to-software-display harness is designed but
  not implemented/run (`docs/PHASE4_COMPATIBILITY_BENCHMARK.md`). PERF-002 stays
  BLOCKED for the comparative baseline. No photon/WAN/load measurement exists.
- Next executable: green MSI JSON confirmed `ok=true`; update Phase 3/REF-018/
  HOST-010 evidence (still unsigned and not agent acceptance). Then either
  (a) free RAM and run the agent-on-Server console test, or (b) implement the
  NetPlus-only latency harness and produce raw JSON.

## Phase 3 — service/install/update (2026-12-07, partial)

- **x64 MSI:** build script passes `-arch x64`; WXS takes `ProductVersion` and
  intentionally retains the generated `service\NetPlusHostAgent.xml` across
  upgrades (the earlier RemoveFile rule broke MajorUpgrade); the config ACL is
  restricted after elevation. Current-payload x64 0.1.0/0.1.1 MSIs are in
  `.data/installer-build` and statically verified (`x64;1033`,
  `ProgramFiles64Folder`, extracted hashes match current source). The checked-in
  delivery MSI is still the old 32-bit artifact. The 2026-12-07 MSI lifecycle
  clean lifecycle passed every step on the Server 2022 eval VM; see Phase 4.
- **Clean VM matrix:** do not restore `clean-os` again (grace reset); use the
  running eval VM and clean in place. Install → reboot → upgrade to 0.1.1 →
  repair → uninstall was executed on 2026-12-07; result in
  `.data/windows-lab/evidence/phase4-msi-matrix-2026-12-07.json`.
- **Update apply/rollback:** `apps/host-agent/src/update-apply.ts` re-verifies the
  signed manifest/artifact, enforces the rollback floor, locks and journals
  atomically, quarantines rejected artifacts, and tests stop→install→start,
  installer failure→uninstall+previous MSI, reboot codes and crash recovery with
  fake ports (51 unit tests). No real `msiexec`/service adapter is shipped; that
  remains BLOCKED on the clean-VM matrix and trusted signing.
- **Signing:** self-signed lab pipeline revalidated (`SIGNED_UNTRUSTED_LAB`,
  untrusted chain; optional free DigiCert RFC3161 timestamp). Trusted production
  signing remains BLOCKED on a CA-issued certificate; delivery artifacts stay
  NotSigned.
- **Per-user worker:** design only (`docs/SESSION_WORKER_ARCHITECTURE.md`);
  Session-0 supervisor + per-session worker, HMAC pipe, WTS/CreateProcessAsUser,
  backoff and no Session-0 capture. HOST-009 remains BLOCKED; do not merge a
  half-wired service.

## Phase 2 isolation pass (2026-12-07)

- AppContainer adversarial suite **5/5**: only SeChangeNotify, low integrity,
  parent process/named pipe/SCM/clipboard/junction/network/desktop denied; the
  Job active-process limit (not AppContainer alone) is the child-process
  boundary. Evidence: `docs/APPCONTAINER_ISOLATION.md`,
  `docs/PHASE2_ISOLATION_ACCEPTANCE.md`, commit `da0765d`.
- AppLocker in `NP-LAB-BASE`: path-rule policy Enforced; as `labuser1` the
  allowed binary ran and the denied copy was blocked (event 8004); empty policy
  restored and the denied binary ran after reboot. Local-account separation:
  both users non-admin/medium integrity/no dangerous privileges; cross-profile
  read/write/delete and System32 write denied. VM restored to `clean-os`, Off.
- Next executable: T3.1 per-user session worker (P-041); product AUTH-008
  launch-as-user/credential vault remains BLOCKED (no UI/vault/worker);
  AppContainer-in-RDS-VM needs a packaged agent; LocalSystem service config-ACL
  audit remains. Do not move ENF-004/ENF-006 to VERIFIED.

## Program plan (2026-12-07)

- Full phased plan for all 38 open matrix rows: `docs/PARITY_EXECUTION_PLAN_FA.md`
  (phases 0-7, tasks T0.1-T7.5, 38-row coverage table).
- Next executable tasks: T0.1 (repair the two failing E2E specs) and T0.3
  (regenerate and reconcile the matrix), then T2.2 (deploy AppLocker in the
  now-bootable lab VM).

## ENF-009 / REF-016 multi-user RDS lab (2026-12-07)

- Booted `NP-LAB-BASE` (Windows Server 2022 Eval, Desktop Experience) at 2 GB
  (dynamic 1.5-3 GB) from the already-applied offline image; first logon
  installed `RDS-RD-Server`, rebooted once, and stage 2 wrote
  `C:\NetPlusLab\READY.txt` + `lab-state.json` (ok=true, RDS Installed, WinRM
  up, IP 172.27.40.44).
- Created two throwaway local users (`labuser1`, `labuser2`; creds in the
  git-ignored `.data/windows-lab/lab-users-credentials.txt`) in Remote Desktop
  Users; launched two `mstsc` sessions from the host.
- `qwinsta` captured two concurrent independent sessions:
  `rdp-tcp#0 labuser1 2 Active` and `rdp-tcp#1 labuser2 3 Active`; the RDS
  grace key appeared on the first session. Evidence:
  `.data/windows-lab/evidence/rds-two-sessions-2026-12-07.txt` (git-ignored).
- `clean-os` checkpoint created 2026-12-07 03:35; VM cleanly Off afterwards.
- Honest limits: Windows Server 2022 **Evaluation** + RDS **grace**, no CALs,
  single standalone host with no deployment/broker, two users, no per-user app
  isolation. ENF-009/REF-016 stay **BLOCKED** and are lab `TESTED (eval grace)`,
  never VERIFIED.
- Next: production parity still needs RDS CALs and a real deployment; the lab is
  now available for authorized TSplus runtime comparison and for wiring the
  NetPlus agent into a real multi-user host.

## HOST-009 host-agent MSI service lifecycle acceptance (2026-12-07)

- `scripts/windows/test-host-agent-service.ps1` ran the full lifecycle once in an
  elevated PowerShell against `http://127.0.0.1:8080` and passed every step:
  remove previous product/stale service -> install the MSI (53,249,806 B,
  SHA-256 `379d0096...`) -> demand-start LocalSystem service -> enroll with a
  one-time token (host `1442d02a-...`) -> `connected to control plane` and server
  `connected_at`/`last_seen_at` -> automatic start -> stop -> start -> uninstall.
- Report: `.data/host-agent-service-acceptance/report.json` (git-ignored);
  docs: `installer/windows/BUILD_EVIDENCE.md`, `installer/windows/README.md`.
- `configure-host-agent.ps1` now reads the one-time token from
  `NETPLUS_ENROLL_TOKEN`, so automation never puts it on a command line.
- Open findings: the shipped MSI installs 32-bit (`Program Files (x86)`) and its
  payload predates the current wxs and the env-token change; uninstall leaves
  `service\NetPlusHostAgent.xml`; `hosts(org_id, hostname)` plus no CLI hostname
  override means a machine with an existing host row gets 409 `HOSTNAME_EXISTS`
  on a second enrollment (KNOWN_LIMITATIONS 41/42).
- HOST-009 stays BLOCKED: the per-user session worker does not exist and the
  Session-0 service cannot capture or drive an interactive desktop.
- Next executable options:
  1. Rebuild the host-agent MSI from current source (decide x64 vs x86), then a
     clean-VM install/reboot/uninstall pass.
  2. Start the Windows Server VM work for ENF-009/REF-016 (RAM floor is the
     blocker on this host).

## ENF-005 effective AppLocker readback + HOST-010 real-artifact signing rehearsal (2026-12-07)

- ENF-005: `classifyAppLockerReadback`/`readAppLockerPolicyXml` in
  `apps/host-agent/src/isolation-policy.ts` compare the generated AppLocker
  intent with `Get-AppLockerPolicy -Effective -Xml` from the machine. Only an
  exact `Enforced` match is `validated`; empty is `not-configured`; partial or
  `AuditOnly` is `invalid`; cmdlet failure is `invalid`. The probe needs no
  elevation and is non-fatal (`applocker-effective-policy` degrades health;
  AppContainer remains the only fatal file boundary). Real-host result:
  `not-configured` — no policy is deployed.
- `GET /admin/hosts` now returns `isolation: { reported, health }` through the
  existing `hostIsolationSummary` and no longer echoes raw `capabilities`; the
  hosts card shows isolation status, AppLocker readback and the file boundary.
- HOST-010: the lab signing pipeline was rehearsed on copies of the three real
  delivery artifacts: Server EXE, Host-Agent MSI and Beta EXE all verified
  `SIGNED_UNTRUSTED_LAB` (untrusted root, no RFC3161 timestamp). Delivery files
  remain `NotSigned`. Beta workspace hash `75bf7e50…` (137,661,420 B) resolves
  truth-pass item W0-07.
- Evidence: `tests/unit/isolation-effective-policy.test.ts` (7);
  `pnpm test` 589 passed / 2 skipped across 78 files; typecheck and web build
  green; `.data/code-signing/real-artifacts/report.json` (git-ignored);
  `docs/CODE_SIGNING.md` §5.2 and `installer/windows/BUILD_EVIDENCE.md`.
- Honest limits: readback only — no AppLocker deployment/enforcement, no WDAC
  readback (needs elevation), no CA certificate or timestamp, no clean-VM
  install or service start/stop. ENF-005 and HOST-010 stay BLOCKED.
- Not done, deliberately: REF-018 apply/rollback is P-041 (service-safe apply,
  restart, previous-version restore), a feature slice rather than evidence.
- Next executable actions:
  1. One elevated run to install/start/stop/enroll the WinSW host-agent service
     (HOST-009) and, in a VM, deploy a test AppLocker policy and prove a probe
     denial (ENF-005 enforcement).
  2. Repair the two stale Playwright suites (session canvas + desktop-shell).
  3. `COMP-003`: run a real compatibility pass with the apps actually installed.
  4. Decide REF-018: implement P-041 apply/rollback or keep it BLOCKED.


## AUTH-009 LDAP/AD simple bind, admin config and JIT provisioning (2026-12-06)

- The parked adapter is wired into the product: migration `013_directory.sql`
  (`directory_providers`, `directory_identities`), `auth/directory/ldap.ts`,
  `routes/auth-directory.ts` (public status + login), `routes/admin-directory.ts`
  (read/update/test) and `pages/admin/IdentityProvidersPage.tsx` at
  `/admin/identity`. The login page shows a directory button only when a
  provider is configured and enabled.
- Security properties: RFC 4515 escaping, one-expression filter template, a
  single search result, a separate connection for the user bind, AES-256-GCM
  bind-password storage (never returned), explicit group-to-role mapping
  (full DN or RDN, case-insensitive), no auto-link of an existing local email,
  and a hard refusal when the linked account has local TOTP/lockout/suspension.
- JIT provisioning creates a local account only when no local account with the
  directory email exists; the stored password hash is `!directory-password-not-set`
  so password login stays impossible until an administrator sets one.
- Evidence: `tests/unit/ldap-filter.test.ts` (15), `ldap-config.test.ts` (10),
  `ldap-adapter.test.ts` (18), `tests/integration/directory-auth.test.ts` (5).
  `pnpm -r typecheck` green, `pnpm test` 582 passed / 2 skipped across 77 files,
  web build green.
- Honest limits: no real AD/Entra/OpenLDAP acceptance (fake client only), no
  Kerberos/WIA, no nested/primary AD group expansion, no directory MFA step-up,
  and the server resolves the first organization (single-tenant).
- Next executable actions:
  1. `ENF-005`: effective AppLocker/WDAC readback with fail-closed health, or
     keep it BLOCKED; do not claim enforcement.
  2. Repair the two stale Playwright suites (session canvas + desktop-shell).
  3. `COMP-003`: run a real compatibility pass with the apps actually installed.
  4. If a real AD/Entra lab becomes available, run acceptance and move AUTH-009
     to TESTED-with-real-directory; SAML remains BLOCKED.

## REF-006 chunked resume, cancellation and inert preview (2026-12-06)

- Uploads are now chunked and resumable: `POST /files/uploads` creates or resumes
  (same name + SHA-256), `PUT /files/uploads/:id` appends at the exact confirmed
  offset (`409 FILE_OFFSET_MISMATCH` with the real `receivedBytes`), and
  `POST /files/uploads/:id/complete` hashes the whole spool before dispatch.
  The browser resumes after a failed chunk without restarting the file.
- `POST /files/:transferId/cancel` cancels a pending/in-progress transfer, deletes
  the spool and makes the one-time agent token unclaimable; completed rows return
  `409 TRANSFER_NOT_CANCELLABLE`. The history list shows a cancel button.
- `GET /files/:transferId/content?preview=1` serves the first 512 KB inline only
  for a hard-coded text/image allow-list (`text/plain`, png/jpeg/gif/webp) with
  `nosniff` + sandbox CSP; everything else stays an attachment. HTML/SVG/PDF are
  never rendered. The dialog renders text in a `<pre>` and images from a blob URL.
- Evidence: `tests/integration/file-transfer.test.ts` 11/11 (3 new: resume from a
  confirmed offset + stale-offset rejection + empty-file roundtrip; cancel with
  spool deletion and late-cancel refusal; preview cap/content-type/audit).
  Verified: `pnpm -r typecheck` green, `pnpm test` 534 passed / 2 skipped.
- Honest limits: resume needs the user to re-select the file after a page reload
  (no persisted file handle); no parallel chunks, no admin transfer browser,
  no AV/DLP; the offset check is stat-then-open, so concurrent appends rely on
  the final SHA-256 check to reject interleaving.
- Next executable actions:
  1. `AUTH-009` LDAP/AD — done 2026-12-06 (see the top section).
  2. `ENF-005`: either effective AppLocker/WDAC readback with fail-closed health
     or keep it BLOCKED; do not claim enforcement.
  3. Repair the two stale Playwright suites (session canvas + desktop-shell).
  4. `COMP-003`: run a real compatibility pass with the apps actually installed.


## UI-011 observer axe coverage + real contrast fix (2026-12-06)

- The supplementary sweep (`E2E_A11Y_FULL=1`) now includes
  `/admin/sessions/:id/observe` and passes on all 15 routes with 0 serious/critical violations.
- It found a genuine WCAG contrast violation on the observer notice strip (hardcoded
  `text-amber-800` on a dark tint because Lapis is dark while `prefers-color-scheme` is light).
  The observer strip and two equivalent `SessionPage` notices now use `text-warning` /
  `bg-warning/10` tokens tuned per theme.
- E2E drift found and recorded, not hidden: the accessibility session-canvas keyboard test fails
  because the RemoteApp shell hides the canvas until the first real frame, and
  `tests/e2e/desktop-shell.spec.ts` fails 9/9 because the mocked pages are redirected to /login.
  Both suites predate the RemoteApp desktop/auth changes; they need their own repair pass before
  the AGENTS.md "E2E passing" claim can be restored.
- Next executable actions:
  1. Repair the two Playwright suites (seed a real auth cookie for desktop-shell; mock the WS frame
     for the session-canvas test) or move their invariants to component tests.
  2. `REF-006` file-transfer resume/cancel/preview.
  3. LDAP/AD (`AUTH-009`) from the parked `.data/wip` adapter.
  4. Keep `docs/TRUTH_PASS_2026-12-05.md` and `prompts/` untracked until their provenance audit is done.

## ENF-004 AppContainer launch wired (2026-12-06)

- Landed: restricted application launches now use the measured AppContainer adapter
  (`apps/host-agent/src/agent.ts`); the per-launch profile is deleted on exit/terminate
  (`withProfileCleanup`), the session directory is the working directory, and incompatible
  executables fail as `no_visible_window` instead of silently using ACL-only isolation.
- Evidence: `tests/windows/appcontainer.test.ts` 4/4 opt-in (token, capability, visible
  window, adversarial probe), `tests/unit/agent-appcontainer-cleanup.test.ts` 2/2, and a real
  portal session on DEMO-HOST: health `fileBoundary: appcontainer`, `winver.exe` window and
  an 18 KB frame. Docs: `docs/APPCONTAINER_ISOLATION.md`.
- Honest limits: only compatible executables work inside AppContainer (winver/mmc yes;
  charmap/notepad/mspaint/regedit no), no per-desktop session worker, no RDS/restricted-user
  acceptance. Matrix `ENF-004`/`ENF-006` moved BLOCKED → IN_PROGRESS (20 VERIFIED,
  41 TESTED, 27 IMPLEMENTED, 14 IN_PROGRESS, 23 BLOCKED).
- Next executable actions:
  0. `ENF-005`: AppLocker/WDAC is generation-only. Either implement effective-policy readback
     (`Get-AppLockerPolicy -Effective`, WDAC `SiPolicy` status) with honest fail-closed health,
     or keep it BLOCKED — do not claim enforcement.
  1. `REF-006` file-transfer resume/cancel/preview, then `UI-011` axe coverage for the observer page.
  2. LDAP/AD (`AUTH-009`) from the parked `.data/wip` adapter.
  3. Keep `docs/TRUTH_PASS_2026-12-05.md` and `prompts/` untracked until their provenance audit is done.

## After the document truth pass (2026-12-06)

- Landed: `TR-008` multi-monitor and `PUB-007` EXE icon rows corrected, `BLOCKERS.md` B-11/B-13
  rewritten, recovery-code login test and admin↔user message test added, shared `tests/helpers/ws.ts`.
- Gap audit: `docs/IMPLEMENTATION_GAP_AUDIT_2026-12-06.md` (what has no code, what is partial,
  and two stale matrix rows: SEC-012 and TR-003).
- Next executable actions:
  0. Correct the two stale rows in `scripts/docs/generate_matrix.py` (`SEC-012` → TESTED, `TR-003` → IN_PROGRESS) and regenerate.
  1. Continue with LDAP/AD (`AUTH-009`) from the parked `.data/wip` adapter, then file-transfer resume/quota (`REF-006`).
  2. Add the observer page and admin routes to the axe sweep (`UI-011`).
  3. Decide whether the boundary sweep should terminate running sessions at the working-hours edge.
  4. Keep `docs/TRUTH_PASS_2026-12-05.md` and `prompts/` untracked until their provenance audit is done.

## After SES-007 shadowing (2026-12-06)

- Landed: read-only session shadowing with consent/notification. Migration `012_session_observers.sql`,
  `services/session-observer.ts`, gateway observer-ticket branch, admin `POST/DELETE /api/v1/admin/sessions/:id/shadow`,
  observer page + admin eye action + owner notice banner, `shadow.stop` owner stop. Evidence: unit 21,
  integration 11, real-agent session 77 KB frame with `OBSERVER_READ_ONLY`, audit chain
  `shadow_requested/started/input_denied/ended`; full suite 444 passed/1 skipped.
- Next executable actions:
  1. Decide whether the boundary sweep should terminate running sessions at the working-hours edge, or record that as accepted (reconnect-only today).
  2. Add the observer page to the accessibility sweep (axe on `/admin/sessions/:id/observe`).
  3. Continue Wave 1 with SEC-B abuse controls (flood/ticket-guessing limits, honeypot) or SEC-C trusted devices; do not open a third card while two are unproven.
  4. Keep `docs/TRUTH_PASS_2026-12-05.md` and `prompts/` untracked until their provenance audit is done.

## Lab VM (2026-12-05)

- `NP-LAB-BASE` is Off, healthy, with checkpoint `pre-first-boot-2026-12-05`; dynamic
  memory 2.5 GB startup / 2 GB min / 3 GB max; AutomaticStopAction=ShutDown.
- Host free RAM was 1.2 GB, so it was **not** booted (the guest would have paged the
  host). `scripts/windows/vm-boot-when-safe.ps1` is running in the background: it polls
  free RAM and starts the VM only at >= 3 GB free, then waits for the guest heartbeat
  (log `D:\NetPlusLab\logs\vm-boot.log`, exit file in the runner temp dir).
- After the guest heartbeat, the next steps are: verify `READY.txt`, RDS first-logon
  completion, then snapshot `clean-os` and run clean-VM/RDS acceptance.

## After SEC-004 working hours (2026-12-05)

- Landed: migration 010, shared stricter-wins evaluator, launch + reconnect enforcement,
  admin CRUD and the Security-page panel. Evidence: unit 8, integration 4, typecheck green.
- Next executable actions:
  1. Decide whether a boundary sweep should terminate running sessions when the working
     window closes (currently reconnect-only), or record that as accepted behaviour.
  2. Add the working-hours panel to the accessibility sweep (axe on the Security route).
  3. Reconcile the two installer SHA-256 values recorded in `BLOCKERS.md` (W0-07) before
     any release claim.
  4. Continue Wave 1 with SEC-B abuse controls (flood/ticket-guessing limits, honeypot)
     or SEC-C trusted devices; do not open a third card while two are unproven.

Updated: 2026-12-05 20:00 (session-performance build)

## Session performance build (2026-12-05)

Commit `1d59de2` — stale-frame backpressure, 30 Hz cursor, 60 fps WGC, cheaper
encode, 8 MiB WS payload. See `.project-state/PARALLEL_EXECUTION.md` for the
measurements that motivated each change.

- Release bundle: `release/netplus-0.1.0-pre-1d59de2fb356-20261205T161908Z`
  (50 files, 352,082,281 B, audit NO_KNOWN_VULNERABILITIES)
- Setup: `installer/windows/NetPlus-Beta-Setup-x64.exe` and a copy in the bundle
  - 137,661,420 bytes
  - SHA-256 `75bf7e5006eac4eaa7cf6e977181799789e8cdf57d190a8bd39d2d4374d42511`
  - Authenticode `NotSigned`, ProductVersion `0.1.0.1`
- Verified in staging: new `dist/index.js` (512 KiB agent backlog, WGC fps 60)
  and the rebuilt `NetPlusWgcCapture.exe` (sha256 `65f3ecbe…`).
- Not verified: install/upgrade on the second computer, real FPS/latency numbers,
  and whether WGC (not the composited fallback) is active there.

Next executable actions:
1. Run the setup on the test host, confirm `Windows Graphics Capture` in the
   session HUD and read the FPS/latency values back; if it still feels slow,
   capture the host-agent log line `WGC unavailable (code)`.
2. Only then consider H.264/WebCodecs hardware transport — JPEG at 30 fps is the
   practical ceiling of this path.
3. Wave A cards (LDAP, shadowing, posture, backup) stay parked in
   `.data/wip/wave-a-2026-12-05/` until they can be integrated and accepted.

## Parity programme (2026-12-05)

`docs/PARITY_ROADMAP.md` maps all 43 open FEATURE_MATRIX rows (28 BLOCKED, 12 IN_PROGRESS, 3 DISCOVERED). Board: `.project-state/PARITY_PROGRAM.md`.

Running/parallel work:
- **P-001** session cursor de-duplication, white Windows cursor, pointer mapping, restore/letterbox, end-session exit.
- **P-002** IP allow/deny + geo-policy plumbing (migration 006).
- **P-003** SMTP/webhook alerts + heartbeat thresholds (migration 007).
- **P-006** offline Windows Server Eval image preparation in `NP-LAB-BASE` (lab-conditional, RAM-constrained).
- **P-007** Authenticode pipeline + lab self-signed certificate (production CA cert still blocked).
- **P-032** CI CVE/SBOM programme.
- Follow-ups: DB-IP Lite GeoIP data path, local SMTP sink.

Lab facts: `NP-LAB-BASE` exists (Gen2, 2 vCPU, 3 GB, Off); VHDX is ~4 MB so Windows Server is not installed; Server 2022 Eval ISO is present. Host: Windows 11 Pro, 7.9 GB RAM total, ~0.8 GB free. Do not boot the VM until free RAM is at least ~2.5 GB and Wave 1 tests are finished.

Next executable actions:
1. Merge Wave 1 only with typecheck + targeted tests + real-host evidence; serialise `pnpm test` because it drops `netplus_test`.
2. Start P-040 (AppContainer launch adapter) and P-034 (LDAP/AD mock) after the Wave 1 hot files are merged.
3. Install/snapshot Server Eval, then run RDS/clean-VM/isolation acceptance; production RDS CALs remain external.
4. Rebuild the installer only after all merged changes; keep Authenticode unsigned until a CA certificate exists.

## Phase 6 release status (2026-12-04)

## Phase 6 release status (2026-12-04)

Final Phase 6 installer built and upgrade-tested:

- `installer/windows/NetPlus-Beta-Setup-x64.exe`
- 111,318,798 bytes
- SHA-256 `41c7d019a5920dec5ca01bd1dfc0a4c3177572c75ac38050458405d3bfd379ad`
- Authenticode `NotSigned`
- Release bundle `release/netplus-0.1.0-pre-9c2dfff615bd-20261204T183021Z` (clean worktree, 44 files, 351,228,023 B)
- In-place silent upgrade: `install-result.json` ok, services/health ok, installed API/agent/WGC helper/web hashes match, Firefox and Chrome real sessions pass.
- Evidence: `docs/INSTALLATION_TEST_REPORT.md`, `docs/evidence/phase6-real-app-acceptance-2026-12-04.md`.

Next executable actions (not started):

1. Clean-VM install/reboot/upgrade/uninstall acceptance on a disposable Windows VM; the current evidence is an in-place upgrade on the build host.
2. Authenticode signing and timestamping for the setup, host-agent helper/MSI and Electron binaries; do not bypass SmartScreen.
3. Windows package/UWP launcher resolver so Store apps such as Windows 11 Notepad can be discovered; keep `no_visible_window` honest until then.
4. Browser RDP/printing/audio/microphone/drive and true RDP multi-monitor remain BLOCKED on a licensed RDS host + guacd; Desktop Duplication for desktop sessions is not implemented.
5. 24/7 lab hardware and a controlled network/performance matrix.

## Phase 6 result (RDP/device scaffold)

Server-side Guacamole protocol scaffold is implemented and targeted-tested; end-to-end browser RDP, printing, audio, microphone, drive and multi-monitor remain **BLOCKED**. Do not flip capability flags. See `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`.

Next executable RDP actions:

1. **Lab** — provide a licensed Windows Server RDS host and a Linux guacd 1.6.0 sidecar with pinned hashes; record the RDS grace/CAL state. Current host RAM is below the documented floor.
2. **M2 probe** — run `NETPLUS_GUACD_LIVE=1 npx vitest run tests/transport/rdp-gateway-guacd-live.test.ts`; record the advertised RDP parameter list.
3. **M3 route/model** — additive migration for `rdp_targets`/`execution_mode`, a CSRF/ticket mint endpoint, a ticket-subprotocol WebSocket route with Origin checks, and a vendored Apache Guacamole JS client. No placeholder UI.
4. **Printing decision** — Ghostscript commercial/operator-provided/alternative SDK; only then run a real app print test. `print_jobs` remains unused.
5. **Multi-monitor** — do not claim RDP multi-monitor through Guacamole 1.6.x; `GUACAMOLE-288` is open. Agent-mode monitor selection is a separate feature.

## Phase 4 result

Final clean bundle: `release/netplus-0.1.0-pre-977935288be5-20261202T231602Z` (43 files, 351,027,348 B, 42/42 checksums, UNSIGNED, source commit `9779352`).  
Tests: **174 passed + 1 skipped, 29 files**; Playwright portal/accessibility/Electron/WebAuthn; Windows isolation 6/6 and file-transfer 1/1. Audit 0/211; SBOM 147. Feature matrix 128 rows, 39.1% verified/tested, not parity.

## Next executable actions

1. **Code signing** — obtain an Authenticode certificate, sign/timestamp the server EXE, host-agent MSI and Electron binaries, verify `Status=Valid`; do not bypass SmartScreen.
2. **Clean-VM installer acceptance** — elevated server install, service start/stop, HTTPS login, host-agent enrollment, upgrade/repair/uninstall, PostgreSQL prerequisite; record evidence. The existing installers are BUILD_ONLY.
3. **Isolation acceptance** — implement the AppContainer launch adapter and per-desktop session worker, then run adversarial filesystem/shell/desktop tests with restricted identities; the current token/Job/desktop/ACL primitives pass 6/6 but are not full isolation.
4. **WebRTC product integration** — add the host-agent NV12/GDI→encoder path, RTP bridge, TURN/TLS, ticket-bound media authorization and real network/latency acceptance. The POC is verified at 640×360/15 (44/79 ms p50/p95) but is not the product transport.
5. **Browser RDP** — integrate a Guacamole/FreeRDP-class gateway and test against a licensed RDS host. The FreeRDP adapter is build-only.
6. **Printing/audio/device redirection** — signed virtual printer or validated PDF pipeline, audio/mic, multi-monitor, drive/device redirection.
7. **Federation** — SAML/LDAP/AD/Entra/commercial OIDC and physical WebAuthn; generic OIDC and virtual WebAuthn are tested.
8. **Lab runtime** — start `NP-LAB-BASE` after freeing ≥2.5 GB RAM, install Windows Server 2022 Desktop Experience, snapshot `clean-os`, then run TSplus reference workflows and RDP/performance comparisons.
9. **Supply chain** — maintained CVE scanning in CI, SBOM refresh on dependency change, independent penetration test.
10. **Release** — only after gates 1–9 pass; currently ALPHA/INTERNAL, not stable.

## MULTI-USER 01 follow-up

- Domain/AD discovery is IMPLEMENTED_UNVERIFIED: test on a real domain host.
- Add a native NetAPI/LSA helper if exact USER_INFO_2/logon-session data is
  required (documented koffi failure).
- Multi-user capability remains BLOCKED_EXTERNAL: Windows Server RDS + CALs
  (or VM-per-user), two active sessions, cross-session denial, licensed load.

## MULTI-USER 02 follow-up

- Wire the portal UI to /portal/windows (identity link, capacity, create/attach).
- Add a per-session Windows worker (RDS/VM) before enabling a second RDS session.
- Test a successful Windows logon on a real domain/local test account; add
  Kerberos/SPNEGO only with a real domain front end.
- Run licensed RDS + CAL acceptance and cross-session denial on a Server/VM lab.
