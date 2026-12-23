## Design/UX review + monitoring fix (2026-12-23)

- Fixed monitoring page errors: `/api/v1/health` alias added; authenticated
  `GET /api/v1/admin/monitoring/metrics` gated by `users.read` (public `/metrics`
  remains loopback/token-protected); MonitoringPage switched to the new endpoints with
  plain labels/stat cards and a focusable raw-metrics region.
- Visual/UX redesign (calm legible workspace): readable typography scale + 4px grid,
  token-only backdrop, brand glyph/localized tagline, redesigned sign-in with password
  toggle, portal quick-start help + clearer tiles/sessions, Computers page onboarding
  and readiness labels, shared skeleton/error/empty/stat patterns, profile MFA dialog,
  404 page, readable labels across all TSX (removed 9–13px arbitrary text sizes).
- Verification: typecheck/build pass; `tests/integration/monitoring.test.ts` 2 passed;
  16 mocked Playwright tests pass; real-server WCAG 2.2 AA E2E 6 passed + 1 gated skip
  with 0 serious/critical on 17 routes; targeted 43 unit tests pass. Full `pnpm test`
  reached 980 passed + 12 skipped with 3 integration files timing out on the temporary
  PG cluster; re-run of those 3 files on a fresh cluster passed 9/9 (no single clean full
  run yet).
- Evidence: `docs/DESIGN_REVIEW_2026-12-23.md`, `docs/UI_DESIGN_SYSTEM.md`.
- Deployed the updated Beta build on the host (unsigned): install exit 0, services
  Running, API/web hashes match workspace, SESSION_SECRET hash preserved, migrations
  0/29 skipped, `/health` and `/api/v1/health` 200, admin metrics endpoint 401 without
  session, loopback `/metrics` 200. Installer portal-health warning still appears on
  this multi-address host due PowerShell probe; firewall ordering fix is visible in log.
- Still open: clean-VM install/upgrade/rollback, production signing, launcher GUI
  acceptance, F-001/RDS+CAL isolation, independent pentest, TURN/device parity.

## Firewall-order fix + installer rebuild (2026-12-23)

- `installer/windows/scripts/install-server.ps1`: firewall rule block moved before the
  health-check block; added `tests/unit/install-server-script.test.ts` (RED→GREEN).
- Rebuilt Server Setup (`a7581f57…`, 90,396,481 B), Beta Setup (`34af791e…`, 213,804,595 B)
  and Host Agent MSI (`5c3963f3…`, 88,920,364 B) from `.data/release-20261221`; merged
  `SHA256SUMS` (3/3 OK) and `installer-manifest.json`; all unsigned.
- Verification: unit test 1 passed, typecheck pass, matrix 129 rows 20/48/25/23/10/1/2
  (52.7%) pass. Evidence: `docs/evidence/installer-rebuild-2026-12-23.md`.
- Full `pnpm test` was attempted and timed out at 1800 s with PostgreSQL
  `ECONNRESET`/60 s timeouts in `updates`, `trusted-devices`, `shared-folders`; not green.
- Still open: clean-VM install/upgrade/rollback (VM off, ~1.3 GB free RAM), signing,
  launcher GUI acceptance, RDS/CAL isolation, independent pentest, TURN/device parity.

## Electron desktop client retired (2026-12-23)

- Removed `apps/electron-client` (source/build/release/node_modules), `specs/011-electron-client`,
  `tests/e2e/electron.spec.ts`, `tests/unit/electron-updater.test.ts`,
  `scripts/dev/electron-packaged-smoke.ps1`, Electron copy rules in release/installer scripts,
  Docker build reference and tsconfig exclusion; lockfile refreshed (`pnpm install --lockfile-only`).
- Matrix REF-017 -> NOT_APPLICABLE; regenerated matrix/traceability (129 rows: 20 VERIFIED /
  48 TESTED / 25 IMPLEMENTED / 23 IN_PROGRESS / 10 BLOCKED / 1 DISCOVERED / 2 N/A; 52.7%).
- Browser portal/PWA is the sole client path; historical docs/audits may mention Electron.
- Verification: `pnpm -r typecheck` pass; `pnpm verify:matrix` pass (129 rows,
  20/48/25/23/10/1/2, 52.7%); PowerShell parser pass for release/installer scripts;
  `python -m py_compile` pass; targeted update tests: 3 unit files 42 passed +
  `tests/integration/updates.test.ts` 17 passed (fresh rerun after a transient
  Postgres connection failure; 283 s); full suite/E2E not re-run after retirement.
  Lockfile regenerated (47 insertions / 2141 deletions; no `apps/electron-client`
  importer or electron/electron-builder packages). Remaining Stable blockers unchanged (firewall order,
  Server Setup rebuild, clean-VM, signing, F-001/RDS/CAL, pentest, TURN/device parity).

## Clean upgrade + personal-host fixes (2026-12-21, later)

- Installed **NetPlus 0.1.0-beta.2** (unsigned) globally in `C:\Program Files\NetPlus` for all
  users; old `D:\Apps\NetPlus Server`, stale `NetPlusHostAgent` service/data and old payloads
  were removed while the existing `C:\ProgramData\NetPlus` database/data were preserved:
  migrations 9 → 29 (`029_personal_hosts.sql`), row counts unchanged (users 1, applications 13,
  hosts 1, sessions 37, audit 1564), active SESSION_SECRET preserved (hash unchanged), pre-upgrade
  `pg_dump` backup at `C:\ProgramData\NetPlus\backup-pre-upgrade-20261221.dump`.
  `install-result.json` = ok; `NetPlusPostgres`/`NetPlusAPI` running from Program Files; LAN HTTP
  `http://MOBIN:8080` and `http://192.168.1.14:8080` return 200; `/computers` returns 200 and
  `/api/v1/portal/computers` returns 401 (route exists; the old manual `:8080` demo process was
  stopped, removing the 404). All-users Start Menu has `NetPlus Host Agent` → native launcher.
  Rebuilt Beta Setup (`c8c202cb…`, 213,800,360 bytes, zip/1) and Host Agent MSI
  (`a3142225…`, 88,924,460 bytes); Server Setup not rebuilt; artifacts unsigned.
