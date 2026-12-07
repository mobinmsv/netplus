# NetPlus ↔ TSplus parity roadmap (P-004)

**Status:** planning artifact. This is **not** a parity claim.

**Updated:** 2026-12-07 (Phase 7 audit). **Owner:** parity architect. **Integrator:** parent session.

> **Phase 7 banner:** the per-row states below are historical (2026-12-05 snapshot). The current authoritative states are in `docs/FEATURE_MATRIX.md` (129 rows; 20 VERIFIED / 50 TESTED / 27 IMPLEMENTED / 18 IN_PROGRESS / 12 BLOCKED / 1 DISCOVERED / 1 N/A; 31 open). Several rows below (SEC-005/006/007, ENF-004/005/006, TR-005/006, REF-007/008, UI-011) are stale; do not cite them over the matrix.

**Scope:** every `BLOCKED`, `IN_PROGRESS` and `DISCOVERED` row in `docs/FEATURE_MATRIX.md`. After the Wave 0 truth pass (`docs/TRUTH_PASS_2026-12-05.md`, matrix regenerated `2026-12-06T02:50:01+03:30`) the historical open set was **41 rows** = 27 BLOCKED + 12 IN_PROGRESS + 2 DISCOVERED; the current open set is **31 rows** = 12 BLOCKED + 18 IN_PROGRESS + 1 DISCOVERED. The other 87 rows are outside this program except where a card must not regress them. SEC-002, SEC-003 and OPS-007 are delivered (TESTED) and are no longer open work; the rows below are retained for history.

**Requirement baseline:** TSplus Remote Access v19.50 and TSplus Advanced Security 7.5 **documentation and installer metadata**. Runtime behaviour is unverified (`REF-004`), so every "parity" statement below means "requirement understood from documentation", not "observed in TSplus".

**Evidence rule:** a row changes status only with the evidence named in its acceptance field. A UI screen, a schema, a design document or a merged scaffold is not acceptance.

**Status drift:** the per-row states in §1 and the lab notes below are the 2026-12-05 snapshot. Current row states live in `docs/FEATURE_MATRIX.md`; the phased task order lives in `docs/PARITY_EXECUTION_PLAN_FA.md`.

---

## 0. Reader contract

- **E0** — implementable on this single Windows 11 host now (code + automated or local real-host evidence; no external service).
- **E1** — **lab-conditional**, now available. `NP-LAB-BASE` runs Windows Server 2022 Evaluation (Desktop Experience, index 2) with `RDS-RD-Server` installed, WinRM up and a `clean-os` checkpoint taken 2026-12-07. Two concurrent independent RDP sessions were demonstrated (`labuser1`, `labuser2`, both Active) in RDS grace; **do not re-run them or restore `clean-os`** (that restore left the grace key absent; the next RDP logon would start a fresh grace). Lab work is limited by the evaluation licence (≈180 days, no CALs), a 1.5 GB startup / 1 GiB currently assigned guest, and a 7.9 GB host, so run one VM at a time. Docker is not running; a real guacd sidecar still needs setup.
- **E2** — needs a certificate, signing key, physical device or licensed media/driver. Authenticode needs a **CA-issued** certificate; a self-signed certificate is lab-only and is not a release signature.
- **E3** — needs an external service, tenant, feed, licence or attribution (IdP/AD, EDR, SMTP credentials or a local sink, DB-IP Lite/MaxMind data, Office, RDS CALs for production).
- **Effort:** S ≤ 1 day, M ≈ 2–5 days, L ≈ 1–3 weeks, XL > 3 weeks for one focused engineer. These are engineering estimates, not commitments.

A card can be **partly E0 and partly E1/E2/E3**. The implementation is split so the E0 part is not held hostage by the lab/external part, and the matrix row stays `BLOCKED` until the lab/external part has evidence. "Lab-possible" is not "done"; the VM is off and has no current installed OS; the VM has an installed Server 2022 eval image and is Off.

---

## 1. Coverage ledger — 43/43 rows mapped

| # | Row | Matrix state | Card(s) | Wave | Environment | Effort |
|---:|---|---|---|---|---|---|
| 1 | AUTH-008 | DISCOVERED | P-015 | 5 | E0 + E1 | L |
| 2 | AUTH-009 | IN_PROGRESS | P-034, P-035, P-036 | 2–4 | E0 (mock) + E3 (real IdP) | XL |
| 3 | REF-011 | BLOCKED | P-034, P-035, P-036 | 2–4 | E0 (mock) + E3 (AD/SAML) | XL |
| 4 | SEC-002 | BLOCKED | P-002 | 1 (running) | E0 | M |
| 5 | SEC-003 | BLOCKED | P-002, P-025 | 1 + external lane | E0 code + external DB-IP/MaxMind | M |
| 6 | SEC-005 | BLOCKED | P-010 | 5 | E0 | M |
| 7 | SEC-006 | BLOCKED | P-030 | 5 | E0 posture + E3 parity | M / XL |
| 8 | SEC-007 | BLOCKED | P-031 | 5 | E0 read-only + E1 changes | M |
| 9 | SEC-012 | BLOCKED | P-016 | 3 | E0 app-key + E2 Authenticode | L |
| 10 | SEC-013 | IN_PROGRESS | P-032 | 2 | E0 + E3 pentest | S/M |
| 11 | REF-014 | BLOCKED | P-033 (epic) + P-002/P-010/P-030/P-031/P-016 | 2–5 | E0 + E3 | XL |
| 12 | ENF-004 | BLOCKED | P-040, P-042 | 2 + 5 | E0 code + E1 acceptance | XL |
| 13 | ENF-005 | BLOCKED | P-014 | lab lane | E1 lab (OS install) | L |
| 14 | ENF-006 | BLOCKED | P-040, P-042 | 2 + 5 | E0 code + E1 acceptance | L |
| 15 | ENF-009 | BLOCKED | P-020 | lab lane | E1 lab (OS+RDS) + E3 CALs | XL |
| 16 | ENF-010 | BLOCKED | P-021 | lab lane | E1 lab (RAM/disk/policy blocked) | XL |
| 17 | HOST-009 | BLOCKED | P-041 | 3 | E0 partial + E1 full | XL |
| 18 | HOST-010 | BLOCKED | P-022, P-023 | lab/external lane | E2 CA cert + E1 lab | M |
| 19 | REF-016 | BLOCKED | P-020 | lab lane | E1 lab + E3 CALs | XL |
| 20 | SES-007 | TESTED | P-011 | done | E0 | M |
| 21 | TR-003 | BLOCKED | P-050 | 3 | E0 (fake guacd) + E1 (real) | XL |
| 22 | TR-005 | BLOCKED | P-052 | 4 | E0 partial + E1 network | XL |
| 23 | TR-006 | BLOCKED | P-053 | 4 | E0 | L |
| 24 | TR-007 | BLOCKED | P-054, P-051 | 5 | E2 driver + E1 | M partial / XL full |
| 25 | REF-005 | BLOCKED | P-055, P-051 | 5 | E2/E3 | XL |
| 26 | REF-007 | BLOCKED | P-071 | 5 | E0 partial + E2 native | L/XL |
| 27 | REF-008 | BLOCKED | P-056, P-053 | 5 | E0 preview + E1/E2 virtual camera | L partial / XL full |
| 28 | REF-010 | IN_PROGRESS | P-053, P-057, P-012 | 4 | E0 partial + E1 drive | XL aggregate |
| 29 | SES-010 | IN_PROGRESS | P-060 | 3 | E0 partial + E1 HA | XL |
| 30 | OPS-006 | IN_PROGRESS | P-060 | 3 | E0 partial + E1 HA | XL |
| 31 | REF-009 | IN_PROGRESS | P-060 | 3 | E0 partial + E1 HA | XL |
| 32 | OPS-007 | DISCOVERED | P-003 | 1 (running) | E0 + external creds/local sink | M |
| 33 | REF-004 | BLOCKED | P-024 | lab lane | E1 lab (OS install) | L |
| 34 | REF-019 | BLOCKED | P-065 | lab/external lane | E1 lab + external | L |
| 35 | UI-011 | IN_PROGRESS | P-013 | 3 | E0 + E2 devices | M |
| 36 | COMP-003 | IN_PROGRESS | P-064 | 4 | E0 partial + E3 Office | L |
| 37 | COMP-004 | IN_PROGRESS | P-020 | lab lane | E1 lab (environment ready; agent not run) | XL |
| 38 | PERF-002 | BLOCKED | P-062 | 3 | E0 NetPlus + E1 comparison | M |
| 39 | PERF-003 | BLOCKED | P-063 | 5 | E0 + E1 | M |
| 40 | REF-006 | IN_PROGRESS | P-012 | 4 | E0 + E3 scanner | L |
| 41 | REF-013 | IN_PROGRESS | P-058 | 4 | E0 + E2 devices | M |
| 42 | REF-017 | IN_PROGRESS | P-070 | 4 | E0 partial + E2 signing | L |
| 43 | REF-018 | IN_PROGRESS | P-016, P-022, P-023 | 3 + lab | E0 + E1 lab + E2 CA cert | XL |

**Count: 43/43.** No row is unassigned. No row is marked complete by this document.

---

## 2. Wave plan and strict ownership

### Wave 1 — running now (unchanged)

P-001, P-002, P-003, P-004, P-005. The existing `.project-state/PARITY_PROGRAM.md` rows and owners stay intact. This roadmap assumes P-002 merges `006_*` and P-003 merges `007_*`, but does not claim they have.

### Wave 2 — first implementable wave after Wave 1

| Card | Scope | Owner role | Exclusive file set | Depends on | Merge gate |
|---|---|---|---|---|---|
| **P-040** | AppContainer launch adapter + AppContainer file boundary; PROBE-01 adversarial app; honest `fileBoundary: "appcontainer"` only when measured | `isolation` implementer | `apps/host-agent/src/appcontainer.ts` (new), `apps/host-agent/src/isolation.ts`, `packages/shared/src/isolation.ts`, `tests/windows/appcontainer.test.ts` (new), `tests/unit/appcontainer-policy.test.ts` (new) | P-002 not required; P-001 not required | typecheck; unit; opt-in Windows probe denies file/registry/shell/network per policy; real Win32 app still launches; no claim of RDS isolation; `ENF-004`/`ENF-006` stay BLOCKED until E1 |
| **P-034** | LDAP/Active Directory bind, search, group→role mapping, JIT provisioning, admin config, fail-closed | `identity-directory` implementer | `apps/api/src/auth/directory/ldap.ts` (new), `apps/api/src/auth/directory/types.ts` (new), `apps/api/src/routes/auth-directory.ts` (new), `apps/api/src/routes/admin-directory.ts` (new), `packages/shared/src/auth-directory.ts` (new), `apps/web/src/pages/admin/IdentityProvidersPage.tsx` (new), migration allocated by integrator, `tests/unit/ldap-*.test.ts`, `tests/integration/ldap.test.ts` | P-002 not required; app.ts/config.ts registration by integrator | mock LDAP integration passes; injection filter escaping tested; group mapping tested; secret encrypted; real AD remains E3; `AUTH-009`/`REF-011` stay IN_PROGRESS/BLOCKED |
| **P-011** | Session shadowing with consent/notification, read-only observer, audit, no hidden mode | `session-shadow` implementer | `apps/api/src/services/session-observer.ts` (new), `apps/api/src/ws/session-sockets.ts`, `apps/api/src/ws/gateway.ts` (shadow section), `apps/api/src/routes/admin-sessions.ts`, `packages/shared/src/protocol.ts` (shadow messages), `apps/web/src/pages/admin/AdminSessionsPage.tsx`, `apps/web/src/pages/SessionPage.tsx` (observer mode), `tests/integration/shadowing.test.ts` (new), `tests/unit/shadow-policy.test.ts` (new) | P-001 session shell merged | owner sees notice; observer input rejected; org isolation; audit start/end; auto-expiry; axe; no agent edit |
| **P-032** | Maintained CVE/SBOM programme in CI: audit, OSV, SBOM refresh/diff, exception file, schedule | `supply-chain` implementer | `.github/workflows/ci.yml`, `scripts/release/generate-sbom.mjs`, `docs/SBOM.json`, `docs/DEPENDENCY_INVENTORY.md`, `docs/THIRD_PARTY_LICENSES.md`, `docs/SECURITY_FINDINGS.md` | none | CI fails on high/critical without an approved exception; SBOM diff artifact; no secret; `SEC-013` moves to TESTED only after a green scheduled run, pentest still E3 |

### Wave 3 — enterprise operations and transport foundations

