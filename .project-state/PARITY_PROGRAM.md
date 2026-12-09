> **2026-12-09 supersession:** the execution view below is the 2026-12-05 board and is historical. The current program is `docs/superpowers/plans/2026-12-09-tsplus-parity-superiority.md`; Wave 0 is `docs/superpowers/plans/2026-12-09-parity-wave-0-truth-tools.md`. F-019 is mitigated by the session-epoch guard; F-001/F-020 remain release-blocking.

# NetPlus ↔ TSplus parity program

Updated: 2026-12-05. Owner of this board: parity architect agent. Integrator: parent session.

Status values: backlog → ready → running → review → merged | blocked.

## Wave 1 — running now

| Card | Scope | Owner | State | Merge gate |
|---|---|---|---|---|
| P-001 | Session cursor de-duplication, Windows-style cursor, edge-accurate mapping in maximized/restored/snapped modes, letterbox elimination, end-session exits the session window | `session-cursor` implementer | review | typecheck green; remote-pointer 11/11; full unit 234 passed/30 files; desktop-shell E2E 9/9; real-host normal/max/snapped/resized probes 8/8 each, single white cursor, no letterbox; popup close 42 ms; end-session navigated with DELETE held; evidence: `docs/evidence/p001-session-cursor-acceptance-2026-12-05.md` |
| P-002 | SEC-002 IP allow/deny (IPv4/IPv6 CIDR) and SEC-003 geo-policy plumbing with pluggable resolver; server-side enforcement + audit + admin UI; licensed DB-IP/MaxMind downloader with checksum + attribution | `security-controls` implementer | review | unit CIDR/policy/downloader tests, typecheck, targeted API integration, axe on the security page, migration idempotent; real DB-IP Lite 2026-12 checksum verified and resolver reported available |
| P-003 | OPS-007 SMTP/webhook alerts + HOST-011 offline/heartbeat thresholds, cooldown/dedupe, test-send, settings UI, local dev SMTP sink | `alerts` implementer | review | unit tests with fake transport + local sink, typecheck, no real email sent, settings persisted, audit entry |
| P-004 | Full gap→implementation program, dependency graph, waves, environment blockers, per-card file ownership and acceptance gates | `architect` | running | every BLOCKED/IN_PROGRESS/DISCOVERED matrix row mapped, no false completion claim |
| P-005 | Technical options for HTML5 RDP, WebRTC, audio/mic, printing, webcam, multi-user/RDS, VM isolation, signing | `researcher` | running | licensing + feasibility + recommended path per protocol, sources cited |
| P-006 | SEC-004 security working hours: org/group/user windows, stricter wins, launch + reconnect enforcement, admin CRUD/UI | `security-controls` implementer | merged | unit 8 + integration 4 passed; typecheck green; launch 403 + audit; reconnect terminates session; `docs/WORKING_HOURS.md`; no clock sweep (documented) |
| P-007 | SEC-B expiring IP denials: server-side enforcement before allow policy/loopback, auto-expiry, audited admin CRUD | `security-controls` implementer | merged | unit 3 + integration 2 passed; typecheck green; `ip_temporarily_denied` + audit; expired rows not enforced; flood limiter/honeypot still open |

## Coverage

`docs/PARITY_ROADMAP.md` maps the open matrix rows. After the Wave 0 truth pass (`docs/TRUTH_PASS_2026-12-05.md`) the regenerated matrix has **41** open rows: 27 BLOCKED, 12 IN_PROGRESS, 2 DISCOVERED (128 tracked, 54 verified-or-tested = 42.2 %). SEC-002/SEC-003 and OPS-007 are delivered and no longer open work. This board is the execution view; the roadmap holds the per-row current state, missing artifact, approach, licence, ownership, acceptance and environment class. Wave 1 is unchanged. P-010..P-016 are **retained by ID and scope** but re-sequenced by dependency and evidence availability.

## Wave 2 — first implementable wave after Wave 1

| Card | Scope | Owner | State | Merge gate |
|---|---|---|---|---|
| P-040 | AppContainer launch adapter + AppContainer file boundary; PROBE-01 adversarial app; honest `appcontainer` boundary only when measured (ENF-004/ENF-006) | `isolation` implementer | ready | unit + opt-in Windows probe denies file/registry/shell/desktop; real Win32 app still launches; no RDS claim; matrix rows stay BLOCKED until E1 |
| P-034 | LDAP/Active Directory bind/search/group→role/JIT + admin config, fail-closed (AUTH-009/REF-011) | `identity-directory` implementer | done 2026-12-06 (TESTED with a fake directory; real AD remains E3) | migration 013 + admin/login routes + page; 43 unit + 5 integration tests; filter escaping; encrypted secret; real AD remains E3 |
| P-011 | Session shadowing with consent/notification, read-only observer, audit, no hidden mode (SES-007) | `session-shadow` implementer | done 2026-12-06 (TESTED) | owner notice + instant owner stop; observer input rejected; org isolation; audit; auto-expiry; pre-attach approval prompt still missing |
| P-032 | Maintained CVE/SBOM programme: audit, OSV, SBOM refresh/diff, exception file, schedule (SEC-013) | `supply-chain` implementer | ready | CI fails on high/critical without dated exception; SBOM diff artifact; no secret |

