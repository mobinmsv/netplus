# Project status

**Status: INCOMPLETE — core vertical slice works, enterprise scope is not complete.**

Updated: 2026-12-02 (Asia/Tehran)  
Product: NetPlus / نت پلاس (RemoteAccess Enterprise) v0.1.0-pre  
Reference baseline: TSplus Remote Access v19.50 + Advanced Security 7.5 (documentation/installer metadata; runtime analysis blocked).

## One-paragraph summary

A real control plane, portal, admin center and Windows host agent now exist and are wired end-to-end. A user can log in through a browser, see only assigned applications, launch a real Windows application on a registered host, see live JPEG frames, and control it with mouse and keyboard. Authorization is server-side and deny-by-default; launches use signed short-lived tickets; sessions are auditable and revocable. The Windows implementation runs in the current interactive session and does **not** yet provide OS-level application isolation, RDP/WebRTC transports, printing, file transfer, Electron clients or installers. Those are explicitly blocked and listed below.

## Verified working (with evidence)

| Area | Evidence |
|---|---|
| Password/TOTP/lockout/CSRF/session revocation | 44 automated tests; `tests/integration/auth-security.test.ts` |
| Deny-by-default app access, explicit deny, schedule, policy tightening | `tests/unit/access.test.ts` (13 tests) |
| USER_A/B/C API scenario + live revocation + cross-user denial | `tests/integration/acceptance.test.ts` (8 tests) |
| Signed host enrollment and agent handshake | real enrollment; test fake agent verifies ticket |
| Real app-only capture | live Character Map frames in Chrome (`docs/evidence/`) |
| Real mouse + keyboard delivery | advanced-view toggle and typed character into the real app |
| Second user/application on the same host | `windows-user-b-character-map.jpg` |
| Session revocation/timeouts | live session ended on idle timeout; fake-agent revocation test |
| Admin/portal UI | built production SPA, manual Chrome screenshots; role editor added |

## Test summary

- Automated: **44 passing** (27 unit + 17 integration) at last run.
- Real Windows host: manual/scripted evidence, not CI; see `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`.
- Reference runtime parity: **not measured**; no isolated VM/trial execution.
- Feature matrix: 127 tracked features — 20 VERIFIED, 27 TESTED, 33 IMPLEMENTED, 7 IN_PROGRESS, 35 BLOCKED, 4 DISCOVERED, 1 NOT_APPLICABLE. Verified/tested = 37.0% of tracked scope. This is **not** a TSplus parity percentage.

## What is not complete

- OS-level application isolation and filesystem/shell/child-process enforcement (critical).
- RDP compatibility transport; native WebRTC transport; audio/microphone/multi-monitor.
- Remote printing and virtual printer.
- File transfer, drive/device redirection, malware scanning.
- Electron client/admin, native installers, Windows service/session worker, signed updates.
- LDAP/AD/Entra/OIDC/SAML/WebAuthn.
- IP/geo/trusted-device policies, EDR/firewall integrations, session shadowing/recording.
- Full farm/gateway redundancy and live-session migration.
- Playwright/mobile/accessibility/performance matrices, SBOM/pen-test.
- TSplus runtime behavioral analysis and performance baseline (no isolated VM).

## Quality gates

See `.project-state/QUALITY_GATES.json`. Current: core build PASS; browser remote access PASS; authorization PARTIAL (OS isolation blocked); host agent PARTIAL; security PARTIAL; installers BLOCKED; parity BLOCKED.

## Next executable actions

1. Real-host acceptance evidence consolidation + opt-in Windows smoke test.
2. Job Object/process cleanup and clipboard E2E hardening.
3. Backup/restore scripts and test.
4. Electron secure shell and packaging.
5. All 25 specs/matrix maintenance, accessibility/mobile/Playwright, SBOM.
6. Only in an isolated authorized VM: TSplus trial runtime analysis, RDP/WebRTC/printing/isolation work.

See `.project-state/NEXT_ACTION.md` and `.project-state/BLOCKERS.md`.