| Card | Scope | Owner role | Exclusive file set | Depends on | Merge gate |
|---|---|---|---|---|---|
| **P-041** | Session 0 service + per-user session worker; service lifecycle; worker crash recovery | `windows-service` implementer | `apps/host-agent/src/service.ts` (new), `apps/host-agent/src/worker.ts` (new), `apps/host-agent/src/index.ts`, `apps/host-agent/src/config.ts`, `installer/windows/NetPlus-HostAgent.wxs`, `installer/windows/scripts/*`, `installer/windows/NetPlus-Beta.iss` | P-040 for restricted worker profile | service install/start/stop/uninstall on this host; worker in the interactive user session; no Session 0 capture; reboot test; clean VM remains P-023 |
| **P-060** | Multi-instance coordination, host→instance routing, session failover, gateway health; no live migration | `farm` implementer | `apps/api/src/services/coordination.ts` (new), `apps/api/src/services/agent-hub.ts`, `apps/api/src/ws/gateway.ts` (routing section), `apps/api/src/services/sessions.ts`, `apps/api/src/routes/hosts.ts`, migration allocated, `scripts/farm/*` (new), `docs/FARM_SETUP_GUIDE_FA.md` | P-011 merged (shares `ws/gateway.ts`) | two API instances on localhost; agent on A, launch via B; kill A, agent reconnects to B; no split-brain; session reconnect; `SES-010`/`OPS-006`/`REF-009` may move to TESTED only for single-host HA, not full parity |
| **P-016** | Signed update manifest (Ed25519), verification, staged agent update, rollback, key rotation; no Authenticode claim | `update` implementer | `packages/shared/src/update-manifest.ts` (new), `scripts/release/sign-update.mjs` (new), `apps/api/src/services/updates.ts` (new), `apps/api/src/routes/updates.ts` (new), `apps/host-agent/src/updater.ts` (new), `apps/electron-client/src/updater.mjs` (new), `tests/unit/update-manifest.test.ts` (new), `tests/integration/updates.test.ts` (new) | P-041 for service-safe restart; P-016 can ship verifier before updater | tamper/wrong key/expired/rollback-floor rejected; happy path on this host; previous version restorable; `SEC-012` stays BLOCKED until real update channel acceptance; Authenticode P-022 |
| **P-035** | SAML 2.0 SP: signed assertions, audience/recipient/time checks, replay cache, ACS, metadata | `identity-saml` implementer | `apps/api/src/auth/directory/saml.ts` (new), `apps/api/src/routes/auth-saml.ts` (new), `apps/api/src/routes/admin-directory.ts` (SAML section, after P-034 merges), `packages/shared/src/auth-directory.ts` (SAML section), `tests/unit/saml-*.test.ts`, `tests/integration/saml.test.ts` | P-034 merged (owns `admin-directory.ts` first) | local `saml-idp` mock; signature wrapping/replay rejected; group mapping; no commercial IdP claim |
| **P-050** | RDP M3: target model, ticket route, WS route with Origin check, vendored Guacamole JS client, capability stays false until real guacd/RDS | `rdp` implementer | `apps/api/src/transport/rdp-gateway/*`, `apps/api/src/routes/rdp.ts` (new), `apps/api/src/ws/rdp.ts` (new), migration allocated, `apps/web/src/pages/RdpSessionPage.tsx` (new), `apps/web/src/vendor/guacamole/*` (new), `tests/transport/rdp-route.test.ts` (new) | P-060 not required; guacd 1.6.x on a Linux/WSL/Docker sidecar (E1) | fake-guacd route/client E2E; one-time ticket; origin checks; no pixel claim without real guacd; `TR-003` stays BLOCKED |
| **P-013** | Accessibility: all admin routes, keyboard-only, focus, live regions, reduced motion, 200% zoom | `accessibility` implementer | `tests/e2e/accessibility.spec.ts`, `apps/web/src/components/*` (a11y only), `docs/ACCESSIBILITY_AUDIT.md` | P-011 merged (SessionPage token) | axe 0 serious/critical on all routes; keyboard-only script; no screen-reader claim without E2 |
| **P-062** | Input-to-photon harness for NetPlus transport; P50/P95/P99; no RDP/TSplus comparison until lab | `performance` implementer | `scripts/bench/input-latency.mjs` (new), `tests/bench/*` (new), `apps/web/src/lib/perf.ts` (new), `docs/PERFORMANCE_REPORT.md` | P-001 merged | reproducible JSON/CSV; marker-based measurement; explicit "NetPlus only" label; `PERF-002` stays BLOCKED for comparative baseline |

### Wave 4 — media, devices, compatibility

| Card | Scope | Owner role | Exclusive file set | Depends on | Merge gate |
|---|---|---|---|---|---|
| **P-052** | WebRTC product path: agent encoder, RTP bridge, authenticated signaling, ICE/TURN config, fallback | `webrtc` implementer | `apps/host-agent/src/webrtc/*` (new), `apps/api/src/transport/webrtc/*`, `apps/api/src/ws/gateway.ts` (WebRTC section), `packages/shared/src/protocol.ts` (WebRTC section), `apps/web/src/pages/SessionPage.tsx` (video mode), `apps/web/src/lib/webrtc.ts` (new), `tests/unit/webrtc-signal.test.ts`, `tests/e2e/webrtc.spec.ts` | P-060 merged (owns `ws/gateway.ts` before P-052); P-011 merged | real browser VP8 track; DTLS/ICE; ticket-bound; input data channel; WS fallback; TURN/TLS in E1; `TR-005` stays BLOCKED until product acceptance |
| **P-053** | Audio output: agent WASAPI loopback helper, PCM/Opus over binary WS, browser playback, mute/policy | `audio-out` implementer | `apps/host-agent/native/audio/*` (new), `apps/host-agent/src/audio.ts` (new), `apps/api/src/ws/gateway.ts` (audio section, after P-052), `apps/web/src/lib/audio.ts` (new), `apps/web/src/pages/SessionPage.tsx` (audio controls), `packages/shared/src/protocol.ts` (audio section) | P-052 merged (owns ws/SessionPage before P-053) | audible app audio in browser; mute; policy; bandwidth cap; no virtual driver claim; `TR-006` moves to TESTED only for output redirection |
| **P-057** | Image and HTML clipboard redirection with size/type limits and policy | `clipboard` implementer | `apps/host-agent/src/clipboard-image.ts` (new), `packages/shared/src/clipboard.ts` (new), `apps/web/src/lib/clipboard.ts` (new), `apps/web/src/pages/SessionPage.tsx` (clipboard section, after P-053), `tests/unit/clipboard-image.test.ts`, `tests/windows/clipboard-image.test.ts` | P-053 merged (owns SessionPage before P-057) | PNG/CF_DIB and CF_HTML round trip; oversize rejected; policy honored; no arbitrary CF formats |
| **P-012** | File transfer hardening: progress, cancel, resume, per-org quota, retention, DLP/AV hook, admin browser | `file-transfer` implementer | `apps/api/src/services/file-transfer.ts`, `apps/api/src/services/file-transfer-tokens.ts`, `apps/api/src/routes/file-transfers.ts`, `apps/host-agent/src/file-transfer.ts`, `packages/shared/src/files.ts`, `apps/web/src/pages/SessionPage.tsx` (dialog, after P-057), migration allocated | P-057 merged (SessionPage token); P-002/P-003 merged | resume/cancel idempotent; quota; retention sweeper; AV hook fails closed when configured; no drive-letter claim; `REF-006` stays IN_PROGRESS until real app file dialog acceptance |
| **P-036** | Entra/OIDC hardening: tenant allowlist, group/role claims, SLO/back-channel logout, refresh policy | `identity-oidc` implementer | `apps/api/src/auth/oidc.ts`, `apps/api/src/routes/auth-oidc.ts`, `apps/api/src/routes/admin-directory.ts` (OIDC section, after P-035), `packages/shared/src/schemas.ts` (OIDC schemas), `tests/unit/oidc-config.test.ts`, `tests/integration/oidc.test.ts` | P-035 merged (owns `admin-directory.ts` before P-036) | mock IdP: wrong tenant/audience/nonce rejected; group mapping; SLO; commercial tenant remains E3 |
| **P-064** | Compatibility matrix: .NET/WPF/WinForms, Office, Electron, single-instance, UWP/Store resolver | `compatibility` implementer | `tests/compat/*` (new), `test/fixtures/apps/*` (new), `apps/host-agent/src/inventory.ts`, `apps/host-agent/src/launch-resolver.ts` (new), `docs/COMPATIBILITY_MATRIX.md` | P-041 merged (worker context) | reproducible matrix; UWP Notepad resolver fixes `no_visible_window` or stays honest; Office requires E3 licence; no universal compatibility claim |
| **P-070** | Electron parity: admin mode, multi-window sessions, print/tray/deep links, auto-update consumer | `electron` implementer | `apps/electron-client/src/*`, `apps/electron-client/package.json`, `apps/electron-client/build/*`, `tests/e2e/electron.spec.ts` | P-016 merged (updater API); P-022 for signing | packaged E2E; admin route; print IPC; tray; unsigned disclosure; `REF-017` stays IN_PROGRESS |
| **P-058** | Mobile/QR handoff: QR to session, PWA deep link, mobile viewport/gesture polish | `mobile` implementer | `apps/web/src/pages/PortalPage.tsx`, `apps/web/src/pages/MySessionsPage.tsx`, `apps/web/src/lib/qr.ts` (new), `packages/shared/src/mobile.ts` (new), `tests/e2e/mobile-qr.spec.ts` | P-013 merged (web a11y token) | QR resolves to a one-time session URL; expires; physical-device acceptance E2; `REF-013` stays IN_PROGRESS |

### Wave 5 — hardening and residual enterprise

| Card | Scope | Owner role | Exclusive file set | Depends on | Merge gate |
|---|---|---|---|---|---|
| **P-042** | Adversarial isolation: restricted identity, Open/Save dialogs, shell namespace, cross-user files, RDS sessions | `isolation-lab` implementer | `apps/host-agent/src/isolation.ts` (adversarial section), `tests/windows/isolation-adversarial.test.ts` (new), `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md` | P-040 merged; E1 lab | probe app cannot read another user's files, run shell, or escape desktop; AppContainer boundary measured; `ENF-004`/`ENF-006` only then move to VERIFIED |
| **P-010** | Trusted devices: registration, step-up MFA, revocation, risk signals, per-org policy | `security-devices` implementer | `apps/api/src/security/trusted-devices.ts` (new), `apps/api/src/routes/admin-security.ts` (new device file; P-002 owns `admin-security-network.ts`), `apps/api/src/routes/auth.ts` (login step-up), `packages/shared/src/security-policy.ts` (device section), `apps/web/src/pages/admin/SecurityPage.tsx` (device section), migration allocated | P-002 merged (owns security files first); P-040 not required | unknown device requires MFA; revocation immediate; cookie theft risk documented; audit; no lockout without recovery |
| **P-030** | Defender/EDR posture: read-only Defender status and ASR/controlled-folder posture; vendor adapter interface; no ransomware guarantee | `security-edr` implementer | `apps/api/src/security/posture/*` (new), `apps/api/src/routes/admin-security.ts` (posture section, after P-010), `apps/host-agent/src/security-posture.ts` (new), `apps/web/src/pages/admin/SecurityPage.tsx` (posture section, after P-010), `tests/unit/security-posture.test.ts` | P-010 merged; E3 for vendor | real Defender status on this host; honest "not a guarantee"; `SEC-006` stays BLOCKED for parity |
| **P-031** | Windows Firewall posture: declarative rules, readback/drift, installer-owned changes only | `security-firewall` implementer | `installer/windows/scripts/*` (firewall section), `apps/host-agent/src/firewall-posture.ts` (new), `apps/api/src/routes/admin-security.ts` (firewall section, after P-030), `docs/NETWORK_PORTS.md` | P-030 merged; E1 for changes | read-only effective rules; drift report; no runtime public-port opening; lab change/rollback |
| **P-015** | Windows local accounts: optional execution identity, DPAPI-sealed credential, launch-as-user, cleanup | `windows-accounts` implementer | `apps/api/src/services/windows-accounts.ts` (new), `apps/api/src/routes/admin-identity.ts` (link section), `apps/host-agent/src/process.ts`, `apps/host-agent/src/isolation.ts` (identity section, after P-042), migration allocated, `tests/windows/windows-accounts.test.ts` | P-042 merged (owns isolation.ts before P-015); E1 for multi-session | `whoami` proves identity; no plaintext password; offboarding disables account; session isolation E1; `AUTH-008` stays DISCOVERED until real |
| **P-051** | RDP device channels: print, audio, microphone, drive through guacd; Ghostscript/legal gate | `rdp-channels` implementer | `apps/api/src/transport/rdp-gateway/*`, `apps/api/src/services/printing.ts` (new), `apps/api/src/routes/rdp.ts`, `apps/web/src/pages/RdpSessionPage.tsx`, `apps/web/src/lib/rdp-devices.ts` (new) | P-050 merged; E1 RDS; E3 licence | real printed PDF; audible audio; working mic; mounted drive; no AGPL bundling without legal review; `TR-006`/`TR-007`/`REF-005` stay BLOCKED until each |
| **P-054** | Microphone: browser capture + transport; honest "speaker playback" partial; real app mic needs signed virtual audio device | `audio-in` implementer | `apps/host-agent/native/audio-input/*` (new), `apps/host-agent/src/audio-input.ts` (new), `apps/web/src/lib/mic.ts` (new), `apps/web/src/pages/SessionPage.tsx` (mic section, after P-012) | P-053 merged; E2 driver | getUserMedia consent; mute; no background capture; real app mic remains E2; `TR-007` stays BLOCKED |
| **P-055** | Printing: virtual printer/PDF pipeline, job model, delivery, cleanup | `printing` implementer | `apps/api/src/services/printing.ts` (new), `apps/api/src/routes/printing.ts` (new), `apps/host-agent/src/printing/*` (new), `apps/web/src/pages/SessionPage.tsx` (print section, after P-054), migration allocated | P-051 or E2 driver; Ghostscript decision | real app print to PDF; job limits; spool cleanup; licence recorded; no fake print button; `REF-005` stays BLOCKED until |
| **P-056** | Webcam preview: MediaFoundation capture → browser; app-level virtual camera remains E2 | `camera` implementer | `apps/host-agent/native/camera/*` (new), `apps/host-agent/src/camera.ts` (new), `apps/web/src/lib/camera.ts` (new), `apps/web/src/pages/SessionPage.tsx` (camera section, after P-055) | P-053 merged; E2 for virtual camera | preview works; consent/indicator; no app-level claim; `REF-008` stays BLOCKED |
| **P-063** | WebRTC codec/benchmark harness: VP8/H.264 if licensed, P50/P95, bitrate, CPU | `performance-webrtc` implementer | `scripts/bench/webrtc/*` (new), `tools/webrtc-poc/results/*`, `docs/BENCHMARK_METHODOLOGY.md` | P-052 merged; E1 network | reproducible runs; codec licence recorded; no RDP comparison until P-050; `PERF-003` only TESTED for the implemented codec |
| **P-071** | Secured folder sharing: browser shared folder + audit; true client folder mapping needs native/WebDAV | `folders` implementer | `apps/api/src/services/shared-folders.ts` (new), `apps/api/src/routes/shared-folders.ts` (new), `apps/host-agent/src/shared-folder.ts` (new), `apps/web/src/pages/SessionPage.tsx` (folder section, after P-056), migration allocated | P-012 merged; E2 for native mapping | browser upload/download/list; ACL; quota; no drive-letter claim; `REF-007` stays BLOCKED |
| **P-037** | Adjacent, not counted in 43: backup encryption, retention, scheduling, restore drill | `backup` implementer | `scripts/backup/*`, `apps/api/src/routes/system.ts` (backup section), `docs/BACKUP_RESTORE_GUIDE.md` | P-003 merged (settings pattern) | encrypted dump; retention policy; scheduled task; restore into throwaway DB; no secret in logs |

