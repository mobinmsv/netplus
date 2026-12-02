# Spec Kit Phase 4 Traceability Audit

**Date:** 2026-12-03 (Asia/Tehran)  
**Auditor:** `speckit-agent` subagent  
**Scope:** Phase 4 features actually landed: WebAuthn/passkeys, generic OIDC SSO, server-mediated session file transfer, authorized session recording, Windows isolation primitives/gate, Windows server/host-agent installers, plus the Electron status reconciliation.  
**Constraints applied:** no application source changed; no new implementation scope started; no evidence fabricated; no completion claim for physical authenticators, AppContainer isolation, clean-VM installs, drive redirection, SAML/LDAP or commercial IdPs.

## 1. Verdict

**Installed Spec Kit integration: REAL. Artifact template conformance: PARTIAL (nine groups fully retrofitted; six groups received concise Phase 4 cross-reference updates).**

- The Spec Kit 1.4.7 OpenCode integration is still installed: `specify 1.4.7.dev0`, `specify check` reports the CLI ready and `opencode (available)`.
- All 25 feature groups still have `spec.md`, `plan.md` and `tasks.md`.
- Phase 4 work was added to existing feature groups rather than creating look-alike feature directories.
- The matrix is mechanically consistent: 128 rows, all spec references resolve, all blocker IDs resolve, JSON/CSV/master-inventory parity is exact.
- No matrix row was upgraded to `VERIFIED` or `TESTED` in this pass. Existing `TESTED` rows gained missing evidence fields/counts; `ENF-004/005/006`, `HOST-009/010` remain `BLOCKED`.
- Two partially built capabilities moved from `BLOCKED` to `IN_PROGRESS`: `REF-006` (server-mediated file transfer exists; drive redirection does not) and `REF-018` (unsigned installers built; signed updates/clean-VM acceptance do not exist).
- The matrix now has a status legend and a dynamic `generatedAt`; the generator no longer hard-codes 2026-12-02.
- The master inventory was synchronized: 128 rows, with `FILE-001` added and stale `AUTH-009`/`AUTH-010`/`SES-008` statuses corrected.
- Phase 4 cross-reference updates were added to `008` (build-only FreeRDP adapter), `009` (WebRTC lab POC), `010`/`012` (portal/axe/file/recording evidence), `020` (installer/update boundary) and `025` (128-row counts); `013` is consistent.
- Nine historical groups remain on the documented lightweight profile: `003`, `007`, `014`, `016`, `017`, `018`, `019`, `022`, `023`.

**Honest headline:** Phase 4 substantially improves the *traceability* of what exists. It does not make the product complete. The critical gaps remain visible: OS isolation (B-05), signed/clean-VM installers (B-07), SAML/LDAP/commercial IdP (B-08), Advanced Security parity (B-09), shadowing (B-11) and drive redirection/malware scanning (B-12).

## 2. Commands run and actual results

| Check | Command | Result |
|---|---|---|
| Spec Kit version | `specify --version` | `specify 1.4.7.dev0` |
| Spec Kit tool check | `specify check` | `Specify CLI is ready to use!`; `opencode (available)` |
| Generator syntax | `python -m py_compile scripts/docs/generate_matrix.py` | PASS |
| Matrix regeneration | `python scripts/docs/generate_matrix.py` | `generated 128 rows, statuses={'VERIFIED': 20, 'BLOCKED': 29, 'TESTED': 30, 'IMPLEMENTED': 33, 'DISCOVERED': 3, 'IN_PROGRESS': 12, 'NOT_APPLICABLE': 1}, verified/tested=39.1%`; committed snapshot `2026-12-03T02:11:52+03:30`; generator source rows updated as listed in section 3.2 |
| Spec artifact inventory | directory scan of `specs/*` | 25 groups; 0 missing `spec.md`/`plan.md`/`tasks.md` |
| Matrix spec references | Python scan of `docs/FEATURE_MATRIX.json` | 128 rows; 0 unresolved spec directories |
| Blocker references | Python scan of all `blocker` fields | 0 unresolved IDs; B-01…B-13 all exist |
| CSV/JSON parity | Python compare of JSON rows to `docs/REQUIREMENTS_TRACEABILITY.csv` | 128 CSV rows; 0 ID/status/spec mismatches |
| Master inventory parity | Python compare to `research/feature-inventory/features.json` | 128 rows; 0 status/spec mismatches |
| Targeted unit suite | `pnpm exec vitest run tests/unit/webauthn-config.test.ts tests/unit/oidc-config.test.ts tests/unit/file-transfer-token.test.ts tests/unit/file-transfer-validation.test.ts tests/unit/file-transfer-policy.test.ts tests/unit/agent-file-transfer.test.ts tests/unit/isolation-policy.test.ts tests/unit/isolation-policy-generation.test.ts tests/unit/agent-isolation-gate.test.ts` | **9 files passed, 69 tests passed**, 34.14 s (02:09:20) |
| Full suite | not rerun in this audit | The current `AGENTS.md` baseline says 174 passed + 1 skipped across 29 files (01:42–01:51). That is not this audit's run and is not used as new evidence here. |
| Integration/Windows E2E | not rerun in this audit | Cited from the repository's dated evidence docs and test files; see section 4. |

