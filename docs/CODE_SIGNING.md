# Code signing (Authenticode) — status, lab test and production runbook

**Status: PIPELINE IMPLEMENTED AND LAB-TESTED, INCLUDING THE OPTIONAL `-Sign` BUILD PATH ON AN ISOLATED DUMMY; DELIVERY ARTIFACTS REMAIN UNSIGNED.**
**Date:** 2026-12-05
**Scope:** Windows EXE/MSI Authenticode signing and verification for NetPlus.
This document does not claim a trusted, signed or stable release. No delivery
installer was signed for this work.

## 1. What exists

| File | Purpose |
|---|---|
| `installer/windows/scripts/sign-windows-artifacts.ps1` | Locates `signtool.exe`, signs EXE/MSI with SHA-256 + RFC3161 timestamp, runs `Get-AuthenticodeSignature` and `signtool verify /pa /all /v`, and fails if the chain is untrusted unless `-AllowUntrustedLab` is explicitly passed. Also supports `-VerifyOnly`. |
| `installer/windows/scripts/new-lab-code-signing-cert.ps1` | Creates a throwaway self-signed code-signing certificate (`New-SelfSignedCertificate -Type CodeSigningCert`, EKU `1.3.6.1.5.5.7.3.3`), exports PFX/PEM, writes a generated password file under the git-ignored `.data/code-signing` directory, and removes the certificate from the user store by default. |
| `installer/windows/build-installers.ps1` `-Sign` | Optional integration. The default (no `-Sign`) remains the existing unsigned build. Signing happens only after a successful compile and before hashes/manifest are written. |
| `docs/CODE_SIGNING.md` | This document. |

No application source, database migration, feature-matrix file or delivery
installer was modified or signed.

## 2. Current machine status (verified 2026-12-05)

The host does **not** have a Windows SDK signing-tools installation:

- `where.exe signtool.exe` → not found.
- `C:\Program Files (x86)\Windows Kits\10\bin` → does not exist. The only
  content under `C:\Program Files (x86)\Windows Kits\10` is `UnionMetadata`.
- `HKLM\SOFTWARE\Microsoft\Windows Kits\Installed Roots` contains leftover
  keys for `10.0.22621.0` and `10.0.26100.0`, but there is no `bin` tree or
  `signtool.exe` beneath them.
- `C:\Program Files\Microsoft Visual Studio\2022` and
  `C:\Program Files (x86)\Microsoft Visual Studio\Shared` do not contain a
  usable SDK signing-tools path.
- No `signtool.exe` exists under the repository `.data` tree or the NuGet
  package cache before the lab bootstrap described below.

For the lab test only, the official Microsoft
`Microsoft.Windows.SDK.BuildTools` NuGet package was downloaded from
`https://api.nuget.org` (version `10.0.26100.9457`, package size 22,749,607
bytes, SHA-256 `4c2e0d85f3490e7f7c065c35b4c47fe913b1bc9627e9711ae349b2cdc7edc791`).
The NuGet catalog SHA-512 matched the downloaded package. It was extracted
under the git-ignored `.data/code-signing/tools` path; no Windows SDK was
installed system-wide. The signing script searches, in order:

1. `-SignToolPath`;
2. `signtool.exe` on `PATH`;
3. `%ProgramFiles%\Windows Kits\10\bin\<version>\x64\signtool.exe`;
4. `%ProgramFiles(x86)%\Windows Kits\10\bin\<version>\x64\signtool.exe`;
5. `WindowsSdkVerBinPath` / `WindowsSdkDir` from a developer prompt;
6. `.data\code-signing\tools\**\x64\signtool.exe`.

When all of these are absent the script fails closed with the full checked
list. It never creates a placeholder signature.

The `signtool.exe` used for the lab test was:

```
D:\Desktop\Codes\Projects\netplus\.data\code-signing\tools\microsoft.windows.sdk.buildtools\10.0.26100.9457\bin\10.0.26100.0\x64\signtool.exe
signtool version: 10.0.26100.9457
```

