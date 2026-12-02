# Blocker resolution matrix — Phase 4

Updated: 2026-12-02 (Asia/Tehran)  
Baseline: HEAD `8002f4f`, clean tree; release source `2816002`.

Status vocabulary (Phase 4):

- `IMPLEMENTATION_REQUIRED` — source code/configuration does not exist yet.
- `DEPENDENCY_REQUIRED` — a tool/library/binary must be installed.
- `IMPLEMENTED_UNVERIFIED` — code exists, acceptance evidence is incomplete.
- `ACCEPTANCE_ENVIRONMENT_REQUIRED` — code may be complete but needs a VM/RDS/clean host/network.
- `EXTERNAL_AUTHORIZATION_REQUIRED` — needs a certificate, paid licence, IdP/domain, or owner permission.
- `UNSUPPORTED_WITH_JUSTIFICATION` — not technically appropriate or legally permitted.
- `VERIFIED` — implementation plus real test/acceptance evidence.

No missing implementation is classified as an external blocker. A missing VM does not stop source implementation; it only stops final acceptance.

| ID | Capability | Old label | Phase 4 class | What can be implemented/installed now | Acceptance still needed | Owner |
|---|---|---|---|---|---|---|
| B-01a | Windows lab media | BLOCKED | `VERIFIED` (media) / `ACCEPTANCE_ENVIRONMENT_REQUIRED` (VM) | Official Server 2022 eval ISO downloaded and verified: 5,044,094,976 bytes, SHA-256 `3E4FA6D8…25325`; scripts ready | Boot a real VM with sufficient RAM/elevation | Windows-lab agent |
| B-01b | Hyper-V provisioning | BLOCKED | `IMPLEMENTED_UNVERIFIED` / `ACCEPTANCE_ENVIRONMENT_REQUIRED` | `NP-LAB-BASE` VM created Off (2 vCPU, 3 GB dynamic, 50 GB VHDX, DVD-first); no UAC bypass | Free RAM for boot/install; Windows install; `clean-os` checkpoint | Windows-lab agent |
| B-01c | TSplus runtime analysis | BLOCKED | `ACCEPTANCE_ENVIRONMENT_REQUIRED` | Static REA inspection now; install providers; test on open-source artifact | Authorized isolated install + black-box run | REA agent |
| B-02 | RDP compatibility | BLOCKED | `IMPLEMENTED_UNVERIFIED` (adapter) | FreeRDP 3.34.2 build, process-isolated adapter with stdin password and blocked args; registry marks build-only | RDS host, browser gateway/Guacamole-class delivery, runtime acceptance | Transport agent |
| B-03 | WebRTC transport | BLOCKED | `IMPLEMENTED_UNVERIFIED` (POC) / integration required | Real wrtc↔Chromium VP8 track: 640×360@15, 769 kbps, p50/p95 44/79 ms, ICE/DTLS/UDP, reconnect; transport contracts | Agent encoder/RTP bridge, TURN/TLS, security review | Transport agent |
| B-04 | Remote printing | BLOCKED | `IMPLEMENTATION_REQUIRED` + `ACCEPTANCE_ENVIRONMENT_REQUIRED` | PDF print pipeline/server queue/browser print; policy/audit | Signed virtual printer driver or validated PDF app print test | Printing agent |
| B-05 | OS application isolation | BLOCKED | `IMPLEMENTED_UNVERIFIED` + `ACCEPTANCE_ENVIRONMENT_REQUIRED` | Restricted token, Job Object, private desktop, protected session DACL, approved-executable policy generator, API/agent fail-closed gate; 29+13+3 unit and 6/6 real-Windows primitive tests | AppContainer launch adapter, per-desktop worker, real restricted-user/RDS adversarial test | Isolation agent |
| B-06 | Multi-user Windows sessions | BLOCKED | `EXTERNAL_AUTHORIZATION_REQUIRED` | Session-worker architecture; no licensing bypass | RDS CALs or per-user VM isolation | Service agent |
| B-07a | Host-agent service | BLOCKED | `IMPLEMENTED_UNVERIFIED` | WiX MSI `NetPlus-Host-Agent-x64.msi` (53,237,518 B, sha256 `56cf645f…`), WinSW service + configure/enroll scripts; admin extraction 8,273 files | Clean-VM service install/enroll/upgrade test | Installer agent |
| B-07b | Signed installers | BLOCKED | `IMPLEMENTED_UNVERIFIED` / `EXTERNAL_AUTHORIZATION_REQUIRED` | Server EXE 65,508,263 B sha256 `01b999da…`; host MSI 53,237,518 B sha256 `56cf645f…`; both unsigned; BUILDONLY install/uninstall + dry-run migration tested | Real Authenticode certificate, timestamp, clean-VM install test | Installer/release agent |
| B-07c | Auto-update | BLOCKED | `IMPLEMENTATION_REQUIRED` | Signed-manifest verification code, channels, rollback | Signed manifest and update-server acceptance | Release agent |
| B-08a | WebAuthn/passkeys | BLOCKED | `IMPLEMENTED_UNVERIFIED` | Done: server/browser/database implementation, 7 real-crypto integration tests, Chromium CDP virtual-authenticator E2E; see `docs/WEBAUTHN.md` | Physical authenticator test (Windows Hello/Touch ID/hardware key) | WebAuthn agent |
| B-08b | LDAP/AD/Entra/OIDC/SAML | BLOCKED | `IMPLEMENTATION_REQUIRED` + `ACCEPTANCE_ENVIRONMENT_REQUIRED` | Generic OIDC + local mock IdP; LDAP bind/test server | Real IdP/domain | Identity agent |
| B-09 | IP/geo/device/EDR parity | BLOCKED | `IMPLEMENTATION_REQUIRED` mostly | IP allow/deny, working-hours, alerts, trusted-device registration | GeoIP data/EDR vendor integration where required | Security agent |
| B-10 | TLS certificates | BLOCKED | `IMPLEMENTATION_REQUIRED` | Built-in HTTPS listener/cert import or reverse-proxy config generator; startup refusal for non-loopback HTTP | Real certificate/domain validation | Platform agent |
| B-11 | Session recording/shadowing | BLOCKED | `IMPLEMENTED_UNVERIFIED` (recording), `IMPLEMENTATION_REQUIRED` (shadowing) | Opt-in throttled frame recording, retention, admin list/download, audit, admin dialog; `tests/integration/recording.test.ts` | Admin UI E2E; privacy/consent policy approval; shadowing | Orchestrator |
| B-12 | File transfer/drive redirection | BLOCKED | `IMPLEMENTATION_REQUIRED` | Server-mediated upload/download, size/type limits, approved directories, audit, agent path confinement | Malware scanner integration; drive redirection driver | Transfer agent |
| B-13 | Audio/mic/multi-monitor | BLOCKED | `IMPLEMENTATION_REQUIRED` | WebRTC audio track + device selection; multi-monitor capture descriptors | Real device/network acceptance | Transport/media agent |

## Immediate executable queue

1. Isolation source + fail-closed policy tests (A-ISO).
2. ~~WebAuthn end-to-end + virtual authenticator (B-WEBAUTHN)~~ done; physical-authenticator acceptance remains.
3. Unsigned server/host-agent installers and service wrapper (C-INSTALLER).
4. Official evaluation media + lab scripts (D-LAB).
5. REA static analysis and provider installation (E-REA).
6. WebRTC localhost proof + FreeRDP dependency (F-TRANSPORT).
7. File transfer protocol/API/UI/agent confinement (next wave).
8. Session recording + retention + admin playback (next wave).
9. OIDC + local mock IdP, LDAP bind adapter (next wave).
10. IP/working-hours/alert policies (next wave).

## Guardrails

- No licensing, activation, trial, Windows session-limit or security-control bypass.
- No system-wide AppLocker/WDAC/UAC/firewall change on the production host.
- No service installation or reboot without owner authorization.
- Every claimed implementation needs a test or explicit `IMPLEMENTED_UNVERIFIED`/`ACCEPTANCE_ENVIRONMENT_REQUIRED` label.
