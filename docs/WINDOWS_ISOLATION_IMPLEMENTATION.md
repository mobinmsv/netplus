# Windows application isolation — implementation and limitations

Updated: 2026-12-02

This document records exactly what the NetPlus host agent now implements for
Windows application/filesystem isolation, what is source-complete but not
runtime-verified, and what remains blocked on an elevated/RDS lab. It does not
claim that the isolation acceptance scenario is complete.

## What changed

### Shared policy (`packages/shared/src/isolation.ts`)

- Versioned `IsolationHealth` shape (`version: 1`) with mode, status, checks,
  private-desktop state, file-boundary state, AppLocker/WDAC policy state and a
  primary error code.
- Pure launch decisions used by both the control plane and the agent:
  - `evaluateHostIsolationLaunch` refuses a restricted profile when health is
    absent, disabled, unhealthy, mismatched, missing a required private desktop
    or missing a verified AppContainer file boundary.
  - `evaluateForegroundInput` refuses input unless the target and foreground
    windows belong to the launched process.
  - `evaluateApplicationKindForIsolation` refuses whole-desktop capture under a
    restricted application profile.
- Legacy hello capability strings are parsed as a weaker fallback, but the
  structured report is authoritative.

### Host agent (`apps/host-agent/src/isolation.ts`)

Typed koffi wrappers (lazy-loaded; importable on non-Windows CI):

| Primitive | Implementation | Status |
|---|---|---|
| Least-privilege token | `OpenProcessToken` + `CreateRestrictedToken(DISABLE_MAX_PRIVILEGE)`; disables `BUILTIN\Administrators` (`S-1-5-32-544`) and “local account and member of Administrators” (`S-1-5-114`) | Runtime-verified on this host |
| Job Object | `CreateJobObjectW`; `JOBOBJECT_EXTENDED_LIMIT_INFORMATION` with kill-on-close, active-process, process-memory and job-memory limits; `JOBOBJECT_BASIC_UI_RESTRICTIONS` | Runtime-verified |
| Private desktop | `CreateDesktopW` with an explicit DACL; `SetThreadDesktop` probe and restore | Runtime-verified at Win32 level; interactive capture/input **not** verified |
| Session directory | `SetNamedSecurityInfoW` with a protected DACL (current user, SYSTEM, Administrators, optional explicit SIDs); safe path validation under a configured root | Runtime-verified |
| Process launch | `CreateProcessAsUserW` created suspended, assigned to the Job, then resumed; optional private desktop | Runtime-verified with `wscript.exe`, `ping.exe` |
| Foreground ownership | `GetForegroundWindow` + `GetWindowThreadProcessId`; agent focuses once and re-checks | Runtime-verified; unit-tested decision logic |
| AppContainer | Profile + restricted child token + `CreateProcessAsUserW` with security capabilities | Runtime-verified; wired into restricted launches (see `APPCONTAINER_ISOLATION.md`) |

**Why no restricting SIDs?** `CreateRestrictedToken` was tested with a custom
per-session restricting SID. The process starts but exits with
`STATUS_DLL_NOT_FOUND` (`0xC0000135`) or `STATUS_ACCESS_DENIED`
(`0xC0000022`) because the restricting-SID access check also applies to DLL
loading from `System32`. Granting a custom restricting SID read access to the
entire system image tree is not an acceptable machine-wide change. A real
per-session filesystem boundary therefore requires an AppContainer (or a
separate Windows logon identity), not a restricting SID alone. This is
recorded instead of faking enforcement.

### Session directory provisioning

- Root must be an absolute path.
- Session ids must match `^[A-Za-z0-9._-]{1,120}$`; traversal is rejected.
- The root and each session directory receive an explicit, protected DACL:
  current user, SYSTEM and Administrators, plus optional AppContainer/package
  SIDs.
- No secrets, tickets, keys or user content are written by this module.
- Limitation: the DACL prevents other standard users from reading the session
  directory, but the **same Windows user** still has access outside it. It is
  not a per-session file boundary without AppContainer/alternate identity.

### Approved executable and AppLocker/WDAC policy generation

