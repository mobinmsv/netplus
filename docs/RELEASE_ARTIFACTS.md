# Release artifacts — NetPlus 0.1.0 pre-release

> **STATUS: PRE-RELEASE / UNSIGNED / NOT STABLE.** This is a real local packaging run, not a production release, security approval, or proof that the product has no vulnerabilities.

**Packaging completed (UTC):** 2026-12-02T17:21:51Z  
**Workflow:** `scripts/release/build-release.ps1` (PowerShell 5.1)  
**Repository:** `D:\Desktop\Codes\Projects\netplus`

## 1. Bundle

| Item | Value |
|---|---|
| Release ID | `netplus-0.1.0-pre-28160024899e-20261202T172151Z` |
| Path | `release/netplus-0.1.0-pre-28160024899e-20261202T172151Z` |
| Files | 34 (32 payload files + `manifest.json` + `checksums.sha256`) |
| Total bytes | 231,906,369 (221.2 MiB) |
| Product version | 0.1.0 |
| Release type | `pre-release`, `stable: false` |
| Signing state | `UNSIGNED` |
| Checksum verification | 33/33 payload entries OK, `sha256sum -c` exit 0 |

`release/` and `apps/electron-client/release/` are Git-ignored. The bundle is a local artifact, not a committed or published release. The stale 16:16 and 17:10 bundles were removed; this is the only bundle under `release/`.

## 2. Build provenance

| Field | Verified value |
|---|---|
| Git commit | `28160024899e44df996000d9ecfb237f2cd80035` |
| Branch / describe | `main` / `2816002` |
| Working tree dirty | **false** |
| Git status entries captured | **0** |
| Script ignored by Git | **false** (`scripts/release/` is now trackable) |
| Build started (UTC) | 2026-12-02T17:21:22Z |
| Build completed (UTC) | 2026-12-02T17:21:49Z |
| Packaging started (UTC) | 2026-12-02T17:21:51Z |
| Node / pnpm / PowerShell | `v22.20.0` / `8.6.11` / `5.1.22000.2538` |
| OS / architecture | Windows 11 Pro 10.0.22000 / X64 |
| Lockfile SHA-256 | `e4003cc2d220f0fc6ca7d5d50d461b6f9ce241029b2200cea5006c7184592e37` |
| `scripts/release/build-release.ps1` SHA-256 | `a6153b07ed9cb7456a90d7f658a7b290097bc14cbf59aec29e5d668dc56975af` |
| `scripts/release/generate-sbom.mjs` SHA-256 | `badb028dcea63d4a0af6a2740d92b2d54607260cf69e708ba281072be2dd2f91` |
| `manifest.json` SHA-256 | `067c93d674c081b2ac100b1f9977c22d42684a679c6f9a6df98ffed2b9c6b981` |
| `checksums.sha256` SHA-256 | `b60a58ac8d2d4d5370eff570848b2a57921a148bdf901447735a88614a99f1c2` |

**Reproducibility:** the tree was clean at packaging time (`dirty: false`, 0 status entries) at commit `2816002`. The SBOM generator is deterministic for a given lockfile, and the bundle includes the exact lockfile and manifest hashes. A clean checkout of commit `2816002` with the same Node/pnpm versions is the reproduction baseline; tag/sign the commit for a formal release.

## 3. Key artifact hashes

| Bundle-relative path | Bytes | SHA-256 |
|---|---:|---|
| `artifacts/api/dist/index.js` | 199,029 | `2ee221c835dbbfb04a45d3bf3e5181a1e8e797b200092ad6cb057a46c1d2115a` |
| `artifacts/api/migrations/001_init.sql` | 11,844 | `03904cbeec23b5e49c4db95e34f39235405b529f07094dae55a2288d8be33765` |
| `artifacts/web/dist/index.html` | 1,070 | `ffa677f91c461348c5c12d52f2b1e074668e07c62da27bb12a61df33590357ba` |
| `artifacts/web/dist/assets/index-CqP2W5MM.js` | 566,382 | `e0f5aebaf688aa60ebe41b04f489259f46e7d58cf2677d3601f32314fc74f972` |
| `artifacts/web/dist/assets/index-eSEH84eN.css` | 61,409 | `1584d2c5d5c842e33a46968e082a00153f9bba4534d7ce9c1e6e13d9c609c971` |
| `artifacts/host-agent/dist/index.js` | 70,276 | `8b702e93a1c3b8aaaa6971511f3cdb01059b9b4061422f73b8651c7a45de84cb` |
| `artifacts/electron/NetPlus-Client-Setup-x64.exe` | 115,308,037 | `d5dc3356148e2e5ac2ef949adb4309b9868330cf735fada24f37f921778b1f25` |
| `artifacts/electron/NetPlus-Client-Portable-x64.exe` | 115,094,793 | `5abdadc614f946ce3d9f32c7d730155a90dc6c6e9abb714bd962801c08094e7e` |
| `artifacts/electron/NetPlus-Client-Setup-x64.exe.blockmap` | — | `8ec47480a330da7ee1dfe7674c94d54926eb8c8fdc4e8bd027b35c52ea46ce6f` |
| `evidence/sbom/SBOM.json` | 80,598 | `578ea05bc106e16f927d3defd284aaa883a46604b57f24075b5e5951345a8c7a` |
| `evidence/audit/pnpm-audit-prod.json` | — | `5477aa77d4db98abffff882423afafd1509a85b0e40ff60ff45a902ac2b8f066` |
| `evidence/provenance/pnpm-lock.yaml` | 197,389 | `e4003cc2d220f0fc6ca7d5d50d461b6f9ce241029b2200cea5006c7184592e37` |
| `manifest.json` | 33,544 | `067c93d674c081b2ac100b1f9977c22d42684a679c6f9a6df98ffed2b9c6b981` |
| `checksums.sha256` | 3,309 | `b60a58ac8d2d4d5370eff570848b2a57921a148bdf901447735a88614a99f1c2` |