### Lab-conditional lane — lab VM now bootable

`NP-LAB-BASE` runs Windows Server 2022 Evaluation with `RDS-RD-Server`, a `clean-os` checkpoint (2026-12-07) and two lab users. It is evaluation-grade: no CALs, one standalone host, no deployment/connection broker. Host 7.9 GB RAM; keep one VM at a time. Matrix rows stay BLOCKED until evidence; "lab-possible" is not "tested".

| Card | Scope | Lab constraint | Unlock action | Evidence required |
|---|---|---|---|---|
| **P-014** | AppLocker/WDAC deployment + effective-policy readback (`ENF-005`) | OS install + snapshot; WDAC self-signed lab-only | Install Server Eval; snapshot; audit mode; deploy; revert | Test app blocked; signed/approved app allowed; `Get-AppLockerPolicy -Effective`; rollback |
| **P-020** | RDS multi-user sessions + CALs (`ENF-009`, `REF-016`, `COMP-004`) | existing Server 2022 Eval VM with RDS in grace; do not re-run RDP proof sessions or restore clean-os; production CALs E3 | use the existing Eval/RDS lab; record grace/CAL state; agent-on-Server console test | 2 concurrent users (historical), agent launch/capture, CAL state |
| **P-021** | VM isolation for high-risk apps (`ENF-010`) | 8 GB host, ~10.5–12 GB disk, nested disabled; reset-based isolation needs a licensed disposable VM (E3) | design adapter; assess capacity; provision only with a licensed environment | app isolated; network policy; **no snapshot reset on the eval VM** |
| **P-023** | Clean-VM install/upgrade/uninstall matrix (`HOST-010`, `REF-018`) | existing Server 2022 Eval VM; x64 0.1.0/0.1.1 MSIs; no snapshot reset | install; reboot; upgrade; repair; uninstall; record JSON | Install log, service state, data retention, uninstall residue |
| **P-024** | TSplus runtime behavioural analysis (`REF-004`) | existing Eval VM; TSplus trial **not authorized** in this pass; a fresh disposable VM is preferred over restoring clean-os | install trial only with written authorization; record workflows/perf; no activation bypass | Workflow screenshots; perf baseline; no activation bypass |

### External / certificate / hardware lane — matrix rows stay BLOCKED until evidence

| Card | Scope | Missing resource | Unlock action | Evidence required |
|---|---|---|---|---|
| **P-022** | Authenticode signing/timestamping (`HOST-010`, `REF-018`, `REF-017`) | CA-issued code-signing certificate | Obtain OV/EV cert; sign + RFC3161 timestamp; self-signed is lab-only | `Get-AuthenticodeSignature` Valid; SmartScreen behaviour recorded, not bypassed |
| **P-025** | Real GeoIP database acceptance (`SEC-003`) | DB-IP Lite or MaxMind data + attribution | Operator uploads DB-IP Lite (CC BY 4.0) or GeoLite2 under its terms | Known-IP country test; unknown handling; no bundled guessed data |
| **P-026** | Live SMTP/webhook delivery (`OPS-007`) | Operator credentials or local sink | Configure SMTP creds or MailHog/smtp4dev | Delivery log; retry; no secret leak |
| **P-027** | Physical mobile/authenticator acceptance (`REF-013`, `AUTH-010`) | Devices | Device lab | Real passkey; mobile session; IME/touch |
| **P-033** | Advanced Security parity epic (`REF-014`) | P-002/P-010/P-030/P-031/P-016 + runtime baseline | Merge components; run P-024 | Row-by-row evidence; no aggregate parity claim |
| **P-065** | Full parity audit (`REF-019`) | P-024 + all rows | Independent audit | Evidence per row; honest denominator |

---

## 3. Ownership rules and hot files

### 3.1 Integrator-reserved files

These files are edited **only by the integrator** for Wave 2+ after a card's own files merge. Wave 1 cards P-001/P-002/P-003 are already editing some of them under their running scope; that is not a precedent for Wave 2+. Cards submit a one-line registration request; they do not edit these:

- `apps/api/src/app.ts` — route registration.
- `apps/api/src/config.ts` — env schema and `RuntimeConfig`.
- `packages/shared/src/index.ts` — exports.
- `apps/web/src/App.tsx` — routes.
- `apps/api/migrations/*` — numbers and ordering.
- `package.json`, `pnpm-lock.yaml` — dependency changes.
- `docs/FEATURE_MATRIX.json`, `docs/FEATURE_MATRIX.md`, `docs/REQUIREMENTS_TRACEABILITY.csv` — status updates only with evidence.

### 3.2 Hot-file token order

Only the card holding the token may edit the file. The token passes after the card merges and the integrator confirms.

| Hot file | Token order |
|---|---|
| `apps/web/src/pages/SessionPage.tsx` | P-011 → P-052 → P-053 → P-057 → P-012 → P-054 → P-055 → P-056 → P-071 |
| `apps/api/src/ws/gateway.ts` | P-011 → P-060 → P-052 → P-053 |
| `apps/host-agent/src/agent.ts` | P-041 → P-052 → P-053 → P-056 |
| `apps/host-agent/src/isolation.ts` | P-040 → P-042 → P-015 |
| `apps/api/src/routes/admin-security.ts` | P-010 → P-030 → P-031 (new file; P-002 owns `admin-security-network.ts`) |
| `apps/api/src/routes/admin-security-network.ts` | P-002 only |
| `apps/api/src/routes/admin-sessions.ts` | P-011 → P-060 |
| `apps/api/src/routes/system.ts` | P-003 → P-037 (backup section) |
| `apps/api/src/routes/admin-directory.ts` | P-034 → P-035 → P-036 |
| `packages/shared/src/protocol.ts` | P-011 → P-060 → P-052 → P-053 → P-057 |
| `packages/shared/src/security-policy.ts` | P-002 → P-010 |
| `apps/web/src/pages/admin/SecurityPage.tsx` | P-002 → P-010 → P-030 → P-031 |

### 3.3 Migration allocation

- Reserved by Wave 1: P-002 = `006_*`, P-003 = `007_*`.
- Cards must **not** choose numbers. The integrator allocates the next free number at merge time.
- Each migration must be additive, idempotent where possible, checksum-stable, and tested against a migrated and a fresh database.
- Do not edit an already-merged migration; add a new one.

### 3.4 Branch and worktree rules

- One card = one branch/worktree. Conflicting hot-file cards are serialised by the token table.
- Read-only reviewers may run in parallel.
- The full integration suite drops `netplus_test`; the parent serialises `pnpm test`. Cards run targeted tests only.
- No card commits secrets, signing keys, customer data or real IP/geo samples.

---

## 4. Detailed gap register — 43 rows

Each block gives: current state, exact missing artifact, approach, dependencies/licence, ownership, acceptance/evidence, effort, environment.

### 4.1 Identity and federation (3 rows)

#### AUTH-008 — Windows local account integration — DISCOVERED
- **Current:** portal identities (`users`) are separate from the Windows execution identity. The agent launches as the signed-in user. `docs/KNOWN_LIMITATIONS.md` §22; `specs/002-identity-authentication`.
- **Missing:** no `windows_identity` table/link, no provisioning, no DPAPI-sealed credential, no `CreateProcessWithLogonW`/`LogonUser` launch path, no offboarding cleanup, no execution-mode field on applications.
- **Approach:** optional per-app `executionMode: "portal" | "windows-user"`. Provision `np_u_<shortid>` local user with a random 32-byte password; seal on the agent with DPAPI; the server stores only a reference/status, never the password. Launch with a restricted token, a private desktop, a per-user profile and a per-session ACL. Disable/delete on user suspension. Never accept a Windows password from the browser.
- **Deps/licence:** Windows APIs via existing `koffi` (MIT); existing DPAPI `secret-store.ts`; no new dependency.
- **Ownership:** `apps/api/src/services/windows-accounts.ts` (new), `apps/api/src/routes/admin-identity.ts`, `apps/host-agent/src/process.ts`, `apps/host-agent/src/isolation.ts` (identity section, after P-042), migration, `tests/windows/windows-accounts.test.ts` (new).
- **Acceptance/evidence:** real local-user launch with `whoami` output matching; no plaintext password in DB/log/config; suspended user cannot launch; account disabled on offboarding; profile cleanup. Multi-user independent sessions require P-020.
- **Effort:** L. **Environment:** E0 code; E1 for multi-session. Stays DISCOVERED until real launch evidence.

#### AUTH-009 — AD/LDAP/Entra/SAML/OIDC SSO — IN_PROGRESS
- **Current:** generic OIDC Authorization Code + PKCE is implemented and tested against a loopback mock IdP (`apps/api/src/auth/oidc.ts`, `routes/auth-oidc.ts`, `migration 004_oidc.sql`, `docs/OIDC_SSO.md`; 10 integration + 7 unit). No SAML, LDAP/AD, Entra tenant/group mapping, IdP-initiated login, SLO or commercial-IdP acceptance.
- **Missing:** `apps/api/src/auth/directory/*`, `routes/auth-directory.ts`, `routes/admin-directory.ts`, `directory_providers`/`external_group_mappings` tables, admin UI, group→role mapping, encrypted secrets, replay caches, SLO.
- **Approach:** a provider abstraction with three implementations. LDAP/AD: service bind, StartTLS/LDAPS, escaped search filters, group search, JIT provisioning, role mapping. SAML: SP metadata, signed assertion validation, audience/recipient/time checks, replay cache, ACS, SLO. Entra: OIDC with `tid` allowlist and `groups`/`roles` claim mapping. All fail closed when unconfigured.
- **Deps/licence:** `ldapts` (MIT) for LDAP; `@node-saml/node-saml` (MIT) for SAML; existing `jose`/OIDC stack; local test IdPs (`ldapjs` MIT server or `ldap-server-mock`; `saml-idp` MIT). Real AD/Entra requires E3.
- **Ownership:** P-034 (LDAP core + admin page), P-035 (SAML), P-036 (Entra/OIDC hardening). `admin-directory.ts` token order as above.
- **Acceptance/evidence:** mock LDAP bind/search/group mapping; injected filter rejected; SAML signature wrapping/replay/audience rejected; OIDC wrong tenant/nonce rejected; real AD/Entra tenant acceptance recorded separately. Matrix stays IN_PROGRESS until real IdP evidence.
- **Effort:** XL aggregate (LDAP M, SAML M, Entra/OIDC L). **Environment:** E0 with mocks; E3 for commercial acceptance.

#### REF-011 — AD SSO / SAML portal / Web Credentials — BLOCKED
- **Current:** same as AUTH-009; generic OIDC only.
- **Missing:** the full portal SSO surface: AD SSO, SAML portal, web credentials, IdP-initiated login, SLO, group/role mapping, admin configuration.
- **Approach:** delivered by P-034/P-035/P-036. No separate code path; the row closes only when the portal login page offers the configured providers and the acceptance evidence exists.
- **Deps/licence:** same as AUTH-009.
- **Ownership:** P-034/P-035/P-036; login page `apps/web/src/pages/LoginPage.tsx` is integrator-coordinated to avoid three editors.
- **Acceptance/evidence:** browser login through mock LDAP, mock SAML and mock OIDC; session established; role mapping; logout; audit. Real AD/SAML requires E3.
- **Effort:** XL. **Environment:** E0 mocks; E3 real.

### 4.2 Security and network (8 rows)