A release/CI machine must either install the Windows SDK component **Windows
SDK Signing Tools for Desktop Apps**, or provision this verified BuildTools
package under `.data/code-signing/tools` (or set `-SignToolPath`). The script
trusts the located `signtool.exe`; it does not hash-verify the tool at runtime.
Provision it from a verified source, prefer an explicit `-SignToolPath`, and
control `PATH` on signing hosts.

## 2a. Revalidation 2026-12-07 (untrusted lab)

The existing lab PFX and BuildTools `signtool` were used on an **unsigned**
copy of the portable Node executable (not a catalog-signed Windows binary):

- `-AllowUntrustedLab -SkipTimestamp`: `SIGNED_UNTRUSTED_LAB`, untrusted, not
  timestamped; `Get-AuthenticodeSignature = UnknownError`.
- `-AllowUntrustedLab -TimestampUrl http://timestamp.digicert.com`:
  `SIGNED_UNTRUSTED_LAB`, untrusted, **timestamped=True** with
  `CN=DigiCert SHA256 RSA4096 Timestamp Responder 2026 1`; status remains
  `UnknownError` because the self-signed root is not trusted.

`build-installers.ps1 -Sign -AllowUntrustedLab -SkipTimestamp` now passes the
offline timestamp skip through to the signing script; it still refuses an
untrusted chain without the explicit lab switch.

The certificate is absent from CurrentUser/LocalMachine Root and
TrustedPublisher stores. A catalog-signed Windows binary can show
`Get-AuthenticodeSignature = Valid` because the catalog signature wins even
after an embedded lab signature; do not use such a binary as lab evidence.
Trusted production signing, a public CA chain and release acceptance remain
**BLOCKED** until a CA-issued certificate exists.

## 3. Lab certificate (throwaway, NOT trusted)

Generated with:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File installer/windows/scripts/new-lab-code-signing-cert.ps1
```

Verified properties:

| Property | Value |
|---|---|
| Subject / issuer | `CN=NetPlus Lab Code Signing (UNTRUSTED)` (self-signed) |
| Thumbprint | `2BD5C3521A77D94F854249C3638EBD0B9215075D` |
| EKU | `1.3.6.1.5.5.7.3.3` (Code Signing) |
| Key | RSA 3072, SHA-256 |
| NotAfter (UTC) | `2026-12-12T04:36:16Z` (7-day lab lifetime) |
| PFX | `.data/code-signing/netplus-lab-codesign.pfx` (SHA-256 `854feda5beff54cd926127c1c2cf03db239ab6604080490a60a88e8732ae9040`) |
| Public PEM | `.data/code-signing/netplus-lab-codesign.pem` |
| Password | `.data/code-signing/netplus-lab-codesign.password.txt` (random 32 bytes, Base64; contents were never printed) |
| Metadata | `.data/code-signing/cert-info.json` |
| Store after export | removed from `Cert:\CurrentUser\My`; **not** added to Trusted Root |
| Trust status | untrusted self-signed root |

`.data/` is git-ignored. The PFX, password file and private key must not be
committed, pasted into tickets, or copied to a release share. The lab
certificate is suitable only for exercising the pipeline with
`-AllowUntrustedLab`.

The lab generator restricts the directory and PFX/password files with
`icacls` to the current user, `SYSTEM` (`S-1-5-18`) and `Administrators`
(`S-1-5-32-544`). It does not install a trusted root and does not change
machine-wide trust. Removing the certificate from the user store does not
necessarily delete the underlying CNG private-key container in the user
profile; treat that profile as sensitive and remove the PFX/key material when
the lab work is finished.

## 4. Lab signing and verification result

The delivery installers were **not** touched. The pipeline was exercised on a
copy of the unsigned Windows Graphics Capture helper:

```powershell
Copy-Item apps\host-agent\native\bin\NetPlusWgcCapture.exe `
  .data\code-signing\test-artifacts\netplus-sign-test.exe

powershell -NoProfile -ExecutionPolicy Bypass -File `
  installer\windows\scripts\sign-windows-artifacts.ps1 `
  -Files .data\code-signing\test-artifacts\netplus-sign-test.exe `
  -PfxPath .data\code-signing\netplus-lab-codesign.pfx `
  -PfxPasswordFile .data\code-signing\netplus-lab-codesign.password.txt `
  -AllowUntrustedLab `
  -OutputJsonPath .data\code-signing\test-artifacts\sign-report.json
```