- Per-host app presence: agent RemoteApp sync only registers/reports executables that exist on
  that host; launch selection excludes hosts lacking the app (`REMOTEAPP_NOT_READY` if none).
  Launch response includes `hostName`; RDP credential UI shows fixed account/host and asks only
  for the Windows password. Targeted tests: 4 files / 16 passed; mocked Playwright 13 passed
  against installed frontend.
- Fixes during install: fresh dependency rebuild (stale `-ReuseDeps` head-hoisted missed
  `ldapts`), API health timeout raised 90 → 240 s (cold startup ~104 s), silent install failure
  dialog suppressed. Evidence: `docs/evidence/install-upgrade-2026-12-21.md`.
- Still open: clean-VM upgrade/rollback and signing; Server Setup rebuild; launcher GUI E2E; all
  previously reported RDS/isolation/TURN/device/pentest blockers.

## Personal hosts + UX simplification (2026-12-21)

- Research: `docs/UX_RESEARCH_2026-12-21.md`; design: `docs/superpowers/specs/2026-12-21-personal-hosts-ux-redesign-design.md`; implementation/limits: `docs/PERSONAL_HOSTS_AND_UX_REDESIGN.md`; evidence: `docs/evidence/ux-redesign-2026-12-21.md`.
- Implemented migration 029 (`hosts.owner_user_id`), `/pair/:id` one-click pairing open to every active portal account (fresh step-up; admins can approve organization hosts), `/portal/computers` APIs, automatic inventory scan on agent `hello`, owner-scoped Windows account provisioning (login + personal-only reauth sync) and launch preference/ownership rules.
- Web: PowerShell/token onboarding removed; guided Add-computer dialog; `/computers` portal page; pending pairings inline on Hosts; server search/pagination on hosts/applications/sessions (users/audit aligned); searchable `Combobox` picker; recognizable `AppIcon` glyphs; simplified admin nav; visual polish across key pages.
- Installer sources now build a native WinForms launcher and use it for Start Menu/uninstall; **checked-in installer binaries were not rebuilt** (still contain old PowerShell shortcuts).
- Verified: typecheck, web build, 28 targeted unit/integration tests (3 new personal-host integration tests), 5 new mocked Playwright + 8 existing mocked E2E tests, real-server axe sweep over 17 routes with 0 serious/critical WCAG 2.2 A/AA violations; launcher source compiled (`csc.exe`) and `--stop` smoke. Full unit/integration suite not re-run; clean-VM/installer rebuild/signing remain blocked.

## Phase 7 — Final stable release / GA (2026-12-09): NO-GO, UNSIGNED RC ONLY

- Gate B/C remain NOT PASSED; no GA and no release tag.
- Unsigned RC `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09` built from clean `243f54e`: 66 files, 353,156,484 bytes on disk, `sha256sum -c` 65/65 OK, SBOM 192 components, 0 advisories, all four Windows binaries NotSigned.
- Full suite/typecheck/build, generic browser E2E 20 passed + 4 skipped, dedicated device-key 1 passed, short health load and 2-minute soak (0 errors), encrypted DB backup/restore drill passed.
- Lab signing pipeline signed/RFC3161-timestamped a disposable EXE with an untrusted self-signed cert; delivery EXE/MSI remain NotSigned. Production signing is BLOCKED.
- Clean-VM install/upgrade/rollback, licensed RDS load/soak, real Entra/AD, independent pentest, TURN/WAN, drive/virtual printer, real webcam/app media and physical multi-display remain BLOCKED.
- F-001 (Critical) remains release-blocking; F-020 and F-019 are mitigated by the 2026-12-09 step-up and session-epoch guards.
- Current tree: i18next 26.3.4 override, 0 advisories / 260 production entries / 192 SBOM components; the `243f54e` RC includes this upgrade.
- Reports: docs/RELEASE_AUDIT_2026-12-09.md, docs/execution/PHASE_7_REPORT_FA.md, docs/STABLE_RELEASE_CHECKLIST.md, docs/evidence/phase7-release-2026-12-09/.

## Phase 6 — Enterprise security and identity (2026-12-09): GATE C NOT PASSED

- S6.5 explicit shadowing consent implemented: observer receives no ready/status/frame before owner approve; deny/timeout closes 4008; 12 integration tests; docs/SESSION_SHADOWING_CONSENT.md.
- S6.1 generic OIDC/LDAP tested against mock/fake (98 targeted security tests); real Entra/AD, group sync/SCIM/deprovisioning BLOCKED.
- S6.2 trusted devices tested (24 unit); F-020/F6-01 is mitigated by the 2026-12-09 fresh step-up (all logins start with reauth_at NULL).
- S6.3 Defender readback protected; firewall profiles enabled but logging off and demo rules Any; no EDR/enforcement.
- S6.4 audit/OSV: 0 high/critical, 1 moderate (i18next CVE-2026-63402); SBOM 193; independent pentest and load/soak BLOCKED; F-001 critical isolation open.
- Reports: docs/execution/PHASE_6_REPORT_FA.md, docs/PHASE6_INTERNAL_SECURITY_REVIEW.md, docs/ENTRA_ID.md.

## Phase 5 — Media, devices and client experience (2026-12-09): GATE NOT PASSED