#### SEC-002 — IP blocking/allowlist/denylist — BLOCKED (Wave 1 P-002 running)
- **Current:** the committed tree has no IP policy. P-002's **uncommitted** work in this worktree already adds `apps/api/src/lib/ip.ts`, `apps/api/src/security/policy.ts`, `network-access.ts`, `routes/admin-security-network.ts`, migration `006_security_access_controls.sql`, a `SecurityPage.tsx` network section and unit/integration tests. It is not merged, reviewed or accepted; do not count it as done.
- **Missing:** review/merge; confirm the preHandler covers login, OIDC callback, session launch/reconnect and WebSocket upgrade; final admin acceptance, axe and evidence. The core evaluator already exists uncommitted.
- **Approach:** the uncommitted implementation parses IPv4/IPv6 CIDR, evaluates ordered allow/deny with loopback bootstrap bypass, resolves the real client IP through a trusted-proxy chain, enforces country policy, audits denials and requires explicit lockout confirmation. Verify the security properties, close the WS/upgrade gap if present, and do not add a hard-coded public bypass.
- **Deps/licence:** Node built-ins; no new dependency.
- **Ownership:** P-002: `apps/api/src/lib/ip.ts` (new), `apps/api/src/security/policy.ts` (new), `network-access.ts` (new), `routes/admin-security-network.ts` (new), `apps/web/src/pages/admin/SecurityPage.tsx`, migration `006_*`, `tests/unit/network-policy.test.ts`, `tests/integration/network-access.test.ts`.
- **Acceptance/evidence:** unit CIDR/mapped IPv6/precedence/malformed input; integration trusted/untrusted proxy; denied login audited; lockout confirmation; axe; merge review. The matrix row stays BLOCKED until this evidence is recorded.
- **Effort:** M. **Environment:** E0.

#### SEC-003 — Geographic access policies — BLOCKED (Wave 1 P-002 plumbing)
- **Current:** P-002's **uncommitted** `apps/api/src/security/geo.ts` provides an unavailable-by-default `GeoIpResolver`, a lazy MaxMind MMDB reader (`GEOIP_MMDB_PATH`) and fail-closed country policy plumbing; no real MMDB data or acceptance.
- **Missing:** operator-provided MMDB data + attribution, real-IP acceptance, admin warnings/status, and a licence note. ASN policy is not implemented; do not claim it. No bundled dataset.
- **Approach:** keep the resolver interface and `maxmind` lazy reader; the operator supplies a DB-IP Lite (CC BY 4.0) or GeoLite2 MMDB under its terms. Policy is allow/deny by country; `unknown` is fail-closed. Never invent mappings. Test with a small **clearly synthetic** MMDB fixture in unit tests; real acceptance uses an operator DB (P-025).
- **Deps/licence:** `maxmind` (MIT); DB-IP Lite (CC BY 4.0, attribution required) or GeoLite2 (MaxMind EULA; redistribution restricted). Do not commit the database or ship guessed ranges.
- **Ownership:** P-002: `apps/api/src/security/geo.ts`, `policy.ts`, `routes/admin-security-network.ts`, `SecurityPage.tsx`; P-025 data acceptance.
- **Acceptance/evidence:** known IP resolves correctly against the real DB; unknown handling; policy precedence with IP; audit; no DB file in Git; licence/attribution recorded. Matrix stays BLOCKED until real DB acceptance.
- **Effort:** M. **Environment:** E0 code; external data (DB-IP Lite/MaxMind).

#### SEC-005 — Trusted device policies — BLOCKED
- **Current:** absent. No device registry, no step-up, no revocation.
- **Missing:** `trusted_devices` table, device cookie/token, registration flow, step-up MFA on unknown device, revocation, per-org policy, risk signals, audit, admin UI.
- **Approach:** device id = 256-bit random value in an HttpOnly/SameSite cookie; server stores only a hash, label, first/last IP/UA, last seen, revoked_at. Unknown device + password requires TOTP/passkey before the session is issued. A device is bound to the user; changing IP/geo or user agent can force step-up. Admin can revoke all devices for a user. Cap devices per user; rotate on login; do not use fingerprinting as a secret.
- **Deps/licence:** Node crypto; no new dependency. Optional WebAuthn binding uses the existing `@simplewebauthn` stack.
- **Ownership:** P-010: `apps/api/src/security/trusted-devices.ts` (new), `routes/admin-security.ts` (device section), `routes/auth.ts` (step-up), `packages/shared/src/security-policy.ts`, `SecurityPage.tsx` (device section), migration, tests.
- **Acceptance/evidence:** first login from unknown device prompts MFA; trusted device skips only with valid cookie and policy; revoked device prompts again; stolen-cookie scenario documented and mitigated by risk step-up; audit; no lockout without recovery.
- **Effort:** M. **Environment:** E0.

#### SEC-006 — Ransomware risk mitigation / EDR — BLOCKED
- **Current:** absent. The security center lists missing controls; no false guarantee.
- **Missing:** `apps/api/src/security/posture/*`, agent posture collector, Defender status (real-time protection, controlled folder access, ASR rules), optional vendor adapter, admin UI, audit. No ransomware guarantee.
- **Approach:** read-only posture first: bounded PowerShell `Get-MpComputerStatus`, `Get-MpPreference` (ASR/controlled folder), surface in the security page with timestamps and a clear "not a guarantee" note. A vendor adapter interface (Microsoft Defender for Endpoint, CrowdStrike) requires tenant credentials (E3). Do not implement a home-grown ransomware "blocker" or claim protection.
- **Deps/licence:** Windows built-ins; vendor SDK/API under E3 terms. No new npm dependency for posture.
- **Ownership:** P-030: `apps/api/src/security/posture/*`, `routes/admin-security.ts` (posture section), `apps/host-agent/src/security-posture.ts`, `SecurityPage.tsx`, tests.
- **Acceptance/evidence:** real Defender status on this host; stale/offline posture shown as unknown; no claim of ransomware prevention; vendor integration separate E3 evidence.
- **Effort:** M for posture; XL for real EDR parity. **Environment:** E0 posture; E3 EDR. Matrix stays BLOCKED for parity.

#### SEC-007 — Windows Firewall integration — BLOCKED
- **Current:** the installer opens the LAN firewall via a LocalSubnet rule; there is no management API or drift readback.
- **Missing:** declarative rule set, effective-rule readback, drift report, installer-owned change path, admin UI, audit.
- **Approach:** do not mutate the production firewall from the web UI. Generate a signed/declared rule set at install time (API 8080 loopback, TLS 443, PostgreSQL loopback, agent outbound). Add a read-only posture endpoint using `Get-NetFirewallRule`/`Get-NetFirewallProfile`; show drift. Changes are installer/GPO only, with a revert script. Lab acceptance.
- **Deps/licence:** Windows built-ins; no new dependency.
- **Ownership:** P-031: `installer/windows/scripts/*` (firewall section), `apps/host-agent/src/firewall-posture.ts` (new), `routes/admin-security.ts` (firewall section), `docs/NETWORK_PORTS.md`.
- **Acceptance/evidence:** effective rules match the declared set; drift detected; public profile not opened by default; change/rollback in E1; audit. Matrix stays BLOCKED for full orchestration.
- **Effort:** M. **Environment:** E0 read-only; E1 changes.

#### SEC-012 — Signed update verification — BLOCKED
- **Current:** absent. `specs/020-update-system` is BLOCKED; installers are unsigned and build-only.
- **Missing:** canonical update manifest, Ed25519 signature, pinned public key, verification library, staged download, anti-rollback/expiry, service-safe apply, rollback, key rotation, tests.
- **Approach:** detached Ed25519 signature over canonical JSON (`version`, `channel`, `artifactUrl`, `sha256`, `size`, `minVersion`, `rollbackFloor`, `expiresAt`). Signing CLI uses an offline key; the product pins the public key. The updater verifies signature, hash, size, expiry and rollback floor before staging; atomic swap; keep the previous version; rollback command. No Authenticode claim; that is P-022.
- **Deps/licence:** Node `crypto` Ed25519; no new dependency.
- **Ownership:** P-016: `packages/shared/src/update-manifest.ts` (new), `scripts/release/sign-update.mjs` (new), `apps/api/src/services/updates.ts` (new), `routes/updates.ts` (new), `apps/host-agent/src/updater.ts` (new), `apps/electron-client/src/updater.mjs` (new), tests.
- **Acceptance/evidence:** tampered manifest/artifact, wrong key, expired manifest, rollback-floor violation all rejected; happy path updates and retains the previous version; rollback works; key-rotation procedure documented. Matrix stays BLOCKED until a real channel acceptance.
- **Effort:** L. **Environment:** E0 app-key; E2 Authenticode.

#### SEC-013 — SBOM and dependency security scan — IN_PROGRESS
- **Current:** CycloneDX 1.5 SBOM (147 production components in the current artifact; the matrix row still says 119, so reconcile before publishing), license inventory, point-in-time `pnpm audit --prod` 0 advisories. No maintained CI programme, no daily/weekly scan, no SBOM diff, no independent pentest.
- **Missing:** CI jobs, OSV scanner, scheduled run, dependency-update automation, exception file with owners/expiry, artifact retention, SBOM refresh on lockfile change, documented policy.
- **Approach:** add `pnpm audit --prod --audit-level high`, `osv-scanner` (Apache-2.0) or GitHub dependency review, SBOM regeneration + diff artifact, monthly schedule, Dependabot/Renovate, licence check, fail on high/critical unless a dated exception exists. Store no tokens. The independent pentest remains E3.
- **Deps/licence:** `osv-scanner` Apache-2.0; Syft/CycloneDX Apache-2.0; GitHub Actions.
- **Ownership:** P-032: `.github/workflows/ci.yml`, `scripts/release/generate-sbom.mjs`, `docs/SBOM.json`, `docs/DEPENDENCY_INVENTORY.md`, `docs/THIRD_PARTY_LICENSES.md`, `docs/SECURITY_FINDINGS.md`.
- **Acceptance/evidence:** green scheduled CI run; failing job on a synthetic high advisory; SBOM diff; exception file; no secret. Matrix moves to TESTED for the programme; pentest still missing.
- **Effort:** S/M. **Environment:** E0; pentest E3.

#### REF-014 — Advanced Security IP/geo/trusted device/hours/ransomware/firewall parity — BLOCKED
- **Current:** partial controls exist (brute-force/lockout, WebAuthn, recording, working-hours per app), but the Advanced Security parity set is incomplete.
- **Missing:** the aggregate product surface: IP, geo, trusted devices, user/group-wide hours, ransomware/EDR, firewall, signed updates, monitoring.
- **Approach:** this is an **epic**, not a single implementation. It closes only when P-002 (IP/geo), P-010 (devices), P-030 (posture/EDR), P-031 (firewall), P-016 (updates) and P-033 evidence are merged. Add a per-row parity table; no aggregate percentage.
- **Deps/licence:** as per component cards.
- **Ownership:** P-033 epic owner + component owners.
- **Acceptance/evidence:** each component row has its own evidence; the epic row remains BLOCKED until all are verified; runtime TSplus baseline (P-024) is still required for a parity claim.
- **Effort:** XL. **Environment:** E0 + E1 + E3.

### 4.3 Isolation and Windows execution (8 rows)

#### ENF-004 — OS-level restricted session/desktop/shell isolation — BLOCKED
- **Current:** measured primitives: restricted token, Job Object, private desktop, protected session DACL, approved-executable/AppLocker/WDAC document generation, fail-closed API/agent gate. `tests/windows/isolation.test.ts` 6/6; unit policy tests. No AppContainer adapter; app-only capture is not isolation.
- **Missing:** `apps/host-agent/src/appcontainer.ts` (new), AppContainer profile/capability SIDs, `STARTUPINFOEX` security-capabilities attribute, per-app profile binding, file-boundary reporting `"appcontainer"`, compatibility fallback policy, adversarial probe app, E1 restricted-user/RDS test.
- **Approach:** create an AppContainer profile per app/session (installer-provisioned if admin is required), grant ACLs to the session directory and the app's read/execute path, add only the capabilities the policy allows, launch with a restricted token + private desktop + Job Object, inherit no handles, block shell/Explorer. If an app cannot run in AppContainer, fail closed or mark it incompatible; never silently downgrade and call it isolation. Report the measured boundary, not the intended one.
- **Deps/licence:** existing `koffi` (MIT); Windows APIs; no new dependency.
- **Ownership:** P-040: `apps/host-agent/src/appcontainer.ts` (new), `apps/host-agent/src/isolation.ts`, `packages/shared/src/isolation.ts`, `tests/windows/appcontainer.test.ts`, `tests/unit/appcontainer-policy.test.ts`.
- **Acceptance/evidence:** PROBE-01 cannot read another user's files, write outside its session dir, start a shell, or access the interactive desktop; a normal Win32 app still launches; `fileBoundary: "appcontainer"` measured; E1 adversarial test. Matrix stays BLOCKED until E1.
- **Effort:** XL. **Environment:** E0 code + local probe; E1 full.

#### ENF-005 — AppLocker/WDAC child-process and executable control — BLOCKED
- **Current:** policy generation/validation only (`isolation-policy.ts`, 13 unit tests); no machine enforcement, signing, deployment or effective-policy readback.
- **Missing:** deployment scripts, audit-mode first, `Set-AppLockerPolicy`/WDAC CI policy, signed policy, `Get-AppLockerPolicy -Effective` readback, revert, test app.
- **Approach:** lab only. Generate AppLocker XML (publisher/hash/path rules) and a WDAC CI policy; deploy in audit mode; read back effective policy; test an unsigned app blocked and a signed/approved app allowed; revert snapshot. Never apply default-deny to the production workstation. WDAC signing requires E2.
- **Deps/licence:** Windows built-ins; code-signing cert for WDAC (E2).
- **Ownership:** P-014: `apps/host-agent/src/isolation-policy.ts` (deployment/readback section), `installer/windows/scripts/*`, `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md`.
- **Acceptance/evidence:** effective policy readback; test app blocked/allowed; rollback; lab snapshot. Matrix stays BLOCKED until E1/E2.
- **Effort:** L. **Environment:** E1 lab (OS install); E2 for WDAC (self-signed lab-only).