Observed result (exit 0):

- `signtool sign /fd sha256 /f ... /p *** /tr "http://timestamp.digicert.com" /td sha256 /v ...`
- `Successfully signed`; no warnings/errors from `signtool sign`.
- Pre-sign size: 23,040 bytes; post-sign size: 30,904 bytes; SHA-256
  `2c820a24b03172c9e5eadf673aa3a29fdaf1d48b1f215995a134f78758518966`.
- Report status: `SIGNED_UNTRUSTED_LAB`; `trusted=False`;
  `timestamped=True`; signer thumbprint
  `2BD5C3521A77D94F854249C3638EBD0B9215075D`.

`Get-AuthenticodeSignature` on the lab-signed copy:

```
Status:         UnknownError
StatusMessage:  A certificate chain processed, but terminated in a root
                certificate which is not trusted by the trust provider
SignerSubject:  CN=NetPlus Lab Code Signing (UNTRUSTED)
TimeStamper:    CN=DigiCert SHA256 RSA4096 Timestamp Responder 2026 1,
                O="DigiCert, Inc.", C=US
```

`signtool verify /pa /all /v` exited `1` with the expected untrusted-root
result, while showing `The signature is timestamped` and a DigiCert RFC3161
timestamp chain. This is a real signature with a real RFC3161 timestamp, but
the self-signed root is not trusted, so it is **not** a release signature.

MSI support was exercised on a copy of the delivery host-agent MSI
(`.data/code-signing/test-artifacts/netplus-sign-test.msi`):

- pre-sign size 53,249,806 bytes; post-sign size 53,260,288 bytes; SHA-256
  `5153ff5075be1743d4a4877dc3014d7bb694ce7ccd561f50051978134c8f0fcf`.
- `status=SIGNED_UNTRUSTED_LAB`, `trusted=False`, `timestamped=True`,
  signer thumbprint `2BD5C3521A77D94F854249C3638EBD0B9215075D`.
- `Get-AuthenticodeSignature` reported `UnknownError`; `signtool verify /pa`
  failed on the untrusted self-signed root.

The delivery MSI was not modified and remains `NotSigned` in section 5.

The trust gate was verified separately:

| Command | Exit | Result |
|---|---:|---|
| `sign-windows-artifacts.ps1 -VerifyOnly` (no lab switch) | 1 | `Authenticode verification failed ... Status: UnknownError ... signtool verify exit: 1` |
| same with `-AllowUntrustedLab` | 0 | `status=SIGNED_UNTRUSTED_LAB trusted=False timestamped=True`, explicit warning to keep the artifact out of releases |

Verification with a pinned thumbprint (`-VerifyOnly -AllowUntrustedLab
-ExpectedThumbprint 2BD5C3521A77D94F854249C3638EBD0B9215075D`) exited 0; a
deliberately wrong thumbprint exited 1. As a control for the trusted branch,
`-VerifyOnly` was run against a genuinely trusted, timestamped third-party
binary, `.data/installer-tools/inno/ISCC.exe` (signer `CN=Pyrsys B.V.`).
Without `-AllowUntrustedLab`, it exited 0 with
`status=VALID_TRUSTED trusted=True timestamped=True`. This is a control, not a
NetPlus artifact.

A tamper check was also run: one byte of a copy of the signed EXE was flipped,
`Get-AuthenticodeSignature` reported `HashMismatch`, and
`-VerifyOnly -AllowUntrustedLab` still exited 1 with
`Authenticode status 'HashMismatch' is not an untrusted-chain result;
-AllowUntrustedLab is refused`. The lab switch therefore accepts an untrusted
chain, not a broken signature.

