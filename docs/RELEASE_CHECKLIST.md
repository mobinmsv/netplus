# Release checklist — NetPlus 0.1.0 pre-release

> **CURRENT VERDICT: NOT APPROVED FOR A STABLE RELEASE.** A verifiable pre-release bundle exists, but clean-source reproducibility, code signing, host-agent/MSI service packaging, installer testing, OS isolation, a maintained vulnerability programme and an independent penetration test are not complete.

**Candidate:** `netplus-0.1.0-pre-af5f9e30708f-20261202T171036Z`  
**Bundle:** `release/netplus-0.1.0-pre-af5f9e30708f-20261202T171036Z`  
**Packaging completed (UTC):** 2026-12-02T17:10:36Z  
**Detailed evidence:** `docs/RELEASE_ARTIFACTS.md` and the bundle's `manifest.json`.

## 1. Packaging gates verified

- [x] `pnpm build` succeeds for API, web and host-agent; outputs are non-empty.
- [x] API output packaged (`artifacts/api/dist/index.js`, 199,029 bytes, no source map).
- [x] Web output packaged (index, hashed JS/CSS, fonts, PWA manifest, service worker, offline page).
- [x] Host-agent output packaged (`artifacts/host-agent/dist/index.js`, 70,276 bytes, no source map).
- [x] Current Electron NSIS/portable artifacts packaged and newer than the Electron source.
- [x] Versioned bundle created under `release/`; stale 16:16 bundle removed.
- [x] Manifest includes git state, build times, versions, hashes, signing, SBOM, audit and blockers.
- [x] SHA-256 checksums generated and verified: 33/33 OK, `sha256sum -c` exit 0.
- [x] CycloneDX SBOM regenerated during packaging: 119 production components; embedded lockfile SHA-256 matches the packaged lockfile.
- [x] License/dependency inventory copied to `evidence/licenses/`.
- [x] `pnpm audit --prod --json`: exit 0, **0 advisories across 183 production dependencies**.
- [x] Unsigned status explicit: both EXEs `NotSigned`, `signing.status=UNSIGNED`, `UNSIGNED-NOTICE.txt`.
- [x] No signing, certificate installation, dependency auto-fix, or stable-release claim.
- [x] Release workflow trackable (`git check-ignore` no longer matches `scripts/release/`).

The bundle is not a self-contained runtime: Node dependencies are not vendored; `pnpm install --frozen-lockfile` or an equivalent deployment step is required. The host agent is a Node dist output, not a Windows installer/service.

## 2. Test checkpoint

- **69/69 Vitest tests across 14 files passed at 2026-12-02 20:28–20:33** after the dependency upgrade, scrypt/recovery hardening, TOTP-race fix and advisory-lock test-DB change.
- Playwright: portal 1 passed (19:36); accessibility/axe 5 passed + 1 skipped (19:40, 0 serious/critical); Electron source shell 1 passed (20:06).
- Real Windows Mode B smoke after DPAPI migration: PASS (474×381 frame, 43,431 B, post-input hash changed, root PID reaped).
- The packaging workflow does not re-run the suite. The bundle's `evidence/TEST_REPORT.md` snapshot must be refreshed from the current report when repackaging.
- An earlier concurrent-suite run flaked before the advisory-lock/hook-timeout changes; the current 69/69 run is green.

## 3. Blocking gates — do not ship as stable

| # | Gate | Status | Evidence | Required to clear |
|---:|---|---|---|---|
| 1 | Clean source / reproducible commit | **BLOCKED** | Dirty tree, 157 status entries, `af5f9e3-dirty`; bundle not reproducible from the commit alone. | Commit/tag exact source, rebuild from clean checkout, verify `dirty:false` and compare hashes. |
| 2 | Code signing / timestamping | **BLOCKED** | Both EXEs `NotSigned`; no certificate or `signtool.exe`. | Sign and timestamp both binaries in a controlled job; verify `Status=Valid`; record signer/time. |
| 3 | Host-agent installer / Windows service | **BLOCKED** | No host-agent MSI/EXE/service artifact; bundle has dist + package.json only. | Produce signed agent installer or service/session-worker package; test install/upgrade/uninstall, account and ACLs. |
| 4 | MSI/service installer | **BLOCKED** | No MSI/service package; WiX/.NET SDK absent. Electron NSIS is not an MSI. | Produce signed packages with service accounts, recovery, ACLs, rollback and clean-VM tests. |
| 5 | Installer test matrix | **BLOCKED** | No clean-VM install/uninstall/upgrade evidence. | Test NSIS and portable artifacts on a clean Windows 11 VM; record evidence. |
| 6 | Full-suite reproducibility | **PASS (20:28–20:33)** | 69/69 across 14 files. | Attach this output to the rebuilt bundle. |
| 7 | Stable release approval | **BLOCKED** | Pre-release, unsigned, dirty tree, missing agent/MSI service installer, installer matrix open, no OS isolation, no maintained CVE programme/pentest, no signed updates. | Clear gates 1–6 and `docs/KNOWN_LIMITATIONS.md`; obtain security/QA/product sign-off. |

### Installer-specific status

- Electron NSIS: present, unsigned, 115,308,037 bytes, SHA-256 `d5dc3356148e2e5ac2ef949adb4309b9868330cf735fada24f37f921778b1f25`.
- Electron portable: present, unsigned, 115,094,793 bytes, SHA-256 `5abdadc614f946ce3d9f32c7d730155a90dc6c6e9abb714bd962801c08094e7e`.
- Host-agent installer: absent. MSI package: absent. Windows service/session worker: absent. Update feed: absent.

## 4. Reproduction and verification

```powershell
cd D:\Desktop\Codes\Projects\netplus
pnpm install --frozen-lockfile
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release/build-release.ps1
```

```bash
cd "D:/Desktop/Codes/Projects/netplus/release/netplus-0.1.0-pre-af5f9e30708f-20261202T171036Z"
sha256sum -c checksums.sha256
```

Expected: 33 `OK` lines, exit 0.

```powershell
Get-AuthenticodeSignature `
  .\artifacts\electron\NetPlus-Client-Setup-x64.exe, `
  .\artifacts\electron\NetPlus-Client-Portable-x64.exe |
  Format-List Path, Status, StatusMessage, SignerCertificate
```

Expected: `NotSigned` for both. Never describe this as signed.

```powershell
$m = Get-Content .\manifest.json -Raw | ConvertFrom-Json
$m.releaseId; $m.build.git; $m.signing; $m.sbom; $m.audit; $m.blockers
```

```bash
pnpm test
pnpm audit --prod --json
node scripts/release/generate-sbom.mjs
pnpm --filter @netplus/electron-client dist:win
```

Current expected source checks: dirty tree; `af5f9e3-dirty`; `git check-ignore -v scripts/release/build-release.ps1` returns no match; `git ls-files scripts/release` is empty until staged.
