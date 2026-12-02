# Spec Kit and Traceability Audit

> **Phase 4 follow-up (2026-12-03):** This audit describes the earlier 127-row snapshot. Phase 4 WebAuthn, OIDC, file-transfer, recording, isolation and installer work is covered in [`SPECKIT_PHASE4_AUDIT.md`](SPECKIT_PHASE4_AUDIT.md). Some findings below (Electron status, SBOM, Playwright, backup/restore, installer MSI) have since been reconciled; treat this document as historical baseline unless the Phase 4 audit says otherwise.

**Date:** 2026-12-02 (Asia/Tehran)  
**Auditor:** `speckit-agent` subagent  
**Scope:** installed Spec Kit integration, all 25 feature groups, `docs/FEATURE_MATRIX.json`, `docs/REQUIREMENTS_TRACEABILITY.csv`, `.project-state/`, and completion/evidence claims.  
**Constraints applied:** no production code changed, no implementation status changed, no evidence fabricated, and `scripts/docs/generate_matrix.py` was not run because its source data was not changed.

> **Snapshot warning:** the workspace was being modified by another process during this audit. `apps/electron-client/`, `tests/e2e/electron.spec.ts`, Electron dependencies, `pnpm-lock.yaml`, and `.opencode/agents/` appeared or changed between checks (timestamps 16:51–16:59). Additional untracked `scripts/dev/test-electron-*.mjs`, `scripts/lab/`, and `tests/audit-tmp.test.ts` appeared at 17:05–17:07. Findings below describe the state observed at approximately 17:05 and must be re-checked after that concurrent work lands.

## 1. Verdict

**Installed integration: REAL. Artifact/traceability conformance: PARTIAL.**

- The Spec Kit 1.4.7 OpenCode integration is genuinely installed, and the installed core files match their recorded checksums (9/9 command files, 13/13 core files).
- All 25 feature groups now have `spec.md`, `plan.md` and `tasks.md`. Before this audit, `001-core-platform` was missing `plan.md` and `tasks.md`; those were created.
- The matrix is mechanically consistent: 127 rows, all spec references resolve to existing directories, all blocker IDs resolve to `.project-state/BLOCKERS.md`, and the CSV is an exact export of the JSON.
- The machine-readable master inventory (`research/feature-inventory/features.json`) exactly matches the matrix at ID, order, status and spec level: 127/127.
- Status reporting is broadly conservative and does not claim production completeness. The matrix contains no `COMPLETE` status, and the project-level documents correctly say `INCOMPLETE`.
- However, the specs are **not** produced from the installed Spec Kit templates. They are generated boilerplate from `scripts/docs/generate_specs.py`, with generic plans/tasks and no `research.md`, `data-model.md`, `contracts/`, `quickstart.md` or spec-quality checklist artifacts.
- Several status/evidence statements are stale or contradictory, especially Electron, SBOM, parity counts, Playwright and backup/restore. Those are the highest-priority honesty gaps.
- `pnpm test` was not deterministically green: the first full run failed 6/44 tests with 401/500 responses and a pool-after-end error; a single-file rerun passed 8/8 and a second full run passed 44/44. This is consistent with concurrent access to `netplus_test`, but it shows the test evidence is not isolated from concurrent test processes.

## 2. Commands run and actual results

| Check | Command | Result |
|---|---|---|
| CLI version | `specify --version` | `specify 1.4.7.dev0` |
| CLI/tool check | `specify check` | `Specify CLI is ready to use`; `opencode (available)` |
| Integration manifests | Python SHA-256 check against `.specify/integrations/*.manifest.json` | OpenCode: 9/9 files present and hash-matching; Spec Kit core: 13/13 present and hash-matching |
| Spec artifact inventory | directory scan of `specs/*` | 25 directories; before fix: `001-core-platform` had only `spec.md`; after fix: 25/25 have `spec.md` + `plan.md` + `tasks.md` |
| Matrix/spec references | Python scan of `docs/FEATURE_MATRIX.json` | 127 rows; 0 unresolved spec refs; `001-core-platform` is the only spec directory not referenced by the matrix |
| Blocker references | Python scan of all matrix `blocker` fields | All referenced IDs resolve to `B-01`…`B-13` in `.project-state/BLOCKERS.md`; `SEC-013` is `BLOCKED` with an empty blocker |
| CSV export parity | Python compare of JSON rows to `docs/REQUIREMENTS_TRACEABILITY.csv` | 127 CSV rows; same ID order; 0 field mismatches |
| Summary parity | compare matrix `summary` to actual status counts | Exact match: VERIFIED 20, BLOCKED 35, TESTED 27, IMPLEMENTED 33, DISCOVERED 4, IN_PROGRESS 7, NOT_APPLICABLE 1; 37.0% verified/tested |
| Master inventory parity | compare `research/feature-inventory/features.json` to matrix | 127/127 same IDs, same order, 0 status mismatches, 0 spec mismatches |
| Electron syntax | `node --check apps/electron-client/src/main.mjs`, `preload.mjs`, `setup.js` | All three passed. `preload.cjs` appeared later during concurrent work and was not re-checked. |
| Automated tests, run 1 | `pnpm test` | 38/44 passed, 6 failed in `tests/integration/acceptance.test.ts` (403/500 expectations received 401/500); 1 unhandled `Cannot use a pool after calling end on the pool` error |
| Automated tests, isolated rerun | `pnpm exec vitest run tests/integration/acceptance.test.ts` | 8/8 passed |
| Automated tests, run 2 | `pnpm test` | 44/44 passed in 27.98 s |
| Matrix generator | `python scripts/docs/generate_matrix.py` | **Not run**: no matrix source data was changed, and the instruction was to run it only after such a change |
| Browser E2E | Playwright not run during audit | `tests/e2e/portal.spec.ts` is gated by `E2E_ADMIN_PASSWORD`; `tests/e2e/electron.spec.ts` is gated by `E2E_ELECTRON=1`; `test-results/.last-run.json` says `"status": "passed"` but is not a dated, detailed report |
| Git state | `git status --short`, `git log --oneline -10` | Last commit `af5f9e3`; `pnpm-lock.yaml` modified; `apps/electron-client/`, `tests/e2e/electron.spec.ts`, `.opencode/agents/`, `scripts/lab/`, `scripts/dev/test-electron-*.mjs`, `tests/audit-tmp.test.ts`, and a root `nul` file untracked |

