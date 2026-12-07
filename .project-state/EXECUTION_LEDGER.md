# Execution ledger — Phase 0 and Phase 1

Plan: `docs/PARITY_EXECUTION_PLAN_FA.md`
Started: 2026-12-07 (Asia/Tehran)
Rule: a task is complete only with a command output or a committed evidence file; status changes are recorded here and in the matrix only with evidence.

## Environment facts (verified)

- Repo `main` at `0e5a9f7` before Phase 0; clean except pre-existing untracked `prompts/`, `skills/`, `docs/TRUTH_PASS_2026-12-05.md`, `scripts/windows/vm-boot-when-safe.ps1`.
- Node 22.20.0, pnpm 8.6.11, PostgreSQL accepting connections on 5432.
- Docker daemon is NOT running; WSL2 Ubuntu 22.04 is available.
- Dev database `netplus` admin password no longer matches `.env`; do not mutate the user's dev DB. Accessibility E2E runs against the disposable seeded `netplus_e2e_test` server (`scripts/test/webauthn-e2e-server.mts`, `localhost:8090`).
- Preview server `vite preview` on `127.0.0.1:4173` serves the built SPA; it must be restarted after a rebuild if it caches `index.html`.

## Phase 0 — truth and green baseline

| Task | State | Evidence |
|---|---|---|
| T0.1 repair E2E drift | **complete** | commit `0e5a9f7`; desktop-shell 9/9; accessibility 5 passed + 1 gated skip (0 serious/critical axe); portal 1/1 |
| T0.2 correct stale docs | **complete** | roadmap/lab status/BLOCKERS reconciled 2026-12-07; AGENTS.md counts/claims updated (`512a277`); ACCESSIBILITY_AUDIT session/supplemental evidence updated |
| T0.3 regenerate and reconcile matrix | **complete** | UI-011 → TESTED with 2026-12-07 evidence; SEC-013 evidence refreshed (stays IN_PROGRESS pending a green scheduled CI run); ENF-005 → TESTED (lab); matrix regenerated: 128 rows, 20 VERIFIED / 44 TESTED / 27 IMPLEMENTED / 14 IN_PROGRESS / 20 BLOCKED / 2 DISCOVERED / 1 N/A, 50.0% verified-or-tested |
| T0.4 green baseline | **complete** | `pnpm typecheck` exit 0; `pnpm test` exit 0: 77 passed + 1 skipped files, **589 passed + 2 skipped tests** (999.79 s, `.data/phase0-test.log`). After Phase 2 + QR/Electron: **607 passed + 2 skipped** (290.97 s). After Phase 3 update core: **636 passed + 1 environmental timeout + 2 skipped** across 82 files (804 s); the timeout was the FreeRDP probe under RAM pressure, isolated rerun **6 passed + 1 skipped in 194 ms**. Typecheck green |

### Root causes repaired in T0.1 (real regressions, not weakened tests)

1. `RemoteAppDesktop` defaulted new sessions to `normal` although docs and tests require edge-to-edge `maximized`.
2. The local titlebar, layout menu, minimize/close controls and `titlebarBadge` render were dropped by an earlier rewrite; handlers, CSS and copy strings still existed. Restored.
3. `AUTO_FIT_TO_FRAME` was hard-disabled; docs and acceptance require fixed-size refit. Re-enabled, gated to initial launch before user adjustment.
4. The fit calculation added one 8 px side while CSS uses an 8 px frame on all four sides; fixed.
5. The late-aspect-settle fit was blocked by the "initial resize acknowledged" flag; separated it from "auto-fit already done".
6. The desktop-shell test hardcoded storage key `v2` while the component uses app-scoped `v3`; test now discovers the key instead of hardcoding a version.
7. The a11y keyboard test used a nonexistent session, so the correctly-hidden-until-first-frame canvas never appeared; it now supplies a mocked authenticated socket with a real JPEG frame. All assertions unchanged.

## Phase 1 — affordable slices

