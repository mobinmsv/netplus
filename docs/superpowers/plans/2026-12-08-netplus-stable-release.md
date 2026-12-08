# NetPlus Stable 1.0 — Master Execution Plan

> **For agentic workers:** this is the program-level plan. Before coding any task,
> write its step-level implementation sub-plan with the `writing-plans` skill
> (exact files, signatures, failing tests, commands) and execute it task-by-task.
> Steps use checkbox (`- [ ]`) syntax in the sub-plan. Do not start a task without
> its sub-plan and its acceptance evidence defined.

**Goal:** take NetPlus from the current verified core to a stable, documented,
security-reviewed release with every remaining product capability either working
with real evidence or explicitly gated behind an external prerequisite.

**Architecture:** eight dependency-ordered phases. Phase 0 fixes truth, CI,
H.264 closure and release hygiene. Phases 1–3 close all work that is executable
without external purchases (near-done features, Windows isolation, service/MSI).
Phase 4 handles multi-user/RDS, farm/HA and the input-to-photon benchmark.
Phase 5 handles media/devices and client parity. Phase 6 handles enterprise
security/identity parity. Phase 7 is signing, release audit and GA. External
lanes (CALs, CA certificate, signed drivers, real IdP/AD, TSplus runtime,
physical devices, pentest) run in parallel and gate only the tasks that need
them.