## 3. What was added or changed

### 3.1 Specs, plans and tasks

The following existing groups were extended. The first nine received full Spec Kit-shaped sections (user stories, `FR-###` requirements, success criteria, assumptions, concrete task IDs, checked/unchecked tasks and evidence links); the last six received concise Phase 4 cross-reference updates without a full retrofit:

| Group | Phase 4 content added | Status kept honest |
|---|---|---|
| `002-identity-authentication` | WebAuthn/passkeys; generic OIDC SSO; shared session/audit path; mock-IdP and virtual-authenticator evidence; blocked SAML/LDAP/AD/commercial-IdP items | Local auth tested; WebAuthn tested with virtual authenticator; OIDC in progress; federation blocked |
| `004-application-publishing` | Server-mediated file transfer under the application policy; one-time HMAC tokens; agent path confinement; 6 integration + 12 unit + 1 Windows smoke | Core tested; transfer tested vertical slice; drive redirection blocked |
| `005-application-isolation` | `IsolationHealth`, pure launch/input decisions, measured Win32 primitives, approved-executable/AppLocker/WDAC review generation, fail-closed gate | Full OS isolation **BLOCKED**; primitives implemented/unverified; `file-boundary: FAIL` recorded |
| `006-windows-host-agent` | Isolation health/gate, input ownership, file-transfer handling, unsigned WinSW/MSI service packaging | Verified vertical slice; service/session-worker and OS isolation partial/blocked |
| `011-electron-client` | Sandboxed shell, source E2E, unsigned NSIS/portable artifacts, packaged smoke | Implemented partial; signing/auto-update/parity blocked |
| `013-file-redirection` | Cross-reference to the tested server-mediated transfer; explicit “not drive redirection” boundary | Drive/device redirection **BLOCKED** |
| `015-advanced-security` | WebAuthn cross-reference; opt-in session recording with retention/audit; blocked Advanced Security parity | WebAuthn and recording tested; IP/geo/EDR/firewall/signed updates blocked |
| `021-installers` | Inno Setup server EXE, WiX host-agent MSI, build/dry-run/bootstrap evidence, unsigned disclosure | Partial — unsigned build only; signing/clean-VM blocked |
| `024-production-hardening` | Phase 4 surface hardening (WebAuthn/OIDC/file/recording), installer secret handling, security assurance gaps | Partial; signed installers/pentest/HA/CVE programme blocked |
| `008-rdp-transport` | Build-only FreeRDP adapter + gateway/design; no browser delivery | Browser RDP **BLOCKED** |
| `009-webrtc-transport` | Chromium<->Node WebRTC POC; transport refuses to start | Native WebRTC **BLOCKED** |
| `010-web-client` | Portal/axe E2E, session file dialog, quality evidence | Live-session/file-dialog E2E pending |
| `012-admin-center` | Recording list/playback, Electron source shell, axe evidence | Live admin/Electron parity pending |
| `020-update-system` | Cross-reference to unsigned `021` build; no update system | **BLOCKED** |
| `025-reference-parity-validation` | 128-row counts and mechanical checks | Runtime parity **BLOCKED** |

`specs/README.md` now describes the lightweight profile, the Phase 4 retrofit and the groups that still use the old format. `013-file-redirection/plan.md` was also aligned with its already-updated spec/tasks.

Concurrent Phase 4 finalization also updated `008-rdp-transport`, `009-webrtc-transport`, `010-web-client`, `012-admin-center`, `020-update-system` and `025-reference-parity-validation` status/evidence text, and added `013-file-redirection/plan.md`. Those changes are present in the current specs; this audit verified that the corresponding matrix rows remain conservative (RDP/WebRTC/update remain blocked).