Parallel quick win: P-032 touches only CI/release docs and can run alongside the other three.

## Wave 3 — enterprise operations and transport foundations

| Card | Scope | Owner | State | Merge gate |
|---|---|---|---|---|
| P-041 | Session 0 service + per-user session worker; boot/crash recovery (HOST-009) | `windows-service` implementer | backlog | service install/start/stop/uninstall on this host; worker in interactive session; reboot; clean VM remains P-023 |
| P-060 | Multi-instance coordination, host→instance routing, session failover, gateway health; no live migration (SES-010/OPS-006/REF-009) | `farm` implementer | backlog | two instances; launch via B to host on A; kill A, reconnect; no split-brain; full HA remains E1 |
| P-016 | Signed update manifest (Ed25519), verification, staged agent update, rollback, key rotation (SEC-012/REF-018) | `update` implementer | backlog | tamper/wrong key/expired/rollback-floor rejected; happy path + previous-version restore; Authenticode still P-022 |
| P-035 | SAML 2.0 SP: signed assertions, audience/recipient/time, replay cache, ACS (AUTH-009/REF-011) | `identity-saml` implementer | backlog | local `saml-idp`; wrapping/replay rejected; group mapping; no commercial-IdP claim |
| P-050 | RDP M3: target model, ticket route, WS route, vendored Guacamole client; capability stays false (TR-003) | `rdp` implementer | backlog | fake-guacd route/client E2E; ticket/origin/target rejection; real guacd on a Linux/WSL/Docker sidecar + RDS remains E1 |
| P-013 | Accessibility: all admin routes, keyboard-only, focus, reduced motion, 200% zoom (UI-011) | `accessibility` implementer | backlog | axe 0 serious/critical all routes; keyboard-only script; no screen-reader claim without E2 |
| P-062 | Input-to-photon harness for NetPlus transport; P50/P95/P99; no RDP/TSplus comparison yet (PERF-002) | `performance` implementer | backlog | reproducible JSON/CSV; marker measurement; explicit NetPlus-only label |

## Wave 4 — media, devices, compatibility

| Card | Scope | Owner | State | Merge gate |
|---|---|---|---|---|
| P-052 | WebRTC product path: agent encoder, RTP bridge, authenticated signaling, ICE/TURN, fallback (TR-005) | `webrtc` implementer | backlog | real browser VP8 track; DTLS/ICE; ticket-bound; input data channel; WS fallback; TURN/TLS in E1 |
| P-053 | Audio output: WASAPI loopback helper, PCM/Opus over WS, browser playback, mute/policy (TR-006/REF-010) | `audio-out` implementer | backlog | audible app audio; mute; policy; bandwidth cap; no virtual-driver claim |
| P-057 | Image and HTML clipboard redirection with size/type limits and policy (REF-010) | `clipboard` implementer | backlog | PNG/CF_DIB and CF_HTML round trip; oversize rejected; no arbitrary CF formats |
| P-012 | File-transfer hardening: progress, cancel, resume, quota, retention, DLP/AV hook, admin browser (REF-006) | `file-transfer` implementer | backlog | resume/cancel idempotent; quota/retention; AV hook fail-closed; no drive-letter claim |
| P-036 | Entra/OIDC hardening: tenant allowlist, group/role claims, SLO, refresh policy (AUTH-009) | `identity-oidc` implementer | backlog | mock IdP wrong tenant/nonce rejected; group mapping; SLO; commercial tenant E3 |
| P-064 | Compatibility matrix: .NET/WPF/WinForms, Office, Electron, single-instance, UWP/Store resolver (COMP-003) | `compatibility` implementer | backlog | reproducible matrix; UWP Notepad resolver or honest failure; Office E3 |
| P-070 | Electron parity: admin mode, multi-window, print/tray/deep links, auto-update consumer (REF-017) | `electron` implementer | backlog | packaged E2E; admin route; print; tray; unsigned disclosure |
| P-058 | Mobile/QR handoff: QR to session, PWA deep link, viewport/gesture polish (REF-013) | `mobile` implementer | backlog | QR resolves and expires; mobile layout; physical device E2 |

