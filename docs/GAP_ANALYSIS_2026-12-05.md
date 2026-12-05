# NetPlus gap analysis — 2026-12-05 (post wave 1/2)

**Method:** reviewed the 128-row `docs/FEATURE_MATRIX.md`, the 43-row
`docs/PARITY_ROADMAP.md`, the current source tree, the merged test evidence and the
built installer. The matrix summary is **stale** (it still says 28 BLOCKED / 51
verified-or-tested and was generated before this wave). This document records the
current assessed state; it is not a parity claim.

**Baseline:** TSplus Remote Access v19.50 and Advanced Security 7.5 documentation
and installer metadata. Runtime TSplus analysis is still blocked (no isolated VM
run), so every "parity" statement is requirement-level, not observed behaviour.

---

## 1. Delivered and evidenced in this wave

| Capability | Evidence | Honest limit |
|---|---|---|
| Session cursor de-duplication, white Windows arrow, rAF coalescing, 8 edge/corner mappings, immediate end-session/popup close | 11 unit + 234 web unit + 9 Playwright E2E; real host 8/8 edges in max/normal/snapped/resized; popup close 42 ms | cursor metadata sampled ≤10 Hz; custom app cursors collapse to arrow; OS pointer screenshots are indirect |
| Windows 10 virtual desktop (wallpaper, app icons, Start menu, taskbar, single window) | code + web build; user acceptance in progress | UI runtime acceptance not yet recorded by the independent tester |
| Native window-state sync (minimize/maximize/restore/close → virtual desktop) | host-agent + gateway code; control-validation 5/5; all typechecks | Win32 control calls not live-accepted in this pass; `WM_CLOSE` is cooperative |
| Original executable icons | API endpoint tested: `200 image/png`, 2075 bytes for `charmap.exe`; cache under ProgramData | only when the executable is present on the API host; remote-host paths fall back to a letter tile |
| First non-black frame wait with `cursor: wait` | code + build | 5 s timeout reveals a genuinely dark app |
| SEC-002 IP allow/deny (IPv4/IPv6), trusted-proxy validation, lockout confirmation, audit | 35 unit + 6 integration + axe; real blocked/allowed launch and login | loopback bypass is default-on for recovery; no distributed rate limit |
| SEC-003 geo-policy plumbing + real DB-IP Lite local data | real MMDB downloaded to gitignored `.data`; SHA-1 verified; `8.8.8.8→US`, `1.1.1.1→AU` | no scheduled production feed/update owner; MaxMind path untested without a key |
| OPS-007 alerts + HOST-011 heartbeat thresholds | 21 unit + 11 integration, real SMTP sink; cooldown/dedupe | live SMTP/webhook credentials external; no retry/backoff queue |
| SEC-012 signed update **verifier + staging** | 63 tests: tamper/wrong key/expired/rollback/revoke/platform/arch | no apply, service restart or previous-version restore; not Authenticode |
| SEC-013 CI CVE/SBOM programme | local audit 0, OSV 0, SBOM 150 components, exceptions valid; workflow added | workflow not yet run on GitHub; no open-source maintenance guarantee; no pentest |
| ENF-004/006 AppContainer adapter + measured file boundary | 48 unit + 9 opt-in Windows tests; outside-session read/write denied, registry/shell/network denied; `fileBoundary=appcontainer` only when measured | `SetTokenInformation` returns 87; uses process-attribute path; shell spawn denied by Job limit, not AppContainer; no cross-user/RDS adversarial lab |
| TR-003 RDP M3 route/client scaffold | 11 transport tests against fake guacd; ticket replay/origin/assignment checks | no credential resolver, no real guacd, no RDS/CAL, no real pixels/input; `TR-003` stays BLOCKED |
| Authenticode tooling | lab self-signed EXE/MSI signed with RFC3161 timestamp, verify/tamper/thumbprint tests | delivery binaries unsigned; no CA certificate; no SmartScreen/clean-VM acceptance |
| Installer | `NetPlus-Beta-Setup-x64.exe`, 137,661,031 bytes, SHA-256 `4eb86ff7…`, payload hashes match current web/API/agent | unsigned; clean-VM install/reboot/uninstall untested; build-only |
| Windows Server lab image | Server 2022 Eval Desktop Experience applied to `NP-LAB-BASE` VHDX (9.2 GB), unattend + RDS first-logon staged | VM not booted (host RAM below 2.5 GB floor); no RDS role/snapshot yet; no CALs |

---

## 2. Implemented but partial / acceptance missing

| Area | What exists | What is still missing |
|---|---|---|
| HTML5 RDP (TR-003) | target model, one-time ticket, WS route, vendored Guacamole client, fake-guacd tests | real guacd 1.6.x sidecar, real RDS host, credentials vault, pixels/input, printing/audio/drive channels |
| Signed updates (SEC-012) | Ed25519 manifest verifier, anti-rollback, staged download, revoke | apply/restart/rollback, real update channel, HSM/key custody, Authenticode |
| AppContainer isolation (ENF-004/006) | profile/token planning, measured file boundary, probe | per-desktop/session worker, cross-user/RDS adversarial acceptance, AppLocker/WDAC, Open/Save dialog policy |
| Accessibility (UI-011) | axe pass on login/overview/portal/security panel, keyboard canvas | full admin-route sweep, screen reader, 200% zoom, physical mobile |
| File transfer (REF-006) | server-mediated upload/download, policy, one-time tokens, CF_HDROP | drive redirection, DLP/AV scanning, progress/cancel/resume, quota/retention UX, real app file-dialog acceptance |
| Identity (AUTH-009/REF-011) | generic OIDC + WebAuthn | LDAP/AD, SAML, Entra claim mapping, group→role mapping, IdP-initiated/SLO, commercial IdP |
| Compatibility (COMP-003) | Character Map, Chrome, Firefox, VLC, Electron evidence | Office/.NET/WPF matrix, UWP/Store launcher resolver, single-instance edge cases |
| Electron (REF-017) | sandboxed shell + unsigned NSIS/portable | code signing, auto-update/rollback, full admin/multi-window/printing parity |
| Geo policy | resolver + DB-IP local path | production feed, update schedule, fail-open/closed policy ownership |
| Alerts | local SMTP sink + webhook policy | operator credentials, retry/backoff, delivery receipts, DKIM/SPF |
| Virtual desktop | Windows 10 shell, icons, native state, single window | independent runtime acceptance; native move/position sync not mirrored; multi-monitor not applicable yet |

