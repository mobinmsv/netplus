# Next executable action

Updated: 2026-12-03

## Phase 4 result

Final clean bundle: `release/netplus-0.1.0-pre-977935288be5-20261202T231602Z` (43 files, 351,027,348 B, 42/42 checksums, UNSIGNED, source commit `9779352`).  
Tests: **174 passed + 1 skipped, 29 files**; Playwright portal/accessibility/Electron/WebAuthn; Windows isolation 6/6 and file-transfer 1/1. Audit 0/211; SBOM 147. Feature matrix 128 rows, 39.1% verified/tested, not parity.

## Next executable actions

1. **Code signing** — obtain an Authenticode certificate, sign/timestamp the server EXE, host-agent MSI and Electron binaries, verify `Status=Valid`; do not bypass SmartScreen.
2. **Clean-VM installer acceptance** — elevated server install, service start/stop, HTTPS login, host-agent enrollment, upgrade/repair/uninstall, PostgreSQL prerequisite; record evidence. The existing installers are BUILD_ONLY.
3. **Isolation acceptance** — implement the AppContainer launch adapter and per-desktop session worker, then run adversarial filesystem/shell/desktop tests with restricted identities; the current token/Job/desktop/ACL primitives pass 6/6 but are not full isolation.
4. **WebRTC product integration** — add the host-agent NV12/GDI→encoder path, RTP bridge, TURN/TLS, ticket-bound media authorization and real network/latency acceptance. The POC is verified at 640×360/15 (44/79 ms p50/p95) but is not the product transport.
5. **Browser RDP** — integrate a Guacamole/FreeRDP-class gateway and test against a licensed RDS host. The FreeRDP adapter is build-only.
6. **Printing/audio/device redirection** — signed virtual printer or validated PDF pipeline, audio/mic, multi-monitor, drive/device redirection.
7. **Federation** — SAML/LDAP/AD/Entra/commercial OIDC and physical WebAuthn; generic OIDC and virtual WebAuthn are tested.
8. **Lab runtime** — start `NP-LAB-BASE` after freeing ≥2.5 GB RAM, install Windows Server 2022 Desktop Experience, snapshot `clean-os`, then run TSplus reference workflows and RDP/performance comparisons.
9. **Supply chain** — maintained CVE scanning in CI, SBOM refresh on dependency change, independent penetration test.
10. **Release** — only after gates 1–9 pass; currently ALPHA/INTERNAL, not stable.