## 3. Installed Spec Kit integration

Verified present and genuine:

- `.specify/integration.json`: installed integration `opencode`; version `1.4.7.dev0`.
- `.specify/init-options.json`: `"ai": "opencode"`, `"integration": "opencode"`, `"script": "ps"`, `"feature_numbering": "sequential"`, `"here": true`.
- `.specify/integrations/opencode.manifest.json`: 9 command files, all present and SHA-256 matching.
- `.specify/integrations/speckit.manifest.json`: 13 core files, all present and SHA-256 matching.
- `.specify/scripts/powershell/`: `check-prerequisites.ps1`, `common.ps1`, `create-new-feature.ps1`, `resolve-template.ps1`, `setup-plan.ps1`, `setup-tasks.ps1`, `markdown_sections.py`.
- `.specify/templates/`: stock `spec-template.md`, `plan-template.md`, `tasks-template.md`, `checklist-template.md`, `constitution-template.md`.
- `.specify/workflows/speckit/workflow.yml` and `workflow-registry.json` (workflow v1.0.2, installed 2026-12-02).
- `.opencode/commands/speckit.{analyze,checklist,clarify,constitution,converge,implement,plan,specify,tasks}.md`: all 9 present.
- `.specify/memory/constitution.md`: ratified 2026-12-02, version 1.0.0, 20 principles.

Integration gaps and risks:

1. **`.specify/feature.json` is missing.** The installed `/speckit.specify` workflow writes this file to locate the active feature for `/speckit.plan` and `/speckit.tasks`. Its absence is evidence that the 25 specs were not created through the installed workflow.
2. **All 24 generated specs bypass the templates.** `scripts/docs/generate_specs.py` writes a custom short format. The specs lack the template's mandatory `User Scenarios & Testing`, `Requirements` with `FR-###` identifiers, `Success Criteria`/`Measurable Outcomes`, and `Assumptions`; plans lack `Technical Context`, `Constitution Check`, `Project Structure` and `Complexity Tracking`; tasks lack phase/user-story IDs, `[P]` markers and exact file paths.
3. **No phase-1 design artifacts exist.** There are no `research.md`, `data-model.md`, `contracts/`, `quickstart.md` or `checklists/requirements.md` files under `specs/`; the installed `/speckit.plan` command expects several of them.
4. **The de facto generator would overwrite manual corrections.** `scripts/docs/generate_specs.py` still contains the old Electron note (line 182) and old backup note (line 295). The audit corrected the corresponding `specs/011-electron-client/spec.md` and `specs/019-backup-recovery/spec.md`, but edits to the generator were denied by tool policy. Rerunning the generator would reintroduce the stale text. Do not run it until its source strings are updated.
5. **`.opencode/agents/` is untracked.** The `speckit-agent.md` and related agents are present but not committed. `.opencode/commands/speckit.*` are tracked/installed.
6. **Template conformance is not the same as integration installation.** AGENTS.md's statement that Spec Kit 1.4.7 was initialized is true; the further implication that the specs are template-driven workflow outputs is not supported by the artifact shapes.

## 4. The 25 feature groups

After the audit fix, every group has `spec.md`, `plan.md` and `tasks.md`. Matrix coverage is uneven; `001-core-platform` is platform foundation and has no parity row.

