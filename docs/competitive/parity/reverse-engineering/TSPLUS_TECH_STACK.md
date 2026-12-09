# TSplus technology stack (static evidence)

## Confirmed

- Installers are .NET PE32, IL-only, x86, CLI runtime version 2.5.
- WinForms UI (`System.Windows.Forms`, Designer resources, DPI-aware manifest).
- Manifest requires administrator, long-path aware, common controls v6.
- Embedded `Setup._7zip.7z.exe/dll` extraction payload.
- Localization files: `Setup.langs.langch/languk/langfr/langgr/langes/langit/langdu/langtw.ini` (Remote Access) and EN/DE/NL/ZH-CN/FR/ES/IT/ZH-TW (Security).
- PDB names `Setup-TSplus.pdb` and `Setup-TSplus-Security.pdb` are present as strings.
- Security installer contains downloader/updater symbols: `BaseSetupUrl`, `downloadSetupUrl`, `RemoteSetupFilename`, `LocalSetupFilename`, `DownloadAndInstall`, `DownloadSetup`, `LicenseFilePath`, `getTSplusCodeFor`, `SecurityProtocolHelper`.
- Remote Access strings include `RemoteAccessInstallation`, `AdvancedSecurityEmbeddedInstallation`, `AdvancedSecurityEmbeddedUpdate`.

## Not established

Runtime framework of installed services, database, web server, RDP library, protocol stack or configuration store. Strings are not proof of runtime use.