---

## 3. Not implemented (hard feature gaps)

### Transport and media
- Real HTML5 RDP product path (TR-003).
- WebRTC media/input transport (TR-005).
- Audio output redirection (TR-006).
- Microphone redirection (TR-007).
- Universal/virtual printer (REF-005).
- Webcam bridge / virtual camera (REF-008).
- RDP device channels: print, audio, mic, drive (REF-010, REF-005/007/008).
- RDP multi-monitor through Guacamole (GUACAMOLE-288 remains open).

### Sessions, farm and multi-user
- Multi-user independent Windows sessions / RDS parity (ENF-009, REF-016, COMP-004).
- VM isolation for high-risk apps (ENF-010).
- Windows service + per-user session worker (HOST-009).
- Session shadowing with consent (SES-007).
- Sticky sessions / failover / gateway / farm / load balancing / logon ticket (SES-010, OPS-006, REF-009).
- Full Windows Server/RDS compatibility acceptance.

### Isolation and Windows integration
- AppLocker/WDAC deployment and effective-policy readback (ENF-005).
- Full NTFS ACL / alternate-identity / Open-Save dialog isolation (ENF-006).
- Windows local account integration / launch-as-user / offboarding (AUTH-008).
- Signed host installer/repair/uninstall with Authenticode (HOST-010).
- Code signing, timestamping, SmartScreen acceptance and signed updates apply/rollback (SEC-012, REF-018).

### Identity and security
- LDAP/Active Directory/Entra ID/SAML SSO (AUTH-009, REF-011).
- Trusted-device policy (SEC-005).
- Ransomware/EDR posture and mitigation (SEC-006).
- Windows Firewall integration/drift (SEC-007).
- Advanced Security aggregate parity (REF-014).
- Maintained CVE programme on GitHub + independent pentest (SEC-013).
- Production GeoIP feed/update ownership.
- Live SMTP/webhook delivery credentials/retry.

### Operations, clients, compatibility
- Backup encryption, retention, scheduling and restore drills (OPS-005 extension).
- PDF reports / scheduled exports.
- Alerts/notification delivery beyond the local sink.
- Electron admin/native parity, signing, auto-update.
- Mobile/QR handoff/native app (REF-013).
- Office/.NET/WPF/Electron compatibility matrix; UWP/Store resolver.
- P95 input-to-photon benchmark and WebRTC/codec benchmarks (PERF-002/003).
- TSplus runtime behavioural analysis and full parity audit (REF-004/019).

---

## 4. Environment-blocked (cannot be completed on this host alone)

| Item | Missing resource |
|---|---|
| RDS multi-user + RDS CALs | Windows Server/RDS lab + production CALs; eval grace is lab-only |
| VM isolation | second/nested Windows guest; 7.9 GB host RAM / 3 GB guest |
| Clean-VM install/upgrade/uninstall matrix | clean Windows snapshot (VM OS now applied but not booted) |
| Authenticode trusted release | CA-issued OV/EV code-signing certificate |
| Real GeoIP acceptance | licensed DB-IP Lite/MaxMind feed + update owner |
| Live SMTP/webhook delivery | operator credentials/endpoint |
| Physical mobile/passkey acceptance | devices |
| TSplus runtime parity | isolated VM + trial runtime analysis |

---

## 5. Recommended next order

1. **Finish the lab:** free ≥2.5 GB RAM, boot `NP-LAB-BASE`, let first logon install RDS, verify `READY.txt`, snapshot `clean-os`. Then run clean-VM installer acceptance and RDS multi-user tests.
2. **P-034 LDAP/AD** and **P-011 shadowing** — both local, high enterprise value.
3. **P-050 real RDP** once guacd 1.6.x + RDS lab exist; then P-053 audio, P-055 printing.
4. **P-010 trusted devices**, **P-030 EDR posture**, **P-031 firewall posture** — security parity.
5. **P-041 service/per-user worker** and **P-042 adversarial isolation** — enterprise Windows architecture.
6. **P-022 CA certificate** + **P-016 apply/rollback** — trusted, updatable releases.
7. **P-013 accessibility sweep**, **P-062 performance harness**, **P-064 UWP resolver** — quick wins.

## 6. Verification limitations

- The full `pnpm test` integration suite was **not** rerun after the wave; targeted unit/integration/E2E suites passed.
- The Windows 10 desktop / native window sync / original icon UI has **not** had independent runtime acceptance yet; the user is testing it.
- The installer is unsigned and **BUILD ONLY**; no clean-VM install has been performed.
- `docs/FEATURE_MATRIX.md` must be regenerated from its source after the next merged evidence pass; do not quote its current 39.8% as the current score.