`apps/host-agent/src/isolation-policy.ts`:

- Strict Zod schema for `approved-executables.json` (`version: 1`, profile,
  at least one absolute executable path and SHA-256).
- Semantic validation: absolute Windows path, no wildcards/environment
  variables/traversal, no duplicates, hash format.
- `evaluateExecutableApproval` checks path + SHA-256 at launch when a policy is
  configured.
- Generates review documents:
  - AppLocker XML/JSON with `EnforcementMode="Enforced"`, one SHA-256 allow
    rule per approved executable, targeted at an explicit user/group SID.
  - WDAC intent JSON plus an XML skeleton. The WDAC XML is explicitly an
    intent skeleton, not a signed/deployed policy.
- `--write-isolation-policy <dir>` writes the four documents with restrictive
  file permissions and exits.
- The agent **never** applies machine-wide policy, edits the local AppLocker
  store, signs a WDAC policy or elevates. Deployment remains an explicit
  administrator action in an isolated lab.
- Effective-policy readback (2026-12-07): `readAppLockerPolicyXml` and
  `classifyAppLockerReadback` compare the generated document with
  `Get-AppLockerPolicy -Effective -Xml` on the running machine. Only an exact
  match with `EnforcementMode="Enforced"` is `validated`; an empty policy is
  `not-configured`; a partially applied or `AuditOnly` policy is `invalid`;
  cmdlet failure is `invalid`, never "fine". The probe needs no elevation,
  runs only when a policy file was configured and validated, and is
  **non-fatal**: AppContainer remains the only fatal file boundary, so a
  missing AppLocker policy degrades health instead of blocking a launch.
