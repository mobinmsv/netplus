# TSplus feature inventory (research view)

The authoritative implementation matrix is `docs/FEATURE_MATRIX.md` / `.json` (127 tracked rows). This report summarizes reference capabilities discovered from official documentation, changelog, signed-installer metadata and the 2026-12-02 static artifact pass. **Runtime verification is blocked** (no isolated Windows VM/media); every row here is documentation- or static-artifact-based unless explicitly marked otherwise.

## Identity and access
- Local Windows users/groups; AD domains; web credentials; AD SSO; SAML/Entra web portal (2026 portal); 2FA product integration; web lockout; password expiration.
- Application assignment to users/groups; single app, taskbar, floating panel, application panel, full desktop.

## Access methods
- Classic RDP/mstsc; portable generated RDP client; MS RemoteApp client; web portal; HTML5 client; PWA Web App; mobile apps; phone-to-session.
- HTML5 features: clipboard, file transfer, printing, audio, mobile gestures, resolution/DPI, URL parameters, reconnect, language.
- Client generator/parameters, icon customization, RDP file signing, master/client setup.

## Web/portal
- Built-in web server (Java 17+), IIS/Apache reverse proxy, HTTPS/ciphers, custom headers, URL autologon, customization, SSO, maintenance/login pages, multiple NICs, mutual TLS.

## Applications and files
- Application publishing and synchronization across farm; AppControl.ini; Open on Client; secured folder; file transfer; webcam bridge add-on; Windows Store app publishing (2026).

## Printing
- Universal Printer (novaPDF), Virtual Printer v1/v2, RDP printer mapping, PDF/XPS conversion, print permissions/job limits, signed driver requirements.

## Farm/gateway
- Gateway/server roles, reverse proxy, load balancing, logon ticket, sticky sessions, server assignment, session monitoring, settings/app synchronization, gateway access hardening, failover.

## Security and operations
- 2FA, web lockout, HTML5 security hardening, FIPS/salted MAC options (changelog), OpenSSL updates, XSS fixes, session audit CSV, backups, product settings, logs, update release/LTS.
- Advanced Security (separate product): brute force/IP/geo/trusted devices/ransomware/firewall/security monitoring.

## Static installer findings (new, 2026-12-02)

These are **installer-level** facts from the signed bootstrappers, not runtime behavior. They are recorded in `research/reference-features.json` as a supplement so the 127-row matrix mirror in `research/feature-inventory/features.json` stays intact.

- **Elevated .NET bootstrapper:** both files are PE32 .NET/CLI executables whose manifest requests `requireAdministrator`; supportedOS GUIDs cover Vista–Windows 10.
- **Embedded 7-Zip module:** both reference `Setup._7zip.7z.exe` / `Setup._7zip.7z.dll`.
- **Localized installer files:** eight language INI files per product (names differ between Remote Access and Advanced Security).
- **Download/update workflow:** Security strings include `DownloadAndInstall`, `DownloadSetup`, `BaseSetupUrl`, `UpdateRegion`, `updateCode`, `IsUpdate`, `TryEnableTls12`, `TryEnableTls13`.
- **License and proxy controls:** Security strings include `LicenseFilePath`, `LicenseControl`, `Setup.ProxyConfigControl.resources`, `flowLayoutPanelProxySettings`.
- **Integrated Advanced Security install/update:** Remote Access strings include `AdvancedSecurityEmbeddedInstallation` and `AdvancedSecurityEmbeddedUpdate`.
- **Security installer slides:** risk/feature slides for known attackers auto-blocked, brute-force logins, one-app coverage, time-based access, trusted devices, encryption attacks and country-based login limits.
- **No runtime claim:** these strings/resource names do not prove the controls work, the defaults, or parity.

## Verified against our implementation
See `docs/FEATURE_MATRIX.md` for statuses. Summary at time of writing: 127 tracked features, 20 VERIFIED, 27 TESTED, 33 IMPLEMENTED, 35 BLOCKED, 7 IN_PROGRESS, 4 DISCOVERED, 1 NOT_APPLICABLE. This is not runtime parity; it is tracked implementation evidence.

## Uncertainty register
- Exact behavior of trial limits, UI defaults, lockout thresholds, print spooler flow, farm failover, SAML/AD flows and performance cannot be asserted without runtime observation.
- The 2FA installer URL returned a 976-byte Apache 404 HTML page; its capabilities remain product-page/docs-only and no 2FA binary was analyzed.
- Advanced Security 7.5 behavior was not executed.
- Ghidra 12.1.4 is installed and available for native PE, but rejects the managed TSplus PE with `managed_target_unsupported`; no decompiled logic or native function inventory exists.
- Both bootstrappers' managed CLI metadata was malformed (duplicate `#GUID` stream); assembly identity/references could not be recovered. The cause is not established and no protection bypass was attempted.
- Installer strings and slide resource names are not behavioral evidence. Runtime analysis remains **BLOCKED** (`.project-state/BLOCKERS.md` B-01).