### 3.2 Matrix source changes (`scripts/docs/generate_matrix.py`)

- Made `generatedAt` dynamic instead of the hard-coded `2026-12-02T13:30:00+03:30`.
- Added a status legend to `docs/FEATURE_MATRIX.md` so `VERIFIED`, `TESTED`, `IMPLEMENTED`, `IN_PROGRESS`, `BLOCKED`, `DISCOVERED` and `NOT_APPLICABLE` are not read interchangeably.
- `AUTH-009` (OIDC): recorded 10 integration + 7 unit tests against a real loopback mock IdP; kept `IN_PROGRESS` because SAML/LDAP/AD and commercial IdPs are absent.
- `AUTH-010` (WebAuthn): recorded 5 unit + 9 integration + 1 Chromium CDP virtual-authenticator E2E; mapped to `002-identity-authentication;015-advanced-security`; kept `TESTED` with the physical-authenticator limitation.
- `SES-008` (recording): recorded `docs/SESSION_RECORDING.md` and the integration test; kept `TESTED` with “not shadowing / no admin UI E2E” limitations.
- `FILE-001`: added the missing unit/integration/security test fields and corrected the evidence to 6 integration + 12 unit + 1 real-Windows filesystem smoke; kept `TESTED` with “not drive redirection” limitations.
- `ENF-004/005/006`: added the real modules, docs and test evidence; kept `BLOCKED` with the exact AppContainer/per-desktop/deployment/Open-Save gaps.
- `HOST-009/HOST-010`: added the unsigned MSI/service packaging evidence; kept `BLOCKED` because clean-VM service acceptance and signing are missing.
- `REF-006`: `BLOCKED` → `IN_PROGRESS`; server-mediated transfer exists, drive redirection does not.
- `REF-010`: corrected the stale “no file transfer” limitation.
- `REF-018`: `BLOCKED` → `IN_PROGRESS`; unsigned installers exist, signed updates/rollback/clean-VM acceptance do not.

**Summary before → after:** total 128 → 128; VERIFIED 20 → 20; TESTED 30 → 30; IMPLEMENTED 33 → 33; DISCOVERED 3 → 3; NOT_APPLICABLE 1 → 1; BLOCKED 31 → 29; IN_PROGRESS 10 → 12; verified-or-tested 39.1% → 39.1%. No new VERIFIED/TESTED matrix completion claim was created.

### 3.3 Master inventory

`research/feature-inventory/features.json` was synchronized to the matrix:

- 127 → 128 rows.
- Added `FILE-001`.
- Corrected `AUTH-009` (BLOCKED → IN_PROGRESS), `AUTH-010` (DISCOVERED → TESTED), `SES-008` (BLOCKED → TESTED), `REF-006` and `REF-018` (BLOCKED → IN_PROGRESS), and the corresponding specs/blockers.
- Parity check: 128/128 rows, 0 status/spec mismatches.

## 4. Evidence used (not fabricated)

### WebAuthn / passkeys

- `tests/unit/webauthn-config.test.ts` — 5 tests.
- `tests/integration/webauthn.test.ts` — 9 tests with a real ES256 soft authenticator.
- `tests/e2e/webauthn.spec.ts` — 1 Chromium CDP virtual-authenticator test.
- `docs/WEBAUTHN.md` records DB/audit evidence and the residual limitations (physical authenticator, attestation/MDS, conditional UI, admin revocation, counter-0 synced passkeys).

**Non-claim:** no physical hardware/platform authenticator was tested.

### Generic OIDC SSO

- `tests/unit/oidc-config.test.ts` — 7 tests.
- `tests/integration/oidc.test.ts` — 10 tests against a real loopback mock OIDC provider.
- `docs/OIDC_SSO.md` records discovery, PKCE, transaction binding, claim validation, provisioning/linking, unlink safety and residual gaps.

**Non-claim:** no commercial IdP (Entra/Keycloak/Okta/Auth0/Iranian enterprise) acceptance; no SAML/LDAP/AD.

### Server-mediated file transfer

- `tests/integration/file-transfer.test.ts` — 6 tests.
- `tests/unit/agent-file-transfer.test.ts` (5), `tests/unit/file-transfer-token.test.ts` (3), `tests/unit/file-transfer-validation.test.ts` (3), `tests/unit/file-transfer-policy.test.ts` (1) — 12 unit tests.
- `tests/windows/file-transfer.test.ts` — 1 opt-in real-Windows filesystem smoke.
- `docs/FILE_TRANSFER.md` records the one-time HMAC design, policy table, threat model and residual gaps.