| Task | State | Notes |
|---|---|---|
| T1.5 security CI | **verified locally** | `.github/workflows/supply-chain.yml` has audit/OSV/SBOM-diff jobs. 2026-12-07 local: audit PASS 0 advisories/216 prod entries; OSV PASS 0/152; regenerated SBOM diff PASS; docs/SBOM.json refreshed 150→152 (ldapts, strict-event-emitter-types) |
| T1.8 accessibility | **complete (automated)** | desktop-shell 9/9; accessibility 5 passed + 1 gated skip; supplemental `E2E_A11Y_FULL=1` 15 routes, 0 serious/critical; only known incomplete observer overlay. UI-011 → TESTED, screen reader/physical device remains E2 |
| T1.3 real guacd | **partial / version-gap evidence** | guacd 1.3.0 + RDP plugin installed from the free Ubuntu archive in WSL; real `select→args` handshake PASS (75 args, printing/audio/mic/drive advertised). The opt-in live test fails because 1.3.0 does not advertise `cert-fingerprints`; the gateway requires guacd 1.6.x certificate pinning. TR-003 stays BLOCKED. No RDP pixel claim |
| T1.1 file transfer | **scan hook implemented** | quota/retention/cancel/resume/preview already existed; added fail-closed external malware/DLP scan hook (`FILE_TRANSFER_SCAN_*`), unit 6/6, no shell, no stdout leak. Route integration + full regression pending |
| T1.2 clipboard image/HTML | **not affordable in this slice** | Windows clipboard bridge is explicitly text/CF_HDROP only; image/HTML needs new native formats, protocol fields, size/type policy and a real Windows acceptance test |
| T1.4 HA | **not affordable in this slice** | no coordination service; two-instance routing/failover is a multi-day change touching gateway hot files |
| T1.6 QR handoff | **implemented and tested (simulated mobile)** | migration 014; hash-only 256-bit token in URL fragment; 120 s TTL; atomic single-use; cross-user 404 without burning; CSRF/rate limit; reconnectSession policy reuse; no cookie/auth session; audit without token. Integration 7 + unit 3 + mobile E2E 3 passed. Physical phone remains blocked |
| T1.7 SAML | **not affordable in this slice** | no SAML SP, signed assertion/audience/replay checks; security-sensitive and larger than one session; real IdP remains E3 |
| T1.9 Server/RDS compatibility | **blocked by lab capacity this slice** | VM is Off; needs a packaged agent + Node on Server 2022 and a 2 GB guest run |
| T1.10 Electron | **bounded slice implemented, source-tested** | portal print-only preload, setup/portal bridge split, explicit admin/portal menu, anchored `netplus://` allowlist, sandboxed window.open child; Electron E2E 2/2. Signing/auto-update apply/tray/packaged protocol acceptance remain BLOCKED |

## Phase 2 — isolation (2026-12-07)

| Task | State | Evidence |
|---|---|---|
| T2.1 AppContainer hardening + adversarial | **measured boundary complete; broader T2.1 partial** | `tests/windows/appcontainer.test.ts` **5/5** opt-in: token/SID, capability, visible window, privileges (SeChangeNotify only), low integrity, parent-process/named-pipe/SCM/clipboard/junction/network/desktop denials, Job-limit distinction. Docs: `docs/APPCONTAINER_ISOLATION.md`, `docs/PHASE2_ISOLATION_ACCEPTANCE.md`. Still missing: Open/Save dialog, COM/handle duplication, compromised authorized app, private desktop, AppContainer-in-RDS-VM |
| T2.2 AppLocker in the VM | **complete (lab, evaluation)** | path-rule policy Enforced; allowed `whoami.exe` ran as `labuser1`, denied copy blocked (1260, event 8004); previous policy restored; denied runs after reboot. Evidence: `.data/windows-lab/evidence/phase2-applocker-2026-12-07.json`, `phase2-applocker-postreboot-2026-12-07.json`; scripts committed |
| T2.3 local-account separation | **lab evidence; product still absent** | `phase2-local-account.ps1`: both users non-admin, medium integrity, no dangerous privileges, cross-profile read/write/delete denied, System32 write denied → `LOCAL_ACCOUNT_PASS`. AUTH-008 stays DISCOVERED (no portal/vault/launch-as-user) |
| T2.4 RDS VM adversarial acceptance | **partial** | local-account and AppLocker adversarial tests ran on the Server 2022 RDS VM; AppContainer-in-VM was not run because the VM has no packaged agent/Node runtime. The AppContainer tests ran on the Windows 11 host. No claim of RDS-session AppContainer isolation |
| Resource/rollback safety | **complete** | pre-check 1.31 GB free (stopped preview/WSL → 3.23 GB); VM 2 GB dynamic; `clean-os` checkpoint used; AppLocker/batch-right changes discarded; VM **Off**, host free 3.32 GB |

Findings: AppContainer alone does not block child processes (Job active-process limit does); a junction to a broadly-readable system file is not an escape (DACL, not path); in-place AppLocker rollback needs a reboot; AppLocker does not govern the built-in Administrator, so standard-user tests are required; Windows exit codes for denied file writes/deletes are unreliable, so acceptance uses filesystem effects.

