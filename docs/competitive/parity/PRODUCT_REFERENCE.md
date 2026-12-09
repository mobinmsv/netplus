# TSplus product reference

## Selected reference

- **Remote Access:** TSplus Remote Access **19.50.0.0** (documentation v19),
  Trial/Enterprise (documented edition).
- **Security:** TSplus Advanced Security **7.5.0.0**.
- Reference sources: official TSplus documentation/changelog and installer
  metadata recorded in `research/feature-inventory/features.json` and
  `research/evidence/reference-products.json`.
- Edition-dependent features are marked in the inventory; no claim is made for
  editions that were not documented at this version.

## Installer artifacts (static, REA)

| Artifact | SHA-256 | Authenticode | Format |
|---|---|---|---|
| `Setup-TSplus.exe` | `b731212f…47bc7` | Valid, `CN=TSplus SAS` | PE32 .NET IL-only, x86 |
| `Setup-TSplus-Security.exe` | `33e781eb…4897` | Valid | PE32 .NET IL-only, x86 |
| `Setup-TSplus-2FA.exe` | `59ef226e…bbd` | n/a | 976-byte HTML 404, not PE |

## Static installer observations (REA)

- `Setup-TSplus.exe`: CLI runtime version 2.5, IL-only; metadata parse fails with
  duplicate `#GUID` stream (obfuscation or malformed/unsupported metadata). PE
  resources: icon, group icon, version, manifest; no product code was executed.
- Manifest: `requireAdministrator`, long-path aware, DPI-aware, common controls.
- Embedded strings: `Setup._7zip.7z.exe/dll`, translation INI files (languk,
  langfr, langgr, langes, langit, langdu, langtw, langch), `Setup-TSplus.pdb`,
  `AdvancedSecurityEmbeddedInstallation`, `AdvancedSecurityEmbeddedUpdate`,
  `RemoteAccessInstallation`, `RemoteSetupFilename`, `LocalSetupFilename`,
  `BaseSetupUrl`, `downloadSetupUrl`, `LicenseFilePath`, `getTSplusCodeFor`,
  `SecurityProtocolHelper`, `System.Security.Claims`.
- `Setup-TSplus-Security.exe`: WinForms downloader/installer with embedded 7-Zip,
  `AdvancedSecurityInstallation`, `DownloadAndInstall`, `DownloadSetup`,
  `LicenseControl`, language INIs and a `SecurityProtocolType` helper.

## What is not known

- Runtime process/service architecture, protocol behavior, actual RDP stack,
  configuration model, database use, and feature behavior were **not observed**.
- The installer payload may be downloaded at install time; the static artifact is
  not proof of the installed component set.
- No TSplus binary was executed in this cycle.