- S5.1 audio: browser input/output device selection, real HTTPS microphone (35 chunks, RMS 137 ambient; fake tone 27 chunks/RMS 5,792) and HTTP/HTTPS host-audio playback, device-change/track-ended recovery; 15 unit + 3 integration tests. Microphone is still a host monitor, not an app virtual device.
- S5.7 branding/custom domain/role editor: 3 integration tests; backend permission enforcement, audit without values, custom role CRUD/inheritance, system-role immutability; custom domain via PUBLIC_ORIGIN/TLS proxy.
- S5.2 print-to-PDF re-verified (6,738-byte PDF); app print dialog/virtual driver BLOCKED. S5.3 webcam BLOCKED (no camera). S5.4 drive redirection BLOCKED. S5.5 coturn REST credentials + deployment doc, real TURN/WAN BLOCKED. S5.6 code/tests pass, real multi-display BLOCKED (one monitor).
- Matrix: 129 rows, 20 VERIFIED / 48 TESTED / 25 IMPLEMENTED / 23 IN_PROGRESS / 10 BLOCKED / 1 DISCOVERED / 2 N/A = 52.7% evidence coverage, not parity (REF-017 Electron retired 2026-12-23).
- Reports: `docs/execution/PHASE_5_REPORT_FA.md`, `docs/PHASE5_MEDIA_DEVICES.md`, `docs/HOST_MEDIA.md`, `docs/TURN_DEPLOYMENT.md`, `docs/evidence/phase5-media-2026-12-09/`.

## Phase 4 — Multi-user, HA and performance (2026-12-09): GATE NOT PASSED

- Gate B/Phase 2 remain incomplete; no multi-user RDS, two-node HA, WebRTC/TURN or TSplus parity claim.
- NetPlus-only input-to-display benchmark: JPEG P50 106.6/P95 136.6 ms (20/0 failures) vs H.264 P50 448.9/P95 595.9 ms (19/1); H.264 lower bandwidth (~33 vs ~210 KB/s), not lower latency.
- VM-per-app deferred (`docs/VM_PER_APP_DECISION.md`); HA split-brain decision (`docs/HA_DECISION.md`); TSplus runtime BLOCKED (`docs/TSPLUS_RUNTIME_STATUS_FA.md`).
- Parity audit: 129 rows, 20 VERIFIED / 47 TESTED / 27 IMPLEMENTED / 23 IN_PROGRESS / 10 BLOCKED / 1 DISCOVERED / 1 N/A; 51.9% evidence coverage, not parity.
- Reports: `docs/execution/PHASE_4_REPORT_FA.md`, `docs/PERFORMANCE_BENCHMARKS_2026-12-09.md`, `docs/PARITY_AUDIT_2026-12-09.md`.

## Phase 3 — Packaging, updates & operations (2026-12-09): GATE B NOT PASSED

- S3.1 updater verifier/staging/apply core: 105 focused tests passed; real MSI apply/service restart/previous restore remains BLOCKED (no InstallerRunner/ServiceController, trusted signing, clean VM).
- S3.2 candidate bundle: `release/netplus-0.1.0-pre-219ce38cb72a-20261208T210919Z-phase3-2026-12-09`; 353,124,729 B, 63 files, checksums exit 0/62 OK, SBOM 193, unsigned, 1 moderate advisory.
- S3.3 clean-VM upgrade/repair/uninstall/rollback matrix: BLOCKED.
- S3.4 health/metrics/backup/restore/config recovery/alerts/log scan/runbook: VERIFIED for local scope; real SMTP/clean-VM recovery blocked.
- Reports: `docs/execution/PHASE_3_REPORT_FA.md`, `docs/OPERATIONS_RUNBOOK.md`, `docs/UPDATES.md`, `docs/BACKUP_RESTORE.md`.

## Phase 2 — Windows execution and isolation (2026-12-09): GATE NOT PASSED

- Phase 1 is still IN_PROGRESS (raw H.264/NVENC/QSV/AMF, SAML, HA, clipboard image/HTML, Electron/device acceptance open). Phase 2 was started only for independent work.
- S2.1 foundation: `apps/host-agent/src/worker-protocol.ts` + 5/5 tests (context/HMAC/framing). No WTS token, pipe, service, worker, routing or clean-VM acceptance.
- S2.2 evidence: AppContainer 5/5 and isolation primitives 6/6; no WDAC, AppLocker is lab-only, OpenInputDesktop still allowed, child processes are bounded by Job not AppContainer.
- S2.3/S2.4/S2.6: BLOCKED (credential vault, clean-VM MSI lifecycle, disposable VM). S2.5: Windows 11 client only; agent not run on Server/RDS.
- Reports: `docs/execution/PHASE_2_REPORT_FA.md`, `docs/PHASE2_ISOLATION_REPORT_FA.md`, `docs/WORKER_IPC.md`, `docs/COMPATIBILITY_MATRIX.md`.

## Phase 0 — Stable 1.0 baseline (2026-12-08): GATE A PASS

- Commit `adf394c`: native application chrome + keyboard-only native window actions; desktop-shell E2E 9/9; H.264 transport docs/benchmark + recording guard; matrix/traceability and AGENTS counts updated.
- Verification: full suite 761 passed + 2 skipped / 93 files; accessibility 5 passed + 1 gated skip; typecheck/build green; encrypted backup/restore row counts 1|4|262|21; pnpm audit and OSV 0 high/critical (1 moderate).
- Evidence: `docs/execution/PHASE_0_REPORT_FA.md`, `docs/execution/STABLE_RELEASE_LEDGER.json`, `docs/STABLE_RELEASE_CHECKLIST.md`, `docs/H264_TRANSPORT.md`.
- Limits: E2E is local not GitHub CI; GitHub-hosted CI was not executed; H.264 needs TLS + external ffmpeg and recording is JPEG-only; PERF-002 remains open.

# Current phase

## Performance — H.264/WebCodecs transport (2026-12-08): LAB-VERIFIED SLICE

- The default remains JPEG/WS, but a secure-context browser now negotiates
  H.264/WS. The agent encodes with an operator-installed ffmpeg (x264
  `ultrafast`, `zerolatency`, baseline, no B-frames, 30-frame IDR, even
  dimensions); the browser decodes Annex B with WebCodecs and paints the
  `VideoFrame`. Missing ffmpeg, decoder errors, plain HTTP and recording fall
  back to JPEG; the codec badge reflects the real agent metrics.