## Phase 3 — service, install, update (2026-12-07)

| Task | State | Evidence |
|---|---|---|
| T3.1 per-user worker | **BLOCKED / design only** | `docs/SESSION_WORKER_ARCHITECTURE.md` (Session-0 supervisor, per-session worker, HMAC pipe, WTS/CreateProcessAsUser, backoff, no Session-0 capture); service XML/config ACL hardened. No worker merged; HOST-009 stays BLOCKED |
| T3.2 update apply/rollback | **core implemented; real apply BLOCKED** | `apps/host-agent/src/update-apply.ts` + `tests/unit/agent-update-apply.test.ts` (38) and updater load cases (13) = **51 passed**, host-agent typecheck green; re-verifies signed manifest/artifact, rollback floor, atomic state/lock, quarantine, stop→install→start, failure→uninstall+previous MSI, reboot codes, crash recovery. No real msiexec/service apply |
| T3.3 clean-VM matrix | **BLOCKED** | `NP-LAB-BASE` Off; host free ~0.6–1.8 GB; 1.5/2 GB startup failed `0x8007000E`; D: below clone floor. No install/upgrade/repair/uninstall evidence |
| T3.4 MSI rebuild | **build done, not delivery/accepted** | x64 `-arch x64`, ProductVersion variable, RemoveFile for generated service XML, current payload; 0.1.0/0.1.1 MSIs built in `.data/installer-build`, admin extraction `x64;1033` + hashes match; checked-in MSI still old 32-bit |
| T3.5 Authenticode | **lab only; trusted BLOCKED** | self-signed dummy signed (`SIGNED_UNTRUSTED_LAB`, `UnknownError`, no trusted root), optional free DigiCert RFC3161 timestamp; no CA cert/trusted chain |

- Ruling: use the disposable `netplus_e2e_test` server instead of resetting the user's dev admin password — avoids destroying user data; cost if wrong: the a11y E2E does not exercise the dev DB, which it never needed.
- Ruling: restore documented window chrome instead of rewriting the acceptance tests — tests encode the product contract; cost if wrong: extra UI that the product later decides to remove.
- Ruling: enable auto-fit only before user adjustment — preserves the existing "never fight the user's resize" rule; cost if wrong: a late frame may resize a window the user has not touched.
- Ruling: install guacd from the Ubuntu archive in WSL (free) — no paid licence; cost if wrong: WSL/guacd is a lab dependency, not a supported production host, and must not be reported as production deployment.

## Guacd lab evidence (T1.3)

- Installed from the free Ubuntu 22.04 archive in WSL: `guacd 1.3.0-1.1`, `libguac-client-rdp0`, RDP plugin. Ghostscript is an Ubuntu dependency of guacd; it is **not** bundled or licensed by NetPlus.
- Real protocol handshake against `127.0.0.1:4822` (`probeGuacdRdpArguments`) PASS: 75 advertised arguments, printing/audio/microphone/drive true, multi-monitor false, `certificateFingerprints` false.
- `NETPLUS_GUACD_LIVE=1 pnpm exec vitest run tests/transport/rdp-gateway-guacd-live.test.ts` **fails at `cert-fingerprints`**: guacd 1.3.0 does not implement the certificate-pinning parameter that the gateway requires (the repo targets 1.6.x). Do not weaken the gateway to `ignore-cert`; TR-003 stays BLOCKED until a guacd 1.6.x host exists and a real RDP render/input is captured.
- No RDP password, token or self-signed trust bypass was added.

## Commands of record

```
pnpm --filter @netplus/web build
E2E_BASE_URL=http://127.0.0.1:4173 pnpm exec playwright test tests/e2e/desktop-shell.spec.ts --reporter=list
E2E_BASE_URL=http://localhost:8090 E2E_ADMIN_EMAIL=admin@netplus.test E2E_ADMIN_PASSWORD='E2E!Admin2026' pnpm exec playwright test tests/e2e/accessibility.spec.ts --reporter=list
```

## Phase 6 — advanced security slices (2026-12-07, partial)

