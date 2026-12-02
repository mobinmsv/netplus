# Tasks: Application Isolation

**Input:** `specs/005-application-isolation/spec.md` and `plan.md`

**Organization:** Tasks are grouped by user story. Checked tasks have real tests/documents; unchecked tasks are blocked or unimplemented gaps. The overall feature stays BLOCKED.

## Phase 1: Setup

- [x] T005-01 Define versioned `IsolationHealth` and pure decisions in `packages/shared/src/isolation.ts`.
- [x] T005-02 Add strict approved-executables schema and semantic validation in `apps/host-agent/src/isolation-policy.ts`.
- [x] T005-03 Add isolation configuration/flags in `apps/host-agent/src/config.ts` and `apps/api/src/config.ts`.

## Phase 2: Foundational

- [x] T005-04 [P] Add control-plane gate reading structured/legacy host capabilities in `apps/api/src/services/isolation.ts`.
- [x] T005-05 [P] Add agent health report and capability strings to hello in `apps/host-agent/src/agent.ts`.
- [x] T005-06 [P] Add child-environment allow-list (do not inherit agent secrets) in `apps/host-agent/src/isolation.ts`/`process.ts`.
- [x] T005-07 [P] Keep demo/non-isolated path behind explicit `--isolation off`; default to `restricted`.

## Phase 3: User Story 1 - Fail-closed gate (Priority: P1)

- [x] T005-08 [US1] Refuse restricted launch when health is absent/disabled/unhealthy/mismatched in `packages/shared/src/isolation.ts`.
- [x] T005-09 [US1] Refuse when a required private desktop is unavailable.
- [x] T005-10 [US1] Refuse when the file boundary is not AppContainer.
- [x] T005-11 [US1] Refuse desktop-kind apps under a restricted application profile.
- [x] T005-12 [US1] Refuse unapproved executable or hash mismatch.
- [x] T005-13 [US1] Unit tests in `tests/unit/isolation-policy.test.ts` (29 passed) and `tests/unit/agent-isolation-gate.test.ts` (3 passed).
- [x] T005-14 [US1] Control-plane error codes and audit path in `apps/api/src/services/isolation.ts`.

**Checkpoint:** Restricted launches fail closed when the host cannot prove the profile.

## Phase 4: User Story 2 - Measured primitives (Priority: P1)

- [x] T005-15 [US2] Restricted token via `OpenProcessToken` + `CreateRestrictedToken(DISABLE_MAX_PRIVILEGE)` with admin SIDs disabled.
- [x] T005-16 [US2] Job Object with kill-on-close, active-process, process-memory, job-memory and UI restrictions.
- [x] T005-17 [US2] Private desktop via `CreateDesktopW` and `SetThreadDesktop` probe/restore.
- [x] T005-18 [US2] Protected session-directory DACL via `SetNamedSecurityInfoW`.
- [x] T005-19 [US2] Suspended `CreateProcessAsUserW` → Job assign → resume.
- [x] T005-20 [US2] Foreground ownership check before `SendInput`.
- [x] T005-21 [US2] Real-Windows tests in `tests/windows/isolation.test.ts` (6 passed: health, DACL, least-privilege write, private desktop, active-process denial, Job termination).
- [x] T005-22 [US2] Record measured health in `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md`, including `file-boundary: FAIL`.

**Checkpoint:** Primitives are measured on Windows 11, but this is not a filesystem sandbox.

## Phase 5: User Story 3 - Full OS isolation (Priority: P1) — BLOCKED

- [ ] T005-23 [US3] AppContainer launch adapter with `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` and per-session package SID ACLs.
- [ ] T005-24 [US3] Per-desktop session worker for capture/input on a non-active desktop.
- [ ] T005-25 [US3] AppLocker/WDAC XSD validation, signing, deployment, rollback and effective-policy readback.
- [ ] T005-26 [US3] Real restricted-user/RDS environment with correct Microsoft licensing.
- [ ] T005-27 [US3] Adversarial tests: shell escapes, named pipes, inherited handles, COM, clipboard/UI hooks, network egress, process injection and handle duplication.
- [ ] T005-28 [US3] Installer/service packaging with the host agent as a service and a per-user session worker.

**Checkpoint:** The core isolation acceptance scenario remains unmet; do not mark B-05 complete.

## Phase 6: Policy generation and documentation

- [x] T005-29 [P] Generate AppLocker XML/JSON and WDAC intent JSON/XML review documents in `apps/host-agent/src/isolation-policy.ts`.
- [x] T005-30 [P] Add `--write-isolation-policy` CLI path with restrictive file permissions.
- [x] T005-31 [P] Unit tests in `tests/unit/isolation-policy-generation.test.ts` (13 passed).
- [x] T005-32 [P] Document source-complete vs runtime-verified and residual risks in `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md`.
- [x] T005-33 [P] Update `docs/FEATURE_MATRIX.json`/CSV with ENF-004/005/006 evidence while keeping them BLOCKED.
- [ ] T005-34 [P] Add AppLocker/WDAC deployment/readback runbook for an isolated lab.

## Evidence rule

Checked means a real test result or a dated document. A generated policy document is not deployed enforcement. A private desktop at Win32 level is not interactive capture/input acceptance. App-only capture is not isolation.
