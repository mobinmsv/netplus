# Feature Specification: Application Isolation

**Feature Branch:** `005-application-isolation`  
**Status:** BLOCKED (full OS isolation); MEASURED PRIMITIVES AND FAIL-CLOSED LAUNCH GATE IMPLEMENTED_UNVERIFIED  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 isolation work: measured Windows primitives, approved-executable policy generation and a fail-closed control-plane/agent gate. This does **not** complete the isolation acceptance scenario.

## Summary

Operating-system enforcement that a restricted user can run only assigned applications and cannot escape to the desktop, shell, files or other sessions. Phase 4 added measured primitives (restricted token, Job Object, private desktop, protected session DACL), approved-executable/AppLocker/WDAC review-document generation, and a fail-closed launch gate. The AppContainer launch adapter, per-desktop session worker, deployed policy and restricted-user/RDS adversarial acceptance remain missing; therefore the feature stays **BLOCKED**.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Fail closed when isolation cannot be proven (Priority: P1)

An administrator configures a host to require a restricted isolation profile. The host reports measured health. If the host is unreported, unhealthy, mismatched or missing an AppContainer file boundary, the launch is refused before a session is created.

**Why this priority:** Refusing an unproven launch is the safe behavior and is implemented in both the control plane and the agent.

**Independent Test:** `tests/unit/isolation-policy.test.ts` (29 tests) and `tests/unit/agent-isolation-gate.test.ts` (3 tests) cover decision logic; `tests/windows/isolation.test.ts` covers the real-Windows primitives.

**Acceptance Scenarios:**

1. **Given** no structured isolation health from the host, **When** a restricted launch is requested, **Then** the control plane returns `ISOLATION_HOST_UNREPORTED` and creates no session.
2. **Given** a requested profile different from the reported profile, **When** the launch is evaluated, **Then** it is refused with `ISOLATION_PROFILE_MISMATCH`.
3. **Given** an ACL-only file boundary, **When** a restricted launch is evaluated, **Then** it is refused with `ISOLATION_FILE_BOUNDARY_UNVERIFIED`.
4. **Given** an executable absent from the approved list or with a changed SHA-256, **When** the agent evaluates it, **Then** the launch is refused with `ISOLATION_EXECUTABLE_NOT_APPROVED` or `ISOLATION_EXECUTABLE_HASH_MISMATCH`.

---

### User Story 2 - Measured Windows primitives (Priority: P1)

The agent can create a least-privilege token, a Job Object, a private desktop, a protected session directory, a suspended-then-resumed process and a foreground-ownership check.

**Why this priority:** These primitives are necessary building blocks, but they are not sufficient for full isolation.

**Independent Test:** `tests/windows/isolation.test.ts` (6 opt-in real-Windows tests) exercises token/Job/private desktop/ACL/foreground APIs, DACL inspection, a least-privilege child write, private-desktop launch, Job active-process denial and Job termination with no surviving process.

**Acceptance Scenarios:**

1. **Given** the Windows host, **When** the health probe runs, **Then** restricted-token, Job Object, private-desktop, session-directory and foreground-query checks pass.
2. **Given** a session directory, **When** the DACL is applied, **Then** only the current user, SYSTEM and Administrators (plus optional explicit SIDs) are allowed; `Everyone`/`Authenticated Users` are rejected.
3. **Given** a Job Object with an active-process limit, **When** the child tries to spawn beyond the limit, **Then** the spawn fails.
4. **Given** a launched process, **When** the Job is terminated, **Then** no child process survives.

---

### User Story 3 - Full OS isolation and adversarial acceptance (Priority: P1)

A restricted user cannot reach Explorer, PowerShell, Task Manager, other users' files, arbitrary child processes or another user's session, even with a compromised authorized application.

**Why this priority:** This is the actual security requirement and remains blocked.

**Independent Test:** No passing automated or real-host test exists for this scenario. A dedicated isolated Windows/RDS lab, an AppContainer launch adapter, a per-desktop session worker and deployed AppLocker/WDAC are required.

**Acceptance Scenarios:**

1. **Given** a restricted session, **When** the user tries to open a shell or file dialog outside the allowed roots, **Then** access is denied by the OS, not by UI hiding.
2. **Given** a compromised authorized app, **When** it tries to read another user's files or spawn an unapproved child, **Then** the OS boundary blocks it and the attempt is observable.
3. **Given** two concurrent Windows users, **When** each runs an application, **Then** their desktops/files/sessions are isolated under a correctly licensed RDS or per-VM deployment.

### Edge Cases