**Tech Stack:** Node.js ≥22, pnpm 8.6 workspace, TypeScript, Fastify, PostgreSQL,
React/Vite, Windows host agent (Node + C#/Win32 helpers), ffmpeg/x264, WebCodecs,
WebRTC/wrtc, Electron, Vitest, Playwright, PowerShell.

**Spec / source of truth:** `docs/FEATURE_MATRIX.json` + `docs/FEATURE_MATRIX.md`
(per-row status/evidence), `docs/PARITY_ROADMAP.md` (P-card file ownership and
merge gates), `docs/PARITY_EXECUTION_PLAN_FA.md` (existing phase detail),
`docs/SESSION_WORKER_ARCHITECTURE.md`, `docs/PERFORMANCE_METHOD.md`, `specs/`,
and `.project-state/BLOCKERS.md`. This master plan fixes order, dependencies,
acceptance gates and release criteria; where it conflicts with a row’s evidence,
the matrix wins until regenerated.

---

## Status and authority (2026-12-08)

- Current matrix snapshot: 129 rows; **34 open** = 12 BLOCKED + 21 IN_PROGRESS +
  1 DISCOVERED; 20 VERIFIED / 47–50 TESTED / 27 IMPLEMENTED (counts vary by
  regeneration; always cite the generated file).
- The H.264/WebCodecs commit (`70c23bc`) is **not yet reflected** in the matrix.
  Phase 0 fixes that before any release claim.
- “Lab-possible”, “UI exists” and “scaffold merged” are not acceptance. Only
  real evidence moves a row.
- Evaluation/grace RDS is lab-only. CALs, code-signing certificates, signed
  drivers, real AD/Entra, TSplus runtime and physical devices are external.
- Stable 1.0 is **not** a claim of byte-for-byte TSplus parity. Parity 1.1
  requires the external lane and the REF-019 audit.

## Definition of “Stable 1.0”

Stable 1.0 ships only when all of the following are true:

1. **Scope:** every P0/P1 row in the shipped feature set is VERIFIED or has a
   signed-off, default-off gate with a documented limitation; no BLOCKED row is
   advertised as available.
2. **Security:** no open critical/high vulnerability; auth/authz/CSRF/session
   revocation verified; secrets never logged; audit covers sensitive mutations;
   dependency/CVE programme green; pentest findings fixed or accepted.
3. **Reliability:** install → upgrade → repair → uninstall; backup/restore drill;
   service crash/reboot recovery; HA claim only with two-instance evidence;
   rollback to the previous release verified.
4. **Performance:** input-to-photon P50/P95/P99 published for the shipped
   transport; no regression beyond the agreed budgets; bandwidth/CPU documented.
5. **UX:** Persian-first RTL and English LTR; accessibility axe 0 serious/
   critical on all routes; keyboard-only flow; mobile/PWA smoke.
6. **Artifacts:** x64 MSI, Electron installers, host agent, SBOM, checksums,
   release notes, known limitations, traceability regenerated; code signing done
   if the release channel requires it (otherwise “unsigned RC” is not GA).
7. **Docs:** operations/runbooks, TLS/reverse-proxy guide, ffmpeg/licensing note,
   backup/restore, upgrade/rollback, security model, support matrix.

## Global constraints

- Deny by default; authorization is server-side; hiding UI is never enforcement.
- Signed launch tickets, Ed25519 host trust, one-time tickets and path
  confinement remain non-negotiable.
- No secret in logs, API responses, git or the client; no fake data or mock
  production paths.
- No Windows licensing/activation/termsrv/CAL bypass; evaluation grace is never
  parity; do not reset evaluation timers.
- One editor per file set; hot files (`ws/gateway.ts`, `SessionPage.tsx`,
  `agent.ts`, migrations, `app.ts`) follow the token order in
  `docs/PARITY_ROADMAP.md` §3.2. Use `D:` worktrees for conflicting work.
- Every task ends with: implementation, tests/real evidence, docs, matrix +
  `REQUIREMENTS_TRACEABILITY.csv` + `.project-state` update.
- VibeFarsi is mandatory for UI; logical CSS; Persian digits; never mirror
  remote pixels.
- Do not add a dependency without a licence/security note. ffmpeg is external,
  not bundled; its build licence is the operator’s choice.
- No performance or parity claim without a reproducible benchmark/evidence.

## Review focus (the five failure modes most likely to bite)

1. **H.264 silently not active:** on plain HTTP `VideoDecoder` is undefined, so
   the session stays JPEG while the user believes “max speed” is on. The codec
   badge, secure-context warning and docs must make this obvious; test HTTP vs
   HTTPS.
2. **Recording vs H.264:** recording is JPEG-only. If recording is enabled (or
   changed mid-session), H.264 frames must not be silently dropped from the
   archive. Test the policy handoff and document the reconnect requirement.
3. **Worker/service cross-session leakage:** a Session-0 service must never
   capture/input an interactive desktop; a worker must never read another
   session’s pipe/token. Test import guard, WTS token/SID checks and cross-user
   denial.
4. **HA split-brain/duplicate launches:** two API instances must not both own a
   host/session. Test kill, stale lease, fencing, reconnect and duplicate launch.
5. **Upgrade/rollback data loss or unsigned update:** a tampered manifest,
   wrong key, expired manifest, rollback-floor violation or service restart must
   fail closed without losing the previous version or sessions. Test all.

---

## Phase map

| Phase | Outcome | Rows/cards | Env | Estimate (1 eng.) |
|---|---|---|---|---|
| 0 | Truth, CI, H.264 closure, release hygiene | H.264 follow-up, SEC-013 baseline | E0 | 1–2 weeks |
| 1 | Near-done features + transport hardening | REF-006/010, TR-003, SES-010, OPS-006, REF-009, AUTH-009, REF-011, REF-013, UI-011, COMP-003, REF-017, H.264 hardware/raw | E0 + E1 | 8–12 weeks |
| 2 | Windows execution and isolation | ENF-004/005/006, HOST-009, AUTH-008 | E0 + E1 | 8–10 weeks |
| 3 | Service, MSI, staged update | HOST-010 (build), REF-018 (build), P-016 | E0 + E1 | 5–7 weeks |
| 4 | Multi-user, farm/HA, benchmarks, parity | ENF-009, REF-016, COMP-004, SES-010/OPS-006/REF-009, PERF-002/003, REF-004/019 | E1 + E3/CAL | 8–12 weeks |
| 5 | Media, devices, clients, display | TR-005/006/007, REF-005/007/008, REF-013, TR-008, UI-009 | E0 + E2/E3 | 8–12 weeks |
| 6 | Enterprise security and identity parity | SEC-005/006/007, REF-014, AUTH-009/REF-011, SES-007 gap | E0 + E3 | 6–8 weeks |
| 7 | Signing, release audit and GA | HOST-010, SEC-012, REF-018/019, SEC-013 | E2/E3 | 6–8 weeks |

**Realistic total:** 50–71 engineering weeks for one engineer (12–16 months),
including external waiting only if prerequisites arrive on time. With two
implementers and parallel external lanes: **7–9 months**. These are engineering
estimates, not commitments; external procurement can extend them.

---

## Phase 0 — Truth, CI, H.264 closure (1 week)

**Exit:** matrix reflects the current code (including H.264), full suite/build
green, H.264 production limits documented, backup/restore drill passed, release
checklist written.

| ID | Task | Deliverable | Depends | Acceptance evidence | Size |
|---|---|---|---|---|---|
| S0.1 | Matrix/traceability sync | Regenerate `FEATURE_MATRIX.json/md`, `REQUIREMENTS_TRACEABILITY.csv`; add H.264/WebCodecs to TR-001/TR-002/TR-005/PERF-002 notes; update `AGENTS.md` test counts and `.project-state` | — | Generated files + diff; H.264 row text matches code; no stale “JPEG-only” claim | S |
| S0.2 | H.264 production closure | Decide/document TLS termination for WebCodecs; ffmpeg discovery/licence note; recording policy (JPEG) and mid-session behavior; reconnect keyframe; level/resolution limits; codec badge; add `docs/H264_TRANSPORT.md`; tests | S0.1 | Real Chromium HTTP → JPEG and HTTPS → H.264; recording-on test; keyframe-on-reconnect test; docs | M |
| S0.3 | Green CI baseline | `pnpm typecheck`, full `pnpm test`, web build, Playwright E2E (accessibility/desktop-shell drift fixed or honestly gated); CI jobs for unit/integration/build/audit/SBOM | — | CI run URL/logs; zero failed tests or documented blocker | M |
| S0.4 | Backup/restore + release checklist | Encrypted dump, retention, scheduled restore drill, artifact manifest/checksums, release checklist | — | Restore into throwaway DB with row counts; checklist committed | M |
| S0.5 | Hygiene | Secrets scan, untracked vendor/provenance review (`TRUTH_PASS`, `prompts/`, `skills/`, VM script), dependency audit, known-limitations update | — | Scan output; every untracked file committed or removed with reason | S |

**H.264 follow-ups folded into S0.2/S1.1:** raw-frame pipeline (remove JPEG
intermediate), hardware encoder (`h264_mf`/`nvenc`/`qsv`/`amf`) benchmark,
level >1080p handling, and production TLS/reverse-proxy guidance.

## Phase 1 — Near-done features and transport hardening (6–8 weeks)

**Exit:** file transfer, clipboard, RDP scaffold→real guacd, single-host HA,
SAML/OIDC, mobile/QR, accessibility and E0 compatibility are TESTED/VERIFIED
with evidence; H.264 hardware/raw results published.

| ID | Task | Deliverable / rows | Depends | Acceptance evidence | Size |
|---|---|---|---|---|---|
| S1.1 | H.264 raw + hardware encoder | Feed BGRA/raw frames to ffmpeg (no JPEG intermediate); detect and test `h264_mf`, `nvenc`, `qsv`, `amf` with fallback; resolution/level; benchmark | S0.2 | Same-session benchmark (CPU, encode ms, bitrate, input-to-photon later); automatic fallback; docs | L |
| S1.2 | File transfer hardening — REF-006/P-012 | Progress, idempotent cancel/resume, per-org quota, retention sweeper, fail-closed AV/DLP hook, admin transfer browser | S0.4 | Integration tests for resume/cancel/quota/retention/AV; no drive-letter claim | L |
| S1.3 | Clipboard image/HTML — REF-010/P-057 | PNG/CF_DIB + CF_HTML round trip, size/type limits, policy, UI | S1.2 | Unit + opt-in Windows tests; oversize/unsupported rejected | M |
| S1.4 | RDP M3 real guacd — TR-003/P-050 | Ticket route, Origin check, vendored Guacamole client, guacd sidecar, real RDS session, pixel/input, error paths | E1 guacd/Docker; P-060 later | Real guacd E2E + logs; no pixel claim without it | XL |
| S1.5 | Single-host HA/failover — SES-010/OPS-006/REF-009/P-060 | Two API instances, host→instance routing, agent reconnect, leases/fencing, gateway health, no split-brain | P-011 socket work | Kill/restart scenario + reconnect; single-host HA only | XL |
| S1.6 | SAML + OIDC hardening — AUTH-009/REF-011/P-035/P-036 | SAML SP (signed assertion, audience/recipient/time, replay, ACS, metadata); tenant allowlist, group/role claims, SLO, refresh | — | Local SAML IdP negative matrix; mock OIDC tenant/nonce/audience; real IdP remains E3 | L |
| S1.7 | Mobile/QR — REF-013/P-058 | One-time QR→session, PWA deep link, viewport/gesture polish, expiry | P-013 token | Playwright mobile + expiry; physical device E2 remains | M |
| S1.8 | Accessibility — UI-011/P-013 | Keyboard-only all admin routes, focus trap/live region, reduced motion, 200% zoom, axe 0 serious/critical | — | axe report + keyboard script; screen-reader/physical device remains E2 | M |
| S1.9 | E0 compatibility matrix — COMP-003/P-064 | .NET/WPF/WinForms/Electron sample apps, single-instance, UWP/Store resolver, per-app status | — | Reproducible matrix; Office E3; no universal claim | L |
| S1.10 | Electron parity — REF-017/P-070 | Admin mode, multi-window sessions, tray, print IPC, deep links, updater consumer | P-016 later | Packaged E2E; unsigned disclosure; signing Phase 7 | L |

## Phase 2 — Windows execution and isolation (6–8 weeks)

**Exit:** Session-0 supervisor + per-user worker on a real host/VM; AppContainer/
WDAC/AppLocker and cross-user adversarial probes pass; local accounts/credential
vault work; isolation rows move only with E1 evidence.

| ID | Task | Deliverable / rows | Depends | Acceptance evidence | Size |
|---|---|---|---|---|---|
| S2.1 | Service + per-user worker — HOST-009/P-041 | Supervisor in Session 0, worker in user session via WTS token; IPC/HMAC; import guard; backoff; logoff/reboot; routing | Existing AppContainer adapter; S2.2 for production profiles | Worker evidence, no Session-0 capture, kill/restart, multi-user VM | XL |
| S2.2 | AppContainer/WDAC/AppLocker — ENF-004/005/006/P-040/P-042 | Approved executable profiles, AppContainer file boundary, adversarial probe (shell/desktop/Open-Save/cross-user), WDAC signed policy, rollback | P-040 code | Probe denial matrix on E1; real Win32 app still launches; no false isolation claim | XL |
| S2.3 | Windows accounts — AUTH-008/P-015 | DPAPI-sealed credential, launch-as-user, portal→SID mapping, offboarding, admin UI | S2.2 | `whoami` identity, no plaintext, cross-user isolation, cleanup | L |
| S2.4 | MSI/service build — HOST-010/REF-018 (build half) | x64 current-payload MSI, install→upgrade→repair→uninstall, service recovery, config ACL, logs | S2.1 | Clean-VM matrix; unsigned build noted; signing in Phase 7 | L |
| S2.5 | Compatibility on Server/RDS — COMP-004/P-020 | Agent on Server 2022/2025 eval; capture/input/worker; single-instance/Office notes | S2.1 | Server matrix; Office/licensed RDS external | L |
| S2.6 | Isolation acceptance — ENF-004/006 | Two-user clean VM, cross-user pipe/file denial, AppContainer-in-worker, reboot | S2.1/S2.2 | Signed-off probe report; rows only then VERIFIED | L |

## Phase 3 — Service, packaging and staged update (4–6 weeks)

**Exit:** signed-capable update manifest/staging/rollback; release bundles built
from the current payload; upgrade/rollback tested; no unsigned artifact claimed
as GA.

| ID | Task | Deliverable / rows | Depends | Acceptance evidence | Size |
|---|---|---|---|---|---|
| S3.1 | Staged updater — SEC-012/P-016 | Manifest (Ed25519), verification, staging, previous-version restore, key rotation, service-safe restart | S2.4 | Tamper/wrong key/expired/rollback-floor rejected; happy path + rollback | L |
| S3.2 | Release bundles | x64 MSI, host agent, Electron NSIS/portable, SBOM, checksums, third-party licences, reproducible build script | S3.1/S2.4 | Artifact manifest + hashes; install on clean VM | L |
| S3.3 | Upgrade/rollback matrix | Install→upgrade→repair→uninstall; data/config retention; service recovery; previous version restore | S3.2 | Scripted matrix report | M |
| S3.4 | Ops pack | Backup encryption/retention/schedule (P-037), alerting (OPS-007), runbooks, monitoring, capacity | S0.4 | Restore drill + alert test; no secret in logs | M |

## Phase 4 — Multi-user, farm/HA, benchmarks, parity (6–8 weeks + external)

**Exit:** licensed multi-user RDS evidence or explicit gate; two-instance HA;
input-to-photon and codec benchmarks published; TSplus runtime analysis and
parity audit either complete or explicitly external.

| ID | Task | Deliverable / rows | Depends | Acceptance evidence | Size |
|---|---|---|---|---|---|
| S4.1 | Multi-user RDS — ENF-009/REF-016/COMP-004 | Licensed Server/CALs, RDS deployment/broker, ≥2 users, per-user workers, docs | CALs/E3; S2.1 | Real multi-user evidence; eval grace never parity | XL |
| S4.2 | Farm/HA — SES-010/OPS-006/REF-009/P-060 | Shared leases/fencing in Postgres, host→instance routing, failover, no split-brain, gateway health | S1.5 | Two instances, kill/partition/reconnect tests | XL |
| S4.3 | VM-per-app — ENF-010 | Adapter/design or explicit out-of-scope decision; resource/licensing check | E1/E3 | Decision record; disable claim if unavailable | L |
| S4.4 | Input-to-photon harness — PERF-002/P-062 | Marker app, browser perf marks, P50/P95/P99, loopback + shaped network, JSON/CSV | S1.1 | Reproducible report; NetPlus-only label | M |
| S4.5 | WebRTC codec/decision benchmark — PERF-003/P-063 | VP8 (H.264 if licensed), bitrate/CPU/latency, LAN/shaped; go/no-go for the product path; RDP comparison only after S4.1 | Existing WebRTC POC | Reproducible report; codec licence noted; decision recorded | M |
| S4.6 | TSplus runtime analysis — REF-004 | Authorized isolated host, workflows, screenshots, services | E3 | Runtime evidence; public-docs/static remains fallback | L |
| S4.7 | Parity audit — REF-019 | Row-by-row reference comparison, gaps, non-claims | S4.6 | Audit report; no percentage beyond evidence | L |

## Phase 5 — Media, devices, clients (8–10 weeks)

**Exit:** audio output, mic, webcam, printing and drive redirection either work
with real app evidence or are default-off/gated; display, branding and client
parity complete.

| ID | Task | Deliverable / rows | Depends | Acceptance evidence | Size |
|---|---|---|---|---|---|
| S5.1 | Audio output + mic — TR-006/007/P-053/P-054 | WASAPI loopback, PCM/Opus, browser playback, mute/consent/policy; app-level mic needs signed driver (E2) | — | Real audible output; mic monitor; app-level device gated if driver absent | L |
| S5.2 | Printing — REF-005/P-055 | Real app print dialog via Print Support App/virtual printer; job model, limits, cleanup; Ghostscript/licence decision | E2 driver/signing | Real app print to PDF; otherwise default-off + session-view PDF fallback | XL |
| S5.3 | Webcam — REF-008/P-056 | MediaFoundation capture → browser; app-level virtual camera E2 | — | Preview + consent; app-level gated if driver absent | L |
| S5.4 | Drive redirection — REF-007/REF-010/P-071 | Client-side virtual drive/WebDAV/SMB, Open/Save, drive letters, ACL/policy | E2 native | Real Open/Save + drive test; no claim until then | XL |
| S5.5 | WebRTC production — TR-005/P-052 | Fix VP8 frame delivery; ICE/TURN/coturn/TLS; browser matrix; data-channel input; WS fallback; go/no-go | S4.5 | Real browser video track + TURN; otherwise demote to experimental | XL |
| S5.6 | Multi-monitor/display — TR-008/P-038 | Topology change, hot-plug refresh, window placement, per-monitor geometry/DPI | — | Real multi-display E2; no RDP multi-monitor claim | L |
| S5.7 | Branding/custom domain/roles — UI-009/AUTH-002 gap | Custom domain, page templates, full role editor, localization cleanup | — | Browser E2E + screenshots | M |

## Phase 6 — Enterprise security and identity parity (5–7 weeks)

**Exit:** enterprise identity, trusted devices, Defender/firewall posture and
CVE/pentest programme are tested; only vendor EDR, ransomware guarantee and
hardware attestation remain explicit non-claims (or are purchased/gated).

| ID | Task | Deliverable / rows | Depends | Acceptance evidence | Size |
|---|---|---|---|---|---|
| S6.1 | Real AD/Entra acceptance — AUTH-009/REF-011 | Real domain/tenant, nested groups, JIT, offboarding; Kerberos/WIA optional | E3 | Real IdP test; otherwise IN_PROGRESS | L |
| S6.2 | Trusted devices/step-up — SEC-005/P-010 | Risk signals, cross-instance revocation, cookie-theft model, admin UI | S4.2 | Unknown device step-up; revoke; audit | M |
| S6.3 | Defender/firewall — SEC-006/007/REF-014/P-030/P-031 | Read-only posture + declared rules, GPO/scheduler, drift, lab apply/rollback | E1 | Real status/drift; no ransomware guarantee | L |
| S6.4 | CVE/SBOM/pentest — SEC-013/P-032 | CI audit/OSV, SBOM diff, exceptions, independent pentest, fix findings | S0.3 | Green scheduled runs; pentest report | L |
| S6.5 | Shadowing consent — SES-007 gap | Pre-attach approval, recording of observed sessions, shared observer registry | S4.2 | Two-browser approval/deny/stop/expiry tests | M |

## Phase 7 — Signing, release audit and GA (5–7 weeks)

**Exit:** signed (or explicitly unsigned RC) artifacts, upgrade/rollback matrix,
full regression/load/DR, docs/traceability and a signed GA decision.

| ID | Task | Deliverable / rows | Depends | Acceptance evidence | Size |
|---|---|---|---|---|---|
| S7.1 | Code signing — HOST-010/REF-018/P-022 | CA cert, Authenticode MSI/EXE/Electron, timestamp, SmartScreen, key custody/rotation | E2 cert | `Get-AuthenticodeSignature` valid on all artifacts | L |
| S7.2 | Release audit — REF-019/SEC-013 | Parity matrix, security review, SBOM/licences, known limitations | S4.7/S6.4 | Audit report + sign-off | L |
| S7.3 | Full regression/load/DR | Windows 10/11/Server, Chrome/Firefox/Edge, mobile, a11y, load/soak, backup/restore, HA failover | All | Matrix of runs, no P0/P1 failures | XL |
| S7.4 | GA docs | Operations, TLS/proxy, upgrade/rollback, backup, support matrix, release notes | S7.2 | Docs published and linked | M |
| S7.5 | GA gate | Go/no-go against the Stable 1.0 definition; gated features disabled by default | All | Signed checklist | S |

---

## External gates (start procurement now; do not block internal phases)

| Gate | Needed for | Unlock action | If unavailable |
|---|---|---|---|
| RDS CALs + licensed Server | ENF-009/REF-016/COMP-004/S4.1 | Purchase/assign CALs; licensed host | RDS stays eval/TESTED; multi-user not GA |
| Code-signing CA cert + token/HSM | HOST-010/REF-018/S7.1 | Buy cert; define custody | Unsigned RC only; not enterprise GA |
| Signed virtual drivers | REF-005/007/008/TR-007/S5.1–S5.4 | Driver dev + attestation signing | Features default-off/gated |
| Real AD/Entra tenant | AUTH-009/REF-011/S6.1 | Provide test tenant/domain | IN_PROGRESS; mock only |
| Authorized TSplus runtime | REF-004/REF-019/S4.6 | Isolated authorized host/trial | Static/public-doc audit only |
| Physical devices | UI-011/REF-013/passkeys/TR-008 | Phones, displays, authenticators | Simulated/E2 gated |
| Pentest budget | SEC-013/REF-014/S6.4/S7.2 | Independent firm | Internal review only; GA risk |
| Docker/WSL guacd + TURN | TR-003/TR-005/S1.4/S5.5 | Linux sidecar/public IP | RDP/WebRTC remain BLOCKED |
| VM resources | ENF-010/S4.3 | RAM/disk/licensed disposable VM | VM-per-app out of scope |

**Procurement order:** start code-signing, RDS CALs, signed-driver vendor and
pentest at Phase 0; they have the longest lead times. Start the real AD/Entra
tenant and TSplus runtime during Phase 1.

## Release gates

- **Gate A (end Phase 0):** matrix truthful, H.264 closure, full suite/build/CI
  green, backup drill, no untracked ambiguity.
- **Gate B (end Phase 3):** isolation/worker evidence, MSI/upgrade/rollback,
  staged updater, ops/backup.
- **Gate C (end Phase 6):** identity/security evidence, CVE/pentest, load/soak,
  accessibility, media/device decisions, parity audit.
- **GA (end Phase 7):** Stable 1.0 definition met; gated features default-off
  and documented; signed artifacts or explicit unsigned-RC decision.

## Critical path and parallelism

Critical path: **S0.2 → S1.1 → S2.1/S2.2 → S2.4 → S3.1 → S4.2 → S7.1/S7.3/S7.5**.

Parallel lanes:
- Identity: S1.6 → S6.1/S6.2.
- Media/devices: S1.2/S1.3 → S5.1–S5.4.
- RDP/WebRTC: S1.4 (RDP) and S4.5 (WebRTC decision/benchmark) → S5.5 (WebRTC production).
- Security: S0.5 → S6.3/S6.4 → S7.2.
- Docs/traceability: continuous; S0.1 and every task; S7.4.

Do not run two editors on the same hot file. Use the worktree rules and token
order in `docs/PARITY_ROADMAP.md` §3.

## Definition of done for every task

1. Step-level sub-plan written and approved.
2. Failing test/evidence defined first; implementation; test passes.
3. Real evidence captured (log/screenshot/report) where the task requires it.
4. Docs + `FEATURE_MATRIX.*` + `REQUIREMENTS_TRACEABILITY.csv` + `.project-state`
   updated; known limitations explicit.
5. Commit with a focused message; no unrelated files.
6. Reviewer sign-off; no claim beyond evidence.

## Do not build / do not claim

- No drive redirection claim from a browser shared-folder UI.
- No app-level audio/mic/camera claim from a loopback/preview.
- No print-dialog claim from a session-view PDF.
- No RDP/WebRTC parity from a scaffold or fake server.
- No isolation claim from app-only capture or Job Objects alone.
- No multi-user parity from evaluation grace without CALs.
- No H.264 “maximum speed” claim without input-to-photon and a comparison.
- No unsigned installer as enterprise GA.
- No TSplus code/assets copied; no licensing bypass.

---

## Execution handoff

Plan saved at `docs/superpowers/plans/2026-12-08-netplus-stable-release.md`.
Before implementation, review this plan and choose:
- **Subagent-driven** — a fresh implementer per task + fresh reviewer; best for
  the isolation/service/security tasks because mistakes are expensive.
- **Native** — the current session implements each task; faster/cheaper, with one
  fresh reviewer at the end; best for Phase 0/1 near-done tasks.

Recommended: start Phase 0 natively, then use subagent-driven execution for
Phase 2/3 (isolation and service) where a shipped mistake is costly.