| Spec group | spec | plan | tasks | Matrix rows | Row statuses |
|---|---|---|---|---|---|
| `001-core-platform` | yes | yes (added) | yes (added) | 0 | — |
| `002-identity-authentication` | yes | yes | yes | 10 | BLOCKED:2, DISCOVERED:1, IMPLEMENTED:1, TESTED:6 |
| `003-users-groups-rbac` | yes | yes | yes | 3 | IMPLEMENTED:2, TESTED:1 |
| `004-application-publishing` | yes | yes | yes | 11 | IMPLEMENTED:4, TESTED:7 |
| `005-application-isolation` | yes | yes | yes | 8 | BLOCKED:5, DISCOVERED:1, TESTED:2 |
| `006-windows-host-agent` | yes | yes | yes | 13 | BLOCKED:1, IMPLEMENTED:4, TESTED:1, VERIFIED:7 |
| `007-session-broker` | yes | yes | yes | 8 | IMPLEMENTED:2, TESTED:5, VERIFIED:1 |
| `008-rdp-transport` | yes | yes | yes | 2 | BLOCKED:1, IN_PROGRESS:1 |
| `009-webrtc-transport` | yes | yes | yes | 3 | BLOCKED:1, IMPLEMENTED:1, VERIFIED:1 |
| `010-web-client` | yes | yes | yes | 15 | BLOCKED:1, IMPLEMENTED:8, IN_PROGRESS:1, VERIFIED:5 |
| `011-electron-client` | yes | yes | yes | 1 | BLOCKED:1 |
| `012-admin-center` | yes | yes | yes | 3 | IMPLEMENTED:3 |
| `013-file-redirection` | yes | yes | yes | 6 | BLOCKED:5, IN_PROGRESS:1 |
| `014-printing` | yes | yes | yes | 1 | BLOCKED:1 |
| `015-advanced-security` | yes | yes | yes | 11 | BLOCKED:8, DISCOVERED:1, IMPLEMENTED:1, TESTED:1 |
| `016-gateway` | yes | yes | yes | 3 | IMPLEMENTED:1, IN_PROGRESS:2 |
| `017-server-farm` | yes | yes | yes | 3 | IN_PROGRESS:3 |
| `018-monitoring` | yes | yes | yes | 7 | DISCOVERED:1, IMPLEMENTED:5, TESTED:1 |
| `019-backup-recovery` | yes | yes | yes | 2 | IMPLEMENTED:1, TESTED:1 |
| `020-update-system` | yes | yes | yes | 2 | BLOCKED:2 |
| `021-installers` | yes | yes | yes | 2 | BLOCKED:2 |
| `022-performance-optimization` | yes | yes | yes | 3 | BLOCKED:2, VERIFIED:1 |
| `023-compatibility` | yes | yes | yes | 4 | BLOCKED:1, IN_PROGRESS:1, VERIFIED:2 |
| `024-production-hardening` | yes | yes | yes | 4 | BLOCKED:1, IN_PROGRESS:1, TESTED:2 |
| `025-reference-parity-validation` | yes | yes | yes | 6 | BLOCKED:2, NOT_APPLICABLE:1, VERIFIED:3 |

Notes:

- `001-core-platform` is a real platform foundation, but it has no row in the parity matrix. That is defensible if documented, but the earlier QUALITY_GATES claim that all 25 groups had spec/plan/tasks was false before this audit's fix, and the matrix still cannot trace 001.
- Spec-level status and row-level status are different scopes. For example, `005-application-isolation` is `BLOCKED` for OS isolation while two authorization rows (`ENF-001`, `ENF-002`) are `TESTED`; `009-webrtc-transport` is `BLOCKED` while the WebSocket fallback rows (`TR-001`, `TR-002`) are `VERIFIED`/`IMPLEMENTED`. This is not necessarily dishonest, but it needs an explicit scope legend to avoid reading a blocked spec as a blocked row or vice versa.
- `011-electron-client` is the clearest status inconsistency: the spec says `NOT IMPLEMENTED / BLOCKED`, the matrix row `REF-017` says `BLOCKED`, the task queue says `IN_PROGRESS`, and source plus a gated Electron E2E now exist. No built/packaged artifact exists, so no completion claim is justified; the three status sources still need reconciliation.

## 5. Matrix and traceability mechanics

Passes:

- 127 tracked rows.
- All `spec` values (including semicolon-separated values such as `016-gateway;017-server-farm`) resolve to an existing `specs/` directory.
- All blocker IDs resolve to `.project-state/BLOCKERS.md`.
- `docs/REQUIREMENTS_TRACEABILITY.csv` is an exact export of the JSON: 127 rows, same order, 0 mismatches.
- Matrix summary matches actual counts.
- `research/feature-inventory/features.json` is an exact mirror of matrix IDs, order, status and spec: 127/127.
- No feature claims `COMPLETE`. The matrix uses `VERIFIED`, `TESTED`, `IMPLEMENTED`, `IN_PROGRESS`, `BLOCKED`, `DISCOVERED`, `NOT_APPLICABLE`.

Gaps:

1. **`generatedAt` is hard-coded.** `scripts/docs/generate_matrix.py` writes `"generatedAt": "2026-12-02T13:30:00+03:30"` (line 212). The generated files have a later filesystem mtime, but the timestamp is not proof of freshness or of which source revision produced them.
2. **No status legend.** `docs/FEATURE_MATRIX.md` does not define what `VERIFIED`, `TESTED`, `IMPLEMENTED`, `DISCOVERED` or `IN_PROGRESS` mean. `AGENTS.md` only defines the `BLOCKED`/`IN_PROGRESS`/`COMPLETE` rule. `docs/COMPATIBILITY_MATRIX.md` has a different local legend. This makes statuses easy to misread.
3. **No evidence-presence gate.** The generator does not enforce that `VERIFIED`/`TESTED` rows have a test or evidence reference. It happily emits rows with empty evidence/test columns.
4. **The CSV and JSON are only as good as the source list.** Because the master inventory is a mirror rather than an independent source, ID-level parity proves consistency, not completeness. See section 7.
5. **Bare test basenames are not machine-resolvable.** Values such as `acceptance.test.ts`, `access.test.ts`, `auth-security.test.ts` and `crypto.test.ts` are not repo-relative paths. The scanner cannot tell whether they refer to `tests/integration/...` or `tests/unit/...` without guessing.
6. **External reference URLs look like local paths.** Values such as `docs.tsplus.net/...` are reference documentation, not local evidence; the matrix does not distinguish them from repo files.

## 6. Status honesty and evidence review

### 6.1 What is honest

