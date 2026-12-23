
> **Current authoritative numbers (2026-12-11):** 933 passed + 3 skipped / 115 files (before the 2026-12-23 Electron retirement removed 5 unit tests); 129 matrix rows: 20 VERIFIED / 48 TESTED / 25 IMPLEMENTED / 23 IN_PROGRESS / 10 BLOCKED / 1 DISCOVERED / 2 N/A (52.7% evidence coverage, not parity). The body below is the 2026-12-02 snapshot. Gate B/C remain NOT PASSED; see `AGENTS.md`.
# Project status

**Status: INCOMPLETE — core vertical slice works, enterprise scope is not complete.**

Updated: 2026-12-02 (Asia/Tehran)  
Product: NetPlus / نت پلاس (RemoteAccess Enterprise) v0.1.0-pre  
Reference baseline: TSplus Remote Access v19.50 + Advanced Security 7.5 (documentation/installer metadata; runtime analysis blocked).

## One-paragraph summary

A real control plane, portal, admin center, Windows host agent and sandboxed Electron shell now exist and are wired end-to-end. A user can log in through a browser, see only assigned applications, launch a real Windows application on a registered host, see live JPEG frames, and control it with mouse and keyboard. Authorization is server-side and deny-by-default; launches use signed short-lived tickets and the tightened effective assignment policy; sessions are auditable and revocable. Server-mediated session file transfer (upload/download with one-time URLs, policy enforcement and agent path confinement) is implemented and tested. The Windows implementation runs in the current interactive session and does **not** yet provide OS-level application isolation, RDP/WebRTC transports, printing, drive redirection, signed installers, a Windows service/session worker or full Electron-client parity. Unsigned NSIS/portable Electron EXEs rebuilt after the upgrade, the final Phase 4 bundle that includes those EXEs, and a CycloneDX SBOM exist as partial deliverables. Those gaps are explicitly blocked and listed below.

## Verified working (with evidence)

| Area | Evidence |
|---|---|
| Password/TOTP/lockout/CSRF/session revocation | 174 automated tests; `tests/integration/auth-security.test.ts` (MFA lockout included); scrypt N=32768/keylen 64; recovery codes 80-bit |
| Build/secret hardening | API/agent production source maps disabled; `.env` ACL restricted to Administrators + current user; agent private key DPAPI-protected (no PEM); TOTP-race fix; Electron security hardening re-verified |
| Deny-by-default app access, explicit deny, schedule, policy tightening | `tests/unit/access.test.ts` (14 tests); effective assignment policy verified at launch |
| USER_A/B/C API scenario + live revocation + cross-user denial | `tests/integration/acceptance.test.ts` (8 tests) |
| Session security hardening | auth-session-bound WS tokens rejected after logout (`acceptance.test.ts`); host-bound clipboard (`host-binding.test.ts`); serialized instance limits (`instance-limit.test.ts`); RBAC escalation, application PATCH, schedule, WS validation and MFA-lockout regressions |
| Sandboxed Electron shell + unsigned Windows packaging | `apps/electron-client` (contextIsolation, sandbox, no nodeIntegration); source E2E passed; `NetPlus-Client-Setup-x64.exe` / `NetPlus-Client-Portable-x64.exe` Authenticode `NotSigned`. |
| Windows installers (BUILD_ONLY) | Server EXE 65,555,862 B sha256 `2d1a279b…`; host-agent MSI 53,249,806 B sha256 `379d0096…`; installer manifest/SHA256SUMS; dry-run migration/config and BUILDONLY install/uninstall tested; no clean-VM/service/signing test. |
| WebAuthn/passkeys | 9 integration + 5 config tests and Chromium CDP virtual-authenticator E2E; migration 002; passkey-only login and removal; physical device pending. |
| Generic OIDC SSO | 10 integration + 7 config tests against a real loopback mock IdP; migration 004; verified-email linking/provisioning and unlink safety; SAML/LDAP/commercial IdP pending. |
| Session file transfer | 6 integration + 12 unit + 1 real-Windows filesystem test; one-time HMAC URLs, policy intersection, agent path confinement, audit; not drive redirection/malware scanning. |
| Authorized session recording | opt-in throttled frames, retention, admin list/download, audit; integration test. |
| Windows isolation primitives + fail-closed gate | 29+13+3 unit and 6/6 real-Windows tests; restricted token, Job, private desktop, protected DACL, AppLocker/WDAC documents; AppContainer launch/session worker remain lab-gated. |
| Supply-chain inventory | `docs/SBOM.json` (CycloneDX 1.5, 192 production components, lockfile SHA-256 `6a9c88fa…`); `pnpm audit --prod` reports 0 advisories across 260 production entries after the 2026-12-09 i18next 26.3.4 upgrade. No maintained CVE programme or independent pentest. |
| Signed host enrollment and agent handshake | real enrollment; test fake agent verifies ticket |
| Real app-only capture | live Character Map frames in Chrome (`docs/evidence/`) |
| Real mouse + keyboard delivery | advanced-view toggle and typed character into the real app |
| Second user/application on the same host | `windows-user-b-character-map.jpg` |
| Session revocation/timeouts | live session ended on idle timeout; fake-agent revocation test |
| Admin/portal UI | built production SPA, manual Chrome screenshots; role editor added |

