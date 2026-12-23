# Implementation Plan: Application Isolation

**Branch:** `005-application-isolation` | **Date:** 2026-12-03 | **Spec:** `specs/005-application-isolation/spec.md`

**Input:** Phase 4 isolation work: measured Windows primitives, policy generation and fail-closed gate. Full isolation acceptance remains blocked.

## Summary

Implement the safe, measurable parts of Windows application isolation without claiming the full security boundary:

1. A versioned `IsolationHealth` report and pure launch/input decisions shared by control plane and agent.
2. Win32 primitives for restricted token, Job Object, private desktop, session-directory DACL and suspended launch.
3. Approved-executable validation and AppLocker/WDAC review-document generation (no deployment).
4. A control-plane/agent gate that refuses restricted launches when the host cannot prove the required profile.

The AppContainer launch adapter, per-desktop session worker, deployed policy and real restricted-user/RDS adversarial acceptance are explicitly out of scope for this phase and remain B-05.

## Technical Context

**Language/Version:** TypeScript on Node.js 22; Windows 11 host.  
**Primary Dependencies:** `koffi` for Win32 bindings, `zod` for policy schema, Node test runner via Vitest.  
**Storage:** Session directories under a configured root; generated policy files under a review output directory; no secrets.  
**Testing:** Vitest unit; opt-in `vitest.windows.config.ts` real-Windows tests.  
**Target Platform:** Windows 10/11 x64 host; Windows Server/RDS untested.  
**Project Type:** Host agent plus control-plane gate and shared policy package.  
**Performance Goals:** Health probe is a startup/diagnostic operation; launch overhead is dominated by Win32 process creation.  
**Constraints:** No machine-wide policy changes; no service install; no elevation; no production workstation changes without authorization.  
**Scale/Scope:** Single interactive user on one host; multi-user/RDS is out of scope.

## Constitution Check

- **Security-first:** the boundary and failure mode are explicit; the gate fails closed.
- **Deny by default:** no proven AppContainer file boundary, no restricted launch.
- **Real OS enforcement:** primitives are measured, but full enforcement is not claimed.
- **Evidence-based parity:** the measured `file-boundary: FAIL` is published, not hidden.
- **Least privilege:** administrator SIDs disabled, max privileges removed, child environment allow-listed.
- **No fake production functionality:** policy generation does not pretend to deploy AppLocker/WDAC.
- **Windows licensing:** no session-limit bypass; RDS/VM isolation remains required.

**Result:** PASS for the partial implementation. The full isolation acceptance is BLOCKED under B-05.

## Project Structure

### Documentation (this feature)

```text
specs/005-application-isolation/
├── spec.md
├── plan.md
└── tasks.md
```

Operational detail and measured results are in `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md`; the project uses a lightweight profile without `research.md`/`data-model.md`/`contracts/`.

### Source Code (repository root)

```text
packages/shared/src/
└── isolation.ts                 # versioned health shape + pure decisions

apps/api/src/services/
└── isolation.ts                 # control-plane gate from host capabilities

apps/host-agent/src/
├── isolation.ts                 # Win32 primitives + health probe
├── isolation-policy.ts          # approved-executables + AppLocker/WDAC review docs
├── agent.ts                     # hello health, launch gate
├── process.ts                   # legacy/isolated launch integration
└── win32.ts                     # input/foreground helpers

tests/
├── unit/isolation-policy.test.ts
├── unit/isolation-policy-generation.test.ts
├── unit/agent-isolation-gate.test.ts
└── windows/isolation.test.ts
```

**Structure Decision:** Shared decisions live in `packages/shared`; the agent owns Win32 calls; the API owns the pre-session gate.

## Approach

1. **Shared contract:** define `IsolationHealth` and pure `evaluateHostIsolationLaunch`, `evaluateForegroundInput`, `evaluateApplicationKindForIsolation`.
2. **Primitives:** lazy-load koffi wrappers; create restricted token, Job Object, private desktop, protected DACL; launch suspended, assign to Job, resume.
3. **Policy generation:** strict approved-executables schema; path/hash validation; AppLocker XML/JSON and WDAC intent JSON/XML; restrictive file permissions; never apply.
4. **Gate:** control plane reads structured/legacy host capabilities; refuses before session creation when the profile cannot be proven; agent refuses before consuming the ticket.
5. **Measure and disclose:** record pass/fail per check; keep `file-boundary: FAIL` visible; document what is source-complete vs runtime-verified.
6. **Stop before unsafe claims:** do not wire AppContainer until the launch adapter works; do not claim capture/input on a private desktop until a per-desktop worker exists.

## Verification

```powershell
pnpm --filter @netplus/host-agent typecheck
pnpm --filter @netplus/api typecheck
pnpm vitest run tests/unit/isolation-policy.test.ts
pnpm vitest run tests/unit/isolation-policy-generation.test.ts
pnpm vitest run tests/unit/agent-isolation-gate.test.ts
pnpm exec vitest run --config vitest.windows.config.ts tests/windows/isolation.test.ts
```

Expected evidence: 29 + 13 + 3 unit tests and 6/6 opt-in Windows tests; measured health still reports `file-boundary: FAIL` and restricted launches are refused in the production default.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Win32 koffi bindings | Real token/Job/desktop/DACL primitives cannot be implemented in pure Node | A Node-only "sandbox" would be a false security claim |
| Policy generation without deployment | Gives an administrator reviewable AppLocker/WDAC artifacts without modifying the host | Auto-applying machine policy would violate the no-machine-wide-change constraint |

## Post-Phase 4 gaps (B-05)

- AppContainer launch adapter and per-session package SID ACLs.
- Per-desktop session worker for capture/input on a private desktop.
- AppLocker/WDAC XSD validation, signing, deployment, rollback and effective-policy readback.
- Real restricted-user/RDS adversarial tests: shell escapes, named pipes, inherited handles, COM, clipboard/UI hooks, network egress, injection and handle duplication.
- Multi-user Windows with correct RDS licensing or per-VM isolation.
