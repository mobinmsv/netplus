# TSplus feature inventory (research view)

The authoritative implementation matrix is `docs/FEATURE_MATRIX.md` / `.json`. This report summarizes the reference capabilities discovered from official documentation, changelog and signed installer metadata. **Runtime verification is blocked** (no isolated VM); every row here is documentation-based unless marked otherwise.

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

## Verified against our implementation
See `docs/FEATURE_MATRIX.md` for statuses. Summary at time of writing: 127 tracked features, 20 VERIFIED, 27 TESTED, 33 IMPLEMENTED, 35 BLOCKED, 7 IN_PROGRESS, 4 DISCOVERED, 1 NOT_APPLICABLE. This is not runtime parity; it is tracked implementation evidence.

## Uncertainty register
- Exact behavior of trial limits, UI defaults, lockout thresholds, print spooler flow, farm failover, SAML/AD flows and performance cannot be asserted without runtime observation.
- The 2FA installer download failed; its capabilities are based on the product page/docs only.
- Advanced Security 7.5 behavior was not executed.