## Test summary

- Automated: **174 passed + 1 skipped across 29 files** after Phase 4 isolation, WebAuthn, OIDC, file-transfer and recording work; verified full run 2026-12-03 01:42–01:51.
- Browser E2E: portal **1 passed at 19:36**; accessibility/mobile **5 passed, 1 skipped at 19:40** with 0 serious/critical axe violations; Electron source shell **1 passed at 20:06** after the dependency upgrade. The packaged `win-unpacked` Electron app passed the smoke with the current unsigned EXEs; the final Phase 4 bundle includes them.
- Real Windows host: manual/scripted evidence, not CI. Mode B smoke after the DPAPI migration passed (474×381 frame, 43,431 B, post-input hash changed, root PID reaped); see `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md` and `docs/WINDOWS_REAL_AGENT_TEST.md`.
- Reference runtime parity: **not measured**; no isolated VM/trial execution.
- Current feature matrix (2026-12-23): 129 tracked rows — 20 VERIFIED, 48 TESTED, 25 IMPLEMENTED, 23 IN_PROGRESS, 10 BLOCKED, 1 DISCOVERED, 2 NOT_APPLICABLE. Verified/tested = 52.7% of tracked scope. This is **not** a TSplus parity percentage. REF-017 (Electron client) is retired/N/A; the browser portal/PWA is the sole client path.

## What is not complete

- OS-level application isolation and filesystem/shell/child-process enforcement (critical).
- RDP compatibility transport; native WebRTC transport; audio/microphone/multi-monitor.
- Remote printing and virtual printer.
- Drive/device redirection, malware scanning, file preview, admin transfer history and shared spool/HA. Server-mediated session file transfer is implemented and tested but is not drive redirection or an OS file boundary (`docs/FILE_TRANSFER.md`).
- Full Electron-client parity, code signing/auto-update, clean-VM service/install/upgrade tests. An unsigned server EXE and host-agent MSI exist as BUILD_ONLY; the host-agent session-worker architecture remains incomplete.
- LDAP/AD/SAML and vendor-specific OIDC/Entra claim mapping. Generic OIDC Authorization Code + PKCE is implemented and tested against a local mock IdP; WebAuthn/passkeys are implemented and virtual-authenticator tested. Physical-authenticator acceptance and attestation trust policy remain.
- IP/geo/working-hours and trusted-browser policies exist as tested partial slices; EDR/firewall enforcement is absent. Explicit-consent session shadowing is tested (SES-007).
- Full farm/gateway redundancy and live-session migration.
- Maintained dependency CVE programme and independent penetration test, and screen-reader/physical-device accessibility testing (the supplemental 14-route axe sweep passed). `pnpm audit --prod` reports 0 advisories at this point-in-time, but the SBOM/license inventory and one-off audit are not a maintained vulnerability programme or a pentest.
- TSplus runtime behavioral analysis and performance baseline (no isolated VM).

## Quality gates

See `.project-state/QUALITY_GATES.json`. Current: core build PASS; browser remote access PASS; authorization PARTIAL (OS isolation blocked); host agent PARTIAL (Mode B smoke pass; service/installer missing); security PARTIAL (point-in-time audit clean, no maintained CVE programme/pentest); UI PARTIAL (axe E2E pass, screen-reader/device pending); installers PARTIAL (unsigned server EXE + host-agent MSI built, dry-run/BUILDONLY tested; clean-VM/service/signing missing); parity BLOCKED.

## Next executable actions

1. Final Phase 4 bundle `netplus-0.1.0-pre-977935288be5-20261202T231602Z` built clean and checksum-verified with rebuilt installers; remaining blockers are code signing and clean-VM installer acceptance.
2. Real-host acceptance evidence consolidation; Mode A (disposable API) and Mode B (live dev admin) smoke runs passed, so keep the evidence index current.
3. Maintained dependency CVE scanning in CI; independent penetration test.
4. Electron code signing/auto-update and host-agent MSI/service (blocked by certificate/lab).
5. Screen-reader/physical-device accessibility, live-session E2E and matrix/spec maintenance.
6. Only in an isolated authorized VM: TSplus trial runtime analysis, RDP/WebRTC/printing/isolation work.

See `.project-state/NEXT_ACTION.md` and `.project-state/BLOCKERS.md`.