- No matrix row claims `COMPLETE`.
- `.project-state/CURRENT_PHASE.md` uses `COMPLETE` for Phase A/B/C with explicit scope qualifiers ("for local identities", "for core scope"). These are phase-level labels, not product-completion claims, and they are consistent with the disclosed blockers.
- The project-level status is `INCOMPLETE` and the major limitations are disclosed repeatedly (`docs/PROJECT_STATUS.md`, `docs/FINAL_REPORT_EN.md`, `docs/KNOWN_LIMITATIONS.md`, `.project-state/BLOCKERS.md`).
- 35 rows remain `BLOCKED`, including the critical OS isolation, RDP, WebRTC, printing, file transfer, federation and installer work.
- The real-host evidence document is explicit that it is manual/scripted, not CI, and that app-only capture is not isolation (`docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`).
- The performance report explicitly refuses to claim RDP/TSplus parity (`docs/PERFORMANCE_REPORT.md`).
- The matrix note correctly says runtime TSplus behavior was not verified without an isolated VM.
- Test evidence is broadly documented: `docs/TEST_REPORT.md`, `docs/SECURITY_TEST_REPORT.md`, `test-results/.last-run.json`, and real-host screenshots under `docs/evidence/`.

### 6.2 Contradictions and stale claims

| Priority | Finding | Evidence | Impact |
|---|---|---|---|
| P0 | Electron status drift | `specs/011-electron-client/spec.md:4` says `NOT IMPLEMENTED / BLOCKED`; `docs/FEATURE_MATRIX.json` `REF-017` says `BLOCKED`; `.project-state/TASK_QUEUE.json` `T-013` says `IN_PROGRESS`; `apps/electron-client/` (8 source/package files), `tests/e2e/electron.spec.ts`, Electron dependencies and `pnpm-lock.yaml` changes exist; `git status` shows them untracked/modified | Readers cannot tell whether the Electron client is absent, scaffolded or being built. The conservative status avoids a false completion claim, but it is factually stale. |
| P0 | SBOM is simultaneously generated and missing | `docs/SBOM.json` exists (CycloneDX 1.5, ~105 KB; `docs/DEPENDENCY_INVENTORY.md` says 268 package versions); `docs/BLOCKERS.md:16` says "SBOM generated"; `docs/CHANGELOG.md:22` says SBOM added; meanwhile `docs/FEATURE_MATRIX.json` `SEC-013` says "SBOM not yet generated", `docs/KNOWN_LIMITATIONS.md:11` says no SBOM, `docs/TEST_REPORT.md:61` says SBOM missing, `docs/SECURITY_FINDINGS.md:14` says no SBOM, and `.project-state/QUALITY_GATES.json` gate8 says SBOM missing while gate14 lists SBOM as present | Supply-chain status is unreliable. The real gap appears to be dependency CVE scanning/independent verification, not SBOM existence. |
| P0 | Parity counts are stale | `docs/PARITY_REPORT.md:11` says TESTED 26 and `:15` says BLOCKED 36; the matrix has TESTED 27 and BLOCKED 35; `docs/PROJECT_STATUS.md:32` and `docs/FINAL_REPORT_EN.md:26` use the correct 27/35 counts | Different "final" reports disagree on current counts. The verified/tested total remains 47/127 = 37.0%, but the status distribution is wrong. |
| P0 | `TEST_REPORT.md` contradicts itself | `:25` says Playwright 1 passed; `:55` says Playwright UI E2E "is not yet automated"; `:46` says backup/restore passed; `:59` says backup/restore not tested; `:61` says SBOM missing while other docs say generated | The test report is not a reliable current snapshot. |
| P0 | `QUALITY_GATES.json` overclaims artifact completeness | `:9` says "25 feature spec directories with spec/plan/tasks"; before this audit, `001-core-platform` lacked plan/tasks. `:49` says SBOM missing; `:92` lists SBOM as documentation evidence | Gate 2 was false before the fix; gate 8 and gate 14 disagree. |
| P1 | Task queue is stale on Playwright/Electron | `.project-state/TASK_QUEUE.json:221` says "No Playwright dependency/suite yet", but `package.json` has `@playwright/test` and `tests/e2e/portal.spec.ts` exists; `:138` says "No Electron app or packaging exists yet", but source and a gated E2E now exist; `.project-state/SESSION_HANDOFF.md:33` says no Playwright tests while `:39` says 1 Playwright test passed | Planning state does not reflect the repository. |
| P1 | Electron environment/dependency docs are stale | `.project-state/BLOCKERS.md:43` says no Electron app exists; `docs/DEPENDENCY_INVENTORY.md:31` and `docs/ENVIRONMENT.md:34` say Electron is not installed; `.project-state/NEXT_ACTION.md:8` says the client is unbuilt; `apps/electron-client/node_modules/.bin/electron` and the modified lockfile now exist | Environment and supply-chain documentation no longer matches the workspace. |
| P1 | `KNOWN_LIMITATIONS.md` is stale | `:11` says no SBOM; `:37` says Electron client/admin "is not built" without noting the source scaffold; `:39` says DB backup/restore scripts and test are pending, while `T-017` is completed and `docs/TEST_REPORT.md:46` records a pass | The authoritative non-claim list contains outdated non-claims. |
| P1 | `SECURITY_FINDINGS.md` is stale | `F-008` says "No SBOM"; `F-002` says to "Add an Origin allow-check" although `CURRENT_PHASE.md` says the same-origin check was added | Findings status does not match implementation. |
| P1 | Spec tasks are generic boilerplate | `specs/002-identity-authentication/tasks.md` has all 5 boxes unchecked although the spec says `IMPLEMENTED/TESTED`; `specs/019-backup-recovery/tasks.md:7` marks "Add automated tests" `[x]` while the old spec text said restore testing was pending; 24 generated files all share the same 5-line task list | Task checkboxes do not carry real status/evidence meaning. |
| P1 | 13 of 20 `VERIFIED` rows have no dedicated evidence/test field | `ENF-003`, `ENF-008`, `HOST-002`, `HOST-003`, `HOST-004`, `HOST-006`, `SES-009`, `TR-001`, `TR-010`, `UI-007`, `PERF-001`, `COMP-001`, `COMP-002` | Most are narratively supported by `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`, `docs/PERFORMANCE_REPORT.md` or `docs/COMPATIBILITY_MATRIX.md`, but the matrix itself does not link the proof. `UI-007` (reconnect) and `TR-010` (FPS/bandwidth/ping indicators) have no explicit artifact link even in those docs. |
| P1 | 27 of 33 `IMPLEMENTED` rows have no evidence/test field | `AUTH-012`, `PUB-005`, `PUB-006`, `PUB-007`, `PUB-008`, `ENF-007`, `HOST-005`, `HOST-007`, `HOST-011`, `SES-004`, `SES-006`, `TR-002`, `TR-009`, `UI-002`…`UI-005`, `UI-008`, `UI-010`, `SEC-004`, `SEC-008`, `OPS-001`…`OPS-004`, `OPS-008`, `REF-012` | `IMPLEMENTED` is not a completion claim, but these rows cannot be audited from the matrix alone. |
| P1 | `REF-012` has no acceptance or evidence | `docs/FEATURE_MATRIX.json` `REF-012` is `IMPLEMENTED`, with empty `evidence`, `acceptance` and test fields; only a limitation ("On-demand CSV, not daily scheduled journal") | This is a completion-shaped status without an acceptance result. |
| P1 | `AUTH-012` claims org-scoped isolation without a linked test | `AUTH-012` says "All control-plane queries are org-scoped"; no unit/integration/security test field | Tenant-isolation is a security claim; it needs a test reference, not only a code claim. |
| P1 | `UI-001` and `UI-008` claim manual screenshots without local evidence paths | `UI-001` evidence is `docs.tsplus.net` + VibeFarsi MCP; `UI-008` acceptance says "manual screenshots"; `docs/evidence/` contains session/input images only | Visual verification claims are not reproducible from the repository. |
| P1 | Test suite is not deterministically green | Run 1: 6/44 failed; isolated acceptance rerun: 8/8; run 2: 44/44. Run 1 included `Cannot use a pool after calling end on the pool` | The suite can pass, but concurrent `netplus_test` access or test isolation defects can produce false failures. CI should own this evidence. |
| P2 | `SEC-013` is `BLOCKED` with an empty blocker | Matrix row `SEC-013`; blocker list has no supply-chain/dependency-scan blocker | Blocked rows should name a blocker or be reclassified. |
| P2 | `001-core-platform` claimed health/metrics tests that do not exist | `specs/001-core-platform/spec.md:60-62` lists integration tests for health and admin overview; no `tests/**` file references `/health` or `/metrics` | The new `tasks.md` marks the test tasks unchecked; the spec status should be read as "implemented, partially tested," not fully covered. |
| P2 | Clean-host reproducibility is unverified | `specs/001-core-platform/spec.md` acceptance scenario 1; no second-host evidence in `docs/TEST_REPORT.md` | `pnpm db:setup` works on this host, but a clean-checkout claim is stronger than the evidence. |

