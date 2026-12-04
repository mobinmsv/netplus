# Next executable action

Updated: 2026-12-04 (evening)

## Phase 6 release finish (next executable work)

Native WGC and the RemoteApp desktop shell are merged and real-host verified; the installed beta was hotpatched during acceptance, but the shipped installer is still the pre-fix build.

1. Run `scripts/release/build-release.ps1` from clean HEAD and confirm the new release bundle contains `artifacts/host-agent/dist/native/NetPlusWgcCapture.exe` and the latest web/API bundles.
2. Build `NetPlus-Beta-Setup-x64.exe` with `installer/windows/build-installers.ps1 -Beta -ReuseDeps -SkipCompile`, then compile the Inno Setup payload (the previous full build took ~8 minutes).
3. Upgrade-install the new setup on this host (or a disposable VM when available), verify health, HOST-01 agent online, WGC helper present and one real Firefox/Chrome session with resize + close.
4. Record the final SHA-256, file size, manifest and installer evidence in `docs/INSTALLATION_TEST_REPORT.md` and the release notes. Do not sign or claim signing.
5. Keep these visible as blocked/partial: browser RDP runtime, printing, audio/microphone, drive redirection, true RDP multi-monitor, Desktop Duplication for desktop sessions, Windows 11 packaged-app discovery, clean-VM install/upgrade/uninstall, Authenticode, 24/7 lab hardware.

The hotpatch and acceptance details are in `docs/evidence/phase6-real-app-acceptance-2026-12-04.md`.

## Phase 6 result (RDP/device scaffold)

Server-side Guacamole protocol scaffold is implemented and targeted-tested; end-to-end browser RDP, printing, audio, microphone, drive and multi-monitor remain **BLOCKED**. Do not flip capability flags. See `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`.

Next executable RDP actions:

1. **Lab** — provide a licensed Windows Server RDS host and a Linux guacd 1.6.0 sidecar with pinned hashes; record the RDS grace/CAL state. Current host RAM is below the documented floor.
2. **M2 probe** — run `NETPLUS_GUACD_LIVE=1 npx vitest run tests/transport/rdp-gateway-guacd-live.test.ts`; record the advertised RDP parameter list.
3. **M3 route/model** — additive migration for `rdp_targets`/`execution_mode`, a CSRF/ticket mint endpoint, a ticket-subprotocol WebSocket route with Origin checks, and a vendored Apache Guacamole JS client. No placeholder UI.
4. **Printing decision** — Ghostscript commercial/operator-provided/alternative SDK; only then run a real app print test. `print_jobs` remains unused.
5. **Multi-monitor** — do not claim RDP multi-monitor through Guacamole 1.6.x; `GUACAMOLE-288` is open. Agent-mode monitor selection is a separate feature.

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