**Non-claim:** not drive redirection; no antivirus/DLP/content sniffing; no real-application Open/Save acceptance.

### Session recording

- `tests/integration/recording.test.ts` — 1 integration test covering recorded/disabled policy, admin list/download and host-bound frames.
- `docs/SESSION_RECORDING.md` records opt-in behavior, retention, audit and limitations.

**Non-claim:** not full-motion recording, not shadowing, no admin UI browser E2E.

### Windows isolation primitives/gate

- `tests/unit/isolation-policy.test.ts` — 29 tests.
- `tests/unit/isolation-policy-generation.test.ts` — 13 tests.
- `tests/unit/agent-isolation-gate.test.ts` — 3 tests.
- `tests/windows/isolation.test.ts` — 6 opt-in real-Windows tests.
- `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md` records the measured health result: token/Job/private desktop/session ACL/foreground/AppContainer-API pass; **file-boundary fails** with `ISOLATION_FILE_BOUNDARY_UNVERIFIED`; restricted launches are refused.

**Non-claim:** no AppContainer launch, no interactive private-desktop capture/input, no deployed AppLocker/WDAC, no restricted-user/RDS adversarial test, no multi-user licensing acceptance.

### Installers

- `installer/windows/README.md`, `BUILD_EVIDENCE.md`, `SHA256SUMS`, `installer-manifest.json`.
- Server EXE: 65,555,862 B, SHA-256 `2d1a279b75553de9d1de00e93cda4538f23c4e911e19f06f4b6960b59f496ea0`, Authenticode `NotSigned`.
- Host MSI: 53,249,806 B, SHA-256 `379d00961559394ff50bf8a5eb55f372a56180f9f22f571e71de312a8dba23db`, Authenticode `NotSigned`.
- Build/dry-run evidence: Inno/WiX compiles, `sha256sum -c`, MSI administrative extraction (8,273 files), disposable-DB bootstrap, packaged API `/health` 200, `install-server.ps1 -DryRun`, PowerShell AST parse, BUILD TEST install/uninstall.

**Non-claim:** no clean Windows VM install, no service start/stop, no HTTPS browser login, no upgrade/rollback, no Authenticode signing.

### Electron

- `tests/e2e/electron.spec.ts` source-shell E2E.
- Existing unsigned `NetPlus-Client-Setup-x64.exe` and `NetPlus-Client-Portable-x64.exe` with recorded hashes in `installer/windows/README.md`/`installer-manifest.json`.
- Packaged `win-unpacked` smoke reached the server-setup window.

**Non-claim:** no signing, auto-update/rollback, clean install or full admin/native parity.

## 5. What remains template-incomplete

1. **No `.specify/feature.json`.** The installed `/speckit.plan` and `/speckit.tasks` workflow still cannot locate an active feature; the retrofits were written against the installed template shapes, not generated by the installed commands.
2. **No Phase 0/1 design artifacts.** The retrofitted groups do not have `research.md`, `data-model.md`, `contracts/`, `quickstart.md` or `checklists/requirements.md`.
3. **Nine groups remain lightweight.** `003`, `007`, `014`, `016`, `017`, `018`, `019`, `022` and `023` still use the short generated format. Six groups received concise Phase 4 cross-reference updates: `008`, `009`, `010`, `012`, `020` and `025`. Ten use template-shaped sections: `001` (pre-existing), `002`, `004`, `005`, `006`, `011`, `013`, `015`, `021` and `024`.
- **Task checkboxes are only meaningful for the touched groups.** The other groups' tasks remain generic.
- **No CI audit gate.** There is no script that fails when a spec directory loses an artifact, a matrix spec reference breaks, a blocker is unresolved, a CSV row diverges, or a `VERIFIED`/`TESTED` row lacks evidence.
- **The legacy spec generator is still dangerous.** `scripts/docs/generate_specs.py` still contains stale Phase 2/3 text (e.g. “OIDC and WebAuthn are not implemented”, “No Electron app or packaging exists yet”, “backup/restore test still pending”). Rerunning it would overwrite the corrected specs. Do not run it until its source strings are updated or it is retired.
- **Adjacent status documents are stale.** See section 6, P0/P1 items.

## 6. Prioritized gap list

### P0 — correctness/honesty