### 6.3 Completion/evidence specifics

- `docs/FEATURE_MATRIX.json` has no `COMPLETE` row. The main risk is not a false `COMPLETE`; it is `VERIFIED`/`IMPLEMENTED` rows whose evidence is not linked, and stale status text in adjacent docs.
- `specs/001-core-platform/spec.md` says `Implemented/Tested (core scope)`. This is supported for workspace/migrations/auth-adjacent paths by the test suite, but the spec's own health/metrics/admin-overview testing requirement is not automated. The new `tasks.md` records that gap.
- `specs/011-electron-client/spec.md` now states the source-scaffold reality but keeps the pre-existing `NOT IMPLEMENTED / BLOCKED` status. This is deliberately conservative: no built, packaged, signed or accepted client exists.
- `specs/019-backup-recovery/spec.md` now records the successful `scripts/test/backup-restore.ps1` result and keeps `PARTIAL` because encryption, scheduling and retention are missing.

## 7. Master backlog coverage

The machine-readable master inventory is `research/feature-inventory/features.json`.

- It contains 127 features with the same IDs, order, status and spec as the matrix: **no missing ID-level rows**.
- `docs/REQUIREMENTS_TRACEABILITY.csv` is an exact export of the same 127 rows: **no missing ID-level rows**.
- `001-core-platform` is not in that inventory. That is reasonable if the inventory is explicitly a TSplus parity backlog rather than every internal feature; it is not documented as such. The spec now records that 001 is tracked by `PLATFORM-001`/`T-001`, not by a parity row.
- The prose inventory `research/reports/TSPLUS_FEATURE_INVENTORY.md` lists capabilities that are not individually keyed or dispositioned in the matrix, for example:
  - password expiration;
  - client generator/parameters and RDP file signing;
  - URL autologon and mutual TLS;
  - multiple NICs;
  - `AppControl.ini` and application synchronization across a farm;
  - Windows Store app publishing;
  - print job limits and PDF/XPS conversion;
  - FIPS/salted MAC options;
  - update LTS/release channels;
  - XSS fixes and OpenSSL update history.
- Some of these are plausibly grouped under existing rows (`SEC-009`, `REF-009`, `REF-018`, `REF-005`, `PUB-001`), but no row says so. A reader cannot tell whether a capability is intentionally grouped, out of scope, or missed.
- Recommendation: add a `backlogRequirement`/`disposition` field (or a mapping appendix) that records `mapped-to:<ID>`, `grouped-under:<ID>`, `out-of-scope:<reason>` or `missing:<new row>` for each prose capability.

## 8. Prioritized gap list