## Wave 5 — hardening and residual enterprise

| Card | Scope | Owner | State | Merge gate |
|---|---|---|---|---|
| P-042 | Adversarial isolation: restricted identity, Open/Save dialogs, shell namespace, cross-user files, RDS (ENF-004/ENF-006) | `isolation-lab` implementer | backlog | probe cannot read other users/shell/escape desktop; AppContainer boundary measured; E1 |
| P-010 | Trusted devices: registration, step-up MFA, revocation, risk signals, per-org policy (SEC-005) | `security-devices` implementer | backlog | unknown device requires MFA; revocation immediate; cookie-theft risk documented; audit |
| P-030 | Defender/EDR posture: read-only Defender status/ASR/controlled folder + vendor adapter; no ransomware guarantee (SEC-006) | `security-edr` implementer | backlog | real Defender status; stale/offline shown unknown; parity remains E3/BLOCKED |
| P-031 | Windows Firewall posture: declarative rules, readback/drift, installer-owned changes only (SEC-007) | `security-firewall` implementer | backlog | effective rules match; drift detected; no runtime public-port opening; lab rollback |
| P-015 | Windows local accounts: optional execution identity, DPAPI-sealed credential, launch-as-user, cleanup (AUTH-008) | `windows-accounts` implementer | backlog | `whoami` proves identity; no plaintext password; offboarding disables; multi-session E1 |
| P-051 | RDP device channels: print, audio, mic, drive through guacd; Ghostscript/legal gate (REF-005/TR-006/TR-007/REF-008) | `rdp-channels` implementer | backlog | real printed PDF, audible audio, working mic, mounted drive; no AGPL bundling without review |
| P-054 | Microphone: browser capture + transport; real app mic needs signed virtual audio device (TR-007) | `audio-in` implementer | backlog | consent/mute/no background capture; real app mic remains E2 |
| P-055 | Printing: signed MSIX Print Support App v4 or Guacamole/Ghostscript pipeline, job model, delivery, cleanup (REF-005) | `printing` implementer | backlog | real app print to PDF; job limits; spool cleanup; licence/packaging recorded |
| P-056 | Webcam preview: MediaFoundation capture → browser; app-level user-mode MF virtual camera is E1/E2 and must be tested (REF-008) | `camera` implementer | backlog | preview; consent/indicator; no app-level claim until a real consumer enumerates frames |
| P-063 | WebRTC codec benchmark: VP8/H.264 if licensed, P50/P95, bitrate, CPU (PERF-003) | `performance-webrtc` implementer | backlog | reproducible runs; codec licence; no RDP comparison until P-050 |
| P-071 | Secured folder sharing: browser shared folder + audit; native mapping needs E2 (REF-007) | `folders` implementer | backlog | browser upload/download/list; ACL/quota; no drive-letter claim |
| P-037 | Adjacent, not in the 43: backup encryption/retention/scheduling/restore drill (OPS-005 limitation) | `backup` implementer | backlog | encrypted dump; retention; scheduled task; restore drill |
| P-038 | Adjacent, not in the 43: multi-monitor parity hardening: topology change, window placement, per-monitor geometry; RDP multi-monitor remains blocked (TR-008 limitation) | `display` implementer | backlog | hot-plug/`display.set` revalidation; per-monitor geometry tests; real multi-display E2; no RDP multi-monitor claim |

## Lab-conditional lane (environment exists; agent not tested)

`NP-LAB-BASE` is a Gen2, 2 vCPU Server 2022 Evaluation VM with 1.5 GB startup / 1.0–3.0 GB dynamic (currently 1 GiB assigned), 50 GB dynamic VHDX, RDS-RD-Server in grace and `clean-os` present. Host: 7.9 GB RAM, ~1–2.5 GB free; D: ~10.5–12 GB free. Do **not** restore `clean-os` (it left the RDS grace key absent; the next RDP logon would start a fresh grace) and do not re-run RDP proof sessions. The guest needs 2 GB for agent/capture work; MSI lifecycle runs at 1 GiB. Matrix rows stay BLOCKED until agent/multi-user evidence exists.