1. **Reconcile stale blocker/status documents with the Phase 4 evidence.**
   - `.project-state/BLOCKERS.md` B-08 says OIDC is not implemented (it is, against a mock IdP); B-11 says recording is not implemented (it is, opt-in); B-07 says the host agent runs from TSX and no MSI exists (an unsigned MSI exists; signing/clean-VM acceptance does not); B-12 describes the old state.
   - `docs/BLOCKER_RESOLUTION_MATRIX.md` B-08a says 7 WebAuthn integration tests (the test file has 9); B-12’s class is stale.
   - These do not change the matrix, but readers see contradictory status.
2. **Do not rerun `scripts/docs/generate_specs.py`.** It would overwrite the Phase 4 specs with stale boilerplate. Either update/deprecate it or add a guard.
3. **Keep the full-suite baseline current.** `AGENTS.md` says 174 passed/1 skipped across 29 files (01:42–01:51); reconcile `docs/TEST_REPORT.md`, `docs/PROJECT_STATUS.md` and release notes after the next verified run.
- **Strengthen weak non-blocked evidence links.** `REF-012` (`IMPLEMENTED`) has no evidence/test/acceptance field; `AUTH-012` claims org-scoped isolation without a dedicated tenant-isolation test; `UI-001`/`UI-008` claim manual screenshots without local artifact paths; `001` health/metrics tests are not present in `tests/`.
- **Fix the remaining stale statements found in this pass.** `docs/PARITY_REPORT.md:15` says BLOCKED 31 and `:13` says IN_PROGRESS 10 (actual 29/12); `docs/PROJECT_STATUS.md:43` repeats 10/31 and still lists the host-agent MSI as missing; `docs/KNOWN_LIMITATIONS.md:13` says recording is absent and `:38` says no host-agent MSI/service package; `docs/TEST_REPORT.md:34` says 9 OIDC integration tests while `:59` says 10; `TASK_QUEUE.json` T-012/T-014 are stale; `research/reports/TSPLUS_FEATURE_INVENTORY.md:3,32,44` and the inventory `staticArtifactSupplement.note` still say 127 rows/old counts; `SEC-013`/CSV say 119 SBOM components and lockfile `e4003cc2…`, while `docs/SBOM.json`, `docs/DEPENDENCY_INVENTORY.md`, `docs/PROJECT_STATUS.md` and `docs/TEST_REPORT.md` say 147 components and `555efe24…`.

### 6.1 Master backlog dispositions

`research/feature-inventory/features.json` mirrors the 128 matrix rows exactly, so ID-level completeness is proven; it does not prove completeness of the prose backlog. Capabilities in `research/reports/TSPLUS_FEATURE_INVENTORY.md` without individual rows are dispositioned here (no new row/status invented):

| Prose capability | Disposition | Gap |
|---|---|---|
| Password expiration | Grouped under `AUTH-003` | No dedicated row or implementation evidence |
| Client generator/parameters, icon customization, RDP file signing | Grouped under `008`/`021` | No RDP-file signing or generator acceptance |
| URL autologon | Missing | No row; not implemented |
| Multiple NICs | Missing | No row; not implemented |
| Mutual TLS | Missing | No row; not implemented (TLS is external, B-10) |
| AppControl.ini / application sync across farm | Grouped under `017`/`REF-009` | Farm sync remains missing |
| Windows Store app publishing | Grouped under `PUB-001`/`PUB-011` | Not packaged as a Store app |
| Print permissions/job limits/PDF-XPS | Blocked under `014`/`REF-005` | All printing remains missing (B-04) |
| Mobile apps / phone-to-session | Grouped under `010`/`REF-013` | PWA only; native mobile/QR missing |
| FIPS/salted MAC options | Missing | No row/evidence |
| Update LTS/release channels | Blocked under `020`/`SEC-012` | Missing |
| OpenSSL update history / XSS fixes | Grouped under `024`/`SEC-009`/`SEC-011` | Point-in-time audit, not a maintained programme |
| 2FA product integration | Grouped under `AUTH-004` | TOTP only; no vendor integration |
| Advanced Security IP/geo/trusted-device/EDR/firewall | Blocked under `015`/`REF-014` | All parity items missing (B-09) |
| Session audit CSV | `018`/`REF-012` | Implemented on demand; no test link (P0) |

A future pass should add dedicated rows or a machine-readable `disposition` field.

### P1 — traceability/template conformance