- Real Chromium on `https://192.168.1.74:8443`: 84 H.264 frames, key + ~51 B
  deltas, `H.264` badge. Same-app mouse sweep: H.264 42 frames/206,886 B
  (~33 KB/s) vs JPEG 25 frames/1,462,051 B (~210 KB/s). This is a transport
  sample, not input-to-photon; no RDP/TSplus claim.
- Limits: ffmpeg is not bundled (GPL/build licensing is the operator's
  responsibility); WebCodecs requires TLS (demo uses a self-signed `:8443`
  terminator); recording stays JPEG-only; WebRTC VP8 remains opt-in; no
  hardware-encoder or TURN/WAN validation. PERF-002 stays blocked.
- Evidence: `docs/PERFORMANCE_METHOD.md`, `tests/unit/h264-encoder.test.ts`,
  this session's real-browser scripts under `.data/phase7-demo/`.

Plan: the phased execution order for all 38 open matrix rows is
`docs/PARITY_EXECUTION_PLAN_FA.md` (2026-12-07).

Updated: 2026-12-07 (Asia/Tehran)

## Phase 6 — advanced security slices (2026-12-07): PARTIAL / TESTED slices

- **SEC-005 trusted browsers:** migration 017; non-extractable WebCrypto P-256 key + HttpOnly `np_device` identifier; MFA-assured + recent-auth enrollment; 60 s single-use challenge; `auth_sessions.device_id/assurance`; reciprocal revocation (password change/reset/suspend/delete/MFA disable/recovery rotation/passkey add-remove); default-off per-org policy; admin/user UI. Software key, no attestation; LAN HTTP refused; revocation immediate only in one control-plane process. Evidence: `docs/TRUSTED_DEVICES.md`, unit 24, integration 12, real-Chrome key E2E 1.
- **SEC-006 Defender status:** read-only `Get-MpComputerStatus`/`Get-MpPreference`/SecurityCenter2 with honest `protected|degraded|at_risk|unknown`; empty/partial output fails closed; exclusions not collected; no mutation route. This host is `degraded` (CFA/NP off, no ASR). Not an EDR integration, detection/response or ransomware guarantee.
- **SEC-007 firewall readback:** effective `ActiveStore`, per-rule port/address filters, drift for remote Any/public, duplicate/missing canonical/inactive/GPO rules, logging and profile overrides; on-demand only; no runtime mutation. The installer/lab script is exact-rule, Domain/Private, LocalSubnet, edge traversal blocked, and refuses non-elevated/no-Execute/Any/0.0.0.0/0. Apply/rollback was not executed (no elevation).
- **Auth hardening:** passkey add/remove, recovery-code regeneration and device enrollment require a fresh ≤10-minute login; admin reset/suspend/delete delete passkeys and unused recovery codes and revoke devices/sessions. Rate-limit errors now return 429; duplicate active device keys and failed registrations are handled/audited.
- **Verification:** full `pnpm test` **726 passed + 2 skipped across 88 files**; `pnpm -r typecheck` green; web build green; `e2e:device-key` 1 passed. Evidence: `docs/evidence/phase6-security-2026-12-07/`.
- **Still absent:** EDR vendor/tenant/detection+response, ransomware guarantee, firewall enforcement/scheduler/alerting/lab apply-rollback evidence, hardware attestation/physical passkey acceptance, full browser login E2E, WS device-revocation test. SEC-006/007 stay IN_PROGRESS; REF-014 stays BLOCKED.

## Phase 5 — media and devices (2026-12-07): PARTIAL, lab-verified

- **WebRTC LAN bridge:** owner-only session WS signaling; real agent screen JPEG → I420 → VP8 (`@roamhq/wrtc`) in the API; Chromium `<video>` overlay + WS canvas fallback; default off (`WEBRTC_ENABLED=1`). Real Chromium probe decoded **5 VP8 frames/15,794 bytes/412px**; Node libwebrtc decoded 11 frames/14,562 bytes. No TURN/WAN, >2 bridges, audio/webcam over WebRTC, data-channel input or cross-browser matrix.
- **Host webcam preview:** in-box DirectShow/AVICap32 helper; real HP camera delivered **3 distinct 640×480 frames**; owner-only, no recording. Preview only, no virtual camera.
- **Host audio output:** WASAPI loopback via vendored MIT NAudio 2.2.1; real host WAV captured and delivered owner-only (combined run 5 non-silent chunks/122,880 bytes; earlier 86 chunks/2.15 MB). Whole-system mix, not per-app; browser AudioWorklet typechecked.
- **Microphone monitor:** browser getUserMedia → PCM16 → agent render helper → host speakers; not an application microphone (signed driver blocked).
- **Print to PDF:** session-view JPEG → Microsoft Print to PDF via real Windows spooler → existing one-time transfer → inline PDF; combined run **6,238-byte PDF**, producer Microsoft: Print To PDF. Not an app print dialog/virtual printer.
- **Secure shared folders:** persistent org-scoped blob store with ACL/grants/admin override, transactional quota, chunked upload/resume, preview/rename/soft delete/audit; 10 integration + 8 policy tests; browser dialog built/typechecked.
- **Policy fix:** empty assignment overrides no longer inject false defaults and silently deny allowed webcam/audio/mic (regression tests). All media/printing default false and are server-enforced.
- **Verification:** combined real smoke PASS (API+agent+Chromium: webcam/audio/print/WebRTC/screen/input/cleanup); `pnpm typecheck` green; web build green; full `pnpm test` **669 passed + 2 skipped** (84 files, 264 s).
- **Still blocked:** TURN/coturn/WAN, virtual camera/mic drivers, arbitrary application print, drive-letter/WebDAV shared folders, browser E2E of the full media UI/microphone, multi-session media/codec benchmark.


## Phase 4 — compatibility / RDS / benchmark (2026-12-07): PARTIAL / BLOCKED

