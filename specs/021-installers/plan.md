# Implementation Plan: Installers and Deployment

**Branch:** `021-installers` | **Date:** 2026-12-03 | **Spec:** `specs/021-installers/spec.md`

**Input:** Phase 4 installer work: unsigned Inno Setup server EXE and WiX host-agent MSI from the release bundle.

## Summary

Build reproducible Windows installers and prove the build/config path without claiming clean-machine acceptance:

1. Inno Setup server EXE with API, portal, optional host agent, portable Node, Caddy TLS, WinSW services and PostgreSQL bootstrap.
2. WiX per-machine host-agent MSI with demand-start WinSW service and separate configure/enroll.
3. Build-only evidence: compile, hash, manifest, administrative extraction, dry-run config and disposable-DB bootstrap.

Signing, clean-VM install, service start/stop, HTTPS login, upgrade/rollback and production readiness remain blocked.

## Technical Context

**Language/Version:** PowerShell 5.1+, TypeScript, ESBuild; Windows 10/11 x64.  
**Primary Dependencies:** Inno Setup 7.1.1, WiX Toolset 5.0.2 + UI extension, .NET SDK 8.0.428, Node 22.20.0, WinSW 2.14.2, Caddy 2.11.9, PostgreSQL 14+.  
**Storage:** Install directory, `C:\ProgramData\NetPlus`, `C:\ProgramData\NetPlusHostAgent`, PostgreSQL.  
**Testing:** Compile logs, SHA-256 check, MSI administrative extraction, packaged API `/health`, bootstrap against a disposable DB, `-DryRun`, PowerShell AST parse, build-test install/uninstall.  
**Target Platform:** Windows 10/11 x64; Windows Server untested.  
**Project Type:** Windows installers + deployment scripts.  
**Performance Goals:** Build-time only; installer size is dominated by portable Node/Caddy/hoisted dependencies.  
**Constraints:** No signing certificate, no clean-VM lab, no PostgreSQL bundling, no service install during build.  
**Scale/Scope:** Single-host install; no farm/HA installer.

## Constitution Check

- **Security-first:** config/secret handling and service accounts are explicit.
- **Deny by default:** HTTP mode is explicitly insecure; production config requires HTTPS/secure cookies.
- **Real OS enforcement not applicable:** no OS isolation claim from the installer.
- **Evidence-based parity:** `NotSigned` and clean-VM gaps are published.
- **Least privilege:** LocalSystem default is documented as a gap.
- **Reproducible installation:** build script uses a temp hoisted workspace from the lockfile.
- **No licensing bypass:** PostgreSQL prerequisite; Windows licensing unchanged.
- **Documentation completeness:** README/BUILD_EVIDENCE/manifest record tested vs not tested.

**Result:** PASS for the build-only scope; B-07 signing/clean-VM remains open.

## Project Structure

### Documentation (this feature)

```text
specs/021-installers/
├── spec.md
├── plan.md
└── tasks.md
```

Operational detail: `installer/windows/README.md`, `installer/windows/BUILD_EVIDENCE.md`, `installer/windows/SHA256SUMS`, `installer/windows/installer-manifest.json`.

### Source Code (repository root)

```text
installer/windows/
├── build-installers.ps1
├── NetPlus-Server.iss
├── NetPlus-HostAgent.wxs
├── src/bootstrap.ts
├── src/enroll-agent.ts
├── scripts/install-server.ps1
├── scripts/configure-host-agent.ps1
├── scripts/uninstall-server.ps1
├── scripts/uninstall-host-agent.ps1
├── scripts/repair-server.ps1
├── scripts/manage-server.ps1
└── assets/
```

**Structure Decision:** Keep installer sources under `installer/windows`; the release bundle remains the payload source.

## Approach

1. **Stage payload:** `git archive HEAD` into a temp workspace; `pnpm install --prod --frozen-lockfile` with `node-linker=hoisted`.
2. **Bundle helpers:** esbuild `bootstrap.ts` and `enroll-agent.ts`.
3. **Compile:** Inno Setup server EXE and WiX host-agent MSI; write `SHA256SUMS`/manifest.
4. **Prove config:** bootstrap against a disposable DB; packaged API health; `install-server.ps1 -DryRun`.
5. **Prove script shape:** PowerShell AST parse; MSI administrative extraction; service row inspection.
6. **Disclose:** Authenticode `NotSigned`; no clean-VM/service/HTTPS/upgrade acceptance.

## Verification

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File installer/windows/build-installers.ps1 -ReuseDeps
Get-FileHash -Algorithm SHA256 installer/windows/NetPlus-Server-Setup-x64.exe
Get-FileHash -Algorithm SHA256 installer/windows/NetPlus-Host-Agent-x64.msi
Get-AuthenticodeSignature installer/windows/NetPlus-Server-Setup-x64.exe
Get-AuthenticodeSignature installer/windows/NetPlus-Host-Agent-x64.msi
```

Expected: compiles succeed; hashes match `SHA256SUMS`; signatures report `NotSigned`. Do not run the production installer on the development workstation without authorization.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Bundled Caddy/WinSW/Node | offline Windows install without external package manager | requiring manual downloads breaks reproducible installation |
| Build-test installer variant | validates the Inno script without elevation/services | running the production installer would modify the host |

## Post-Phase 4 gaps (B-07)

- Authenticode signing/timestamping.
- Clean Windows VM install/uninstall and service start/stop.
- HTTPS browser login through the installed Caddy/portal.
- Upgrade/rollback and auto-update.
- Dedicated low-privilege service account.
- Bundled or prerequisite-checked PostgreSQL server.