- **Create `.specify/feature.json`** if the installed plan/tasks workflow is to be used, or document permanently that the project uses manual template-shaped authoring.
- **Keep the lightweight profile explicit.** Nine groups remain lightweight and six are Phase 4 cross-references; do not imply that every group has a full template retrofit.
- **Add a CI audit script** for: 25 groups × 3 files; spec-reference resolution; blocker resolution; JSON/CSV/inventory parity; evidence presence on `VERIFIED`/`TESTED`; `BLOCKED` rows with a blocker or an explicit environmental note.
- **Normalize evidence paths.** Some rows still use bare test basenames; prefer repo-relative paths so an automated gate can verify them.
- **Resolve the `generatedAt`/source-hash question.** The timestamp is now dynamic, but the generated files still do not embed a source revision/hash.

### P2 — implementation follow-up (not traceability)

- WebAuthn: physical authenticator, attestation/MDS, conditional UI, admin revocation.
- OIDC: commercial IdP, SAML/LDAP/AD, group-claim mapping, IdP-initiated/SLO.
- File transfer: drive redirection, antivirus/DLP, preview, resume/cancel, admin history, shared spool/HA, real-app file-dialog acceptance.
- Isolation: AppContainer adapter, per-desktop worker, deployed AppLocker/WDAC, restricted-user/RDS adversarial tests.
- Installers: signing, clean-VM install/service lifecycle, upgrade/rollback, low-privilege service account.

## 7. Status changes and why they are honest

| Row | Before | After | Reason |
|---|---|---|---|
| `REF-006` | BLOCKED | IN_PROGRESS | A tested server-mediated upload/download slice exists; drive redirection/malware scanning do not. |
| `REF-018` | BLOCKED | IN_PROGRESS | Unsigned server EXE and host-agent MSI exist with build/dry-run evidence; signed updates, rollback and clean-VM acceptance do not. |

No row moved to `VERIFIED` or `TESTED`. `ENF-004/005/006`, `HOST-009/010` and the Advanced Security parity rows remain `BLOCKED`. `AUTH-009` remains `IN_PROGRESS` because the row is broader than generic OIDC.

## 8. Files changed by the Phase 4 reconciliation

Specs/plans/tasks:

- `specs/002-identity-authentication/{spec,plan,tasks}.md`
- `specs/004-application-publishing/{spec,plan,tasks}.md`
- `specs/005-application-isolation/{spec,plan,tasks}.md`
- `specs/006-windows-host-agent/{spec,plan,tasks}.md`
- `specs/011-electron-client/{spec,plan,tasks}.md`
- `specs/013-file-redirection/{spec,plan,tasks}.md`
- `specs/015-advanced-security/{spec,plan,tasks}.md`
- `specs/021-installers/{spec,plan,tasks}.md`
- `specs/024-production-hardening/{spec,plan,tasks}.md`
- `specs/README.md`

Concurrent Phase 4 finalization also touched:

- `specs/008-rdp-transport/{spec,plan,tasks}.md`
- `specs/009-webrtc-transport/{spec,plan,tasks}.md`
- `specs/010-web-client/{spec,tasks}.md`
- `specs/012-admin-center/{spec,tasks}.md`
- `specs/020-update-system/{spec,plan,tasks}.md`
- `specs/025-reference-parity-validation/{spec,plan,tasks}.md`

Traceability/generator:

- `scripts/docs/generate_matrix.py`
- `docs/FEATURE_MATRIX.json`
- `docs/FEATURE_MATRIX.md`
- `docs/REQUIREMENTS_TRACEABILITY.csv`
- `research/feature-inventory/features.json`

Audit:

- `docs/SPECKIT_PHASE4_AUDIT.md` (this file)
- `docs/SPECKIT_AUDIT.md` (Phase 4 follow-up note)

No application source under `apps/` or `packages/` was modified. The matrix was regenerated once; the generator source changes are listed in section 3.2. `REF-012`/`AUTH-012` evidence-link weaknesses and the stale adjacent documents remain open P0/P1 items.

## 9. Residual uncertainty

- The workspace is concurrently modified by other Phase 4 work. The matrix was generated from the generator source at the time of this audit; if another process edits the generator or docs afterwards, re-run the parity checks.
- The full suite was not rerun here. The targeted unit run is real (69/69), but integration/Windows/E2E evidence is cited from the repository's dated docs, not re-executed in this session.
- The reference product (TSplus) was never executed; 39.1% remains tracked-scope verified/tested coverage, not runtime parity.
- The installers were not clean-VM tested; the Electron artifacts are unsigned; the isolation host report still fails the AppContainer file boundary by design.