- **Environment inventory VERIFIED:** only the official Server 2022 Evaluation ISO is available (Standard/Datacenter, Core/Desktop Experience; index 2 installed in `NP-LAB-BASE`); no Server 2025 or licensed media. Host 8 GB, VM 1.5/1.0/3.0 GB dynamic, guest ~1–1.5 GiB during the matrix; the VM is now Off.
- **OS/RDS capability TESTED (eval grace only):** `RDS-RD-Server` installed; two concurrent RDP sessions observed 2026-12-07 03:44. No CALs/broker/deployment; ENF-009/REF-016 stay BLOCKED.
- **Evaluation-integrity incident:** restoring `clean-os` left the RDS grace key absent (the checkpoint predates the first RDP logon); the next RDP logon would start a fresh grace.- **MSI lifecycle PASS (clean) on Server 2022 Eval:** x64 0.1.0 install exit 0 → reboot survival → 0.1.1 upgrade exit 0 (version 0.1.1) → repair → uninstall exit 0; only the documented generated XML remains. Green confirmation `ok=true`; the earlier clean JSON's `ok=false` was only old preflight scoring. Evidence: `.data/windows-lab/evidence/phase4-msi-matrix-2026-12-07-green.json` (`ok=true`; committed `docs/evidence/phase4-msi-matrix-2026-12-07-green.json`), `docs/PHASE4_COMPATIBILITY_BENCHMARK.md`. VM cleanly Off; no service/ARP; only the 37-byte XML residue; grace key absent. Not agent/capture acceptance.
- **Agent on Server NOT RUN:** guest RAM, no Node, API loopback-only; reconnect/service/resource tests blocked.
- **TSplus lawful research COMPLETE (public docs/static):** `research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md`; runtime BLOCKED_POLICY (bootstrappers downloaded/static verified; not installed/activated/authorized in this pass). CAL-dependent/production RDS BLOCKED_EXTERNAL_COST.
- **Benchmark:** honest input-to-software-display methodology designed; no harness run, no photon/WAN/load/RDP-TSplus comparison. PERF-002 stays BLOCKED.
- **VM isolation:** BLOCKED_RESOURCE/POLICY (8 GB host, nested disabled, ~10.5–12 GB disk, no snapshot-reset on eval). ENF-010 is BLOCKED.
- Matrix: COMP-004 BLOCKED → IN_PROGRESS (environment exists, agent not tested); no other status inflated.

## Phase 2 — isolation lab (2026-12-07): TESTED (lab), not parity

- AppContainer adversarial suite **5/5** on Windows 11: only `SeChangeNotifyPrivilege`, low integrity, parent process/named pipe/SCM/clipboard/junction/network/desktop denied. The Job active-process limit (production default 4), not AppContainer alone, is the child-process boundary. Evidence: `docs/PHASE2_ISOLATION_ACCEPTANCE.md`, commit `da0765d`.
- AppLocker in `NP-LAB-BASE`: path-rule policy Enforced; as standard user `labuser1` the allowed binary ran and the denied copy was blocked (event 8004); empty policy restored and the denied binary ran after reboot. In-place rollback needs a reboot; the built-in Administrator is exempt.
- Local-account separation: `labuser1`/`labuser2` non-admin, medium integrity, no dangerous privileges; cross-profile read/write/delete and System32 write denied (`LOCAL_ACCOUNT_PASS`).
- The post-pass `Restore-VMSnapshot clean-os` left the RDS grace key absent; the next RDP logon would start a fresh grace. **Not done:** private desktop/per-user worker, production AppLocker/WDAC, product launch-as-user/credential vault (AUTH-008), AppContainer-in-RDS-VM, COM/Open-Save escape tests, LocalSystem service ACL audit. 
## Phase 3 — service/install/update (2026-12-07): PARTIAL / BLOCKED

- **T3.4 MSI:** build script now passes WiX `-arch x64`; WXS takes `ProductVersion` and intentionally retains the generated `service\NetPlusHostAgent.xml` across upgrades (the earlier RemoveFile rule broke MajorUpgrade); config directory restricted after elevation. Current-payload x64 0.1.0/0.1.1 MSIs built in `.data/installer-build` and statically verified (`x64;1033`, ProgramFiles64Folder, extracted hashes match current source). Checked-in delivery MSI is still the old 32-bit artifact; the 2026-12-07 clean MSI lifecycle passed every step on the Server 2022 eval VM (see Phase 4).
- **T3.5 Authenticode:** self-signed lab pipeline revalidated (`SIGNED_UNTRUSTED_LAB`, untrusted chain; optional free DigiCert timestamp). Trusted production signing remains **BLOCKED** on a CA-issued certificate; delivery artifacts stay NotSigned.
- **T3.1 worker:** Session-0 supervisor + per-user worker design and security gates recorded in `docs/SESSION_WORKER_ARCHITECTURE.md`; service config/XML ACLs hardened. No worker implementation was merged; HOST-009 remains BLOCKED.
- **T3.2 update apply/rollback:** verified staged-update loader + executor core with fake installer/service ports and unit tests; real MSI apply/rollback remains **BLOCKED** on clean VM/x64 install and trusted signing.
- **T3.3 clean VM matrix:** the x64 MSI clean lifecycle passed every step on the Server 2022 eval VM on 2026-12-07 (install, reboot, upgrade 0.1.1, repair, uninstall); green `ok=true` confirmation passed. 


## Phase S — Session shadowing (SES-007): TESTED (2026-12-06)

- Migration `012_session_observers.sql` (`session_observers` org-scoped, expiry); `services/session-observer.ts` observer registry + one-time ticket; gateway observer-ticket socket branch; admin CRUD `/api/v1/admin/sessions/:id/shadow`; observer page + owner notice + `shadow.stop`.
- Read-only, one-time 60 s ticket, 15 min window, max 2 observers. Input refused (`OBSERVER_READ_ONLY`) and audited. End on owner disconnect / session end / admin DELETE / owner stop / expiry.
- Evidence: unit 21 passed, integration 11 passed, real-agent session 77 KB frame delivered, `OBSERVER_READ_ONLY` refusal, audit chain `shadow_requested/started/input_denied/ended`; full suite 441 passed / 1 skipped; typecheck green.
- Not done: no pre-attach approval prompt (notification-first), process-local observer registry, observer page not yet in axe sweep.