#### ENF-006 — NTFS ACL/filesystem restrictions and Open/Save dialog safety — BLOCKED
- **Current:** ACL-only boundary; per-session directory ACL; restricted token primitives. ACL-only does not isolate the same Windows user; dialog safety unproven.
- **Missing:** AppContainer/alternate identity boundary (P-040), dialog test matrix, shell namespace restrictions, drive-letter exposure audit, per-user profile, SACL/audit if needed.
- **Approach:** combine P-040's boundary with per-session ACLs; run the app under an identity that cannot read other users' profiles or arbitrary drives; test Open/Save dialogs in Notepad, Office (E3), and a Win32 probe; block access to `C:\Users\*`, `%APPDATA%` of other users, network shares and removable drives by policy. Do not claim "safe Open/Save" from an ACL alone.
- **Deps/licence:** Windows built-ins; existing `koffi`.
- **Ownership:** P-040 (boundary) + P-042 (adversarial/dialog); `apps/host-agent/src/isolation.ts`, `tests/windows/isolation-adversarial.test.ts`.
- **Acceptance/evidence:** restricted identity cannot browse another user's files or save outside the allowed directory; dialog tests recorded; E1. Matrix stays BLOCKED until E1.
- **Effort:** L. **Environment:** E0 code; E1 acceptance.

#### ENF-009 — Multi-user independent Windows sessions with RDS licensing — BLOCKED
- **Current:** Server 2022 Eval + `RDS-RD-Server` in grace; two concurrent RDP sessions observed 2026-12-07 03:44. No CALs, no broker/deployment, no per-user session worker; the NetPlus agent has not run on Server. The `clean-os` restore left the RDS grace key absent; the next RDP logon would start a fresh grace. Do not repeat it.
- **Missing:** production RDS deployment, CALs/licence server, session worker, per-user agent, multi-session capture/input, licence state recording.
- **Approach:** use the existing `NP-LAB-BASE` (Server 2022 Desktop Experience, RDS installed). Do **not** restore `clean-os` or re-run RDP sessions to re-prove two sessions. Install the agent service + worker (P-041) and test the console/agent path; per-user RDS sessions require the worker and CALs. Production needs a Windows Server licence + RDS CALs. No `termsrv.dll` patch, no activation bypass. Record grace/CAL state.
- **Deps/licence:** Windows Server 2022 Eval (lab) + production Server licence/RDS CALs (E3); P-041.
- **Ownership:** P-020: lab scripts, installer, worker integration; no production code bypass.
- **Acceptance/evidence:** 2 concurrent users, independent sessions, each launches only assigned apps, disconnect/reconnect, CAL state recorded. Matrix stays BLOCKED until the per-user worker and production CAL statement exist; the historical two-session RDP evidence is lab-only.
- **Effort:** XL. **Environment:** E1 lab (OS+RDS); E3 production CALs.

#### ENF-010 — VM isolation for high-risk apps — BLOCKED
- **Current:** no design or implementation. Phase 4 assessed the lab: 8 GB host, ~10.5–12 GB free disk, nested virtualization disabled, and snapshot reset on the evaluation VM is prohibited (it rewinds evaluation/RDS state). A licensed disposable VM is external cost.
- **Missing:** VM pool adapter, image lifecycle, network policy, broker integration, streaming from VM, snapshot reset on a licensed disposable VM, resource limits.
- **Approach:** design first: a `VmExecutionProvider` interface behind the existing launch gate; each high-risk app runs in a disposable Hyper-V VM with a restricted network and a licensed snapshot-reset lifecycle. Reuse the agent transport inside the VM. Do **not** implement the runtime adapter until a licensed, adequately sized lab exists; never use the evaluation VM for snapshot-reset isolation.
- **Deps/licence:** Hyper-V, Windows images, RAM/disk (E1 blocked); licensed disposable VM (E3); no new npm dependency.
- **Ownership:** P-021: `docs/VM_ISOLATION_DESIGN.md` (new), `apps/api/src/services/execution/vm-provider.ts` (new, interface only), lab scripts.
- **Acceptance/evidence:** high-risk app isolated; network denied by default; snapshot reset on a licensed disposable VM; no host file access. Matrix stays BLOCKED until that environment exists.
- **Effort:** XL. **Environment:** E1 blocked (RAM/disk/policy); E3 licensed VM.

#### HOST-009 — Windows service + per-user session worker — BLOCKED
- **Current:** WinSW MSI/service registration exists and the installer can register the agent, but the agent is started in the signed-in interactive session; no Session 0 service, no worker per user, no reboot/worker-crash acceptance.
- **Missing:** `apps/host-agent/src/service.ts` (new), `worker.ts` (new), WTS session enumeration, `WTSQueryUserToken` + `CreateProcessAsUser` (or scheduled task), worker lifecycle, config/DPAPI per user, service recovery, clean uninstall.
- **Approach:** LocalSystem service manages one worker per active console/RDP session; worker runs the agent WebSocket with least privilege in the user session; service restarts a crashed worker; no arbitrary executable; enrollment/config tied to the service account; installer registers the service and starts it at boot. Capture must happen in the user session, never Session 0.
- **Deps/licence:** WinSW (MIT), WiX Toolset (MS-RL), Windows APIs; existing `koffi` (MIT).
- **Ownership:** P-041: `apps/host-agent/src/service.ts`, `worker.ts`, `index.ts`, `installer/windows/NetPlus-HostAgent.wxs`, `installer/windows/scripts/*`, `NetPlus-Beta.iss`.
- **Acceptance/evidence:** service starts at boot; worker appears in the interactive user session; enroll/launch/capture works; worker crash recovers; uninstall removes service and files; clean-VM/reboot evidence is P-023. Matrix stays BLOCKED until E1.
- **Effort:** XL. **Environment:** E0 partial; E1 full.

#### HOST-010 — Signed host installer/repair/uninstall — BLOCKED
- **Current:** unsigned server EXE, host-agent MSI, Electron EXEs; build-only; in-place silent upgrade evidence exists; no clean-VM install/reboot/uninstall matrix; Authenticode `NotSigned`.
- **Missing:** code-signing certificate, `signtool` sign + RFC3161 timestamp, signed WGC helper/EXEs/MSI, `Get-AuthenticodeSignature` verification, clean-VM matrix, repair/uninstall evidence.
- **Approach:** obtain a **CA-issued** OV/EV certificate (none exists in CurrentUser or LocalMachine stores); a self-signed certificate is lab-only and must be labelled as such, never as a release signature. Sign every shipped PE/MSI; timestamp; publish checksums; verify `Status=Valid` and chain; run P-023. Do not bypass SmartScreen or disable security. Keep the unsigned build path documented but not release-approved.
- **Deps/licence:** CA-issued Authenticode certificate (E2); `signtool` (Windows SDK).
- **Ownership:** P-022 (signing) + P-023 (clean VM); `scripts/release/sign-windows.ps1` (new), `installer/windows/*`.
- **Acceptance/evidence:** `Get-AuthenticodeSignature` Valid on all artifacts; timestamp present; clean-VM install/repair/uninstall; no SmartScreen bypass. Matrix stays BLOCKED until E2.
- **Effort:** M once cert. **Environment:** E2 CA cert + E1 lab.

#### REF-016 — Multi-user concurrent Windows sessions / RDS licensing parity — BLOCKED
- **Current:** Server 2022 Evaluation + `RDS-RD-Server` in grace; two concurrent RDP sessions observed on 2026-12-07 03:44. No CALs, no broker/deployment, no per-user NetPlus worker. The `clean-os` restore left the RDS grace key absent; the next RDP logon would start a fresh grace. Do not re-run sessions or restore it again.
- **Missing:** RDS deployment, CALs, per-user worker, concurrent NetPlus acceptance, licensing documentation.
- **Approach:** same as P-020; merge the row with ENF-009 evidence to avoid duplicate claims. No licensing bypass. Use the historical two-session evidence; do not open new RDP sessions to re-prove it.
- **Deps/licence:** E3.
- **Ownership:** P-020.
- **Acceptance/evidence:** 2+ concurrent independent NetPlus users; CAL state; no termsrv patch. Matrix stays BLOCKED until the per-user worker and production CAL statement exist.
- **Effort:** XL. **Environment:** E1 lab + E3 CALs.

### 4.4 Transport and media (7 rows)

#### TR-003 — HTML5 RDP-compatible browser client — BLOCKED
- **Current:** server-side Guacamole scaffold (`apps/api/src/transport/rdp-gateway/`) with tickets, bounded codec, guacd handshake, policy mapping, fail-closed tunnel, fake-guacd tests. No Fastify route, DB target model, browser client, real guacd/RDS session, rendering/input. Capability endpoint false.
- **Missing:** `rdp_targets`/`execution_mode` migration, `routes/rdp.ts`, `ws/rdp.ts` with Origin check and ticket subprotocol, admin target CRUD, vendored `guacamole-common-js` (Apache-2.0), canvas input/display, PDF/audio/drive channels later, real guacd/RDS.
- **Approach:** M3: additive migration; ticket mint endpoint with CSRF; WS route validates one-time ticket, origin, target allow-list; server opens the guacd tunnel; browser uses the vendored Guacamole client; capability flag stays false until a real RDP session is accepted. Do not fake pixels or label the JPEG transport as RDP.
- **Deps/licence:** Apache Guacamole/guacd and `guacamole-common-js` Apache-2.0; FreeRDP Apache-2.0; guacd TCP plaintext must stay loopback/private. guacd needs a Linux sidecar (Docker/WSL/Linux VM) with a pinned image/source digest; `NP-LAB-BASE` is a Windows guest and does not substitute for it.
- **Ownership:** P-050: `transport/rdp-gateway/*`, `routes/rdp.ts`, `ws/rdp.ts`, migration, `apps/web/src/pages/RdpSessionPage.tsx`, `apps/web/src/vendor/guacamole/*`, tests.
- **Acceptance/evidence:** fake-guacd route/client E2E; ticket replay/origin/target rejection; real guacd + RDS rendering/input in E1. Matrix stays BLOCKED until E1.
- **Effort:** XL. **Environment:** E0 scaffold; E1 real.

#### TR-005 — Native WebRTC media/input transport — BLOCKED
- **Current:** POC verified at 640×360/15, 43–63 ms p50 in the final 640×360 runs, VP8, ICE/DTLS/UDP, reconnect (`research/transports/WEBRTC_POC_REPORT.md`). Not product-integrated; no agent encoder/RTP bridge, TURN/TLS, ticket-bound signaling or UI.
- **Missing:** `apps/host-agent/src/webrtc/*`, signaling over authenticated WS, ticket binding, agent NV12/GDI→RTCVideoSource, data-channel input, fallback, TURN config, UI, benchmarks.
- **Approach:** productize the POC: agent captures frames (WGC/GDI), feeds `@roamhq/wrtc` (BSD-2-Clause) or `werift` (MIT); signaling only after ticket/session auth; ICE servers config; optional TURN-only for privacy; data channel for input; automatic fallback to WS JPEG on failure. Do not claim RDP parity; no H.264 without patent review.
- **Deps/licence:** `@roamhq/wrtc` BSD-2-Clause or `werift` MIT; `coturn` BSD-3-Clause (E1); H.264 patent review if used.
- **Ownership:** P-052: `apps/host-agent/src/webrtc/*`, `apps/api/src/transport/webrtc/*`, `ws/gateway.ts` (WebRTC section), `packages/shared/src/protocol.ts`, `SessionPage.tsx`, `apps/web/src/lib/webrtc.ts`, tests.
- **Acceptance/evidence:** real browser VP8 track, DTLS/ICE, ticket-bound, input works, fallback; TURN/TLS + network matrix in E1. Matrix stays BLOCKED until product acceptance.
- **Effort:** XL. **Environment:** E0 partial; E1 network.

#### TR-006 — Audio output redirection — BLOCKED
- **Current:** absent. Phase 6 only gates Guacamole `disable-audio`; no browser playback, capture or transport.
- **Missing:** agent WASAPI loopback capture helper, PCM/Opus framing, binary WS channel, browser Web Audio playback, mute/volume, policy, indicator.
- **Approach:** implement audio as an agent-side loopback capture (no virtual driver needed for output): C# helper using WASAPI loopback via in-box COM interop, or `NAudio` (MIT) if bundling is acceptable; send timestamped PCM s16le 48 kHz stereo (Opus optional) over the authenticated session WS; browser schedules with Web Audio; cap bandwidth; policy from the application assignment. No audio claim for RDP Guacamole until P-051.
- **Deps/licence:** Windows WASAPI; `NAudio` MIT if used; no new npm dependency for PCM.
- **Ownership:** P-053: `apps/host-agent/native/audio/*`, `apps/host-agent/src/audio.ts`, `ws/gateway.ts` (audio section), `apps/web/src/lib/audio.ts`, `SessionPage.tsx`, `packages/shared/src/protocol.ts`, tests.
- **Acceptance/evidence:** audible app audio in the browser; mute; policy; measured latency; real host audio device. Matrix moves to TESTED only for output redirection; RDP audio remains blocked.
- **Effort:** L. **Environment:** E0.