- On this host (2026-12-07) the probe returned `not-configured` ("none of the
  N NetPlus rules; child-process control is not applied"), which is the
  correct honest result: no AppLocker policy is deployed.

### Agent launch gate

- `HostAgent` accepts measured `isolationHealth`, a requested
  `isolationRequirement` and an optional approved-executable policy.
- When a restricted profile is allowed, launch goes through
  `launchIsolatedProcess` (restricted token, Job Object, per-session ACL
  directory) instead of the legacy `spawn` path. The legacy path remains only
  for explicit `--isolation off` demo sessions.
- The child environment is an allow-listed Windows base environment plus the
  application's configured environment; the agent's full environment (which may
  contain secrets) is not inherited.
- Hello now includes structured `isolation` health and capability strings
  (`isolation:<mode>`, `isolation-health:<status>`, `isolation-file:<boundary>`,
  `isolation-desktop:<state>`, optional `isolation-code:<code>`).
- Before consuming the launch ticket, a restricted launch is refused with a
  clear code when health is missing/unhealthy, the profile mismatches, a
  private desktop is required but unavailable, the file boundary is not
  AppContainer, or the executable identity is not approved.
- Existing non-isolated/demo behavior is preserved only when the operator
  explicitly starts the agent with `--isolation off`; the default is
  `restricted`.
- Input is validated against the launched process before `SendInput`. If the
  foreground window is not owned by that process, the agent attempts focus
  once and then drops the input. Demo mode keeps the legacy best-effort path.

### Control-plane gate

- `apps/api/src/services/isolation.ts` reads
  `hosts.capabilities.reportedIsolation` (structured) or legacy strings.
- `launchApplication` refuses before creating a session when the selected
  host cannot prove the required profile.
- `REQUIRE_APP_ISOLATION=true` enforces the gate. It defaults to **true in
  production**, false in test/development; `ISOLATION_REQUIRE_FILE_BOUNDARY`
  defaults to true. The error code is the measured decision code, e.g.
  `ISOLATION_FILE_BOUNDARY_UNVERIFIED`, `ISOLATION_APPROVED_IDENTITIES_INVALID`
  or `ISOLATION_HOST_UNREPORTED`.

## Current measured result on this host

Run:

```powershell
pnpm exec tsx -e "import { runIsolationHealthCheck } from './apps/host-agent/src/isolation.ts'; console.log(JSON.stringify(runIsolationHealthCheck({ mode: 'restricted', root: 'C:/Users/<user>/AppData/Local/Temp/netplus-iso-probe', allowAclOnlyFileBoundary: true }), null, 2));"
```

Observed (2026-12-02, Windows 11 host `win32 10.0.22000`):

- `restricted-token`: **PASS**
- `job-object`: **PASS**
- `private-desktop`: **PASS** (create + `SetThreadDesktop` + restore)
- `session-directory`: **PASS** (protected DACL applied)
- `foreground-query`: **PASS**
- `appcontainer-api`: **PASS** (API available)
- `file-boundary`: **FAIL** with `ISOLATION_FILE_BOUNDARY_UNVERIFIED`
- status: **degraded** with `fileBoundary: "acl-only"` when the lab flag is
  used; with the production default (no lab flag, no approved policy) the
  status is **unhealthy** and restricted launches are refused.

This is the intended failure: the measured file boundary is ACL-only, not an
AppContainer boundary. The control plane and agent both refuse production
restricted launches in this state.

## Tests

- `tests/unit/isolation-policy.test.ts` — 29 unit tests covering health
  summarization, fail-closed launch decisions, profile mismatch, file-boundary
  refusal, private-desktop requirement, foreground ownership, hello
  serialization, API gate decisions, path traversal and command-line quoting.
- `tests/unit/isolation-policy-generation.test.ts` — 13 unit tests covering
  approved-identity schema/path/hash validation, approval decisions, AppLocker
  and WDAC intent generation, XML escaping, deterministic IDs and review-file
  writing.
- `tests/unit/isolation-effective-policy.test.ts` — 7 unit tests covering the
  empty/partial/AuditOnly/garbage readback cases, generated-policy roundtrip
  and the degraded health projection.
- `tests/unit/agent-isolation-gate.test.ts` — 3 unit tests proving the agent
  refuses an unhealthy/unreported restricted launch with the measured code and
  preserves explicit demo behavior.
- `tests/windows/isolation.test.ts` — 6 opt-in real-Windows tests (all passing
  on 2026-12-03; first run was 5/6 because `icacls` localizes well-known SIDs to
  names such as `NT AUTHORITY\SYSTEM`, the assertion was corrected without
  weakening the DACL check, then 6/6 passed):
  - health probe for token/Job/private desktop/session ACL/foreground APIs;
  - explicit DACL inspection with `icacls` (accepts localized SID names,
    still rejects Everyone/Authenticated Users);
  - least-privilege child write inside the session directory;
  - private-desktop launch;
  - child-process denial through the Job active-process limit;
  - job termination with no surviving process.
- Existing unit suite remains green (`pnpm vitest run tests/unit`, 90 tests
  across 10 files in the final 2026-12-03 run; the extra tests include
  concurrent WebAuthn work in the shared tree).

Commands:

```powershell
pnpm --filter @netplus/host-agent typecheck
pnpm --filter @netplus/api typecheck
pnpm vitest run tests/unit/isolation-policy.test.ts
pnpm exec vitest run --config vitest.windows.config.ts tests/windows/isolation.test.ts

# Review-document generation only (never applies policy):
pnpm --filter @netplus/host-agent exec tsx src/index.ts `
  --isolation-policy C:\path\to\approved-executables.json `
  --write-isolation-policy C:\path\to\review-output
```

Observed on 2026-12-03: the generator wrote
`applocker-policy.{json,xml}` and `wdac-policy.{json,xml}` for a real
`notepad.exe` SHA-256, validated both intent documents and exited without
touching machine policy.

### Final verification (2026-12-03)

| Command | Result |
|---|---|
| `pnpm --filter @netplus/host-agent typecheck` | PASS |
| `pnpm --filter @netplus/api typecheck` | PASS for the isolation changes; the final shared tree also contains concurrent file-transfer work that currently fails API-wide typecheck in `apps/api/src/routes/file-transfers.ts` (outside this workstream) |
| `pnpm vitest run tests/unit` | 90/90 PASS (10 files) |
| `pnpm exec vitest run --config vitest.windows.config.ts tests/windows/isolation.test.ts` | 6/6 PASS |
| policy generation CLI with a real SHA-256 | PASS, 4 review documents, no policy applied |

The Windows suite is opt-in (`tests/windows` is excluded from the default
Vitest config) and only launches harmless built-in Windows processes. It does
not install services, change firewall/UAC/AppLocker machine policy or reboot.

## Exact fail-closed behaviour

| Condition | Decision |
|---|---|
| `--isolation off` explicitly | Allowed, marked degraded; no isolation claim |
| No health report from host | `ISOLATION_HOST_UNREPORTED` |
| Health status `disabled` but restricted required | `ISOLATION_REQUIRED` |
| Any fatal check failed | measured code (e.g. `ISOLATION_RESTRICTED_TOKEN_FAILED`) |
| Requested mode differs from reported mode | `ISOLATION_PROFILE_MISMATCH` |
| `restricted-desktop` without enforced desktop | `ISOLATION_PRIVATE_DESKTOP_UNAVAILABLE` |
| No AppContainer file boundary | `ISOLATION_FILE_BOUNDARY_UNVERIFIED` |
| Desktop-kind app under restricted profile | `ISOLATION_DESKTOP_SESSION_UNSUPPORTED` |
| Executable not in approved list | `ISOLATION_EXECUTABLE_NOT_APPROVED` |
| Executable hash changed | `ISOLATION_EXECUTABLE_HASH_MISMATCH` |
| Input target/foreground not owned by launched PID | `INPUT_TARGET_NOT_OWNED` / `INPUT_NOT_FOCUSED` |

## What is source-complete vs runtime-verified

**Runtime-verified on this host**

- Restricted token creation (with admin SIDs disabled and max privileges
  removed).
- Job Object creation, limits and child-process denial.
- Private desktop creation, thread-desktop probe/restore and process launch on
  the private desktop.
- Protected NTFS DACL on the root/session directory.
- Process creation suspended → Job assignment → resume; termination and
  process-tree cleanup.
- Foreground PID lookup and unit-tested input-refusal logic.

**Source-complete, not runtime-verified**

- Private-desktop **interactive** capture/input. The Win32 desktop works, but
  the current in-process `node-screenshots`/`SendInput` path cannot see or
  target a non-active desktop. A per-desktop session worker is required.
- AppLocker/WDAC policy **deployment**. Documents are generated and validated
  semantically; they are not applied, signed or machine-enforced.
- Compatibility of the full Job UI restriction set with real applications.
  The integration test disables UI restrictions for `wscript.exe`; production
  app compatibility is untested.
- Foreground-window ownership against a real remote user session and a
  multi-window application with owned dialogs.

## Still requires an isolated Windows/RDS lab

1. AppContainer launch adapter, profile lifecycle and per-session package SID
   ACLs; verify read/write denial outside the session directory with a
   compromised child process.
2. Per-desktop session worker for capture and input, including window
   enumeration and focus handling on a private desktop.
3. AppLocker/WDAC policy XSD validation, signing, deployment, rollback and
   effective-policy readback on a dedicated host.
4. Real multi-user/RDS sessions with correct Microsoft licensing.
5. Adversarial tests: shell escapes, named pipes, inherited handles, COM,
   clipboard/UI hooks, network egress, process injection and handle duplication.
6. Installer/service packaging with the host agent running as a service and a
   per-user session worker. This is not an MSI/service build.

## Residual risks

- A restricted token without a restricting SID or AppContainer is a
  least-privilege control, not a filesystem sandbox. The same user can still
  access their own files outside the session directory.
- Job objects are resource/lifetime controls, not a security boundary.
- App-only window capture remains a privacy/presentation control.
- The WDAC XML is an intent skeleton; do not deploy it as-is.
- The API gate depends on the host's self-reported measurements. Agent
  compromise or a forged hello is outside this control; host key pinning and
  the signed launch ticket remain the authentication boundary.

## Related state

- The existing non-claim remains: OS-level application isolation is **not
  complete** until the AppContainer adapter, session worker and lab acceptance
  evidence exist.
- See `docs/KNOWN_LIMITATIONS.md`, `.project-state/BLOCKERS.md` (B-05) and
  `docs/SECURITY_FINDINGS.md`.