## Phase L — Abuse controls: expiring IP denials (SEC-B): TESTED (2026-12-05)

- Migration `011_ip_denials.sql` (`security_ip_denials`, org-scoped `inet`, expiry).
- Active denial evaluated in `NetworkAccessService.guard` before policy and before the loopback bootstrap exception; expiry needs no cron job.
- Admin API `GET/POST/DELETE /api/v1/admin/security/denials` (`security.read`/`security.write`, CSRF, audited).
- Evidence: unit 3 passed (`normalizeDenialIp`), real-Postgres integration 2 passed (enforcement on login, `ip_temporarily_denied` reason, audit, automatic expiry, permission split).
- Not done: connection-flood limiter, honeypot listener, admin UI section for denials.

## Phase K — Security working hours (SEC-004/SEC-D): TESTED (2026-12-05)

- Migration `010_access_windows.sql` (`access_windows`, org/group/user, days, HH:MM, IANA zone, enabled).
- Shared `isWithinWorkingWindows`: stricter wins (AND across principals, OR within a principal), overnight windows, DST via `Intl`, invalid zone fails closed.
- Enforcement: launch gate (`403 OUTSIDE_WORKING_HOURS` + audit) and reconnect (terminates the session with `end_reason=outside_working_hours` + audit).
- Admin CRUD `/api/v1/admin/security/working-hours` (`security.read`/`security.write`, CSRF, org-scoped, audited) and the Security page panel.
- Evidence: unit 8 passed, real-Postgres integration 4 passed, `pnpm -r typecheck` green; `docs/WORKING_HOURS.md`.
- Not done: no clock sweep that closes running sessions at the boundary; application tiles remain listed outside hours.

## Phase A — Bootstrap: COMPLETE

- Git repository, pnpm workspace, TypeScript strict config, root scripts.
- Fastify API, PostgreSQL 16, versioned SQL migrations, seed roles/admin.
- React + Vite + Tailwind v4 frontend, VibeFarsi components vendored with provenance.
- Spec Kit 1.4.7 initialized with actual OpenCode integration.
- VibeFarsi MCP verified and used.

## Phase B — Identity, authorization, users/groups: COMPLETE for local identities

- Password auth, scrypt, account lockout, configurable login rate limit.
- TOTP MFA, recovery codes, encrypted secret storage.
- Cookie sessions, CSRF, immediate revocation, audit.
- Roles/permissions, users/groups management.
- Deny-by-default app access, explicit deny priority, schedule evaluation, policy tightening.
- Automated security tests pass.

## Phase B extension — WebAuthn / passkeys: IMPLEMENTED + VIRTUAL-AUTHENTICATOR VERIFIED

- `@simplewebauthn/server` 14.1.0 + `@simplewebauthn/browser` 14.0.0; additive to password/TOTP/recovery.
- Migration `002_webauthn.sql`: credentials (credential id, user, COSE public key, counter, transports, AAGUID, device type, backup flag, label, timestamps) and single-use challenge state with HttpOnly binding cookie.
- RP ID/origin from config; user verification required; atomic counter compare-and-set; cloned/regressed counters rejected; anonymous login ceremonies rate-limited; registration CSRF-protected; audited.
- Login-page passkey button and profile add/list/remove section (Persian-first, browser-support gated).
- Evidence: `tests/integration/webauthn.test.ts` 9 passed and `tests/unit/webauthn-config.test.ts` 5 passed (14/14 final subset); `tests/e2e/webauthn.spec.ts` 1 passed with Chromium CDP virtual authenticator. A full-suite run earlier in the same session passed 116 / 1 skipped (including parallel-workstream suites). See `docs/WEBAUTHN.md`.
- NOT YET: physical hardware/platform-authenticator acceptance, attestation/MDS trust policy, passkey-required policy and admin management of other users' passkeys.

## Phase C — Application publishing and effective permissions: COMPLETE for core scope

- App catalog, assignments (user/group, allow/deny), host pinning/auto-routing.
- Policy fields, schedules, instance limits, timeouts, revoke active sessions.
- Admin effective-access preview, real app inventory discovery.
- Tests cover the required USER_A/USER_B/USER_C scenario at API level.

## Phase D — Windows host agent: WORKING VERTICAL SLICE

- Real Node/TS agent on this Windows 11 host.
- Ed25519 enrollment + signed WS handshake, key pinning, signed launch tickets.
- Process launch, Job Object kill-on-close, app-only window capture, desktop capture path.
- Mouse + keyboard delivered to real app; JPEG frame stream verified in browser.
- Inventory scan from Uninstall registry, reconnect loop, heartbeat/pong.
- Job Object natural-exit leak fixed: descendants are reaped when the root exits by itself, with a real Windows regression test.
- Host private key protected at rest (Windows DPAPI; AES-256-GCM key-file fallback for non-Windows dev) with legacy plaintext migration.
- Launch-ticket replay protection persisted to `<config>.jti.json` (pruned, fail-closed, restrictive permissions).
- Control-channel messages runtime-validated (A-03): null/wrong-typed quality/input/launch/terminate payloads are rejected without crashing the agent.
- Opt-in `tests/windows/real-agent-smoke.test.ts` verifies a real launch, real frame, real input and process-tree reaping; detailed in `docs/WINDOWS_REAL_AGENT_TEST.md`.
- NOT YET: Windows service/session worker split, restricted token, OS-level app isolation, signed host installer/MSI.

## Phase E — OS-level application isolation: BLOCKED

Requires a dedicated Windows service/session architecture plus AppLocker/WDAC/restricted tokens and multi-user licensing. App-only capture is not claimed as an isolation boundary. See `BLOCKERS.md`.

## Phase F — Session broker: PARTIAL