#### TR-007 — Microphone redirection — BLOCKED
- **Current:** absent. Phase 6 only gates `enable-audio-input`; no `getUserMedia`, consent, transport or virtual device.
- **Missing:** browser capture/consent, Opus/PCM transport, agent-side virtual microphone. A real app-level microphone requires a signed virtual audio driver or an operator-installed virtual cable.
- **Approach:** implement the honest partial: browser `getUserMedia` → Opus/PCM over the authenticated session WS → agent plays to a selected output (a "voice channel", not a microphone). For real app mic, require a signed virtual audio device (E2) or an operator-provided virtual cable; do not bundle proprietary drivers. Mark the row BLOCKED until an app sees a real microphone.
- **Deps/licence:** browser `getUserMedia`; Opus (`@discordjs/opus` MIT) if used; virtual audio driver E2.
- **Ownership:** P-054 partial: `apps/host-agent/native/audio-input/*`, `apps/host-agent/src/audio-input.ts`, `apps/web/src/lib/mic.ts`, `SessionPage.tsx`; P-051 for RDP mic.
- **Acceptance/evidence:** consent/mute/no background capture; real app microphone test requires E2. Matrix stays BLOCKED.
- **Effort:** M partial; XL full. **Environment:** E2.

#### REF-005 — Universal/virtual printer — BLOCKED
- **Current:** absent. Phase 6 maps `enable-printing`/`printer-name` only when deployment printing, licence acknowledgement and app policy allow; no print job, PDF conversion, delivery, spool cleanup or Persian PDF test.
- **Missing:** a real print pipeline: signed virtual printer driver/SDK, or Guacamole print stream + Ghostscript, or a validated PDF printer; `print_jobs` write; job limits; delivery; cleanup; UI.
- **Approach:** decide the licence/packaging path first. (a) Signed MSIX **Print Support App v4 virtual printer** — future-proof on Windows 11, can produce PDF without Ghostscript; requires MSIX packaging/signing (E2). (b) Guacamole RDP print stream + Ghostscript — lab only after AGPL/commercial review. (c) Signed virtual printer driver/SDK — E2. (d) Microsoft Print to PDF automation — brittle, not universal, do not recommend. Implement the job model/UI only when a real pipeline exists. No fake print button.
- **Deps/licence:** MSIX Print Support App v4 signing (E2); Ghostscript AGPL-3.0 or Artifex commercial; printer driver vendor rights; Apache Guacamole.
- **Ownership:** P-055 + P-051: `apps/api/src/services/printing.ts`, `routes/printing.ts`, host-agent print spool, web print UI, `print_jobs`.
- **Acceptance/evidence:** real app prints to PDF; file opens; Persian text; job limits; spool cleanup; licence recorded. Matrix stays BLOCKED until E2/E3.
- **Effort:** XL. **Environment:** E2/E3.

#### REF-007 — Secured folder sharing / client-side file open — BLOCKED
- **Current:** server-mediated file transfer only; no shared folder, no client folder mapping, no drive letters.
- **Missing:** per-session shared folder, ACL, quota, audit, retention, browser file manager; true client folder mapping requires a native client/virtual filesystem or WebDAV gateway.
- **Approach:** implement the browser-based shared folder on top of P-012 (upload/download/list, ACL, quota, retention, audit). For native mapping, design a WebDAV gateway with per-session auth as the least-invasive path; a filesystem driver is E2 and out of scope. Do not claim drive redirection.
- **Deps/licence:** Node built-ins; WebDAV library (e.g. `webdav-server` MIT) if used.
- **Ownership:** P-071: `apps/api/src/services/shared-folders.ts`, `routes/shared-folders.ts`, `apps/host-agent/src/shared-folder.ts`, web folder UI.
- **Acceptance/evidence:** browser upload/download/list; ACL; quota; audit; native mapping remains E2. Matrix stays BLOCKED for parity.
- **Effort:** L partial; XL full. **Environment:** E0 partial; E2 native.

