# Release artifacts — NetPlus

## Current: Phase 7 unsigned release candidate (2026-12-09)

> **STATUS: UNSIGNED RELEASE CANDIDATE / INTERNAL EVALUATION / NOT STABLE / NO GA.** This is a real local packaging run, not a production release, security approval, or proof of absence of vulnerabilities.
>
> **Historical note (2026-12-23):** The Electron desktop client was retired; Electron binaries listed in this dated snapshot are no longer built or packaged. The browser portal/PWA is the sole client path.

| Item | Value |
|---|---|
| Release ID | `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09` |
| Path | `release/netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09` |
| Source commit | `243f54e73d5425453ba6027f277f8a5c2b057897` (`243f54e`, clean tree) |
| Files | 66 files (64 payload + `manifest.json` + `checksums.sha256`) |
| Total bytes | 353,156,484 on disk (353,149,557 excluding `checksums.sha256`) |
| Product version | 0.1.0 |
| Release type | pre-release, `stable: false` |
| Signing | **UNSIGNED**; all four Windows binaries report `NotSigned` |
| Checksums | 65/65 entries OK, `sha256sum -c` exit 0 |
| `manifest.json` SHA-256 | `9f74c4b2d8e751bced93e8c4700fc5b55823ddbc077c961ebc327f9eaf229484` |
| `checksums.sha256` SHA-256 | `f79614f81b58d802824ebb3cd68986704bb83c187cf16a91d265d287212917ca` |
| Build | `pnpm build` exit 0; Node v22.20.0, pnpm 8.6.11, PowerShell 5.1.22000.2538 |
| Lockfile / SBOM | lock `6a9c88fa6830bd11c3b0b41b4db97302229efdb5c1f45157c3c790c4119d78f0`; SBOM 192 components |
| Dependency audit | 260 production entries: **0 advisories** (`NO_KNOWN_VULNERABILITIES`); i18next 26.3.4 override included |
| Bundle blockers | `code-signing`, `electron-artifacts-stale`, `installer-test-matrix`, `stable-release` |

Windows binaries in this bundle (all `Authenticode=NotSigned`):

| File | Bytes | SHA-256 |
|---|---:|---|
| `artifacts/electron/NetPlus-Client-Setup-x64.exe` | 115,308,037 | `d5dc3356148e2e5ac2ef949adb4309b9868330cf735fada24f37f921778b1f25` |
| `artifacts/electron/NetPlus-Client-Portable-x64.exe` | 115,094,793 | `5abdadc614f946ce3d9f32c7d730155a90dc6c6e9abb714bd962801c08094e7e` |
| `artifacts/installers/NetPlus-Server-Setup-x64.exe` | 65,555,862 | `2d1a279b75553de9d1de00e93cda4538f23c4e911e19f06f4b6960b59f496ea0` |
| `artifacts/installers/NetPlus-Host-Agent-x64.msi` | 53,249,806 | `379d00961559394ff50bf8a5eb55f372a56180f9f22f571e71de312a8dba23db` |

The previous `e359fd5` RC (65 files, 1 moderate advisory) is superseded by this bundle and is historical.

No signature, timestamp or download URL is fabricated. This bundle is a local
artifact; it is not published and must not be called Stable/GA. The Electron
artifacts are older than the current Electron source, and the delivery MSI keeps
its known 32-bit-payload/service-lifecycle limits (`docs/KNOWN_LIMITATIONS.md`).

---

## Historical: Phase 4 alpha bundle (2026-12-02)

> **STATUS: ALPHA / INTERNAL EVALUATION / UNSIGNED / NOT STABLE.** This is a real local packaging run, not a production release, security approval, or proof of absence of vulnerabilities.

**Packaging completed (UTC):** 2026-12-02T23:16:02Z  
**Workflow:** `scripts/release/build-release.ps1` (PowerShell 5.1)  
**Repository:** `D:\Desktop\Codes\Projects\netplus`

## 1. Bundle

| Item | Value |
|---|---|
| Release ID | `netplus-0.1.0-pre-977935288be5-20261202T231602Z` |
| Path | `release/netplus-0.1.0-pre-977935288be5-20261202T231602Z` |
| Files | 43 (41 payload files + `manifest.json` + `checksums.sha256`) |
| Total bytes | 351,027,348 (334.8 MiB) |
| Product version | 0.1.0 |
| Release type | ALPHA, `stable: false` |
| Signing | **UNSIGNED** |
| Checksums | 42/42 entries OK, `sha256sum -c` exit 0 |

**The `release/` directory contains multiple historical bundles, not only this Phase 4 bundle.** The 2026-12-09 candidate above is the current one; older bundles are historical. `release/` is Git-ignored. `installer/windows/SHA256SUMS` and `installer-manifest.json` were regenerated on 2026-12-08 and match the current installer bytes; they are not a clean-VM or signing acceptance, and this bundle remains a local artifact, not a published release.

## 2. Provenance

| Field | Value |
|---|---|
| Git commit | `977935288be5` (final installer-manifest commit; source tree includes Phase 4 code at `8753b6a` and follow-ups) |
| Branch / describe | `main` / `9779352` |
| Working tree dirty | **false** |
| Git status entries | **0** |
| Build started (UTC) | 2026-12-02T23:15:41Z |
| Build completed (UTC) | 2026-12-02T23:16:00Z |
| Packaging started (UTC) | 2026-12-02T23:16:02Z |
| Node / pnpm / PowerShell | v22.20.0 / 8.6.11 / 5.1.22000.2538 |
| Lockfile SHA-256 | `555efe24fbf16dbfd959a352cedd0a84b7e40a72593a55a6ef777fd9287b088f` |
| `manifest.json` SHA-256 | `dad3f3fac9cf496d1a10fe316e7ddc327005bd28c5fedcb909fd995bac1a9826` |
| `checksums.sha256` SHA-256 | `e31e1d678f4abf264991e37cefa5e32d93c5f7c0a4944de4e2769fef80ef5802` |