### P0 — fix before treating the matrix/spec set as trustworthy

1. **Reconcile Electron status across all sources.** Decide whether `apps/electron-client/` and `tests/e2e/electron.spec.ts` are in scope now. If yes, commit them, install dependencies reproducibly, run the gated E2E, and move `T-013`/`011`/`REF-017` to the same honest status. If no, remove or quarantine the untracked source. Do not mark it complete without a build/package/E2E record.
2. **Fix the SBOM contradiction.** Update `SEC-013`, `KNOWN_LIMITATIONS.md`, `TEST_REPORT.md`, `SECURITY_FINDINGS.md`, `QUALITY_GATES.json` and `BLOCKERS.md` to one statement: `docs/SBOM.json` exists; dependency CVE scanning and independent verification do not. Give `SEC-013` a real blocker or reclassify it.
3. **Update stale parity counts.** Regenerate or edit `docs/PARITY_REPORT.md` from the matrix: TESTED 27, BLOCKED 35, verified/tested 47/127 = 37.0%. Keep the "not runtime parity" caveat.
4. **Resolve `TEST_REPORT.md` internal contradictions** for Playwright, backup/restore and SBOM. Record the actual commands, environment and dates, and remove the stale "not tested" bullets.
5. **Link evidence for every `VERIFIED` row.** At minimum add local artifact/test paths for `ENF-003`, `ENF-008`, `HOST-002`, `HOST-003`, `HOST-004`, `HOST-006`, `SES-009`, `TR-001`, `TR-010`, `UI-007`, `PERF-001`, `COMP-001`, `COMP-002`; for `UI-001`/`UI-008`, add the actual screenshots or downgrade the claim. Add acceptance/evidence for `REF-012`; add a tenant-isolation test reference for `AUTH-012`.
6. **Keep the 25-group structural gate true.** `001-core-platform/plan.md` and `tasks.md` are now present; add a CI check that prevents a future group from losing an artifact, and decide whether 001 gets a matrix row or a documented exclusion.

### P1 — bring the artifact set into a defensible Spec Kit profile

7. **Decide the template policy.** Either retrofit the active specs to the installed Spec Kit templates (user stories, FR IDs, success criteria, assumptions; plan technical context/constitution check/project structure; tasks phases/user-story IDs/file paths), or formally document a lightweight project profile and stop implying full template conformance. Update `AGENTS.md`, `specs/README.md` and the audit.
8. **Prevent generator overwrite.** Update `scripts/docs/generate_specs.py` note strings and README output before anyone reruns it. The generator currently still says "No Electron app..." and "restore test still pending" and would overwrite the corrected specs.
9. **Make task checkboxes meaningful.** Map each `tasks.md` item to a real task ID (`T-xxx`), evidence path and status. Fix `002` (all unchecked despite implemented/tested), `019` (generic "Add automated tests" checked), and the other 22 boilerplate task files.
10. **Reconcile `.project-state/`.** Update `TASK_QUEUE.json` (T-013/T-018/T-021), `SESSION_HANDOFF.md` (line 33 vs line 39), and `QUALITY_GATES.json` (gate 2/8/14) to the current repository state.
11. **Update stale non-claim documents.** `KNOWN_LIMITATIONS.md` #6/#26/#28, `SECURITY_FINDINGS.md` F-002/F-008, `.project-state/BLOCKERS.md` B-07, `docs/DEPENDENCY_INVENTORY.md` and `docs/ENVIRONMENT.md` need current wording after the Electron decision.
12. **Define the status legend and evidence policy.** Publish definitions for `VERIFIED`, `TESTED`, `IMPLEMENTED`, `IN_PROGRESS`, `DISCOVERED`, `BLOCKED`, `NOT_APPLICABLE`; require a local evidence/test path or an explicit "manual evidence only" note for every non-blocked row.
13. **Add a backlog disposition mapping.** Record the prose inventory capabilities from section 7 as mapped/grouped/out-of-scope/missing.
14. **Record test-suite isolation.** Make `pnpm test` deterministic in CI, ensure only one test process uses `netplus_test`, and publish a dated raw test report. The first run's 6 failures and pool-after-end error should not be silently lost. Also quarantine or remove the untracked `tests/audit-tmp.test.ts` before treating a suite run as release evidence; Vitest's `tests/**/*.test.ts` include pattern will collect it.

### P2 — hygiene and automation

15. **Make `generatedAt` dynamic and add a source hash.** `scripts/docs/generate_matrix.py` currently hard-codes its timestamp; generated files cannot prove their source revision.
16. **Normalize evidence paths.** Replace bare test basenames with `tests/unit/...`/`tests/integration/...` paths; distinguish external reference URLs from local files.
17. **Add a Spec Kit audit script/CI job** that checks:
    - every `specs/*` directory has spec/plan/tasks;
    - every matrix `spec` resolves;
    - every blocker resolves;
    - JSON/CSV/MD summary parity;
    - no `VERIFIED`/`TESTED` row lacks evidence/test text;
    - no `BLOCKED` row lacks a blocker or an explicit "environmental" note.
18. **Create `.specify/feature.json`** if the installed `/speckit.plan`/`/speckit.tasks` workflow is to be used, or document that the 25 specs were generated outside it.
19. **Track or remove untracked files.** `apps/electron-client/`, `tests/e2e/electron.spec.ts`, `.opencode/agents/`, `scripts/lab/`, `scripts/dev/test-electron-*.mjs`, `tests/audit-tmp.test.ts` and the root `nul` file are untracked. The Electron files are substantive; `tests/audit-tmp.test.ts` can contaminate test evidence; `nul` is Windows hygiene.
20. **Add a spec-level scope note** where spec status is coarser than row status (`005`, `009`, `011`), so a blocked spec does not look like a contradiction of a tested/verified row.

