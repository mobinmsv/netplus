# Bucket 1 Evidence Slices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close two of the three "no evidence" blockers in bucket 1: machine effective-policy readback for ENF-005, and a real-artifact Authenticode lab report for HOST-010.

**Architecture:** The host agent already builds an AppLocker XML intent document and already publishes an `IsolationHealth` object in its WebSocket hello. We add a readback probe that compares the running machine's effective AppLocker policy to the generated document, publish the result through the existing health object (degraded, not fatal), and expose it on the existing `GET /admin/hosts` response plus the hosts table. The signing work reuses the existing `sign-windows-artifacts.ps1` + `new-lab-code-signing-cert.ps1` pipeline against copies of the delivery artifacts.

**Tech Stack:** Node/TypeScript host agent, PowerShell 5.1 AppLocker cmdlets, Fastify, React/Vite, Vitest.

**Spec:** `specs/005-application-isolation/spec.md`, `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md`, `docs/CODE_SIGNING.md`

## Global Constraints

- `IsolationHealth.appLockerPolicy` uses only `generated | validated | not-configured | invalid`.
- A restricted launch must never be blocked by this new check (it is a child-process control report, not the file boundary); the measured AppContainer check stays the only fatal file-boundary signal.
- Never claim AppLocker/WDAC enforcement: the matrix row stays BLOCKED until a policy is actually deployed and a probe is denied.
- No new dependency.
- Delivery installers stay unsigned; only copies are signed for evidence.
- Ponytail ultra: no configuration knobs nobody asked for.

## Review Focus

- A machine with an empty AppLocker policy (`<AppLockerPolicy Version="1" />`): must report `not-configured`, never `validated`.
- AppLocker cmdlet missing, slow, or failing (policy service disabled): must report `invalid` with a short detail, never throw out of the health check.
- Rules present but `EnforcementMode="AuditOnly"`: must not be reported as enforced.
- Policy partially applied (some NetPlus rules present): must be `invalid`, not `validated`.
- Non-Windows host: the probe returns `invalid`/"unsupported" without spawning PowerShell.

---

### Task 1: Effective AppLocker policy readback

**Files:**
- Modify: `apps/host-agent/src/isolation-policy.ts` (pure parser + classifier)
- Modify: `apps/host-agent/src/isolation.ts` (PowerShell probe, wire into `runIsolationHealthCheck`)
- Test: `tests/unit/isolation-effective-policy.test.ts`

**Interfaces:**
- Consumes: `buildAppLockerPolicy(policy, sid).xml` (existing).
- Produces:
  - `readAppLockerPolicyXml(xml: string): { ruleIds: string[]; exeEnforced: boolean } | null`
  - `classifyAppLockerReadback(generatedXml: string, effectiveXml: string): { state: IsolationPolicyState; detail: string }`
  - `runIsolationHealthCheck(...).appLockerPolicy` now reflects the machine, and a non-fatal check `applocker-effective-policy` is present in restricted mode.

- [ ] **Step 1: Write the failing test** covering the four Review Focus cases plus generated-document roundtrip.
- [ ] **Step 2: Run it and confirm it fails** (`pnpm vitest run tests/unit/isolation-effective-policy.test.ts`).
- [ ] **Step 3: Implement the parser/classifier** in `isolation-policy.ts` with targeted regex over `<FileHashRule Id="…"` and the `Exe` collection's `EnforcementMode`.
- [ ] **Step 4: Implement the probe** in `isolation.ts`: `execFileSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command','Get-AppLockerPolicy -Effective -Xml'])` with an 8 s timeout, `windowsHide`, and a `windowsHide`-safe failure path. Only runs when a policy file was configured and validated.
- [ ] **Step 5: Wire the check and health field**; non-fatal, `code` = `ISOLATION_APPLOCKER_NOT_ENFORCED` / `ISOLATION_APPLOCKER_POLICY_DRIFT`.
- [ ] **Step 6: Run the unit test + `pnpm -r typecheck`.**
- [ ] **Step 7: Commit.**

### Task 2: Expose the isolation report in the admin hosts view

**Files:**
- Modify: `apps/api/src/routes/hosts.ts` (list response)
- Modify: `apps/web/src/lib/types.ts` (`HostRow.isolation`)
- Modify: `apps/web/src/pages/admin/HostsPage.tsx` (badge + detail)
- Test: extend `tests/unit/agent-isolation-gate.test.ts` or add a projection assertion in Task 1's test file.

**Interfaces:**
- Consumes: `hostIsolationSummary(capabilities)` (existing, currently unused).
- Produces: `HostRow.isolation = { reported: boolean; health: IsolationHealth | null }`.

- [ ] **Step 1: Add the projection to the list route** (`isolation: hostIsolationSummary(h.capabilities as HostCapabilities)`), keeping `capabilities` out of the response.
- [ ] **Step 2: Add the web type and a compact Persian badge** (mode/status + AppLocker state + failed checks as tooltip text). No new page, no new route.
- [ ] **Step 3: Typecheck + web build.**
- [ ] **Step 4: Commit.**

### Task 3: Real-artifact Authenticode lab evidence (no product code)

**Files:**
- Run: `installer/windows/scripts/new-lab-code-signing-cert.ps1 -Force`
- Run: `installer/windows/scripts/sign-windows-artifacts.ps1` on copies under `.data/code-signing/real-artifacts/` with `-AllowUntrustedLab -SkipTimestamp -OutputJsonPath`
- Modify: `installer/windows/BUILD_EVIDENCE.md`, `docs/CODE_SIGNING.md`, matrix row HOST-010 limitation

- [ ] **Step 1: Copy both delivery installers and sign the copies.**
- [ ] **Step 2: Record the JSON report**: status must be `SIGNED_UNTRUSTED_LAB` for both; any `UNTRUSTED`/failure is a finding, not a pass.
- [ ] **Step 3: Update the two docs and the matrix limitation**; delivery artifacts remain unsigned and `NotSigned`.
- [ ] **Step 4: Commit.**

### Explicitly out of scope

- REF-018 apply/rollback: this is P-041 (service-safe apply, service restart, previous-version restore), a real feature slice, not evidence work. It is recorded as such rather than faked with a staging test that already passes.