The bundle was built from a clean tree at commit `9779352`; the SBOM generator is deterministic for this lockfile.

## 3. Key artifacts

| Path | Bytes | SHA-256 |
|---|---:|---|
| `artifacts/api/dist/index.js` | 330,499 | `14a9d5e868a2534881a16f48dd22c013c879d6286e7004fa6bdc01f8686fe294` |
| `artifacts/web/dist/index.html` | 1,070 | `fc6197fd3feb4fe12fdff3ddf3314a3d7784cc37188075349231a0f347eaca54` |
| `artifacts/web/dist/assets/index--Cg6BH3X.js` | 618,566 | `00a1086a93fdf37e9e9f4f70d4de70b5ee531957c3bce6c1554210abc89fe488` |
| `artifacts/host-agent/dist/index.js` | 143,032 | `d9c2139fa873294a9efa3fd547fccf191251729d8ea1c3ea3b41de75dce562d6` |
| `artifacts/installers/NetPlus-Server-Setup-x64.exe` | 65,555,862 | `2d1a279b75553de9d1de00e93cda4538f23c4e911e19f06f4b6960b59f496ea0` |
| `artifacts/installers/NetPlus-Host-Agent-x64.msi` | 53,249,806 | `379d00961559394ff50bf8a5eb55f372a56180f9f22f571e71de312a8dba23db` |
| `artifacts/electron/NetPlus-Client-Setup-x64.exe` | 115,308,037 | `d5dc3356148e2e5ac2ef949adb4309b9868330cf735fada24f37f921778b1f25` |
| `artifacts/electron/NetPlus-Client-Portable-x64.exe` | 115,094,793 | `5abdadc614f946ce3d9f32c7d730155a90dc6c6e9abb714bd962801c08094e7e` |
| `artifacts/docker/NetPlus-Docker-Deployment.zip` | 3,751 | `a92255e3a195ca939a3228ee693ff237ae4978fdd011542c10ca503385b3b9f0` |
| `evidence/sbom/SBOM.json` | 101,289 | `7bfabfe8cc136a6b6dc6f0edcde31291233d4e48fe3d942f771640b719448a95` |
| `evidence/provenance/pnpm-lock.yaml` | 205,891 | `555efe24fbf16dbfd959a352cedd0a84b7e40a72593a55a6ef777fd9287b088f` |

`checksums.sha256` contains 42 entries (every payload file plus `manifest.json`, not itself) and uses LF/forward slashes.

## 4. Supply chain

- **SBOM:** CycloneDX 1.5, **147 production components**, generated from the installed tree; embedded lockfile hash matches.
- **Audit:** `pnpm audit --prod --json` exit 0, **0 advisories across 211 production dependencies**.
- Point-in-time only; no maintained CVE programme or independent penetration test.

## 5. Tests at packaging time

- **174 passed + 1 skipped, 29 files** at 2026-12-03 01:42–01:51.
- Playwright: portal 1, accessibility 5+1 skipped (supplemental 14-route sweep passed separately), Electron 1, WebAuthn virtual authenticator 1.
- Real Windows: isolation 6/6, file-transfer filesystem 1/1, Mode A/B host smoke passed.
- Installers: build, MSI administrative extraction (8,273 files), dry-run migration/config, BUILDONLY per-user install/uninstall. No clean-VM/elevated service test.

## 6. Signing

All four Windows binaries (`Server EXE`, `Host-Agent MSI`, Electron Setup/Portable) are **NotSigned**. No certificate, timestamp, signature, or SmartScreen bypass was created.

## 7. Remaining blockers

| ID | Status | Detail |
|---|---|---|
| `code-signing` | **BLOCKED** | No Authenticode certificate; all Windows artifacts unsigned. |
| `installer-test-matrix` | **BLOCKED** | No clean-VM elevated install/service/upgrade/uninstall acceptance. |
| `stable-release` | **BLOCKED** | Unsigned; AppContainer/session-worker isolation, browser RDP/WebRTC integration, printing/audio, SAML/LDAP, maintained CVE programme and external pentest incomplete. |

Installer-specific limits: PostgreSQL 16+ is a prerequisite and is not bundled; services default to LocalSystem; enrollment is post-install; Docker package is BUILD_ONLY.

## 8. Verify

```bash
cd "D:/Desktop/Codes/Projects/netplus/release/netplus-0.1.0-pre-977935288be5-20261202T231602Z"
sha256sum -c checksums.sha256
```

```powershell
Get-AuthenticodeSignature .\artifacts\installers\NetPlus-Server-Setup-x64.exe, `
  .\artifacts\installers\NetPlus-Host-Agent-x64.msi |
  Format-List Path, Status
```

## Superseded Phase 3 candidate (2026-12-09) — historical

- Release ID: `netplus-0.1.0-pre-219ce38cb72a-20261208T210919Z-phase3-2026-12-09`
- 63 files, 353,124,729 bytes; `sha256sum -c checksums.sha256` exit 0, 62 OK.
- SBOM 193 components; audit 1 moderate, 0 high/critical; **unsigned**.
- Blockers: no Authenticode, stale Electron artifacts, clean-VM installer/upgrade matrix, real MSI apply/rollback.
- This is an unsigned pre-release candidate, not Stable/Gate B. It is superseded by the `243f54e` Phase 7 RC at the top of this file.
