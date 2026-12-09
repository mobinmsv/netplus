# TSplus architecture model (hypotheses)

| Layer | Hypothesis | Evidence | Confidence |
|---|---|---|---|
| Installer | .NET WinForms setup with embedded 7-Zip and download/update flow | IL-only PE, strings, resources | HIGH_CONFIDENCE |
| Installed products | Remote Access and Advanced Security components | `RemoteAccessInstallation`, `AdvancedSecurityEmbeddedInstallation` strings | MEDIUM_CONFIDENCE |
| Windows integration | Services/session components | not observed | HYPOTHESIS |
| Data plane | RDP-based remote access | product documentation only | HYPOTHESIS |
| Management | vendor console/web UI | documentation only | HYPOTHESIS |
| Update | downloaded setup + licence/update codes | downloader strings | MEDIUM_CONFIDENCE |

This is not a verified architecture. The next evidence must come from an authorized installed VM, process/service inventory and network capture.