Session creation, signed tickets, least-loaded host routing, agent status, revocation, timeout sweeper, reconnect and admin termination work. Multi-instance control plane coordination (Redis/NATS) and gateway redundancy are not implemented.

## Phase G/H — RDP and WebRTC transports: BLOCKED

No invented transport. A real RDP compatibility adapter (FreeRDP/Guacamole-class) and a native WebRTC media path require a licensed Windows host and considerable native media integration. WebSocket JPEG/WebP frames are the verified secure fallback transport.

## UI — Portal + admin center: FUNCTIONAL BETA

Persian-first RTL, English LTR infrastructure, Lapis/light themes, real API calls, real session canvas, PWA shell. Playwright + axe/mobile E2E passed 5/1 with 0 serious/critical; needs screen-reader/physical-device testing, the skipped supplemental admin-route sweep, live-session/admin E2E and more complete English page copy.

## Phase I — Desktop shell + supply chain: PARTIAL

- Sandboxed Electron shell (`contextIsolation`, `sandbox`, no `nodeIntegration`, minimal preload) with a passing source E2E.
- Unsigned NSIS/portable EXEs were rebuilt at 20:10 after the upgrade and a `win-unpacked` build exists under `apps/electron-client/release`; packaged smoke passed. The final final Phase 4 bundle includes the current EXEs. No signing, auto-update, install/uninstall test or host-agent MSI/service.
- CycloneDX 1.5 SBOM regenerated from the production tree (147 components; lockfile SHA-256 `555efe24…`) and license inventory. `pnpm audit --prod` reports 0 advisories / 183 production deps at point-in-time; no maintained CVE programme or independent penetration test.
- Full suite: **174 passed + 1 skipped across 29 files** in the verified 2026-12-03 01:42–01:51 run. Playwright: portal pass, accessibility/axe/mobile 5 passed + 1 skipped (0 serious/critical; supplemental 14-route sweep passed), Electron source shell pass, WebAuthn virtual-authenticator E2E pass.
- Crypto/build hardening: scrypt N=32768/keylen 64, 80-bit recovery codes, API/agent production source maps disabled, `.env` ACL restricted, agent key DPAPI-protected.
- Real-host Mode B smoke post-DPAPI: 474×381 frame, 43,431 B, post-input hash changed, root PID reaped; hidden-console launch limitation documented.

## Hardening added after first checkpoint

- WebSocket session token moved to the `npv1.<token>` subprotocol; URL tokens rejected; same-origin/public-origin check.
- Static asset wildcard fixed; production build + served SPA verified.
- Static-frame deduplication (2s keyframes); loopback static bandwidth fell from ~669 KB/s to ~51 KB/s in measurement.
- Backup/restore verified into a throwaway DB.
- Custom role management UI.
- Session launch uses the tightened effective assignment policy, not the base app policy.
- Session WS tokens carry the auth-session id and new connections are rejected (`4003`) after logout.
- Agent clipboard messages are bound to the owning host.
- Per-user/application instance-limit check is serialized with a PostgreSQL advisory lock; concurrent test passes.
- RBAC escalation guards, application-PATCH preservation, schedule re-evaluation/termination, WS control validation and MFA-lockout regressions.
- Host-agent private key stored at rest (DPAPI); JTI replay store pruning covered; production dependency upgrade re-baselined with 0 advisories.
- scrypt/recovery-code hardening, TOTP-race fix and source-map disablement; `.env` ACL restricted; Electron security hardening re-verified; accessibility/axe E2E added.

## Phase J — Session file transfer: WORKING VERTICAL SLICE (2026-12-03)

- Server-mediated upload/download for an owned running session: policy/enablement re-evaluation, direction, basename/extension, size ceiling, session quota, active count and rate limits.
- Raw `application/octet-stream` upload is streamed to a hashed spool with a hard cap; download is read by the agent under `allowedDirectories`/session directory only.
- One-time HMAC-SHA256 tokens (HKDF-derived from `SESSION_SECRET`) bound to transfer/session/host/direction/expiry; relative URLs pinned to the agent's control-plane origin; replay rejected by an atomic DB state transition.
- Host agent writes only inside a per-session directory, refuses traversal/symlinks/overwrite without consent, verifies size/hash, and posts downloads to the one-time callback. Agent still fails closed with no transfer root.
- Session-page VibeFarsi dialog with upload picker/progress, download path/list, policy-disabled state, errors, history and owner-only content fetch.
- Evidence: `docs/FILE_TRANSFER.md`; integration 6 passed, file-transfer unit tests 12 passed, real Windows filesystem smoke 1 passed.
- NOT DONE: drive redirection, antivirus/DLP/content sniffing, file preview, resumable transfers, admin transfer browser, cancellation, per-org disk quota, shared spool/HA, real-app file-dialog acceptance.

## Phase 6 — Real WGC and RemoteApp desktop shell: REAL-HOST VERIFIED (2026-12-04)