## 9. Changes applied during this audit

Only specs/documentation were changed. No implementation status was changed and no production code was touched.

- **Added** `specs/001-core-platform/plan.md` and `specs/001-core-platform/tasks.md` with a concrete technical context, constitution check, structure, task IDs, paths and honest checked/unchecked state.
- **Added** a traceability note to `specs/001-core-platform/spec.md` pointing to `PLATFORM-001`/`T-001` and explaining that 001 is not a parity row.
- **Corrected** the stale Electron note in `specs/011-electron-client/spec.md`: source scaffold and gated E2E exist, but no built/packaged/signed client exists; status remains `NOT IMPLEMENTED / BLOCKED`.
- **Corrected** the stale backup/restore note in `specs/019-backup-recovery/spec.md`: the restore verification passed (`users=4`, `apps=3`, `audit=73`, `schema_migrations=1`); encryption/scheduling/retention remain missing; status remains `PARTIAL`.
- **Updated** `specs/README.md` to link this audit and to describe the artifact profile as lightweight.
- **Could not edit** `scripts/docs/generate_specs.py` (tool permission denied). Its stale Electron/backup strings remain at lines 182 and 295; do not rerun it until they are updated.
- **Did not run** `python scripts/docs/generate_matrix.py`: no matrix source data was changed.
- **Did not change** `docs/FEATURE_MATRIX.json`, `docs/FEATURE_MATRIX.md` or `docs/REQUIREMENTS_TRACEABILITY.csv`.

## 10. Recommended next verification

After fixing the source data:

```powershell
# 1. Regenerate the matrix only after source changes
python scripts/docs/generate_matrix.py

# 2. Re-run the structural/file checks used in this audit
python - <<'PY'
# check 25 groups, spec refs, blockers, CSV/JSON parity and evidence fields
PY

# 3. Reproduce the automated suite in a clean single-process run
pnpm test

# 4. Browser E2E (requires a seeded API)
$env:E2E_ADMIN_PASSWORD = "..."
pnpm exec playwright test

# 5. Electron E2E (only after the client is committed and installed)
$env:E2E_ELECTRON = "1"
pnpm exec playwright test tests/e2e/electron.spec.ts

# 6. Confirm the integration is still installed and intact
specify --version
specify check
```

## 11. Residual uncertainty

- The workspace changed during the audit (Electron source/E2E, lockfile, Electron dependencies, lab scripts, a temporary audit test). Electron and test-evidence findings will need one more pass after that work is committed or removed.
- The first `pnpm test` failure could not be reproduced in isolation; the most likely cause is concurrent access to `netplus_test`, but the audit did not prove the root cause. Treat the suite as "passes on a quiet machine" until CI provides the definitive record.
- The reference product was never executed; the 37.0% figure remains tracked-scope verified/tested coverage, not TSplus runtime parity.
- No independent penetration test, dependency CVE scan, signed installer or OS-level isolation evidence exists in this repository.

## 12. Phase 4 addendum (2026-12-03)

The Phase 4 audit is maintained in `docs/SPECKIT_PHASE4_AUDIT.md`; this addendum records the master-backlog dispositions and the traceability gaps that remain after the Phase 4 reconciliation. It does not revise the historical sections above.

### 12.1 Current mechanical state

- All 25 groups have `spec.md`, `plan.md` and `tasks.md`.
- The matrix has 128 rows, 0 unresolved spec references and 0 unresolved blocker references.
- The CSV is a 128/128 exact export; the master inventory is 128/128 with 0 status/spec mismatches.
- Summary: 20 VERIFIED, 30 TESTED, 33 IMPLEMENTED, 12 IN_PROGRESS, 29 BLOCKED, 3 DISCOVERED, 1 NOT_APPLICABLE; 50/128 = 39.1% verified/tested. This is not TSplus runtime parity.
- No matrix row claims `COMPLETE`; the project status remains `INCOMPLETE`.
- Template shape: 9 groups have user stories, `FR-###` requirements, success criteria and assumptions (`002`, `004`, `005`, `006`, `011`, `013`, `015`, `021`, `024`). The other 16 remain lightweight (`001`, `003`, `007`, `008`, `009`, `010`, `012`, `014`, `016`, `017`, `018`, `019`, `020`, `022`, `023`, `025`); `008`, `009`, `010`, `012`, `020` and `025` received Phase 4 status/evidence text but not the full template sections.

### 12.2 Master backlog dispositions

The machine-readable master inventory (`research/feature-inventory/features.json`) now matches the matrix at 128/128. The prose inventory (`research/reports/TSPLUS_FEATURE_INVENTORY.md`) is not a requirement-ID list and is stale: it still says 127 rows and carries the pre-Phase-4 status counts. The following prose capabilities are not individually keyed in the matrix; they are recorded here so they are not lost.

