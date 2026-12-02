# Tasks: Installers and Deployment

**Input:** `specs/021-installers/spec.md` and `plan.md`

**Organization:** Tasks are grouped by user story. Checked tasks have build/test evidence; unchecked tasks are blocked or unimplemented.

## Phase 1: Setup

- [x] T021-01 Install/stage Inno Setup 7.1.1, WiX 5.0.2, .NET 8, Node 22, WinSW 2.14.2 and Caddy 2.11.9 under `.data/installer-tools/` (see `BUILD_EVIDENCE.md`).
- [x] T021-02 Extract HEAD manifests/sources with `git archive` into a temp workspace.
- [x] T021-03 Install production dependencies from `pnpm-lock.yaml` with `node-linker=hoisted` in the temp workspace.
- [x] T021-04 Bundle `bootstrap.ts` and `enroll-agent.ts` with esbuild.

## Phase 2: Foundational

- [x] T021-05 [P] Server Inno script `installer/windows/NetPlus-Server.iss`.
- [x] T021-06 [P] Host-agent WiX script `installer/windows/NetPlus-HostAgent.wxs`.
- [x] T021-07 [P] Build orchestrator `installer/windows/build-installers.ps1`.
- [x] T021-08 [P] Hash/manifest output (`SHA256SUMS`, `installer-manifest.json`).

## Phase 3: User Story 1 - Build artifacts (Priority: P1)

- [x] T021-09 [US1] Compile server EXE with the real payload (Inno log recorded).
- [x] T021-10 [US1] Compile host-agent MSI with WiX 5.0.2 + UI extension.
- [x] T021-11 [US1] Verify SHA-256 values match `SHA256SUMS`.
- [x] T021-12 [US1] Inspect MSI administrative extraction (8,273 files) and service rows.
- [x] T021-13 [US1] Record artifacts and `NotSigned` Authenticode status in `installer/windows/BUILD_EVIDENCE.md` and `installer-manifest.json`.
- [ ] T021-14 [US1] Minimize the hoisted dependency tree per application.

## Phase 4: User Story 2 - Dry-run/bootstrap (Priority: P1)

- [x] T021-15 [US2] Bootstrap helper creates `netplus_installer_test`, migrates and seeds an admin.
- [x] T021-16 [US2] Packaged API starts from the hoisted tree and returns `/health` 200.
- [x] T021-17 [US2] `install-server.ps1 -DryRun` writes `.env`, WinSW XML and Caddyfile without installing services.
- [x] T021-18 [US2] PowerShell AST parser accepts all installer scripts.
- [x] T021-19 [US2] BUILD TEST Inno variant installs/uninstalls into a per-user temp directory with no services.
- [x] T021-20 [US2] `.env` ACL restricted to SYSTEM/Administrators; random 48-byte session secret.
- [ ] T021-21 [US2] Automated test that the temporary admin-password wizard config is deleted on all paths.

## Phase 5: User Story 3 - Clean-VM/signing/upgrade (Priority: P2) — BLOCKED

- [ ] T021-22 [US3] Clean Windows VM install and uninstall.
- [ ] T021-23 [US3] Service creation/start/stop under a real elevated install.
- [ ] T021-24 [US3] HTTPS browser login through installed Caddy and portal.
- [ ] T021-25 [US3] Host-agent enrollment from the installed MSI/service.
- [ ] T021-26 [US3] Upgrade/rollback and auto-update.
- [ ] T021-27 [US3] Authenticode signing/timestamping.
- [ ] T021-28 [US3] Dedicated low-privilege service account.
- [ ] T021-29 [US3] PostgreSQL prerequisite check/install path.

## Phase 6: Documentation and traceability

- [x] T021-30 [P] Document installer design, tested/not-tested and blockers in `installer/windows/README.md`.
- [x] T021-31 [P] Update `docs/FEATURE_MATRIX.json`/CSV for REF-018, HOST-009 and HOST-010 with build-only evidence.
- [x] T021-32 [P] Record Phase 4 installer changes in `docs/SPECKIT_PHASE4_AUDIT.md`.
- [ ] T021-33 [P] Reconcile `docs/PROJECT_STATUS.md`/`.project-state` wording that still says no host-agent MSI exists.

## Evidence rule

Checked means a compile log, hash check, dry-run output or build-test result. Do not mark clean-VM install, service lifecycle, signing or upgrade checked until they are actually performed.
