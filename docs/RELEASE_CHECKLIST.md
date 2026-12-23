> Current Stable 1.0 gate checklist: `docs/STABLE_RELEASE_CHECKLIST.md`.


> **Current authoritative numbers (2026-12-11):** 933 passed + 3 skipped / 115 files (before the 2026-12-23 Electron retirement removed 5 unit tests); 129 matrix rows: 20 VERIFIED / 48 TESTED / 25 IMPLEMENTED / 23 IN_PROGRESS / 10 BLOCKED / 1 DISCOVERED / 2 N/A. The body below is the 2026-12-02 Phase 4 checklist and is not a current release claim; Electron artifacts mentioned there are historical (client retired 2026-12-23).
# Release checklist — NetPlus 0.1.0-pre (Phase 4)

> **VERDICT: NOT APPROVED FOR STABLE.** A clean, checksum-verified ALPHA bundle exists. Code signing, clean-VM installer acceptance, verified OS isolation and the remaining product features are incomplete.

**Candidate:** `netplus-0.1.0-pre-977935288be5-20261202T231602Z`  
**Bundle:** `release/netplus-0.1.0-pre-977935288be5-20261202T231602Z`  
**Packaging completed (UTC):** 2026-12-02T23:16:02Z  
**Evidence:** `docs/RELEASE_ARTIFACTS.md`, bundle `manifest.json`.

## 1. Verified gates

- [x] `pnpm build` succeeds (API/web/host-agent).
- [x] API, web, host-agent and Electron artifacts packaged.
- [x] Server EXE and host-agent MSI packaged; installer manifest/SHA256SUMS included.
- [x] Docker deployment ZIP packaged (BUILD_ONLY).
- [x] Clean tree at commit `9779352`, `dirty:false`, 0 status entries.
- [x] 43 files, 351,027,348 bytes; `sha256sum -c` 42/42 OK.
- [x] CycloneDX SBOM: 147 components; lockfile hash matches; deterministic timestamp check passes.
- [x] `pnpm audit --prod`: 0 advisories / 211 production deps (point-in-time).
- [x] Unsigned status explicit for all Windows binaries; no signing performed.
- [x] `pnpm test`: 174 passed + 1 skipped, 29 files at 2026-12-03 01:42–01:51.
- [x] Playwright: portal, accessibility/axe, Electron and WebAuthn virtual authenticator passed.
- [x] Windows real: isolation 6/6, file-transfer filesystem 1/1, Mode A/B smoke passed.
- [x] Installer dry-run/bootstrap/admin/migration and MSI administrative extraction tested; BUILDONLY per-user install/uninstall tested.

## 2. Blocking gates

| Gate | Status | Evidence | Required |
|---|---|---|---|
| Code signing | **BLOCKED** | Server EXE, host MSI, Electron EXEs all `NotSigned`; no certificate. | Real Authenticode certificate + timestamp; verify `Valid`. |
| Clean-machine install | **BLOCKED** | No elevated service install, HTTPS login, clean-VM install/upgrade/rollback/uninstall. | Test on disposable Windows server/client VMs. |
| OS isolation acceptance | **BLOCKED** | 6/6 Win32 primitives pass; AppContainer launch, per-desktop worker and adversarial filesystem/shell tests missing. | Implement AppContainer/worker; test restricted identities and escapes. |
| Browser RDP / WebRTC | **BLOCKED** | FreeRDP adapter build-only; WebRTC POC verified but not integrated (no encoder/RTP bridge/TURN/auth). | Real browser RDP gateway/RDS host; media bridge, TURN/TLS, security acceptance. |
| Printing/audio/device redirection | **BLOCKED** | Not implemented. | Drivers/PDF pipeline, audio/mic, multi-monitor, drive redirection tests. |
| Federation | **BLOCKED** | Generic OIDC mock-IdP tested; SAML/LDAP/AD/Entra and commercial IdP not. | Real IdP/domain tests. |
| Stable release | **BLOCKED** | All above + no maintained CVE programme/external pentest. | Clear gates and obtain security/QA/product sign-off. |

## 3. Installer artifacts

| Artifact | Bytes | SHA-256 | Status |
|---|---:|---|---|
| `NetPlus-Server-Setup-x64.exe` | 65,555,862 | `2d1a279b75553de9d1de00e93cda4538f23c4e911e19f06f4b6960b59f496ea0` | NotSigned/BUILD_ONLY |
| `NetPlus-Host-Agent-x64.msi` | 53,249,806 | `379d00961559394ff50bf8a5eb55f372a56180f9f22f571e71de312a8dba23db` | NotSigned/BUILD_ONLY |
| Electron Setup | 115,308,037 | `d5dc3356148e2e5ac2ef949adb4309b9868330cf735fada24f37f921778b1f25` | NotSigned |
| Electron Portable | 115,094,793 | `5abdadc614f946ce3d9f32c7d730155a90dc6c6e9abb714bd962801c08094e7e` | NotSigned |

PostgreSQL 16+ is not bundled; host-agent enrollment is a post-install step; services default to LocalSystem; Docker package is BUILD_ONLY.

## 4. Reproduce

```powershell
cd D:\Desktop\Codes\Projects\netplus
pnpm install --frozen-lockfile
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release/build-release.ps1
```

```bash
cd "D:/Desktop/Codes/Projects/netplus/release/netplus-0.1.0-pre-977935288be5-20261202T231602Z"
sha256sum -c checksums.sha256
```