| Card | Scope | Lab constraint | Evidence gate |
|---|---|---|---|
| P-014 | AppLocker/WDAC deployment + effective-policy readback (ENF-005) | OS install + snapshot; WDAC self-signed lab-only | audit mode; deploy; revert; `Get-AppLockerPolicy -Effective` |
| P-020 | RDS multi-user sessions + CALs (ENF-009/REF-016/COMP-004) | existing Server 2022 Eval VM with RDS in grace; do not re-run RDP proof sessions or restore clean-os; production CALs E3 | 2 concurrent users (historical); agent-on-Server; CAL state; no termsrv patch |
| P-021 | VM isolation for high-risk apps (ENF-010) | 8 GB host; nested disabled; licensed disposable VM needed for reset-based isolation | app isolated; network policy; no snapshot reset on eval |
| P-023 | Clean-VM install/upgrade/uninstall matrix (HOST-010/REF-018) | existing Server 2022 Eval VM; x64 0.1.0/0.1.1 MSIs; no snapshot reset | install/reboot/upgrade/repair/uninstall JSON |
| P-024 | Runtime TSplus behavioral analysis (REF-004) | existing Eval VM; trial not authorized in this pass; fresh VM preferred | workflows/screenshots; perf; no activation bypass |

## External / certificate / hardware lane (matrix rows stay BLOCKED until evidence)

| Card | Scope | Missing resource | What unblocks it |
|---|---|---|---|
| P-022 | Authenticode signing/timestamping (HOST-010/REF-018/REF-017) | CA-issued code-signing certificate | OV/EV cert; sign + RFC3161 timestamp; `Get-AuthenticodeSignature` Valid. Self-signed is lab-only. |
| P-025 | Real GeoIP database acceptance (SEC-003) | DB-IP Lite or MaxMind data + attribution | operator uploads DB-IP Lite (CC BY 4.0) or GeoLite2 under its terms |
| P-026 | Live SMTP/webhook delivery (OPS-007) | operator credentials or local sink | SMTP creds or MailHog/smtp4dev; delivery/retry evidence |
| P-027 | Physical mobile/authenticator acceptance (REF-013/AUTH-010) | devices | real passkey, mobile session, IME/touch |
| P-033 | Advanced Security parity epic (REF-014) | 2026-12-07: SEC-005 trusted browsers tested (software key, no attestation); SEC-006 Defender status and SEC-007 firewall readback are control-plane-host only | EDR vendor/tenant/detection+response, firewall enforcement/scheduler, hardware attestation and lab apply/rollback evidence |
| P-065 | Full parity audit (REF-019) | P-024 + all rows | independent row-by-row evidence audit |

## Hot-file ownership

Integrator-reserved for Wave 2+: `apps/api/src/app.ts`, `apps/api/src/config.ts`, `packages/shared/src/index.ts`, `apps/web/src/App.tsx`, `apps/api/migrations/*`, root manifests/lockfile, matrix/traceability files. Wave 1 cards P-001/P-002/P-003 are already editing some of these under their running cards; that is Wave 1 scope, not a precedent for Wave 2+.

Token order (only the holder edits): `SessionPage.tsx` P-011 → P-052 → P-053 → P-057 → P-012 → P-054 → P-055 → P-056 → P-071; `ws/gateway.ts` P-011 → P-060 → P-052 → P-053; `host-agent/src/agent.ts` P-041 → P-052 → P-053 → P-056; `isolation.ts` P-040 → P-042 → P-015; `admin-security.ts` P-010 → P-030 → P-031 (P-002 owns `admin-security-network.ts`); `admin-sessions.ts` P-011 → P-060; `routes/system.ts` P-003 → P-037; `admin-directory.ts` P-034 → P-035 → P-036; `protocol.ts` P-011 → P-060 → P-052 → P-053 → P-057.

## Rules

- One editor per file set. No agent edits another card's files without parent approval. Hot files follow the token order above.
- Migrations are reserved: P-002 → `006_*`, P-003 → `007_*`; later cards do **not** choose numbers. The integrator allocates the next free number at merge time. Migrations are additive and never edited after merge.
- Do not run the full `pnpm test` integration suite concurrently: it drops `netplus_test`. Parent serialises integration runs; cards run targeted tests only.
- Never print, commit or paste secrets, signing keys, real GeoIP databases or customer data. Test credentials live only in gitignored `.data/beta-acceptance/`.
- No fake completion: a card moves to `review` only with command output, tests or real-host evidence. A merged scaffold, schema or UI label does not change a matrix row.
- Lab-conditional cards start only after `NP-LAB-BASE` has an installed OS and a `clean-os` snapshot; external-lane cards start only when the named certificate/data/credential/device exists. The implementable E0 part may be split into a separate card, but a blocked acceptance must never be hidden inside a running card.
- The per-row state, missing artifact, licence, acceptance and environment class live in `docs/PARITY_ROADMAP.md`; update both documents together.
