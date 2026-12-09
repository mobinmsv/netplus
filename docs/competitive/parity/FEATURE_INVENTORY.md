# TSplus feature inventory

Reference: **19.50.0.0 (docs v19)** / **TSplus Advanced Security 7.5.0.0**
> No TSplus runtime behavior was observed; documentation/installer-metadata inventory only.

| ID | Feature | TSplus edition | NetPlus status | Evidence |
|---|---|---|---|---|
| REF-001 | Official trial installer acquisition and metadata (Remote Access) | Trial/Enterprise (documented) | `VERIFIED` | research/evidence/reference-products.json; SHA-256 recorded; Authenticode Valid |
| REF-002 | Official trial installer acquisition and metadata (Advanced Security) | Trial/Enterprise (documented) | `VERIFIED` | research/evidence/reference-products.json; SHA-256 33E7...4897; Authenticode Valid |
| REF-003 | Official documentation and changelog inventory | Trial/Enterprise (documented) | `VERIFIED` | research/evidence/tsplus-changelog.html; docs.tsplus.net navigation; v19.50 release 2026-09-22 |
| REF-004 | Authorized runtime behavioral analysis in isolated Windows VM | Trial/Enterprise (documented) | `BLOCKED` | docs/WINDOWS_LAB_STATUS.md; research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md; research/reports/TSPLUS_RUNTIME_BEHAVIOR.md |
| AUTH-001 | Local portal user accounts and password login | Trial/Enterprise (documented) | `TESTED` | tests/integration/auth-security.test.ts; tests/unit/crypto.test.ts; tests/integration/auth-security.test.ts |
| AUTH-002 | Users/groups and role administration | Trial/Enterprise (documented) | `TESTED` | docs.tsplus.net/tsplus/quickstart-guide (Users and Groups); tests; tests/integration/acceptance.test.ts; tests/integration/rbac-escalation.t |
| AUTH-003 | Password policies, account lockout | Trial/Enterprise (documented) | `TESTED` | docs.tsplus.net/tsplus/web-lockout; tests; tests/integration/auth-security.test.ts |
| AUTH-004 | TOTP two-factor authentication | Trial/Enterprise (documented) | `TESTED` | docs.tsplus.net/tsplus/twofactorauthentication; implementation + tests; tests/unit/crypto.test.ts (RFC vector); tests/integration/auth-secur |
| AUTH-005 | Recovery codes for MFA | Trial/Enterprise (documented) | `TESTED` | tests/unit/crypto.test.ts (generation); tests/integration/auth-security.test.ts |
| AUTH-006 | CSRF protection for cookie sessions | Trial/Enterprise (documented) | `TESTED` | acceptance + auth-security |
| AUTH-007 | Immediate session revocation | Trial/Enterprise (documented) | `TESTED` | auth-security.test.ts |
| AUTH-008 | Windows local account integration | Trial/Enterprise (documented) | `DISCOVERED` | docs/PHASE2_ISOLATION_ACCEPTANCE.md; docs.tsplus.net/tsplus (TSplus creates local users) |
| AUTH-009 | Active Directory / LDAP / Entra ID / SAML / OIDC SSO | Trial/Enterprise (documented) | `IN_PROGRESS` | docs.tsplus.net/tsplus/enable-windows-integrated-auth; web-portal-with-sso; docs/OIDC_SSO.md; docs/LDAP_AD.md; docs/ENTRA_ID.md; docs/PHASE6 |
| AUTH-010 | WebAuthn / passkeys | Trial/Enterprise (documented) | `TESTED` | 9 integration + 5 unit with real ES256 soft authenticator + 1 CDP virtual-authenticator E2E; docs/WEBAUTHN.md; tests/unit/webauthn-config.te |
| AUTH-011 | Helpdesk/security/auditor roles | Trial/Enterprise (documented) | `IMPLEMENTED` | role-based accesses in tests; rbac-escalation.test.ts |
| AUTH-012 | Per-organization tenant isolation | Trial/Enterprise (documented) | `IN_PROGRESS` |  |
| PUB-001 | Application publishing via AdminTool (Apps) | Trial/Enterprise (documented) | `TESTED` | docs.tsplus.net/tsplus/application-publishing; acceptance.test.ts; application-patch.test.ts |
| PUB-002 | Publish applications to individual users | Trial/Enterprise (documented) | `TESTED` | docs.tsplus.net/tsplus/assigning-applications-to-users-or-groups; tests/unit/access.test.ts; acceptance.test.ts |
| PUB-003 | Publish applications to groups | Trial/Enterprise (documented) | `TESTED` | tests/unit/access.test.ts |
| PUB-004 | Explicit deny precedence | Trial/Enterprise (documented) | `TESTED` | tests/unit/access.test.ts |
| PUB-005 | Effective access preview | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| PUB-006 | Application categories, search, favorites | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| PUB-007 | Application icon/display metadata | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| PUB-008 | Command-line arguments/environment/working directory | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| PUB-009 | Schedules and availability windows | Trial/Enterprise (documented) | `TESTED` | tests/unit/access.test.ts; schedule-enforcement.test.ts |
| PUB-010 | Per-user/application policy overrides (clipboard/file/print) | Trial/Enterprise (documented) | `TESTED` | tests/unit/access.test.ts |
| PUB-011 | Application inventory discovery | Trial/Enterprise (documented) | `TESTED` | acceptance.test.ts inventory scan |
| PUB-012 | Instance limits, session/idle timeout, revoke active sessions | Trial/Enterprise (documented) | `TESTED` | acceptance.test.ts revocation; instance-limit.test.ts concurrent launches |
| PUB-013 | RemoteApp-style seamless application window | Trial/Enterprise (documented) | `VERIFIED` | docs.tsplus.net/tsplus/remoteapp-seamless-connection-clients |
| PUB-014 | Full desktop publishing as separate authorized application | Trial/Enterprise (documented) | `IMPLEMENTED` | desktop denied to USER_A |
| ENF-001 | Server-side launch authorization (defense in depth) | Trial/Enterprise (documented) | `TESTED` | access.test.ts; acceptance.test.ts |
| ENF-002 | Signed short-lived one-time launch authorization | Trial/Enterprise (documented) | `TESTED` | crypto.test.ts; jti-store.test.ts; fake agent verifies claims |
| ENF-003 | Host agent verifies ticket and pinned control key | Trial/Enterprise (documented) | `VERIFIED` |  |
| ENF-004 | OS-level restricted session/desktop/shell isolation | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/APPCONTAINER_ISOLATION.md; docs/PHASE2_ISOLATION_ACCEPTANCE.md; tests/windows/appcontainer.test.ts (5 passed opt-in: token, capability, |
| ENF-005 | AppLocker/WDAC child-process and executable control | Trial/Enterprise (documented) | `TESTED` | docs/PHASE2_ISOLATION_ACCEPTANCE.md; docs/WINDOWS_ISOLATION_IMPLEMENTATION.md; tests/unit/isolation-policy-generation.test.ts (13 passed); t |
| ENF-006 | NTFS ACL / filesystem restrictions and Open/Save dialog safety | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/APPCONTAINER_ISOLATION.md; docs/PHASE2_ISOLATION_ACCEPTANCE.md; tests/windows/appcontainer.test.ts (outside read/write and junction-to- |
| ENF-007 | Job Object process-tree lifecycle cleanup | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| ENF-008 | Application-only capture does not show unrelated windows | Trial/Enterprise (documented) | `VERIFIED` |  |
| ENF-009 | Multi-user independent Windows sessions with RDS licensing | Trial/Enterprise (documented) | `BLOCKED` | docs/WINDOWS_LAB_STATUS.md; docs/evidence/rds-two-sessions-2026-12-07.txt; .data/windows-lab/evidence/rds-two-sessions-2026-12-07.txt (git-i |
| ENF-010 | VM isolation for high-risk apps | Trial/Enterprise (documented) | `BLOCKED` | docs/PHASE4_COMPATIBILITY_BENCHMARK.md; docs/WINDOWS_LAB_STATUS.md |
| HOST-001 | Host enrollment with one-time token and Ed25519 key | Trial/Enterprise (documented) | `VERIFIED` | agent-config-secrets.test.ts; FakeAgent enrollment; real enrollment |
| HOST-002 | Agent authenticated WebSocket and reconnect | Trial/Enterprise (documented) | `VERIFIED` | agent-control-validation.test.ts; ws-validation.test.ts |
| HOST-003 | Approved process launch | Trial/Enterprise (documented) | `VERIFIED` |  |
| HOST-004 | App-only JPEG frame capture | Trial/Enterprise (documented) | `VERIFIED` |  |
| HOST-005 | Desktop capture | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| HOST-006 | Mouse/keyboard/touch input delivery | Trial/Enterprise (documented) | `VERIFIED` |  |
| HOST-007 | Text clipboard redirection policy | Trial/Enterprise (documented) | `TESTED` | tests/integration/host-binding.test.ts (1 passed: clipboard text from a foreign host is dropped, owning host accepted); host-binding.test.ts |
| HOST-008 | Installed-application inventory | Trial/Enterprise (documented) | `TESTED` | fake inventory scan |
| HOST-009 | Windows service + per-user session worker | Trial/Enterprise (documented) | `BLOCKED` | installer/windows/README.md; installer/windows/BUILD_EVIDENCE.md; scripts/windows/test-host-agent-service.ps1; .data/host-agent-service-acce |
| HOST-010 | Signed host installer/repair/uninstall | Trial/Enterprise (documented) | `BLOCKED` | installer/windows/README.md; installer/windows/SHA256SUMS; installer/windows/BUILD_EVIDENCE.md; docs/CODE_SIGNING.md |
| HOST-011 | Agent heartbeat/last-seen health | Trial/Enterprise (documented) | `TESTED` | tests/integration/notifications.test.ts (heartbeat threshold); tests/integration/notifications.test.ts (10 passed) |
| SES-001 | Session creation and hosting | Trial/Enterprise (documented) | `TESTED` | docs.tsplus.net/tsplus (Sessions/Farm); acceptance.test.ts |
| SES-002 | Least-load host selection and weights | Trial/Enterprise (documented) | `TESTED` | tests/unit/broker.test.ts |
| SES-003 | Session owner binding and cross-user denial | Trial/Enterprise (documented) | `TESTED` | acceptance cross-delete; WS token claims; logout rejects old WS token (close 4003) |
| SES-004 | Reconnect after browser/host interruption | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| SES-005 | Administrator session termination | Trial/Enterprise (documented) | `TESTED` | acceptance.test.ts |
| SES-006 | Session messaging | Trial/Enterprise (documented) | `TESTED` | tests/integration/session-messaging.test.ts |
| SES-007 | Session shadowing with consent/notification | Trial/Enterprise (documented) | `TESTED` | docs/SESSION_SHADOWING_CONSENT.md; tests/unit/session-shadow-policy.test.ts; tests/integration/session-shadowing.test.ts (12 passed); tests/ |
| SES-008 | Session recording | Trial/Enterprise (documented) | `TESTED` | docs/SESSION_RECORDING.md; tests/integration/recording.test.ts (1 passed); tests/integration/recording.test.ts |
| SES-009 | Idle/max duration sweeper | Trial/Enterprise (documented) | `VERIFIED` |  |
| SES-010 | Sticky sessions / new-session failover | Trial/Enterprise (documented) | `IN_PROGRESS` |  |
| TR-001 | Authenticated WebSocket JPEG/WebP frame transport | Trial/Enterprise (documented) | `VERIFIED` | docs/H264_TRANSPORT.md; docs/PERFORMANCE_METHOD.md; real Chromium over HTTPS received 81 H.264 frames (first key + ~50 B deltas); HTTP stays |
| TR-002 | Adaptive quality/FPS/scale and backpressure | Trial/Enterprise (documented) | `TESTED` | tests/unit/adaptive-quality.test.ts; tests/unit/agent-hub-backpressure.test.ts; real agent session: congested client stepped 30/65 -> 23/55  |
| TR-003 | HTML5 RDP-compatible browser client | Trial/Enterprise (documented) | `IN_PROGRESS` | docs.tsplus.net/tsplus (HTML5 client) |
| TR-004 | Browser session resolution/DPI scaling | Trial/Enterprise (documented) | `IMPLEMENTED` | docs.tsplus.net/tsplus/html5-client-mobile-devices-resolution |
| TR-005 | Native WebRTC media/input transport | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/WEBRTC_TRANSPORT.md; docs/TURN_DEPLOYMENT.md; docs/evidence/phase5-media-2026-12-07/result.json; webrtc-browser.png; docs/H264_TRANSPOR |
| TR-006 | Audio output redirection | Trial/Enterprise (documented) | `TESTED` | docs/HOST_MEDIA.md; docs/evidence/phase5-media-2026-12-07/result.json; docs/evidence/phase5-media-2026-12-09/audio-devices-*.json; tests/win |
| TR-007 | Microphone redirection | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/HOST_MEDIA.md; docs/evidence/phase5-media-2026-12-09/audio-devices-real-mic.json; audio-devices-fake-input.json; tests/integration/sess |
| TR-008 | Multi-monitor support | Trial/Enterprise (documented) | `TESTED` | docs/MULTI_MONITOR.md; tests/unit/display-selection.test.ts (6 passed); tests/integration/multi-monitor.test.ts (5 passed) |
| TR-009 | Touch gestures and mobile virtual keyboard | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| TR-010 | Connection quality/latency/FPS indicators | Trial/Enterprise (documented) | `VERIFIED` |  |
| UI-001 | Persian-first RTL portal | Trial/Enterprise (documented) | `VERIFIED` | docs.tsplus.net changelog: completed Persian AdminTool translation; VibeFarsi MCP |
| UI-002 | English LTR interface option | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| UI-003 | Light/dark themes | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| UI-004 | Responsive mobile layout | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| UI-005 | PWA install/offline shell | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| UI-006 | Application portal catalog/search/categories/favorites | Trial/Enterprise (documented) | `VERIFIED` |  |
| UI-007 | Active sessions/reconnect controls | Trial/Enterprise (documented) | `VERIFIED` |  |
| UI-008 | Admin center modules (users/groups/apps/hosts/sessions/audit/security/reports/settings/monitoring) | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| UI-009 | Web portal customization/branding | Trial/Enterprise (documented) | `TESTED` | docs.tsplus.net/tsplus/webportal-customization; tests/integration/branding-roles.test.ts (3 passed); tests/integration/network-settings.test |
| UI-010 | Maintenance mode / announcements | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| UI-011 | Accessibility (keyboard/focus/labels/validation) | Trial/Enterprise (documented) | `IN_PROGRESS` |  |
| UI-012 | TSplus Web App / PWA native-like client | Trial/Enterprise (documented) | `IMPLEMENTED` | docs.tsplus.net/tsplus/web-app |
| SEC-001 | Brute-force protection / progressive lockout | Trial/Enterprise (documented) | `TESTED` | TSplus Advanced Security docs; local implementation; auth-security.test.ts |
| SEC-002 | IP blocking/allowlist/denylist | Trial/Enterprise (documented) | `TESTED` | docs/NETWORK_ACCESS_CONTROL.md; migration 011_ip_denials.sql; tests/unit/network-policy.test.ts; tests/unit/ip-denials.test.ts (3 passed); t |
| SEC-003 | Geographic access policies | Trial/Enterprise (documented) | `TESTED` | docs/NETWORK_ACCESS_CONTROL.md; real DB-IP Lite 2026-12 manual probe; tests/unit/network-policy.test.ts; tests/unit/geoip-download.test.ts;  |
| SEC-004 | Working-hours restrictions | Trial/Enterprise (documented) | `TESTED` | docs/WORKING_HOURS.md; migration 010_access_windows.sql; tests/unit/working-hours.test.ts (8 passed); tests/integration/working-hours.test.t |
| SEC-005 | Trusted device policies | Trial/Enterprise (documented) | `TESTED` | docs/TRUSTED_DEVICES.md; docs/PHASE6_INTERNAL_SECURITY_REVIEW.md; tests/unit/trusted-devices.test.ts; tests/integration/trusted-devices.test |
| SEC-006 | Ransomware risk mitigation / EDR | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/SECURITY_AUTOMATION.md; docs/PHASE6_INTERNAL_SECURITY_REVIEW.md; docs/evidence/phase6-security-2026-12-07/; tests/unit/security-posture |
| SEC-007 | Windows Firewall integration | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/SECURITY_AUTOMATION.md; docs/PHASE6_INTERNAL_SECURITY_REVIEW.md; docs/evidence/phase6-security-2026-12-07/; tests/unit/security-posture |
| SEC-008 | TLS/HTTPS/WSS deployment | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| SEC-009 | CSP, Helmet, secure cookie flags, CSRF | Trial/Enterprise (documented) | `TESTED` |  |
| SEC-010 | Structured audit/security events | Trial/Enterprise (documented) | `TESTED` | acceptance + auth |
| SEC-011 | SQL injection / IDOR / auth bypass tests | Trial/Enterprise (documented) | `TESTED` |  |
| SEC-012 | Signed update verification | Trial/Enterprise (documented) | `TESTED` |  |
| SEC-013 | SBOM and dependency security scan | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/PHASE6_INTERNAL_SECURITY_REVIEW.md; docs/SBOM.json |
| SEC-014 | 2FA web portal parity | Trial/Enterprise (documented) | `TESTED` | docs.tsplus.net/tsplus/twofactorauthentication; MFA test |
| OPS-001 | Health endpoint and agent count | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| OPS-002 | Prometheus metrics | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| OPS-003 | Usage reports and CSV export | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| OPS-004 | Configuration export (secrets excluded) | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| OPS-005 | Database backup/restore automation | Trial/Enterprise (documented) | `TESTED` | docs/BACKUP_RESTORE_GUIDE.md; scripts/test/backup-restore.ps1; scripts/backup/backup-db.ps1; scripts/backup/restore-db.ps1 |
| OPS-006 | Server farm/gateway management | Trial/Enterprise (documented) | `IN_PROGRESS` |  |
| OPS-007 | Alerts and notifications | Trial/Enterprise (documented) | `TESTED` | tests/integration/smtp-sink.test.ts; tests/integration/notifications.test.ts; tests/unit/notifications.test.ts (18 passed); tests/integratio |
| OPS-008 | Session audit CSV export | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| PERF-001 | Measured WebSocket transport FPS/bandwidth/latency | Trial/Enterprise (documented) | `VERIFIED` |  |
| PERF-002 | P95 input-to-display latency benchmark | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/PERFORMANCE_BENCHMARKS_2026-12-09.md; docs/BENCHMARK_METHODOLOGY.md; docs/PERFORMANCE_METHOD.md; docs/H264_TRANSPORT.md |
| PERF-003 | WebRTC/native codec benchmarks | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/PERFORMANCE_BENCHMARKS_2026-12-09.md; docs/H264_TRANSPORT.md |
| COMP-001 | Windows 10/11 host process launch/capture/input | Trial/Enterprise (documented) | `VERIFIED` |  |
| COMP-002 | Chrome browser session | Trial/Enterprise (documented) | `VERIFIED` |  |
| COMP-003 | Win32 applications (.NET/WPF/Office/Electron apps) | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/WINDOWS_ACCEPTANCE_EVIDENCE.md; docs/evidence/phase6-real-app-acceptance-2026-12-04.md; docs/COMPATIBILITY_MATRIX.md |
| COMP-004 | Windows Server/RDS compatibility | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/WINDOWS_LAB_STATUS.md; docs/PHASE4_COMPATIBILITY_BENCHMARK.md; docs/COMPATIBILITY_MATRIX.md; docs/evidence/rds-two-sessions-2026-12-07. |
| REF-005 | Universal/virtual printer | Trial/Enterprise (documented) | `BLOCKED` | docs.tsplus.net/tsplus/universal-printer; docs/PRINT_TO_PDF.md |
| REF-006 | File transfer | Trial/Enterprise (documented) | `IN_PROGRESS` | docs.tsplus.net/tsplus/file-transfer; docs/FILE_TRANSFER.md; tests/integration/file-transfer.test.ts (11 passed); metadata-only admin transf |
| REF-007 | Secured folder sharing / client-side file open | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/SHARED_FOLDERS.md; tests/integration/shared-folders.test.ts (10 passed); tests/unit/shared-folder-policy.test.ts (8 passed); tests/unit |
| REF-008 | Webcam bridge / audio redirection | Trial/Enterprise (documented) | `TESTED` | docs/HOST_MEDIA.md; docs/evidence/phase5-media-2026-12-07/result.json; webcam-frame.jpg; tests/windows/real-agent-smoke.test.ts (opt-in, NET |
| REF-009 | Farm/gateway/load balancing/logon ticket | Trial/Enterprise (documented) | `IN_PROGRESS` | docs.tsplus.net/tsplus/farm-overview |
| FILE-001 | Server-mediated session file transfer (upload/download) with policy enforcement | Trial/Enterprise (documented) | `TESTED` | docs/FILE_TRANSFER.md; 6 integration + 12 unit + 1 real-Windows filesystem smoke; tests/unit/agent-file-transfer.test.ts; tests/unit/file-tr |
| REF-010 | HTML5 clipboard/file transfer/audio | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/HOST_MEDIA.md; docs/SHARED_FOLDERS.md; docs/FILE_TRANSFER.md |
| REF-011 | AD SSO / SAML portal / Web Credentials | Trial/Enterprise (documented) | `BLOCKED` |  |
| REF-012 | Session audit CSV journal | Trial/Enterprise (documented) | `IMPLEMENTED` |  |
| REF-013 | Phone-to-session / mobile app / web app | Trial/Enterprise (documented) | `IN_PROGRESS` | docs/MOBILE_HANDOFF.md; tests/integration/mobile-handoff.test.ts (9 passed); tests/unit/session-handoff.test.ts (3 passed); tests/e2e/mobile |
| REF-014 | Advanced Security IP/geo/trusted device/hours/ransomware/firewall parity | Trial/Enterprise (documented) | `BLOCKED` | SEC-002/003/004 automated; SEC-005 tested slice; SEC-006/007 read-only readback; Advanced Security 7.5 product docs; component tests only; c |
| REF-015 | Remote support and server monitoring products | Trial/Enterprise (documented) | `NOT_APPLICABLE` |  |
| REF-016 | Multi-user concurrent Windows sessions / RDS licensing parity | Trial/Enterprise (documented) | `BLOCKED` | docs/WINDOWS_LAB_STATUS.md; docs/evidence/rds-two-sessions-2026-12-07.txt; .data/windows-lab/evidence/rds-two-sessions-2026-12-07.txt (git-i |
| REF-017 | Electron client/admin equivalents | Trial/Enterprise (documented) | `IN_PROGRESS` | sandboxed Electron shell (contextIsolation, sandbox, no nodeIntegration); tests/e2e/electron.spec.ts 3 passed (2026-12-07): setup-vs-portal  |
| REF-018 | Installers / signed updates / rollback | Trial/Enterprise (documented) | `IN_PROGRESS` | installer/windows/README.md; installer/windows/BUILD_EVIDENCE.md; installer/windows/SHA256SUMS; apps/host-agent/src/update-apply.ts; tests/u |
| REF-019 | Full parity audit against reference product | Trial/Enterprise (documented) | `BLOCKED` |  |