The script's missing-`signtool` path was also exercised by hiding the local
tool cache: it exited `1` with `signtool.exe was not found. The script fails
closed and will not create a fake signature.` and listed every searched path.
No file was modified by that failure.

## 5. Delivery artifacts remain unsigned

Rechecked on 2026-12-05 with `Get-AuthenticodeSignature`:

| Artifact | Bytes | SHA-256 | Authenticode |
|---|---:|---|---|
| `installer/windows/NetPlus-Server-Setup-x64.exe` | 65,555,862 | `2d1a279b75553de9d1de00e93cda4538f23c4e911e19f06f4b6960b59f496ea0` | `NotSigned` |
| `installer/windows/NetPlus-Host-Agent-x64.msi` | 53,249,806 | `379d00961559394ff50bf8a5eb55f372a56180f9f22f571e71de312a8dba23db` | `NotSigned` |
| `installer/windows/NetPlus-Beta-Setup-x64.exe` | 137,661,420 | `75bf7e5006eac4eaa7cf6e977181799789e8cdf57d190a8bd39d2d4374d42511` | `NotSigned` |

These hashes are the current workspace values; they are not a new release
manifest. No signature, timestamp, SmartScreen bypass or download URL is
claimed for them.

The Beta row was corrected on 2026-12-07: the workspace artifact is
`75bf7e50…` (137,661,420 B), which matches `NEXT_ACTION.md`. The earlier
`faba7c00…` and `4eb86ff7…` values are older builds that are no longer on
disk (this resolves truth-pass item W0-07 for the Beta artifact).

## 5.1 Build `-Sign` integration test (isolated dummy, not a delivery artifact)

The optional `-Sign` integration was exercised end-to-end with a small unsigned
dummy placed in a separate output directory. No delivery installer was used:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File `
  installer/windows/build-installers.ps1 `
  -SkipCompile -ReuseDeps -Sign -AllowUntrustedLab `
  -WorkDir .data/installer-build `
  -OutputDir .data/code-signing/build-sign-integration2 `
  -SignPfxPath .data/code-signing/netplus-lab-codesign.pfx `
  -SignPfxPasswordFile .data/code-signing/netplus-lab-codesign.password.txt `
  -TimestampUrl http://timestamp.digicert.com
```

Observed:

- Build log ended with `EXIT=0`.
- The dummy `NetPlus-Server-Setup-x64.exe` was a 23,040-byte copy of
  `NetPlusWgcCapture.exe`; after signing it was 30,904 bytes with SHA-256
  `c339f3d20a87ca14df64c0ce0ef3d8e043d2891bb2c3ace8d3345fe6368d2091`.
- `SHA256SUMS` contained that hash and `sha256sum -c SHA256SUMS` returned
  `NetPlus-Server-Setup-x64.exe: OK`.
- The temporary `installer-manifest.json` recorded `signed: true`,
  `signatureTrusted: false`, the dummy artifact as
  `status: SIGNED/UNTRUSTED_LAB`, `timestamped: true`, signer thumbprint
  `2BD5C3521A77D94F854249C3638EBD0B9215075D`, and `signatureNote` saying the
  lab certificate is not release-ready. The existing Electron artifacts in
  the same run remained `signed: false` / `UNSIGNED/BUILD_ONLY`.
- `Get-AuthenticodeSignature` on the dummy reported `UnknownError` (untrusted
  self-signed root), `Timestamped=True`, and the DigiCert timestamp responder.

Because the test used `-SkipCompile`, it exercised the real signing, hash and
manifest code path but not a fresh Inno/WiX compile. A full compile-plus-sign
run on the delivery installers was not performed; those installers remain
`NotSigned` as recorded in section 5.

## 5.2 Real-artifact signing rehearsal (2026-12-07)

The same pipeline was run against **copies** of the three current delivery
artifacts, to prove they are signable and verify as such without touching the
delivery files. The delivery files above remain `NotSigned`.

- Certificate: existing throwaway lab certificate, thumbprint
  `2BD5C3521A77D94F854249C3638EBD0B9215075D`, `CN=NetPlus Lab Code Signing (UNTRUSTED)`,
  valid 2026-12-05 → 2026-12-12.
