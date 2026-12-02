# Implementation Plan: Windows Host Agent

**Branch:** `006-windows-host-agent` | **Date:** 2026-12-03 | **Spec:** `specs/006-windows-host-agent/spec.md`

**Input:** Phase 4 additions: isolation health/gate, file transfer and unsigned WinSW/MSI service packaging.

## Summary

Preserve the verified agent vertical slice (enrollment, signed ticket, launch, capture, input, clipboard, inventory, reconnect) and add three measured/partial capabilities:

1. Structured isolation health + fail-closed launch/input decisions.
2. `session.file` handling with one-time relative URLs and path confinement.
3. Demand-start WinSW service packaging in an unsigned MSI.

The agent still runs in one interactive user session; per-user session workers, AppContainer isolation, signed MSI and clean-VM service acceptance remain open.

## Technical Context

**Language/Version:** TypeScript on Node.js 22; Windows 10/11 x64.  
**Primary Dependencies:** `ws`, `zod`, `koffi`, `sharp`, `node-screenshots`, WinSW 2.14.2, WiX 5.0.2, Inno Setup 7.1.1.  
**Storage:** Local agent config with DPAPI/AES-GCM protected private key; JTI replay file; session directories; transfer root; logs.  
**Testing:** Vitest unit/integration; opt-in `vitest.windows.config.ts`; real-agent smoke; build-only installer checks.  
**Target Platform:** Windows 11 host (verified), Windows 10 assumed, Windows Server/RDS untested.  
**Project Type:** Windows host agent plus control-plane integration.  
**Performance Goals:** 13–17 FPS app-only JPEG frames on the recorded test host; no WebRTC/hardware encoder.  
**Constraints:** Single interactive user; no service install in this phase; no machine-wide policy changes; no licensing bypass.  
**Scale/Scope:** Single control-plane instance; one host verified.

## Constitution Check

- **Security-first:** signed ticket, pinned key, host binding and fail-closed gates.
- **Deny by default:** no assignment/ticket/health proof = no launch.
- **Real OS enforcement:** only measured primitives; full isolation not claimed.
- **Evidence-based parity:** real-host evidence is manual/scripted; packaging is build-only.
- **Least privilege:** admin SIDs disabled for restricted launch; child env allow-list; private key protected.
- **No fake production functionality:** MSI/service and file transfer are labelled partial.
- **Windows licensing:** no session-limit bypass.

**Result:** PASS for the verified slice; B-05/B-07 remain open.

## Project Structure

### Documentation (this feature)

```text
specs/006-windows-host-agent/
├── spec.md
├── plan.md
└── tasks.md
```

Operational evidence lives in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`, `docs/WINDOWS_REAL_AGENT_TEST.md`, `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md`, `docs/FILE_TRANSFER.md` and `installer/windows/`.

### Source Code (repository root)

```text
apps/host-agent/src/
├── agent.ts
├── config.ts
├── control-validation.ts
├── process.ts
├── win32.ts
├── capture.ts
├── inventory.ts
├── isolation.ts
├── isolation-policy.ts
├── file-transfer.ts
└── index.ts

installer/windows/
├── NetPlus-HostAgent.wxs
├── build-installers.ps1
├── scripts/configure-host-agent.ps1
└── scripts/uninstall-host-agent.ps1

tests/
├── unit/agent-config-secrets.test.ts
├── unit/agent-control-validation.test.ts
├── unit/agent-isolation-gate.test.ts
├── unit/agent-file-transfer.test.ts
├── integration/acceptance.test.ts
├── integration/host-binding.test.ts
├── integration/file-transfer.test.ts
├── windows/isolation.test.ts
├── windows/file-transfer.test.ts
└── windows/real-agent-smoke.test.ts
```

**Structure Decision:** Extend the existing single agent process; the service/session-worker split is future work.

## Approach

1. **Keep the verified path stable:** enrollment, signed handshake, ticket verification, launch/capture/input, clipboard, inventory, reconnect.
2. **Isolation health:** measure Win32 primitives, report structured health, gate restricted launches, drop unowned input.
3. **File transfer:** handle `session.file` with relative pinned URLs, hash/size verification, session-directory/allowed-directory containment and fail-closed missing root.
4. **Packaging:** build the unsigned MSI with demand-start WinSW service and separate configure/enroll; do not put the token in MSI properties/logs.
5. **Evidence:** record real-host manual/scripted results, opt-in Windows tests and build-only installer checks; do not turn them into clean-VM or signed claims.
6. **Disclosure:** keep OS isolation, per-user worker, AppContainer, signed MSI and clean-VM service as open gaps.

## Verification

```powershell
pnpm --filter @netplus/host-agent typecheck
pnpm vitest run tests/unit/agent-isolation-gate.test.ts tests/unit/agent-file-transfer.test.ts
pnpm exec vitest run --config vitest.windows.config.ts tests/windows/isolation.test.ts
pnpm exec vitest run --config vitest.windows.config.ts tests/windows/file-transfer.test.ts
$env:NETPLUS_REAL_AGENT="1"; pnpm exec vitest run --config vitest.windows.config.ts tests/windows/real-agent-smoke.test.ts
```

Installer evidence is in `installer/windows/BUILD_EVIDENCE.md`; no clean-VM install or service start/stop claim is made.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| koffi Win32 bindings | token/Job/desktop/DACL/input need real Windows APIs | a pure Node agent would not enforce the primitives |
| WinSW/MSI packaging | service-style deployment is a product requirement | running `tsx` manually is not installable |
| File-transfer spool | policy/audit must stay server-side | direct browser→agent bytes would bypass control-plane policy |

## Post-Phase 4 gaps

- Per-user session worker and Windows service/session split.
- AppContainer launch, interactive private-desktop capture/input and deployed AppLocker/WDAC.
- Signed MSI/EXE, timestamping, clean-VM install/upgrade/uninstall and service start/stop.
- RDP/WebRTC transport, audio/microphone/multi-monitor.
- Multi-user/RDS licensing and adversarial isolation tests.