- `CreateRestrictedToken` with a custom restricting SID starts the process but DLL loading from `System32` fails; this was measured and is why a restricting SID alone is not an acceptable boundary.
- A private desktop is created and probed at Win32 level, but the current in-process capture/input path cannot see or target a non-active desktop; a per-desktop session worker is required.
- AppLocker/WDAC documents are generated but not applied, signed or read back; deploying the WDAC XML as-is is unsafe.
- A local attacker can create a symlink/junction after the DACL/path check; this residual TOCTOU risk is documented.
- The API gate trusts the host's self-reported measurements; host compromise or a forged hello is outside this control, while host key pinning and signed launch tickets remain the authentication boundary.
- A desktop-kind application under a restricted profile must be refused with `ISOLATION_DESKTOP_SESSION_UNSUPPORTED`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST report structured, versioned isolation health (mode, status, checks, private-desktop state, file-boundary state, AppLocker/WDAC state, primary error code) from the host.
- **FR-002**: System MUST refuse a restricted launch when health is absent, disabled, unhealthy, mismatched, missing a required private desktop or missing a verified AppContainer file boundary.
- **FR-003**: System MUST create a least-privilege token with administrator-related SIDs disabled and maximum privileges removed.
- **FR-004**: System MUST assign launched processes to a Job Object with kill-on-close and resource/UI limits, while documenting that the Job is not a security boundary.
- **FR-005**: System MUST create an explicit private desktop and a protected session-directory DACL.
- **FR-006**: System MUST launch the approved executable suspended, assign it to the Job, then resume; the agent MUST NOT accept an arbitrary executable path from the browser.
- **FR-007**: System MUST validate that the foreground/target window belongs to the launched process before injecting input; otherwise it MUST drop the input.
- **FR-008**: System MUST support an approved-executables policy (`version: 1`, absolute path + SHA-256) and MUST check path/hash at launch when configured.
- **FR-009**: System MUST generate AppLocker XML/JSON and WDAC intent JSON/XML review documents without applying machine-wide policy, editing the AppLocker store, signing WDAC or elevating.
- **FR-010**: System MUST keep demo/non-isolated behavior available only with an explicit `--isolation off`; the default MUST be `restricted`.
- **FR-011**: System MUST NOT claim full OS isolation until AppContainer launch, per-desktop capture/input, deployed AppLocker/WDAC and restricted-user/RDS adversarial tests pass.
- **FR-012**: System MUST keep the critical gap visible in `docs/FEATURE_MATRIX`, `.project-state/BLOCKERS.md` (B-05) and `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md`.

### Key Entities

- **IsolationHealth**: versioned host measurement; mode/status/checks/private desktop/file boundary/AppLocker-WDAC/error code.
- **approved-executables.json**: profile, absolute executable paths and SHA-256 values.
- **session directory**: per-session folder under a configured root with a protected DACL.
- **AppLocker/WDAC review documents**: generated XML/JSON intent, not deployed policy.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 29 isolation-policy unit tests, 13 policy-generation unit tests and 3 agent-gate unit tests pass.
- **SC-002**: 6/6 opt-in real-Windows isolation tests pass on the recorded Windows 11 host.
- **SC-003**: The measured health result on that host is `degraded`/`unhealthy` with `file-boundary: FAIL`; a production restricted launch is refused. This is the intended fail-closed result, not a completion claim.
- **SC-004**: No AppContainer process launch, interactive private-desktop capture/input, deployed AppLocker/WDAC, real restricted-user/RDS adversarial test or multi-user licensing acceptance is claimed.
- **SC-005**: The matrix keeps ENF-004/005/006 BLOCKED and B-05 visible.

## Assumptions

- The production workstation must not receive machine-wide AppLocker/WDAC/firewall/UAC changes or service installs without owner authorization.
- The opt-in Windows tests launch harmless built-in processes and do not install services, change policy or reboot.
- The isolation work is measured on a single Windows 11 host, not Windows Server/RDS.
- A real per-session filesystem boundary requires AppContainer or a separate Windows logon identity, not a restricting SID alone.

## Security and constraints

- **Real OS enforcement is not claimed:** app-only capture remains a privacy/presentation control.
- **Job Object is not a security boundary:** it is a resource/lifetime control.
- **Restricted token without a restricting SID/AppContainer is not a sandbox:** the same user can still access their own files outside the session directory.
- **Policy generation is not deployment:** generated AppLocker/WDAC documents are review artifacts.
- **Fail closed:** an unproven host cannot launch a restricted session.
- **No licensing bypass:** multi-user Windows still requires RDS licensing or per-VM isolation.

## Acceptance evidence

- `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md`
- `tests/unit/isolation-policy.test.ts` (29 passed)
- `tests/unit/isolation-policy-generation.test.ts` (13 passed)
- `tests/unit/agent-isolation-gate.test.ts` (3 passed)
- `tests/windows/isolation.test.ts` (6 passed, opt-in real Windows)
- Measured health result: `restricted-token`, `job-object`, `private-desktop`, `session-directory`, `foreground-query` and `appcontainer-api` pass; `file-boundary` fails with `ISOLATION_FILE_BOUNDARY_UNVERIFIED`.

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible. The Phase 4 primitives are not AppContainer isolation, not a per-desktop session worker and not a deployed AppLocker/WDAC boundary.
