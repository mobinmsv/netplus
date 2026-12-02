# Implementation Plan: Electron Client and Admin Shell

**Branch:** `011-electron-client` | **Date:** 2026-12-03 | **Spec:** `specs/011-electron-client/spec.md`

**Input:** Phase 4 status reconciliation: sandboxed shell + unsigned Windows installers.

## Summary

Keep the sandboxed Electron shell and unsigned packaging honest:

1. Main/preload/renderer with `contextIsolation`, sandbox and no Node integration.
2. Minimal IPC, restricted navigation/window creation and CSP.
3. Server profile + portal open, verified by source E2E.
4. NSIS/portable Windows installers built and recorded as unsigned.
5. No signing, auto-update/rollback, clean install or full parity claim.

## Technical Context

**Language/Version:** Electron (workspace dependency), TypeScript/JavaScript, React/Vite renderer.  
**Primary Dependencies:** Electron, electron-builder/NSIS packaging, Playwright Electron E2E.  
**Storage:** Local client profile; credential storage path as implemented (not a signed secret vault claim).  
**Testing:** `tests/e2e/electron.spec.ts` source shell; packaged `win-unpacked` smoke.  
**Target Platform:** Windows 10/11 x64 (current artifacts); cross-platform claimed by Electron but not accepted.  
**Project Type:** Desktop shell wrapping the web portal.  
**Performance Goals:** Shell startup/portal load; no native media performance claim.  
**Constraints:** Browser portal remains core; client is optional; no signing certificate/update server.  
**Scale/Scope:** Single server profile; full admin/native parity out of scope.

## Constitution Check

- **Security-first:** sandbox/contextIsolation/no Node renderer; navigation restrictions.
- **Browser-first:** the Electron client must not block the browser core.
- **Evidence-based parity:** unsigned artifacts are labelled; no signed-release claim.
- **No fake production functionality:** no pretend auto-update or native parity.
- **Documentation completeness:** installer README/manifest and this spec record the gaps.

**Result:** PASS for the partial shell; B-07 remains open for signing/clean install.

## Project Structure

### Documentation (this feature)

```text
specs/011-electron-client/
├── spec.md
├── plan.md
└── tasks.md
```

### Source Code (repository root)

```text
apps/electron-client/
├── src/main.mjs
├── src/preload.cjs
├── src/setup.js
├── package.json
└── release/ (unsigned artifacts, gitignored/workspace content)

tests/e2e/electron.spec.ts
installer/windows/README.md
installer/windows/installer-manifest.json
```

**Structure Decision:** Keep the Electron shell as an optional app under `apps/electron-client`; the browser app remains the primary UI.

## Approach

1. **Harden the shell:** contextIsolation, sandbox, no nodeIntegration, minimal preload, restricted navigation/window creation, CSP.
2. **Verify the source shell:** E2E asserts no `require`/`process` and portal/profile behavior.
3. **Package:** NSIS/portable EXEs; record hashes and `NotSigned` status.
4. **Smoke the package:** `win-unpacked` launches to the server-setup window.
5. **Stop:** no signing/auto-update/clean-install/parity claim until evidence exists.

## Verification

```powershell
$env:E2E_ELECTRON="1"; pnpm exec playwright test tests/e2e/electron.spec.ts
node --check apps/electron-client/src/main.mjs
node --check apps/electron-client/src/preload.cjs
node --check apps/electron-client/src/setup.js
```

Artifact hashes/signature status: `installer/windows/README.md` and `installer/windows/installer-manifest.json`.

## Complexity Tracking

No constitution violation. The shell reuses the web portal; a native rewrite would be a larger scope and is not justified for this phase.

## Post-Phase 4 gaps (B-07)

- Code signing/timestamping and SmartScreen reputation.
- Auto-update with signed manifest verification and rollback.
- Clean install/uninstall/upgrade acceptance.
- Full admin/native multi-window, tray, shortcuts, deep links, printing and file-dialog parity.
- Dedicated least-privilege/credential-storage review.