- Tool: `signtool.exe` 10.0.26100.9457 from the extracted
  `Microsoft.Windows.SDK.BuildTools` package.
- Flags: `-AllowUntrustedLab -SkipTimestamp` (offline; no RFC3161 timestamp).
- Command wrapper: `.data/sign-real.ps1` →
  `installer/windows/scripts/sign-windows-artifacts.ps1`.
- Report: `.data/code-signing/real-artifacts/report.json` (git-ignored).

| Artifact copy | Signed bytes | Signed SHA-256 | Result |
|---|---:|---|---|
| `NetPlus-Server-Setup-x64.exe` | 65,557,712 | `e2bb6dd6d4ae26e74fbf5194d4cba6f…` | `SIGNED_UNTRUSTED_LAB` |
| `NetPlus-Host-Agent-x64.msi` | 53,256,192 | `b4207df5942031bd2f093a25d9ca538c…` | `SIGNED_UNTRUSTED_LAB` |
| `NetPlus-Beta-Setup-x64.exe` | 137,663,272 | `1f4c765cffe7a99cf1e7f2a3fc479071…` | `SIGNED_UNTRUSTED_LAB` |

All three reported `trusted=false` and `timestamped=false`; the script's own
verification refused to call them release-ready. This proves the WiX MSI SIP
path as well as the Inno EXE path, and it removes "the real artifacts might not
be signable" from the unknown list. It does **not** replace a CA certificate, a
timestamp, or a clean-VM install, so HOST-010 stays blocked.

## 6. Production signing procedure

A production signature requires a certificate issued by a trusted CA (public
CA for external distribution, or an enterprise CA whose root is deployed to
target machines). The certificate must have the Code Signing EKU
`1.3.6.1.5.5.7.3.3`, a private key protected by an HSM/token or a restricted
PFX, and a validity period covering the signing date.

```powershell
# Keep the PFX and password outside the repository; this example is illustrative.
$env:NETPLUS_SIGN_PFX = 'D:\secure\signing\netplus-codesign.pfx'
$env:NETPLUS_SIGN_PFX_PASSWORD_FILE = 'D:\secure\signing\netplus-codesign.password.txt'
$env:NETPLUS_TIMESTAMP_URL = 'http://timestamp.digicert.com'

powershell -NoProfile -ExecutionPolicy Bypass -File `
  installer\windows\scripts\sign-windows-artifacts.ps1 `
  -Files installer\windows\NetPlus-Beta-Setup-x64.exe,
         installer\windows\NetPlus-Host-Agent-x64.msi `
  -OutputJsonPath .data\code-signing\production-sign-report.json
```

For the optional build-integration path:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File `
  installer\windows\build-installers.ps1 -Beta -Sign `
  -SignPfxPath D:\secure\signing\netplus-codesign.pfx `
  -SignPfxPasswordFile D:\secure\signing\netplus-codesign.password.txt `
  -TimestampUrl http://timestamp.digicert.com
```

Without `-Sign`, `build-installers.ps1` retains the existing unsigned code
path: the `-Sign` block does not execute, and the manifest keeps
`signed: false` with the existing not-tested/blocker text.
With `-Sign`, the compiled installers are signed **before** `SHA256SUMS` and
`installer-manifest.json` are written, so the recorded hashes describe the
signed bytes. The signing script fails the build if `signtool` is missing, if
the PFX/EKU/password is invalid, if the signature is missing, or if the chain
is not trusted. `-AllowUntrustedLab` is for the lab only and is never a
release setting.

### Verification commands

```powershell
Get-AuthenticodeSignature .\NetPlus-Beta-Setup-x64.exe |
  Format-List Status, StatusMessage, @{n='Signer';e={$_.SignerCertificate.Subject}},
    @{n='Timestamped';e={$null -ne $_.TimeStamperCertificate}}

& $signtool verify /pa /all /v .\NetPlus-Beta-Setup-x64.exe

Get-FileHash -Algorithm SHA256 .\NetPlus-Beta-Setup-x64.exe
```