`checksums.sha256` contains 33 entries (every payload file plus `manifest.json`, not itself), uses LF line endings and forward slashes, and verifies from Git Bash/WSL. API, web and host-agent source maps are absent.

## 4. Supply chain

- **SBOM:** CycloneDX 1.5, **119 production components**, generated from `pnpm licenses list --json --prod` by `scripts/release/generate-sbom.mjs`; the embedded `netplus:pnpmLockSha256` matches the packaged lockfile.
- **Audit:** `pnpm audit --prod --json` exit 0, **0 advisories across 183 production dependencies** (0 critical/high/moderate/low). Raw output is in `evidence/audit/`.
- This is a point-in-time result, not a maintained CVE programme, triage decision, or independent penetration test. Dev-only advisories are outside the production gate.

## 5. Test checkpoint

- `pnpm test`: **69/69 passed across 14 files** at 2026-12-02 20:28–20:33 (40 unit, 29 integration), including RBAC escalation, application PATCH, schedule enforcement, WS validation, instance-limit concurrency, MFA lockout/TOTP race, host binding and agent key-at-rest/JTI tests.
- Playwright: portal **1 passed** (19:36); accessibility/axe **5 passed + 1 skipped** (19:40, 0 serious/critical); Electron source shell **1 passed** (20:06).
- Real Windows Mode B smoke after DPAPI migration: **PASS** (474×381 frame, 43,431 B, post-input hash changed, root PID reaped). Mode A against a disposable real API/Postgres also passed; see `docs/WINDOWS_REAL_AGENT_TEST.md`.
- The release script does not re-run the full suite; the 69/69 checkpoint is from the source tree at packaging time. An earlier concurrent-suite run flaked before the advisory-lock/hook-timeout changes; the current suite is green.

## 6. Signing

| Binary | Authenticode |
|---|---|
| `NetPlus-Client-Setup-x64.exe` | `NotSigned` |
| `NetPlus-Client-Portable-x64.exe` | `NotSigned` |

No certificate, timestamp, or signature was created or installed. `UNSIGNED-NOTICE.txt` is included in the bundle.

## 7. Remaining blockers

| ID | Status | Detail |
|---|---|---|
| `code-signing` | **BLOCKED** | No Authenticode certificate, no signing. |
| `host-agent-installer` | **BLOCKED** | No host-agent MSI/EXE installer or Windows service/session-worker package. |
| `msi-service-installer` | **BLOCKED** | No MSI/service package for the API/control plane or agent; WiX/.NET SDK absent. |
| `installer-test-matrix` | **BLOCKED** | No clean-VM install/uninstall/upgrade evidence. |
| `stable-release` | **BLOCKED** | Pre-release/unsigned; code signing, host-agent/MSI service packaging, installer testing, OS isolation, maintained vulnerability programme, signed updates and independent pentest incomplete. |

No signing, certificate installation, dependency auto-fix, or stable-release claim was made by this workflow.

## 8. Verify

```bash
cd "D:/Desktop/Codes/Projects/netplus/release/netplus-0.1.0-pre-28160024899e-20261202T172151Z"
sha256sum -c checksums.sha256
```

Reproduce the packaging workflow (it rebuilds and regenerates the SBOM first):

```powershell
cd D:\Desktop\Codes\Projects\netplus
pnpm install --frozen-lockfile
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release/build-release.ps1
```
