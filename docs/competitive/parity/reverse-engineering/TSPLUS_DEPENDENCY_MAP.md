# TSplus dependency map (static strings only)

| Dependency family | Evidence | Role | Confidence |
|---|---|---|---|
| .NET Framework / mscorlib | `mscorlib`, `System.*` strings | installer/runtime host | HIGH_CONFIDENCE |
| WinForms / System.Drawing | namespaces, Designer resources | installer UI | HIGH_CONFIDENCE |
| System.Security.Cryptography / Claims | `RNGCryptoServiceProvider`, `ClaimsIdentity`, `SecurityProtocolType` | licence/update/auth-related code | MEDIUM_CONFIDENCE |
| 7-Zip | `Setup._7zip.7z.exe/dll` | embedded payload extraction | CONFIRMED (string + resource context) |
| Translation INI files | `Setup.langs.*` | localization | CONFIRMED |
| Network/update | `BaseSetupUrl`, `downloadSetupUrl`, `ServicePointManager` | download/update flow | MEDIUM_CONFIDENCE |

No third-party DLL inventory of an installed TSplus directory exists yet; the installer payload is embedded/downloaded and was not extracted.