| Task | State | Evidence |
|---|---|---|
| SEC-005 trusted browsers | **TESTED slice; PARTIAL** | Migration 017; P-256 WebCrypto key + HttpOnly `np_device`; MFA/recent-auth enrollment; 60 s challenge; device-bound sessions; reciprocal revocation; default-off policy; admin/user UI. Unit 24, real-Postgres integration, real-Chrome key E2E 1. No attestation/hardware acceptance; no browser login E2E |
| SEC-006 Defender status | **IN_PROGRESS** | Read-only `Get-MpComputerStatus`/`Get-MpPreference`/SecurityCenter2; `protected|degraded|at_risk|unknown`; real host `degraded`; empty output fails closed; exclusions not collected; no mutation route. Unit 16 + integration. EDR parity remains BLOCKED |
| SEC-007 firewall readback | **IN_PROGRESS** | Effective `ActiveStore`, per-rule filters, drift codes for broad remote/profile, duplicate/missing canonical/inactive/GPO rules, logging/profile overrides; on-demand only. Lab script fixed: exact rule, Domain/Private, LocalSubnet, edge block, refuses `0.0.0.0/0` and non-elevated/no-Execute. No apply/rollback run; no scheduler/enforcement |
| Auth hardening (audit P6-01/F-018) | **MITIGATED** | Passkey add/remove, recovery-code regeneration and device enrollment require a ≤10 min fresh login; admin reset/suspend/delete delete passkeys and unused recovery codes and revoke trusted devices/sessions; MFA disable revokes devices |
| Evidence/docs | **updated** | `docs/TRUSTED_DEVICES.md`, `docs/SECURITY_AUTOMATION.md`, `docs/SECURITY_ARCHITECTURE.md`, `docs/THREAT_MODEL.md`, `docs/SECURITY_FINDINGS.md`, `docs/evidence/phase6-security-2026-12-07/`, matrix 129 rows (20 VERIFIED / 50 TESTED / 27 IMPLEMENTED / 18 IN_PROGRESS / 12 BLOCKED / 1 DISCOVERED / 1 N/A, 54.3% verified/tested) |
| REF-014 | **BLOCKED** | No aggregate claim: SEC-006/007 are readback only, SEC-005 lacks attestation, EDR vendor/detection absent |

Verified: full `pnpm test` **724 passed + 2 skipped across 88 files**; `pnpm -r typecheck` green; web build green; DeviceKey real-Chrome E2E 1 passed. Registration failures are audited, registration endpoints are rate-limited and duplicate active public keys are rejected. Remaining follow-ups: WS device-revocation test, full browser login E2E (skip TOTP → clear IndexedDB → TOTP), registration options leaner rate-limit test. No firewall apply/rollback or Defender change was executed.

## Phase 7 — release-readiness audit (2026-12-07, partial)

- **Baseline:** HEAD `1466a7d`; 129-row matrix; independent parity, security, release/licence, deployment and media audits dispatched.
- **Downgrades:** TR-005 (WebRTC input/TURN absent), REF-007 (no drive mapping), UI-011 (desktop-shell 7/9, two window tests fail) moved TESTED → IN_PROGRESS. No row upgraded without new evidence.
- **Security fixes:** migration 018 `auth_sessions.reauth_at`; `/auth/reauth`; OIDC/LDAP sessions require explicit step-up; MFA setup/enable require recent auth; admin reset clears TOTP/passkeys/recovery/devices/sessions; MFA disable revokes other sessions and is rate-limited; revoke-all clears orphan device sessions; device assert is network-guarded; firewall expected port follows `NETPLUS_FIREWALL_PORT`/`PORT`; Defender requires blocking ASR + known tamper; in-flight posture dedupe; revoked browsers filtered; audit script no longer requests exclusions.
- **Backup:** encrypted GPG dump + restore into `netplus_restore_test`; users=8/apps=8/audit=18,355/migrations=18; plaintext/ciphertext test dumps deleted. Guide updated; scheduling/off-host/key rotation still absent.
- **Supply chain:** SBOM 185 / lock `efa0f098…` / audit 0-253 / OSV 0-185; production audit clean, dev tree has advisories and is not shipped.
- **Tests:** `pnpm test` 726 passed + 2 skipped / 88 files; typecheck and web build green; accessibility 5+1 gated skip; device-key 1 passed; desktop-shell 7/9 (two failures recorded, not hidden).
- **Release:** source bundle `release/netplus-0.1.0-pre-1466a7d53eb2-20261207T163414Z-phase7-audit` 60 files / 352,642,129 B / 60 checksums OK, dirty and unsigned; shipped MSI still old 32-bit; no CA signature; no independent pentest.
- **Verdict:** ALPHA / INTERNAL / PRE-RELEASE. Production and full parity are NOT approved. Final report: `docs/PHASE7_RELEASE_READINESS_REPORT_FA.md`; evidence: `docs/evidence/phase7-2026-12-07/`.