A production pass requires `Get-AuthenticodeSignature.Status` to be `Valid`,
`signtool verify /pa` to exit `0`, and a non-null `TimeStamperCertificate`.
Do not accept `UnknownError`, `NotTrusted`, `HashMismatch` or a missing
timestamp for a release artifact.

## 7. Lab vs production certificate

| Property | Lab certificate | Production certificate |
|---|---|---|
| Issuer | Self-signed (`CN=NetPlus Lab Code Signing (UNTRUSTED)`) | Public CA or enterprise CA |
| Trust anchor | Not installed; Windows reports `UnknownError` | Installed in target trust store; Windows reports `Valid` |
| SmartScreen | Warns/unknown; no reputation | May still warn until reputation is earned; EV/OV improves reputation |
| Timestamp | RFC3161 test timestamp is real, but the signer chain is untrusted | RFC3161 timestamp required |
| Private-key custody | Exportable PFX in `.data`, removed from user store after export | HSM/token or restricted signing service; never a repo file |
| Allowed switch | `-AllowUntrustedLab` required | Must not use `-AllowUntrustedLab` |
| Release use | Never | Only after verification and change approval |

A self-signed signature proves the bytes were signed by the lab key; it does
**not** prove publisher identity to Windows, SmartScreen, or users.

## 8. PFX and password handling

- `.data/code-signing` is git-ignored by the existing `.data/` rule; the PFX,
  password file and private key are not committed. The lab generator uses a
  32-byte random Base64 password and writes it to a file; the password is
  never printed.
- The lab generator applies an explicit DACL to the directory and files:
  current user, `SYSTEM` and `Administrators` only.
- The signing script reads the password from the file's first line (preferred)
  or a `SecureString` parameter. It prints `/p ***` in its human-readable
  command echo and never logs the value. `signtool` still receives the
  password as a process argument, so a process inspector running as the same
  user could see it during the short signing window. Prefer a dedicated
  signing host/account and, for production, an HSM-backed signing workflow.
- Do not email, commit, upload to CI logs, or store the PFX beside the
  artifacts. Rotate the password and PFX if either is exposed.
- After lab use, keep or delete the lab PFX at your discretion. The current
  workspace retains it under `.data` for reproduction; it is untrusted and
  must not be distributed.

## 9. Rotation, expiry and revocation

- **Expiry:** A timestamp proves the signature was made while the certificate
  was valid. Windows can therefore accept an already-timestamped binary after
  the signing certificate expires, provided the timestamp chain is trusted.
  `-VerifyOnly` follows this rule for a trusted signature; an untrusted/lab or
  untimestamped signature must still be inside its validity window. Signing new
  binaries after expiry is not possible; rotate before expiry.
- **Revocation:** Certificate Authorities publish CRL/OCSP information.
  Windows checks revocation during signature validation (subject to network
  and policy). A compromised key must be revoked through the CA, the affected
  artifacts must be withdrawn, and replacements must be signed with a new key.
- **Rotation:** Issue a new certificate, sign new artifacts, record the new
  thumbprint in the release manifest, and keep the old public certificate and
  verification evidence for already-published artifacts. This repository does
  not implement automatic certificate rotation, HSM integration or a
  timestamp-retry/backup service.
- **SmartScreen reputation:** Reputation is tied to the signing identity and
  is not granted by the presence of a signature. A new certificate can still
  trigger warnings. This workspace cannot verify SmartScreen reputation from
  the build host.

## 10. Honest blockers