- Real Windows Graphics Capture helper (`apps/host-agent/native/wgc/NetPlusWgcCapture.cs`) captures only the agent-launched HWND, validates PID ownership, streams RGB over a random named pipe and is built with the in-box .NET Framework compiler. The installer now bundles `dist/native/NetPlusWgcCapture.exe`.
- Agent reports `captureSource` (`wgc`, `composited-screen`, `window`, `desktop`) from the actual code path; the browser header shows it.
- Browser RemoteApp desktop shell merged: wallpaper, taskbar/Start, draggable window, 8-way resize, maximize/restore, snap left/right, minimize/taskbar restore, per-app placement persistence, fixed-size fitting, RTL/LTR and axe smoke coverage.
- Sizing stabilized: early quality/resize messages are queued until the window exists; the agent restores maximized windows and adds the DWM invisible-border difference so requested and visible frame sizes agree; the shell records the fitted frame size to stop resize oscillation.
- Delegated launchers fixed: the Job Object is kept open when Firefox/Electron launchers exit 0, so the real app survives; it is terminated on session end or no-window failure. Window selection prefers the largest visible process-tree window over splash/alert dialogs.
- Real-host acceptance: Firefox fresh profile (904×489 live), Chrome animated page (13.4 FPS, 904×489), VLC video (8.6–10.2 FPS), OpenCode Electron (12.3–15.2 FPS), Character Map (mouse click selected a glyph). Resize/maximize/restore/snap/minimize/taskbar/drag/close verified; launched process trees gone after close.
- Evidence: `docs/evidence/phase6-real-app-acceptance-2026-12-04.md`; `docs/WGC_CAPTURE.md`; `docs/REMOTEAPP_DESKTOP.md`.
- Final installer built from clean `9c2dfff`: `installer/windows/NetPlus-Beta-Setup-x64.exe`, 111,318,798 B, SHA-256 `41c7d019a5920dec5ca01bd1dfc0a4c3177572c75ac38050458405d3bfd379ad`, Authenticode `NotSigned`. In-place silent upgrade passed; services/health OK; installed API/agent/WGC helper/web hashes match the release bundle; Firefox and Chrome sessions passed from the installed product.
- NOT DONE: Desktop Duplication for desktop sessions, protected/DRM capture, hardware encoder, RDP browser runtime, printing, audio/microphone, drive redirection, true multi-monitor acceptance, Windows 11 packaged-app discovery (Notepad), clean-VM install/reboot/uninstall acceptance and Authenticode signing.

## Evidence

- Real session frame: `docs/evidence/windows-session-character-map.jpg` (copy when writing evidence doc).
- Real input evidence: `docs/evidence/windows-input-advanced-view.jpg`.
- Electron artifacts: `apps/electron-client/release/NetPlus-Client-Setup-x64.exe`, `NetPlus-Client-Portable-x64.exe` (Authenticode `NotSigned`).
- SBOM: `docs/SBOM.json`; licenses: `docs/THIRD_PARTY_LICENSES.md`.
- Automated: `docs/TEST_REPORT.md`; security: `docs/SECURITY_FINDINGS.md`.

## Phase 6 — RDP gateway/device scaffold: SERVER-SIDE DONE, E2E BLOCKED (2026-12-04)

- Added `apps/api/src/transport/rdp-gateway/`: typed errors, bounded Guacamole instruction codec, one-time HMAC tickets with in-process JTI, guacd RDP `select`/`args`/`connect`/`ready` client, policy-to-parameter mapping (clipboard, printing, audio, microphone, drive, RemoteApp, certificate pinning), fail-closed WebSocket tunnel bridge, session accounting, config resolver and explicit capability truth.
- Added fail-closed env flags, all default off: `RDP_GATEWAY_ENABLED`, `GUACD_HOST/PORT`, ticket/session/time limits, `RDP_ALLOWED_TARGETS`, printing/licence acknowledgement, audio/microphone/drive, legacy security/TOFU, timezone, instruction limit. Empty target allow-list denies all launches.
- Added targeted tests against a protocol-accurate fake guacd plus an opt-in live guacd argument probe. No database, no guacd and no RDS host required for the default suite.
- **Not implemented:** Fastify RDP route, DB `rdp_targets`/`execution_mode`, admin UI, vendored browser client, real RDP rendering/input, PDF delivery, audio/microphone, virtual drive, true multi-monitor, RDS/CAL integration, recording, RD Gateway. Capability endpoint remains false; do not claim parity.
- Design/lab/licensing/acceptance: `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`. Guacamole 1.6.x has no true RDP multi-monitor (`GUACAMOLE-288` open, updated 2026-07-20); Ghostscript AGPL/commercial gate remains.

## RDP-first foundation, automatic Windows accounts and RAIL wallpaper — DONE (lab-verified, 2026-12-21)

- Product flow: `/app/:applicationId` → IronRDP/RDCleanPath desktop or RemoteApp/RAIL from
  `applications.kind`; manual RDP targets/CRUD, `RDP_ALLOWED_TARGETS` requirement, legacy guacd
  `/ws/rdp` route and old `/rdp/:targetId`, `/session/:id`, `/sessions`, `/handoff` flows retired
  from product routes/navigation (dormant legacy modules kept).
- Host agent: reports RDP port + pinned leaf SHA-256, elevation and RemoteApp allow-list sync;
  manages deterministic `NetPlus_<appId>` registry entries, wallpaper read and NetAPI `set-password`.
- API: `host_rdp_state`, automatic per-host Windows accounts (`user_windows_accounts`,
  `users.windows_password_version`), launch guard, launch records (`rdp_launches`), `sessions.transport`,
  launch-bound single-use relay, authorized wallpaper proxy/cache. Passwords exist in memory only.
- Web: `/app/:applicationId` RDP page with wallpaper-backed transparent RAIL canvas, no manual RDP
  target page, Users Windows-account sync status, Hosts read-only RDP readiness; pinned IronRDP WASM
  rebuilt with transparent RAIL background/opaque windows and preserved alpha draws.
- Verified: Windows 11 lab host elevated agent auto-report (3389, cert `26bb81b4...b1d4`, Elevated),
  auto Registry sync for changemap/notepad, auto `labuser` account in Remote Desktop Users, real
  `LogonUser` sync for change/reset/suspend/reactivate, browser RAIL Notepad with host wallpaper
  behind it (transparent canvas corner `[0,0,0,0]`), typing/minimize/restore/maximize/relaunch,
  desktop RDP mode opaque, admin UI screenshots. Evidence 09–18 +
  `docs/evidence/rdp-ironrdp-remoteapp/2026-12-21-acceptance.md`.
- Automated: focused unit/integration/transport passes; mocked Playwright 8 passed; default mocked
  E2E 9 passed + 36 skipped (retired/gated); full suite rerun tracked in final report.
- Open: RDS/CAL multi-user isolation, packaged elevated agent service/installer, clean-VM install/
  upgrade/uninstall, protected/DRM handling, independent security review; `productAvailable=false`.
