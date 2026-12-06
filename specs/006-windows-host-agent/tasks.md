# Tasks: Windows Host Agent

**Input:** `specs/006-windows-host-agent/spec.md` and `plan.md`

**Organization:** Tasks are grouped by user story. Checked tasks have real test/manual/build evidence; unchecked tasks are open gaps.

## Phase 1: Setup

- [x] T006-01 Agent TypeScript workspace and scripts in `apps/host-agent`.
- [x] T006-02 Ed25519 enrollment and local key storage in `apps/host-agent/src/config.ts`.
- [x] T006-03 Ticket/JTI and control-message schemas in `packages/shared` and `apps/host-agent/src/control-validation.ts`.

## Phase 2: Foundational

- [x] T006-04 [P] Signed WebSocket handshake with pinned control-plane key in `apps/host-agent/src/agent.ts`.
- [x] T006-05 [P] Reconnect loop and running-session reconciliation.
- [x] T006-06 [P] Heartbeat/pong and last-seen health.
- [x] T006-07 [P] Audit/result reporting for launch, denial, frame/input and file events.

## Phase 3: User Story 1 - Real app-only session (Priority: P1)

- [x] T006-08 [US1] Verified enrollment, launch ticket and approved process launch on the real Windows 11 host.
- [x] T006-09 [US1] App-only window capture filtered by launched PID in `apps/host-agent/src/capture.ts`.
- [x] T006-10 [US1] Mouse/wheel/keyboard/Unicode input in `apps/host-agent/src/win32.ts`.
- [x] T006-11 [US1] Text clipboard bridge with owning-host binding in `apps/host-agent/src/agent.ts` and `apps/api/src/ws/gateway.ts`.
- [x] T006-12 [US1] Registry inventory scan in `apps/host-agent/src/inventory.ts`.
- [x] T006-13 [US1] Job Object process-tree cleanup with natural-exit regression test.
- [x] T006-14 [US1] Real-host evidence in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md` and `docs/WINDOWS_REAL_AGENT_TEST.md`.
- [ ] T006-15 [US1] Office/.NET/WPF/Electron/single-instance compatibility matrix.
- [ ] T006-16 [US1] Desktop capture visual acceptance (path exists; not visually verified in this session).

## Phase 4: User Story 2 - Isolation gate and input ownership (Priority: P1)

- [x] T006-17 [US2] Structured isolation health in hello (`apps/host-agent/src/agent.ts`).
- [x] T006-18 [US2] Refuse restricted launch on missing/unhealthy/mismatched health, missing private desktop, non-AppContainer file boundary or unapproved executable.
- [x] T006-19 [US2] Foreground/target ownership check before `SendInput`.
- [x] T006-20 [US2] Real-Windows primitive tests in `tests/windows/isolation.test.ts` (6 passed).
- [x] T006-21 [US2] Gate tests in `tests/unit/agent-isolation-gate.test.ts` (3 passed) and `tests/unit/isolation-policy.test.ts` (29 passed).
- [ ] T006-22 [US2] Interactive capture/input on a private desktop (requires per-desktop worker).
- [ ] T006-23 [US2] AppContainer launch adapter and per-session package SID ACLs.

## Phase 5: User Story 3 - Session file transfer (Priority: P2)

- [x] T006-24 [US3] `session.file` handling with direction/filename/extension/size policy in `apps/host-agent/src/file-transfer.ts`.
- [x] T006-25 [US3] Relative-URL pinned origin, redirects disabled, absolute/`//` URL rejection.
- [x] T006-26 [US3] Real-path containment, symlink rejection and exclusive/consented overwrite.
- [x] T006-27 [US3] SHA-256/size verification for upload/download.
- [x] T006-28 [US3] Fail closed when no transfer root is configured.
- [x] T006-29 [US3] Unit tests in `tests/unit/agent-file-transfer.test.ts`.
- [x] T006-30 [US3] Integration path in `tests/integration/file-transfer.test.ts` (6 passed).
- [x] T006-31 [US3] Real-Windows filesystem smoke in `tests/windows/file-transfer.test.ts` (1 passed, opt-in).
- [ ] T006-32 [US3] Drive redirection/virtual drive, malware/DLP, preview, resume/cancel and real-app file-dialog acceptance. (2026-12-06: chunked resume, cancel and capped inert preview delivered; drive redirection, malware/DLP and real-app dialog acceptance remain.)

## Phase 6: User Story 4 - Windows service packaging (Priority: P2)

- [x] T006-33 [US4] WiX 5 per-machine MSI with demand-start WinSW service in `installer/windows/NetPlus-HostAgent.wxs`.
- [x] T006-34 [US4] Separate configure/enroll script that writes DPAPI config and removes the token from service XML.
- [x] T006-35 [US4] Build and administrative extraction evidence in `installer/windows/BUILD_EVIDENCE.md` (8,273 files; service rows inspected).
- [x] T006-36 [US4] Uninstall script and Start Menu shortcuts.
- [ ] T006-37 [US4] Clean Windows VM install, service start/stop and real enrollment acceptance.
- [ ] T006-38 [US4] Authenticode signing/timestamping and upgrade/rollback.
- [ ] T006-39 [US4] Dedicated low-privilege service account instead of LocalSystem.
- [ ] T006-40 [US4] Per-user session worker and service/session split.

## Phase 7: Polish

- [x] T006-41 [P] Update `docs/FEATURE_MATRIX.json`/CSV with HOST-009/HOST-010/REF-018 evidence while keeping signed/clean-VM gaps visible.
- [x] T006-42 [P] Record Phase 4 agent changes in `docs/SPECKIT_PHASE4_AUDIT.md`.
- [ ] T006-43 [P] Reconcile `docs/PROJECT_STATUS.md`/`.project-state` wording that still says no host-agent MSI exists.

## Evidence rule

A checked task needs a test result, a dated manual/scripted evidence document, or a build log. The MSI existing is not clean-VM acceptance. The isolation gate passing is not AppContainer isolation. The file-transfer smoke is not drive redirection.