| Prose capability | Matrix disposition | Gap / recommended disposition |
|---|---|---|
| Password expiration | No row | Add `DISCOVERED`/`BLOCKED` row under `002` or explicitly group under `AUTH-003` (lockout is not expiry). |
| Portable/generated RDP client, Microsoft RemoteApp client, client generator/parameters, icon customization, RDP file signing, master/client setup | `TR-003` covers only the HTML5 browser client; no native client/generator rows | Add rows under `008` or group under `TR-003`/`REF-018` with an explicit non-claim. |
| URL autologon, custom headers, multiple NICs, mutual TLS | `SEC-008` covers TLS/HTTPS/WSS deployment; `UI-010` covers maintenance mode | Add rows under `016` or group under `SEC-008` with a scope note. |
| `AppControl.ini`, Windows Store app publishing | No row | Add rows under `004`/`023` or record as out of scope. |
| PDF/XPS conversion, print job limits/permissions, signed print driver | `REF-005` is a single blocked universal-printer row | Key sub-capabilities under `014` or document that they are grouped under `REF-005`. |
| FIPS/salted MAC options, OpenSSL/XSS tracking, update LTS channels | `SEC-009`, `SEC-013`, `REF-018` cover adjacent areas but not these names | Add rows or a grouped-under mapping; do not imply coverage from adjacent rows. |
| Farm application/settings sync, logon ticket, gateway hardening/failover | `REF-009`, `OPS-006`, `SES-010` are partial | Key the missing sub-capabilities under `016`/`017` or group explicitly. |
| Taskbar, floating panel and application panel assignment modes | `PUB-014` covers full desktop; assignment rows cover allow/deny | Add rows under `004`/`010` or state that only full desktop and tile presentation exist. |
| HTML5 URL parameters | No row | Add under `010` or group under `TR-004` with a scope note. |
| SAML/LDAP/AD/web credentials | `AUTH-009` (OIDC only, in progress), `REF-011` (blocked) | Recorded as partial/blocked; no change needed, but keep the OIDC-only limitation explicit. |
| Local Windows users/groups | `AUTH-008` DISCOVERED | Recorded as a gap; no change needed. |
| Advanced Security IP/geo/EDR/firewall parity | `REF-014` BLOCKED | Recorded; no change needed. |
| 2FA, lockout, session audit CSV, backup/restore | `AUTH-003`, `AUTH-004`, `SEC-014`, `REF-012`, `OPS-004`, `OPS-005` | Recorded; `REF-012` still lacks an acceptance/evidence field (see 12.3). |
| Phase 4 identity, transfer, recording, isolation and installers | `AUTH-009`, `AUTH-010`, `FILE-001`/`REF-006`, `SES-008`, `ENF-004/005/006`, `HOST-009/010`, `REF-018`, `REF-017` | Recorded with evidence and non-claims in the Phase 4 audit. |

Recommendation: add a `disposition`/`mappedTo` field (or an appendix) with `mapped-to:<ID>`, `grouped-under:<ID>`, `out-of-scope:<reason>` or `missing:<new row>` for each prose capability. ID-level 128/128 parity proves consistency, not completeness.

### 12.3 Concrete residual gaps after Phase 4

Priority P0/P1 (status honesty and traceability):

1. `.project-state/BLOCKERS.md` B-08 says OIDC is not implemented, B-07 says host-agent packaging is not produced, and B-11 says recording is not implemented. All three contradict the Phase 4 evidence and must be reworded; `docs/BLOCKER_RESOLUTION_MATRIX.md` B-08a still says 7 WebAuthn integration tests instead of 9.
2. `docs/PARITY_REPORT.md` and `docs/PROJECT_STATUS.md` still show IN_PROGRESS 10 / BLOCKED 31, while the regenerated matrix has 12 / 29. `research/reports/TSPLUS_FEATURE_INVENTORY.md` still says 127 rows and old counts. Generate these counts from the matrix rather than hand-writing them.
3. 32 `VERIFIED`/`TESTED` rows have no repo-relative evidence/test field: `AUTH-006`, `AUTH-007`, `PUB-001`, `PUB-011`, `PUB-012`, `PUB-013`, `ENF-001`, `ENF-002`, `ENF-003`, `ENF-008`, `HOST-001`, `HOST-002`, `HOST-003`, `HOST-004`, `HOST-006`, `HOST-008`, `SES-001`, `SES-003`, `SES-005`, `SES-009`, `TR-001`, `TR-010`, `UI-001`, `UI-007`, `SEC-001`, `SEC-009`, `SEC-010`, `SEC-011`, `SEC-014`, `PERF-001`, `COMP-001`, `COMP-002`. Most have narrative evidence in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`, `docs/PERFORMANCE_REPORT.md` or `docs/COMPATIBILITY_MATRIX.md`, but the row itself cannot be audited.
4. `REF-012` is `IMPLEMENTED` with no acceptance/evidence field; add an acceptance result or downgrade it. `AUTH-012` claims all control-plane queries are org-scoped without a tenant-isolation test link. `UI-001`/`UI-008` claim manual screenshots without a repository path.
5. 17 test references are bare basenames rather than repo-relative paths (e.g. `acceptance.test.ts`, `auth-security.test.ts`, `access.test.ts`); normalize them so an automated audit can resolve them.
6. `OPS-007` is `DISCOVERED` while a read-only `/api/v1/admin/alerts` endpoint and `alerts` table exist; reclassify as `IN_PROGRESS` (read-only) or rename the row to "alert generation/notification".
7. `scripts/docs/generate_specs.py` still contains stale Phase 2/3 text (no Electron app, backup/restore pending, OIDC/WebAuthn not implemented). Rerunning it would overwrite the corrected Phase 4 specs; update or retire it before any regeneration.
8. No CI audit gate exists for the 25x3 artifacts, spec/blocker references, CSV/inventory parity or evidence presence; `.specify/feature.json` and the Phase 0/1 design artifacts are still absent.

P2 hygiene: `generatedAt` is dynamic but there is no source revision/hash in the generated files; `REF-019` uses `docs/FEATURE_MATRIX` as a module value rather than a file path; external reference URLs are mixed with local evidence paths; `001-core-platform` intentionally has no matrix row but that exclusion is only documented in its spec.