#### REF-008 — Webcam bridge / audio redirection — BLOCKED
- **Current:** absent. No camera capture, no virtual camera, no audio (see TR-006).
- **Missing:** MediaFoundation camera capture, transport, browser preview, consent/indicator; app-level virtual camera is a separate registration/packaging problem; audio is P-053.
- **Approach:** implement camera **preview** first: agent MediaFoundation capture (C# in-box) → MJPEG/H.264 over WS/WebRTC → browser preview with consent. For app-level webcam, Windows 11 supports user-mode Media Foundation virtual cameras; evaluate that path before assuming a kernel driver. Registration/packaging, per-app compatibility and the exact OS build floor must be tested; a signed kernel driver remains the fallback. Do not claim app-level webcam until an app enumerates and receives frames. Audio is covered by P-053.
- **Deps/licence:** Windows Media Foundation; user-mode virtual camera registration/packaging (E1/E2); signed driver fallback (E2); H.264 patent review if used.
- **Ownership:** P-056 + P-053.
- **Acceptance/evidence:** preview works; consent/indicator; app-level test requires a real camera consumer and E1/E2 registration. Matrix stays BLOCKED.
- **Effort:** L partial; XL full. **Environment:** E0 preview; E1/E2 app-level virtual camera.

#### REF-010 — HTML5 clipboard/file transfer/audio — IN_PROGRESS
- **Current:** text clipboard and server-mediated session file transfer exist and are tested (`HOST-007`, `FILE-001`); no audio, no drive redirection, no image/HTML clipboard and no full HTML5 parity.
- **Missing:** the aggregate HTML5 surface: audio output (P-053), microphone (P-054), image/HTML clipboard (P-057), file-transfer hardening (P-012), drive redirection via RDP or a virtual filesystem (P-050/P-051), and an honest capability table.
- **Approach:** this is an **epic** row closed by P-053/P-057/P-012/P-050/P-051. Each component keeps its own evidence; the row moves to TESTED only when the implemented HTML5 channels are listed explicitly and the missing ones remain visible. Do not count text clipboard as "HTML5 parity".
- **Deps/licence:** as per component cards; no single new dependency.
- **Ownership:** P-053 (audio), P-057 (image/HTML clipboard), P-012 (file transfer), P-050/P-051 (drive). `packages/shared/src/clipboard.ts` and `packages/shared/src/files.ts` are the shared contracts.
- **Acceptance/evidence:** text + image/HTML clipboard round trip; upload/download/resume; audible audio; drive only when P-051 exists; capability endpoint reflects each truthfully. Matrix stays IN_PROGRESS until the implemented set is accepted and limitations are updated.
- **Effort:** XL aggregate. **Environment:** E0 partial; E1/E2 for drive/mic.

### 4.5 Sessions, farm, operations and UX (8 rows)

#### SES-007 — Session shadowing with consent/notification — TESTED (2026-12-06)
- **Current:** server-side read-only observer on the existing frame stream, no agent change. Admin with `sessions.manage` (or scoped `sessions.shadow`) requests observe; the owner sees a visible notice and can stop all observers instantly from the session toolbar. One-time 60 s signed ticket, 15 min window, max 2 observers. Observer receives frames, cursor, window state, metrics and display; clipboard, file and owner notices are filtered out. Any observer control message is refused and the first attempt is audited. Start/end/expiry and owner disconnect are persisted in `session_observers`, `session_events` and `audit_events`.
- **Missing:** pre-attach approval prompt (this is notification-first: the owner is notified and can stop, but there is no blocking accept/deny dialog); a shared socket registry for multi-instance control planes; axe sweep of the observer page.
- **Approach:** unchanged from the original plan except consent: this deployment runs the documented "notify only" mode; the owner stop message is the deny path.
- **Deps/licence:** existing `ws` (MIT); no new dependency.
- **Ownership:** P-011: `services/session-observer.ts`, `ws/gateway.ts`, `routes/admin-sessions.ts`, `packages/shared/src/protocol.ts`, `SessionObserverPage.tsx`, `AdminSessionsPage.tsx`, `SessionPage.tsx`, tests.
- **Acceptance/evidence:** `tests/unit/session-shadow-policy.test.ts` (10), `tests/integration/session-shadowing.test.ts` (11), real-agent session: observer ready with 77 KB frame, input refused with `OBSERVER_READ_ONLY`, audit chain `shadow_requested/started/input_denied/ended`. Matrix row TESTED.
- **Effort:** M. **Environment:** E0.

#### SES-010 — Sticky sessions / new-session failover — IN_PROGRESS
- **Current:** reconnect rotates the WS token and reattaches; agent process must survive; single control-plane instance; no gateway failover or live migration.
- **Missing:** shared host/session registry, instance registry, host→instance routing, sticky session token, failover health, reconnect across instances.
- **Approach:** P-060: PostgreSQL-backed `control_instances` and `host_leases`; agent WS records the owning instance; launch resolves the host's instance and forwards internally over an authenticated private channel (shared secret or mTLS, never a public route); session reconnect can land on any instance and reattach via the owning instance; stale instance detection with leases; external LB for HA. No live migration. Redis/Valkey optional later.
- **Deps/licence:** PostgreSQL `LISTEN/NOTIFY` and advisory locks; no new dependency for v1.
- **Ownership:** P-060: `services/coordination.ts`, `agent-hub.ts`, `ws/gateway.ts`, `services/sessions.ts`, `routes/hosts.ts`, migration, `scripts/farm/*`.
- **Acceptance/evidence:** two instances on localhost; launch via B to host on A; kill A; agent reconnects to B; session reconnect; no split-brain; documented limits. Matrix stays IN_PROGRESS until multi-host HA evidence.
- **Effort:** XL. **Environment:** E0 partial; E1 full.

#### OPS-006 — Server farm/gateway management — IN_PROGRESS
- **Current:** host registry, least-load routing, weights, maintenance, pinned host; no central farm sync, gateway redundancy or live migration.
- **Missing:** farm membership, shared config, instance health, gateway failover, migration/evacuation, admin UI.
- **Approach:** same as P-060; add a farm view that shows instance ownership, host leases and health; document an external TLS/LB topology. No live migration claim.
- **Deps/licence:** as P-060.
- **Ownership:** P-060 + `docs/FARM_SETUP_GUIDE_FA.md`.
- **Acceptance/evidence:** farm view reflects real instances; failover test; no stale host; no split-brain. Matrix stays IN_PROGRESS.
- **Effort:** XL. **Environment:** E0 partial; E1.

#### REF-009 — Farm/gateway/load balancing/logon ticket — IN_PROGRESS
- **Current:** host registry/least-load selection; no gateway redundancy/farm sync; logon ticket is the launch ticket.
- **Missing:** farm-wide logon ticket, gateway HA, load-balancer health, farm sync, target affinity.
- **Approach:** delivered by P-060; the existing signed launch ticket remains the logon ticket; add instance routing and health. Do not claim TSplus farm parity.
- **Deps/licence:** as P-060.
- **Ownership:** P-060.
- **Acceptance/evidence:** same as SES-010/OPS-006. Matrix stays IN_PROGRESS.
- **Effort:** XL. **Environment:** E0 partial; E1.

#### OPS-007 — Alerts and notifications — DISCOVERED (Wave 1 P-003 running)
- **Current:** the committed tree has the `alerts` table and a read endpoint. P-003's **uncommitted** work adds `apps/api/src/services/notifications.ts`, `services/smtp.ts`, `routes/notifications.ts`, migration `007_notifications.sql`, a `SettingsPage.tsx` notifications section and unit/integration tests. It is not merged/reviewed; `app.ts` registration may still be pending.
- **Missing:** review/merge; route registration in `app.ts`; live delivery credentials/local sink; final evidence. The core implementation already exists uncommitted.
- **Approach:** keep the provider interface with SMTP (`nodemailer` MIT) and signed webhook (HMAC-SHA256) transports; threshold evaluation from host heartbeat/session metrics; dedupe key + cooldown; bounded retry; secrets encrypted/never logged; test-send only to a configured target; audit. Unit tests with a fake transport; no real email in tests.
- **Deps/licence:** `nodemailer` MIT; Node `fetch`/`undici` for webhooks; no new dependency if `fetch` is used.
- **Ownership:** P-003: `services/notifications.ts` (new), `services/smtp.ts` (new), `routes/notifications.ts` (new), `SettingsPage.tsx`, migration `007_*`, `tests/unit/notifications.test.ts`, `tests/integration/notifications.test.ts`.
- **Acceptance/evidence:** fake transport unit tests; dedupe/cooldown; settings persisted; test-send audited; live delivery only with operator credentials or a local sink (P-026). Matrix moves to TESTED for the implementation; live delivery remains external.
- **Effort:** M. **Environment:** E0 + external creds/local sink.

#### REF-004 — Authorized runtime behavioural analysis in isolated Windows VM — BLOCKED
- **Current:** signed TSplus bootstrappers/hashes verified; public-documentation delta written (`research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md`); static REA evidence only. `NP-LAB-BASE` runs Windows Server 2022 Evaluation with a `clean-os` checkpoint (2026-12-07), but **no TSplus trial was downloaded, installed or activated in this pass** (policy). No runtime screenshots/workflows/perf.
- **Missing:** authorized TSplus trial install under its terms, isolated network, workflow capture, performance baseline. The trial/activation decision and any CAL-dependent comparison remain external.
- **Approach:** Server 2022 Desktop Experience exists; a fresh disposable VM is preferred over restoring `clean-os` (that left the RDS grace key absent; the next RDP logon would start a fresh grace). Install the trial only with written authorization; capture documented workflows, settings and perf; do not bypass activation/trial limits; remove the VM/artifacts after analysis. One VM at a time on the 8 GB host.
- **Deps/licence:** Hyper-V, Windows Server eval ISO (already verified), TSplus trial terms.
- **Ownership:** P-024: `scripts/lab/*`, `research/behavioral-analysis/*`, `research/reports/TSPLUS_RUNTIME_BEHAVIOR.md`.
- **Acceptance/evidence:** workflow screenshots/video; version/settings recorded; perf numbers; no activation bypass. Matrix moves to VERIFIED for runtime analysis only after this.
- **Effort:** L. **Environment:** E1 lab (RAM/time-constrained) + trial authorization.

#### REF-019 — Full parity audit against reference product — BLOCKED
- **Current:** inventory coverage only; runtime TSplus behaviour unverified; 54.3% is verified/tested tracked scope, not parity.
- **Missing:** independent row-by-row audit with runtime baseline, evidence links, denominator policy, and an explicit non-parity conclusion where evidence is missing.
- **Approach:** after P-024 and the component cards, run an independent audit against `docs/FEATURE_MATRIX.json`; require evidence per row; publish the denominator; no aggregate parity percentage without runtime evidence. This is a documentation/verification card, not a feature.
- **Deps/licence:** P-024; all component evidence.
- **Ownership:** P-065: `docs/PARITY_REPORT.md`, `docs/FEATURE_MATRIX.*`, `docs/REQUIREMENTS_TRACEABILITY.csv`.
- **Acceptance/evidence:** signed-off audit with per-row evidence and a clear "not parity" list. Matrix stays BLOCKED until P-024 and the component evidence exist.
- **Effort:** L. **Environment:** E1 lab + external.

#### UI-011 — Accessibility (keyboard/focus/labels/validation) — IN_PROGRESS
- **Current:** axe WCAG 2.2 A/AA 0 serious/critical on login, admin overview, portal (dark/light, desktop/mobile), dialog focus trap and canvas keyboard capture. Supplemental 14-route sweep skipped; no screen-reader or physical-device audit; one mobile contrast manually checked.
- **Missing:** all-admin-route axe sweep, keyboard-only script, focus order/live regions/reduced motion/200% zoom, screen-reader checklist, English/RTL copy gaps.
- **Approach:** expand Playwright axe to every admin route and session state; add keyboard-only navigation tests; fix findings; run NVDA/VoiceOver manual checklist (E2); record results in `docs/ACCESSIBILITY_AUDIT.md`. No "WCAG certified" claim.
- **Deps/licence:** `@axe-core/playwright` (MPL-2.0) existing; Playwright Apache-2.0.
- **Ownership:** P-013: `tests/e2e/accessibility.spec.ts`, `apps/web/src/components/*` (a11y only), docs.
- **Acceptance/evidence:** 0 serious/critical across all routes; keyboard-only script; reduced-motion; screen-reader checklist. Matrix moves to TESTED; physical device remains E2.
- **Effort:** M. **Environment:** E0 + E2 devices.

### 4.6 Client, packaging and files (5 rows)

#### REF-006 — File transfer — IN_PROGRESS
- **Current:** server-mediated upload/download for an owned running session; policy re-evaluation; basename/extension/size/quota/rate limits; one-time HMAC tokens; agent path confinement; hash/size verification; session dialog; real Windows smoke. Not drive redirection; no AV/DLP, preview, resume/cancel, admin browser, per-org quota, shared spool/HA, real-app file-dialog acceptance.
- **Missing:** resumable chunks/idempotency, cancel, accurate progress, per-org quota, retention, admin transfer browser, AV/DLP hook, preview, shared spool, real app dialog acceptance.
- **Approach:** P-012: chunked upload with idempotency keys and resume offsets; cancel endpoint; quota/retention sweeper; admin list; AV/DLP hook interface (fail closed when configured, no bundled scanner); content-type sniffing and no execution; optional object storage; tests. Do not call it drive redirection.
- **Deps/licence:** existing `ws`/Node streams; optional S3 SDK Apache-2.0; AV engine E3.
- **Ownership:** P-012: `services/file-transfer*.ts`, `routes/file-transfers.ts`, `apps/host-agent/src/file-transfer.ts`, `packages/shared/src/files.ts`, `SessionPage.tsx`, migration.
- **Acceptance/evidence:** resume/cancel/quota/retention tests; AV hook fail-closed; real app file dialog in E1. Matrix stays IN_PROGRESS until real app acceptance.
- **Effort:** L. **Environment:** E0 + E3 scanner.

#### REF-013 — Phone-to-session / mobile app / web app — IN_PROGRESS
- **Current:** PWA shell, responsive layout, pointer/touch code path; no native mobile app, no QR handoff, no physical-device acceptance.
- **Missing:** QR/deep link with one-time token, install prompt, mobile input/IME polish, physical-device test; native store app is out of scope.
- **Approach:** P-058: QR code on the desktop portal/session using `qrcode` (MIT); one-time, short-lived session URL bound to the user; PWA install prompt; mobile viewport/gesture fixes; physical device E2. No native app claim.
- **Deps/licence:** `qrcode` MIT; existing PWA.
- **Ownership:** P-058: `PortalPage.tsx`, `MySessionsPage.tsx`, `apps/web/src/lib/qr.ts`, `packages/shared/src/mobile.ts`, tests.
- **Acceptance/evidence:** QR resolves and expires; mobile layout; physical-device record E2. Matrix stays IN_PROGRESS until device evidence.
- **Effort:** M. **Environment:** E0 + E2 devices.

#### REF-017 — Electron client/admin equivalents — IN_PROGRESS
- **Current:** sandboxed Electron shell (`contextIsolation`, `sandbox`, no `nodeIntegration`), preload, tray, setup, print IPC, source E2E; unsigned NSIS/portable; no admin mode parity, native multi-window sessions, auto-update or signing.
- **Missing:** admin route/mode, multi-window session management, print confirmation/cleanup, tray notifications, deep links, auto-update consumer, signing, packaged E2E matrix.
- **Approach:** P-070: add admin mode and session windows; harden print IPC; tray; deep links; consume P-016 updater; packaged E2E; signing P-022. Keep the browser as the primary client. No full parity claim.
- **Deps/licence:** Electron 45 (MIT), electron-builder MIT; existing.
- **Ownership:** P-070: `apps/electron-client/src/*`, `package.json`, `build/*`, `tests/e2e/electron.spec.ts`.
- **Acceptance/evidence:** packaged E2E; admin functions; print; tray; unsigned disclosure; signing E2. Matrix stays IN_PROGRESS.
- **Effort:** L. **Environment:** E0 partial; E2 signing.

#### REF-018 — Installers / signed updates / rollback — IN_PROGRESS
- **Current:** unsigned server EXE, host-agent MSI, Electron EXEs; build-only; in-place upgrade evidence; no clean-VM install/reboot/uninstall, no auto-update/rollback, no Authenticode.
- **Missing:** P-022 signing, P-023 clean-VM matrix, P-016 signed manifests/rollback, service lifecycle, upgrade/repair data retention.
- **Approach:** combine P-016/P-022/P-023; installer test matrix; rollback to previous bundle; service-safe stop/start; no data loss; publish checksums. No SmartScreen bypass.
- **Deps/licence:** E2 cert; E1 VM; P-041.
- **Ownership:** P-016/P-022/P-023; `installer/windows/*`, `scripts/release/*`.
- **Acceptance/evidence:** signed artifacts; clean-VM install/upgrade/rollback/uninstall; service state; data retention. Matrix stays IN_PROGRESS until all.
- **Effort:** XL aggregate. **Environment:** E0 + E1 + E2.

### 4.7 Compatibility and performance (4 rows)

#### COMP-003 — Win32 applications (.NET/WPF/Office/Electron) — IN_PROGRESS
- **Current:** classic Win32 Character Map verified; Office/.NET/WPF/Electron/single-instance/UWP matrix incomplete; Windows 11 packaged Notepad fails `no_visible_window`.
- **Missing:** reproducible app matrix; sample WinForms/WPF apps; Electron multi-process window ownership; Office licensed test; UWP/Store launcher resolver; single-instance behavior.
- **Approach:** P-064: build sample apps (dotnet SDK in `.data`, MIT), run launch/capture/input/cleanup for each; add a UWP/Store resolver using `Get-StartApps`/PackageManager; document per-app status and failures; Office requires E3. No universal compatibility claim.
- **Deps/licence:** .NET SDK (MIT), Electron (MIT), Office (E3), Windows App SDK.
- **Ownership:** P-064: `tests/compat/*`, `test/fixtures/apps/*`, `apps/host-agent/src/inventory.ts`, `apps/host-agent/src/launch-resolver.ts`, `docs/COMPATIBILITY_MATRIX.md`.
- **Acceptance/evidence:** matrix with real runs; UWP resolver result; Office E3; no false "all apps" claim. Matrix stays IN_PROGRESS until the matrix is complete.
- **Effort:** L. **Environment:** E0 partial; E3 Office.

#### COMP-004 — Windows Server/RDS compatibility — IN_PROGRESS
- **Current:** Windows Server 2022 Evaluation Desktop installed in `NP-LAB-BASE`; `RDS-RD-Server` in evaluation grace; two concurrent RDP sessions observed; x64 0.1.0→0.1.1 MSI clean lifecycle (install, reboot, upgrade, repair, uninstall) passed every step on 2026-12-07; green `ok=true` confirmation passed. **NetPlus agent launch/capture/input on Server is not tested.** Host 8 GB, guest ~1–1.5 GiB dynamic (not test-ready for a live session); production CALs/broker absent.
- **Missing:** agent-on-Server launch/capture/input, reconnect, service lifecycle, resource/stability, Datacenter/2025 editions, production RDS/CALs.
- **Approach:** when guest memory is raised to 2 GB and the API is reachable on the lab switch (or run the control plane in-guest), run the same launch/capture/input matrix on Server Desktop Experience via the console session (not RDP, to avoid starting a new RDS grace); record OS build, GPU, session type; no licensing bypass. Production CALs are E3.
- **Deps/licence:** E1 lab (Server Eval) + E3 production CALs.
- **Ownership:** P-020.
- **Acceptance/evidence:** matrix on Server/RDS; 2 concurrent users; capture/input; CAL state. Matrix moves to TESTED only after the agent runs on Server; production CAL parity stays BLOCKED_EXTERNAL_COST.
- **Effort:** XL. **Environment:** E1 lab + E3 CALs.

#### PERF-002 — P95 input-to-display latency benchmark — BLOCKED
- **Current:** 13–17 FPS and ~2.0 MB/s loopback; no formal input-to-photon measurement; no RDP/TSplus baseline. A NetPlus-only **input-to-software-display** harness is designed in `docs/PHASE4_COMPATIBILITY_BENCHMARK.md` (disposable API, real agent, C# probe, Playwright, P50/P95/P99, raw JSON) but not implemented or run.
- **Missing:** harness implementation/run, shaped network, RDP/TSplus comparison, multi-user/load.
- **Approach:** P-062: a test app changes colour on input; the browser samples the canvas and `performance.mark`s the pointer event; compute input→app→capture→encode→transport→decode→draw; run loopback and a shaped network (E1); publish JSON/CSV. Label NetPlus-only and software-display; never call it photon or a comparison until P-050/P-020 provide a baseline.
- **Deps/licence:** Playwright/Chromium; no new dependency.
- **Ownership:** P-062: `scripts/bench/input-latency.mjs`, `tests/bench/*`, docs.
- **Acceptance/evidence:** reproducible p50/p95/p99; methodology; no superiority claim. Matrix stays BLOCKED for the comparative baseline.
- **Effort:** M. **Environment:** E0 NetPlus; E1 comparison.

#### PERF-003 — WebRTC/native codec benchmarks — BLOCKED
- **Current:** POC numbers only; no product WebRTC benchmark; no codec comparison.
- **Missing:** product WebRTC harness, VP8/H.264 (if licensed) comparison, network matrix, CPU/memory, fallback behavior.
- **Approach:** P-063: reuse the POC harness after P-052; measure VP8 (and H.264 only with patent review), bitrate, p50/p95, CPU; run LAN and shaped network; publish. No RDP comparison until P-050.
- **Deps/licence:** `@roamhq/wrtc` BSD-2-Clause / `werift` MIT; H.264 patent review.
- **Ownership:** P-063: `scripts/bench/webrtc/*`, POC results, `docs/BENCHMARK_METHODOLOGY.md`.
- **Acceptance/evidence:** reproducible runs; codec/licence recorded; no superiority claim. Matrix stays BLOCKED until product acceptance.
- **Effort:** M. **Environment:** E0 + E1.

---

## 5. Risk register

| ID | Risk | Trigger | Impact | Mitigation | Gate |
|---|---|---|---|---|---|
| R-01 | IP/geo policy locks out all admins | Bad CIDR, proxy misconfig, stale GeoIP, travel/VPN | Total loss of portal access | Dry-run/preview; break-glass recovery CLI; localhost recovery path documented; policy versioning; two-admin confirmation for deny-all; audit | P-002/P-010 review |
| R-02 | Trusted-device cookie theft bypasses MFA | XSS/device compromise | Account takeover | HttpOnly/SameSite; device bound to user; risk-based step-up on IP/UA change; revocation; short lifetime; no fingerprint secret | P-010 review |
| R-03 | AppContainer breaks real apps | Chrome/Office/.NET need broader access | Launch failures, support load | Per-app compatibility profile; probe matrix; fail closed with clear error; staged rollout; never silently downgrade and call it isolation | P-040/P-042 |
| R-04 | AppLocker/WDAC bricks the host | Default-deny policy, unsigned app, bad rule | Host unusable | Lab only; audit mode first; snapshot; revert script; signed policy for WDAC; no production deployment | P-014 |
| R-05 | Shadowing becomes hidden surveillance | Policy default, missing notice | Privacy/legal breach | Consent/notice by default; no hidden mode; read-only observer; audit; auto-expiry; org scoping | P-011 |
| R-06 | Service/session worker privilege escalation | LocalSystem creates user processes; token handling | Host compromise | Least privilege; no arbitrary executable; signed tickets; validate session/user; separate worker account; code review | P-041 |
| R-07 | RDP gateway exposed or guacd plaintext | Public bind, weak ticket, SSRF target | Session hijack, lateral movement | Loopback/private guacd; one-time short ticket; Origin checks; target allow-list; TLS proxy; no public 4822; rate limit | P-050 |
| R-08 | WebRTC leaks client/host IPs | ICE host candidates, no TURN policy | Privacy leak | TURN-only/relay mode for privacy-sensitive deployments; mDNS; auth before SDP; DTLS; document | P-052 |
| R-09 | Audio/mic captures without consent | Agent starts capture, browser permission | Privacy breach | Explicit consent; visible indicator; policy; no background capture; stop on session end | P-053/P-054 |
| R-10 | Printing pipeline vulnerable to malicious documents | PostScript/Ghostscript/driver parser | Code execution on guacd/host | Sandbox conversion; pin Ghostscript; no AGPL bundling without review; job limits; cleanup; CVE monitoring | P-051/P-055 |
| R-11 | File transfer becomes malware delivery | Untrusted upload, no AV | Malware spread | Size/type limits; no execution; quarantine; AV/DLP hook fail-closed; audit; user warning; no "safe" claim | P-012 |
| R-12 | Update signing key compromise | Key on build host, weak custody | Malicious update | Offline key; separate role; rotation; pinned key; manifest expiry; rollback floor; checksums; audit | P-016 |
| R-13 | HA split-brain/duplicate sessions | Stale lease, network partition | Double launch, orphan sessions | Postgres advisory lease/fencing; single writer per host; heartbeat; stale detection; test kill/partition | P-060 |
| R-14 | LDAP injection / SAML signature wrapping | Unescaped filter, lax XML validation | Auth bypass | Parameterised filters; strict XML signature; audience/recipient/time; replay cache; negative tests | P-034/P-035 |
| R-15 | Performance regression from encryption/encoding | Extra hops, audio/video, TLS | Poor UX | Benchmark gates; frame budgets; backpressure; fallback; profile before/after | P-052/P-062 |
| R-16 | Licensing breach | RDS CALs, Ghostscript AGPL, H.264, code-signing, TSplus trial | Legal/commercial risk | Licence register; legal review; no bundling without rights; no termsrv patch; record CAL state | All E2/E3 cards |
| R-17 | False parity claim | UI label or merged scaffold treated as done | Loss of credibility | Matrix evidence rule; capability flags false until real; this roadmap's "not a parity claim"; independent audit P-065 | Every merge |
| R-18 | Concurrent integration tests corrupt `netplus_test` | Parallel cards run full suite | Flaky/failed runs | Parent serialises `pnpm test`; cards run targeted tests only; dedicated DB per run if parallelised | Integration gate |

---

## 6. Do not build

1. **Fake RDP.** No canvas that looks like RDP, no "RDP" label on the JPEG WebSocket transport, no capability flag flipped before a real guacd/RDS session is accepted.
2. **Fake WebRTC.** No label without a real peer connection, ICE/DTLS, and media/input evidence.
3. **Fake GeoIP.** No hard-coded guessed country ranges, no synthetic production MMDB, no "geo blocking" UI without a real operator-provided database. A clearly isolated test fixture is allowed.
4. **RDS licensing bypass.** No `termsrv.dll` patching, no activation bypass, no unlicensed multi-user sessions, no RDS grace reset.
5. **App-only capture called isolation.** It is privacy/presentation only; do not claim an OS security boundary.
6. **Hidden shadowing.** No silent observer, no input injection without consent, no recording without notice.
7. **Bundled Ghostscript AGPL** in a proprietary installer or SaaS without legal review. No "print" button before a real pipeline.
8. **Unsigned binaries presented as signed.** No SmartScreen bypass, no disabled security controls, no fake timestamp.
9. **Plaintext Windows passwords** or browser-supplied executable paths. No credential in logs/API responses.
10. **Fake EDR/ransomware guarantee.** Defender posture is not a guarantee; no home-grown "ransomware blocker" claim.
11. **Fake Office/AD/RDS acceptance** without licences/tenants. Mock IdPs are clearly labelled; real evidence is separate.
12. **Placeholder production routes/data.** No mock session paths, fake statistics, fake alerts or seeded customer data outside tests.
13. **A desktop-shell "Windows" claim.** The taskbar/Start are NetPlus chrome, not Explorer; one app per session; no z-order parity.
14. **Live migration** claimed from reconnect. Reconnect is not migration.

---

## 7. Biggest blockers and what would move them

| Blocker | Rows affected | Why it blocks | What unblocks | Evidence needed |
|---|---|---|---|---|
| **RDS lab is evaluation-only; production CALs** | ENF-009, REF-016, COMP-004, TR-003 real, TR-007 RDP, REF-005 RDP | Multi-user sessions, RDP pixel/input, print/audio/mic/drive channels, Server compatibility | `NP-LAB-BASE` now runs Server 2022 Eval with RDS and a `clean-os` checkpoint; production needs a Server licence + RDS CALs (eval grace is lab-only). 2 GB startup (dynamic 1.5–3 GB) on a 7.9 GB host; one VM at a time. | 2 concurrent users; RDP render/input; CAL state; print/audio/mic/drive |
| **No guacd/Linux sidecar** | TR-003, REF-005/TR-006/TR-007 RDP, PERF-002 comparison | RDP gateway transport, RDP print/audio/mic/drive | guacd 1.6.x on a Linux sidecar (Docker/WSL/Linux VM), pinned digest, loopback/private only; the Windows lab VM alone is not enough | guacd handshake; real RDP render/input; channel tests |
| **No CA-issued Authenticode certificate** | HOST-010, REF-018, REF-017, HOST-009 distribution | Signed installers, trusted deployment, SmartScreen | CA-issued OV/EV code-signing certificate and timestamp. A self-signed certificate is lab-only, not a release signature. | `Get-AuthenticodeSignature` Valid; timestamp; clean-VM install |
| **AppContainer/adversarial lab** | ENF-004, ENF-006 | Full isolation acceptance | P-040 code + install Server Eval in `NP-LAB-BASE`; second identity/desktop or RDS VM | Probe denies file/shell/desktop; cross-user tests |
| **Host RAM and nested-VM capacity** | REF-004, REF-019, ENF-010 | Runtime parity baseline and VM isolation | 7.9 GB host, ~0.8 GB free at inspection; `NP-LAB-BASE` is 3 GB. TSplus runtime is lab-possible after OS install; VM isolation likely needs more RAM or a dedicated host. | Workflow screenshots; perf baseline; VM isolation |
| **Printing/audio-device licensing** | REF-005, TR-007 full, REF-008 full | Real printer/mic/camera redirection | Ghostscript decision (AGPL/commercial) or signed virtual printer; signed kernel-mode virtual audio for a real mic; a user-mode Media Foundation virtual camera may be lab-possible for webcam, but app compatibility must be tested. | Real print PDF; app sees mic/camera |
| **External services/feeds/credentials** | SEC-003 real, SEC-006 EDR, AUTH-009 real, OPS-007 live | Real GeoIP, EDR, IdP, email/webhook | DB-IP Lite (CC BY 4.0, attribution) or MaxMind GeoLite2 under its terms; EDR tenant; AD/Entra tenant; SMTP credentials or a local sink (MailHog/smtp4dev) | Real acceptance per row |
| **Physical devices** | REF-013, AUTH-010 | Mobile/passkey acceptance | Device lab | Real mobile session; hardware passkey |
| **No maintained CVE/pentest programme** | SEC-013 | Supply-chain assurance | P-032 CI + independent pentest | Green scheduled runs; pentest report |

---

## 8. First three implementable cards after Wave 1

These are the highest-value cards that do **not** require a CA-issued certificate, an installed RDS lab, an external tenant or a physical device to produce real code and real local evidence. They are ordered by risk reduction, then enterprise value. The lab VM exists but has no OS; "E1" is possible after install/snapshot, not available today.

1. **P-040 — AppContainer launch adapter + AppContainer file boundary (`ENF-004`, `ENF-006`).** This is the critical security gap (B-05) and the difference between "captured a window" and "a Windows security boundary". The local probe can prove denial of file/registry/shell/desktop access on this host; only the adversarial multi-user/RDS acceptance remains E1. It also unlocks P-041/P-042/P-015.
2. **P-034 — LDAP/Active Directory authentication (`AUTH-009`, `REF-011`).** The highest-value enterprise identity gap. It is fully testable against a local mock LDAP server, uses MIT-licensed `ldapts`, and removes the "no AD option" implementation objection without waiting for a domain; real AD/Entra acceptance remains E3 and the matrix row stays IN_PROGRESS. It also establishes the directory abstraction for SAML/Entra.
3. **P-011 — Session shadowing with consent (`SES-007`).** A visible TSplus parity feature that is pure server/browser work: no agent change, no external dependency, testable with two browser clients. It closes a BLOCKED row and exercises the session socket boundary that P-060 will later reuse.

**Parallel quick win:** P-032 (CI CVE/SBOM) is S/M effort, touches only `.github`/release scripts, and should run alongside Wave 2 because it prevents supply-chain regressions while the larger cards move.

**Full-closure caveat:** if "implementable now" means the whole matrix row can close on this host, the order is P-011, P-032, then P-034's mock-LDAP portion. P-040 is the highest-value **code-now** card, but its row stays BLOCKED until the E1 adversarial test. P-034 stays IN_PROGRESS until a real AD/Entra tenant is accepted. Do not promote either row on local code alone.

**Why not P-050/P-052/P-060 first:** P-050's real acceptance needs guacd/RDS (E1); P-052 needs a network matrix (E1) for a credible product claim; P-060 is XL and benefits from P-011's socket work. They are Wave 3, not because they are low value but because their evidence is environment-bound.

---

## 9. Adjacent hardening not counted in the 43

These are real gaps in the current limitations/evidence but are not `BLOCKED`/`IN_PROGRESS`/`DISCOVERED` matrix rows. They are included so the program does not create new false completeness.

- **P-037 — Backup encryption/retention/scheduling.** `OPS-005` is TESTED for restore, but encryption at rest, retention and scheduled automation are pending (`docs/KNOWN_LIMITATIONS.md` §30). Implement `age` (BSD-3-Clause) or GPG encryption, retention policy, scheduled task, restore drill; do not claim a backup programme until the drill passes.
- **P-038 — Multi-monitor parity hardening.** `TR-008` is IMPLEMENTED, not one of the 43, but it is desktop-capture placement only: one physical display, no window moving between displays, no hot-plug refresh until reconnect, no virtual desktop span, no per-monitor DPI/quality, and no RDP multi-monitor (Guacamole 1.6.x `GUACAMOLE-288` is open). Implement display-topology change notifications, live `display.set` revalidation, window placement, and per-monitor geometry tests; real multi-display hardware is E2. Do not claim RDP multi-monitor or a virtual spanning desktop.
- **UWP/Store resolver** is folded into P-064; it is a fix for `HOST-003`/`PUB-013` limitations, not a new matrix row.
- **Desktop Duplication** is not in the 43; `HOST-005` remains GDI. Do not claim WGC for desktop sessions.
- **OpenTelemetry/metrics export** is not in the 43; `OPS-002` is IMPLEMENTED. Add only if a real collector is available; do not fake a dashboard.

---

## 10. Status-change rules for the matrix

A row may change status only when:

- **DISCOVERED → IN_PROGRESS:** code exists in a merged commit and at least one targeted test runs.
- **IN_PROGRESS → TESTED:** the named unit/integration test exists and passes in a recorded run; limitations are updated.
- **TESTED → VERIFIED:** real-host or real-external acceptance evidence exists (screenshot/report/log), not just a test double.
- **→ COMPLETE:** all acceptance criteria, docs, limitations and traceability are updated; no known critical gap remains.
- **Any → BLOCKED:** the missing resource is named and the work that can be done is separated; never hide partial work.

The matrix generator and `docs/REQUIREMENTS_TRACEABILITY.csv` are updated by the integrator after evidence review, not by the card author alone. `docs/FEATURE_MATRIX.json` is the source of truth; the Markdown is generated.

---

## 11. Source references

- `AGENTS.md` — operating rules, security invariants, definition of done.
- `.project-state/CURRENT_PHASE.md`, `NEXT_ACTION.md`, `BLOCKERS.md`, `PARITY_PROGRAM.md`.
- `docs/FEATURE_MATRIX.md` / `.json` — 128 rows, 43 open.
- `docs/KNOWN_LIMITATIONS.md` — authoritative non-claim list.
- `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md`, `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`, `docs/FILE_TRANSFER.md`, `docs/OIDC_SSO.md`, `docs/WEBAUTHN.md`, `docs/MULTI_MONITOR.md`, `docs/SESSION_RECORDING.md`.
- `research/transports/WEBRTC_POC_REPORT.md`, `research/reports/TSPLUS_PERFORMANCE_BASELINE.md`, `research/reports/TSPLUS_COMPATIBILITY.md`.
- `docs/LICENSING_REQUIREMENTS.md`, `docs/COMPATIBILITY_MATRIX.md`, `docs/BENCHMARK_METHODOLOGY.md`.
- TSplus Remote Access v19.50 / Advanced Security 7.5 documentation and installer metadata — **requirement baseline only**, runtime unverified.