| Blocker | Status | Detail |
|---|---|---|
| Production code-signing certificate | **BLOCKED** | No CA-issued Authenticode certificate or HSM/key-custody arrangement is available. No delivery artifact is signed. |
| Windows SDK signing tools on this host | **BLOCKED** | `signtool.exe` is absent from Windows Kits/Visual Studio. The lab test used the official BuildTools NuGet cache under `.data`; a release machine must provision the SDK signing tools or the verified package. |
| Trusted timestamp in production | **NOT PROVEN** | The lab signature obtained a real DigiCert RFC3161 timestamp, but no production certificate/chain was available to prove the full trusted path. |
| Full compile-plus-sign run on the delivery installers | **NOT RUN** | The `-Sign` path was executed successfully on an isolated dummy (section 5.1), but no fresh Inno/WiX build of the 65–137 MB delivery installers was signed in this work. |
| Signed updates / MSI service installer | **BLOCKED** | No signed update channel or MSI service installer signing was added. The host-agent MSI and Beta EXE remain unsigned. |
| SmartScreen / clean-VM acceptance | **BLOCKED** | No clean Windows VM download/install test or SmartScreen reputation check was performed. |

The production blocker is the certificate and key custody, not the script.
Do not describe the current installers as signed, trusted, or stable.

## 11. Exact reproduction (lab, on this machine)

```powershell
cd D:\Desktop\Codes\Projects\netplus

# 1. Create the untrusted lab certificate and password file.
powershell -NoProfile -ExecutionPolicy Bypass -File `
  installer\windows\scripts\new-lab-code-signing-cert.ps1 -Force

# 2. Copy an unsigned EXE; never use the delivery installer for the lab test.
New-Item -ItemType Directory -Force .data\code-signing\test-artifacts | Out-Null
Copy-Item apps\host-agent\native\bin\NetPlusWgcCapture.exe `
  .data\code-signing\test-artifacts\netplus-sign-test.exe -Force

# 3. Sign and verify with the untrusted lab flag. The local BuildTools
#    signtool is auto-discovered; otherwise pass -SignToolPath.
powershell -NoProfile -ExecutionPolicy Bypass -File `
  installer\windows\scripts\sign-windows-artifacts.ps1 `
  -Files .data\code-signing\test-artifacts\netplus-sign-test.exe `
  -PfxPath .data\code-signing\netplus-lab-codesign.pfx `
  -PfxPasswordFile .data\code-signing\netplus-lab-codesign.password.txt `
  -AllowUntrustedLab `
  -OutputJsonPath .data\code-signing\test-artifacts\sign-report.json

# 4. The same file without -AllowUntrustedLab must fail the trust gate.
powershell -NoProfile -ExecutionPolicy Bypass -File `
  installer\windows\scripts\sign-windows-artifacts.ps1 `
  -Files .data\code-signing\test-artifacts\netplus-sign-test.exe `
  -VerifyOnly
# Expected: exit 1, Status UnknownError / untrusted root.

# 5. With the lab flag it verifies but remains explicitly untrusted.
powershell -NoProfile -ExecutionPolicy Bypass -File `
  installer\windows\scripts\sign-windows-artifacts.ps1 `
  -Files .data\code-signing\test-artifacts\netplus-sign-test.exe `
  -VerifyOnly -AllowUntrustedLab
# Expected: exit 0, status=SIGNED_UNTRUSTED_LAB.

# 6. Confirm the delivery installers are still unsigned.
Get-AuthenticodeSignature installer\windows\NetPlus-Beta-Setup-x64.exe,
  installer\windows\NetPlus-Host-Agent-x64.msi |
  Format-List Path, Status
```

The thumbprint above
(`2BD5C3521A77D94F854249C3638EBD0B9215075D`) is for the 2026-12-05 run. Running
step 1 with `-Force` generates a new key and thumbprint; read
`.data/code-signing/cert-info.json` for the current value. It is a disposable
test identity, not a NetPlus publisher identity.

## 12. Files changed by this work

- `installer/windows/scripts/sign-windows-artifacts.ps1` (new)
- `installer/windows/scripts/new-lab-code-signing-cert.ps1` (new)
- `installer/windows/build-installers.ps1` (optional `-Sign` parameters and
  block; default behavior unchanged when `-Sign` is absent)
- `docs/CODE_SIGNING.md` (this document)

No delivery installer, application source, migration, feature matrix or
release hash/manifest was intentionally changed. The current installers remain
`NotSigned`.
