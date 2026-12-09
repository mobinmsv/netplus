# TSplus feature parity matrix

Statuses are NetPlus matrix states; `LEVEL_1_2` means unit/integration evidence exists, not product acceptance.

| ID | Feature | NetPlus status | Level | Remaining work |
|---|---|---|---|---|
| REF-001 | Official trial installer acquisition and metadata (Remote Access) | `VERIFIED` | LEVEL_1_2 | Installer not executed; no runtime feature observation |
| REF-002 | Official trial installer acquisition and metadata (Advanced Security) | `VERIFIED` | LEVEL_1_2 | Not installed/analyzed at runtime |
| REF-003 | Official documentation and changelog inventory | `VERIFIED` | LEVEL_1_2 | Documentation may omit hidden/enterprise-only behavior |
| REF-004 | Authorized runtime behavioral analysis in isolated Windows VM | `BLOCKED` | NONE | 2026-12-07: NP-LAB-BASE exists (Server 2022 Eval, RDS grace), but no TSplus trial was downloaded, installed or activated |
| AUTH-001 | Local portal user accounts and password login | `TESTED` | LEVEL_1_2 | No Windows local account linkage yet |
| AUTH-002 | Users/groups and role administration | `TESTED` | LEVEL_1_2 | No AD sync; flat roles only (users inherit role permissions; no hierarchical roles) |
| AUTH-003 | Password policies, account lockout | `TESTED` | LEVEL_1_2 | Policy values not per-organization configurable yet |
| AUTH-004 | TOTP two-factor authentication | `TESTED` | LEVEL_1_2 | No email/SMS OTP; TOTP only |
| AUTH-005 | Recovery codes for MFA | `TESTED` | LEVEL_1_2 | No recovery-code regeneration UI test in the browser |
| AUTH-006 | CSRF protection for cookie sessions | `TESTED` | LEVEL_1_2 |  |
| AUTH-007 | Immediate session revocation | `TESTED` | LEVEL_1_2 |  |
| AUTH-008 | Windows local account integration | `DISCOVERED` | PARTIAL | Portal identities are separate from Windows execution identities. 2026-12-07 lab evidence: two standard local users on t |
| AUTH-009 | Active Directory / LDAP / Entra ID / SAML / OIDC SSO | `IN_PROGRESS` | NONE | No real Entra tenant or AD domain; no SAML, Entra-specific claims, Kerberos/WIA, group synchronization/SCIM, nested or p |
| AUTH-010 | WebAuthn / passkeys | `TESTED` | LEVEL_1_2 | Physical authenticator/platform passkey, attestation/MDS trust policy, conditional UI and admin revocation of other user |
| AUTH-011 | Helpdesk/security/auditor roles | `IMPLEMENTED` | PARTIAL | Custom role management UI limited |
| AUTH-012 | Per-organization tenant isolation | `IN_PROGRESS` | NONE | Not a complete multi-tenant boundary; no multi-tenant onboarding UI; single seeded org; global auth/ops surfaces need te |
| PUB-001 | Application publishing via AdminTool (Apps) | `TESTED` | LEVEL_1_2 | No signed app package format; path based |
| PUB-002 | Publish applications to individual users | `TESTED` | LEVEL_1_2 |  |
| PUB-003 | Publish applications to groups | `TESTED` | LEVEL_1_2 | Group assignment E2E not in browser test yet |
| PUB-004 | Explicit deny precedence | `TESTED` | LEVEL_1_2 |  |
| PUB-005 | Effective access preview | `IMPLEMENTED` | PARTIAL | No E2E screenshot assertion |
| PUB-006 | Application categories, search, favorites | `IMPLEMENTED` | PARTIAL | Favorites E2E not automated |
| PUB-007 | Application icon/display metadata | `IMPLEMENTED` | PARTIAL | Icon extraction only when the published executable exists on the control-plane host (single-host deployments); no unit t |
| PUB-008 | Command-line arguments/environment/working directory | `IMPLEMENTED` | PARTIAL | No signature/hash pinning of executable yet |
| PUB-009 | Schedules and availability windows | `TESTED` | LEVEL_1_2 | UI schedule editor not E2E tested |
| PUB-010 | Per-user/application policy overrides (clipboard/file/print) | `TESTED` | LEVEL_1_2 | File/print/audio policies are not enforced because those features are blocked |
| PUB-011 | Application inventory discovery | `TESTED` | LEVEL_1_2 | DisplayIcon only; no UWP/Store complete discovery |
| PUB-012 | Instance limits, session/idle timeout, revoke active sessions | `TESTED` | LEVEL_1_2 | Timeout sweeper coarse 30s; no load test beyond two concurrent launches |
| PUB-013 | RemoteApp-style seamless application window | `VERIFIED` | LEVEL_1_2 | Single window surface; separate child-process popups may not be captured |
| PUB-014 | Full desktop publishing as separate authorized application | `IMPLEMENTED` | PARTIAL | Real desktop capture path not visually verified yet |
| ENF-001 | Server-side launch authorization (defense in depth) | `TESTED` | LEVEL_1_2 |  |
| ENF-002 | Signed short-lived one-time launch authorization | `TESTED` | LEVEL_1_2 | In-memory/process-local replay state; no cross-instance shared store claimed |
| ENF-003 | Host agent verifies ticket and pinned control key | `VERIFIED` | LEVEL_1_2 | No formal key rotation flow |
| ENF-004 | OS-level restricted session/desktop/shell isolation | `IN_PROGRESS` | NONE | AppContainer runs on the interactive desktop and only for compatible executables (winver/mmc work; charmap/notepad/mspai |
| ENF-005 | AppLocker/WDAC child-process and executable control | `TESTED` | LEVEL_1_2 | Single path-rule lab policy only; no WDAC, publisher/hash rules, production policy distribution or signing; the built-in |
| ENF-006 | NTFS ACL / filesystem restrictions and Open/Save dialog safety | `IN_PROGRESS` | NONE | Only AppContainer launches provide a per-session file boundary; the lab ACL-only fallback shares the user SID; Open/Save |
| ENF-007 | Job Object process-tree lifecycle cleanup | `IMPLEMENTED` | PARTIAL | Job object is not a security boundary; real forced-exit test pending |
| ENF-008 | Application-only capture does not show unrelated windows | `VERIFIED` | LEVEL_1_2 | A child process with its own window is not included; complex apps may be incompatible |
| ENF-009 | Multi-user independent Windows sessions with RDS licensing | `BLOCKED` | NONE | No RDS CALs or production licensing; single standalone session host with no RDS deployment/connection broker; two users  |
| ENF-010 | VM isolation for high-risk apps | `BLOCKED` | NONE | No VM-per-app adapter; nested virtualization disabled; 8 GB host and ~10.5-12 GB disk; snapshot reset on the eval VM is  |
| HOST-001 | Host enrollment with one-time token and Ed25519 key | `VERIFIED` | LEVEL_1_2 | Token shown once; no automatic rotation UI; Windows ACL hardening still installer-dependent |
| HOST-002 | Agent authenticated WebSocket and reconnect | `VERIFIED` | LEVEL_1_2 | Single control-plane instance |
| HOST-003 | Approved process launch | `VERIFIED` | LEVEL_1_2 | Single-instance app process reuse can fail window discovery |
| HOST-004 | App-only JPEG frame capture | `VERIFIED` | LEVEL_1_2 | CPU-heavy software JPEG/WebP; H.264 requires an operator-installed ffmpeg and a secure browser context; no hardware capt |
| HOST-005 | Desktop capture | `IMPLEMENTED` | PARTIAL | Not visually verified in this session |
| HOST-006 | Mouse/keyboard/touch input delivery | `VERIFIED` | LEVEL_1_2 | No IME/composition perfect handling; mobile touch not device-tested |
| HOST-007 | Text clipboard redirection policy | `TESTED` | LEVEL_1_2 | PowerShell clipboard bridge; no image/file clipboard; full browser clipboard E2E pending |
| HOST-008 | Installed-application inventory | `TESTED` | LEVEL_1_2 | Real scan not run in automated test; UWP apps incomplete |
| HOST-009 | Windows service + per-user session worker | `BLOCKED` | NONE | One Windows 11 host, not a clean VM or reboot; the Session-0 service cannot capture or drive an interactive desktop and  |
| HOST-010 | Signed host installer/repair/uninstall | `BLOCKED` | NONE | No CA certificate/trusted chain, so no trusted signature; the Server 2022 eval VM MSI clean lifecycle passed every step  |
| HOST-011 | Agent heartbeat/last-seen health | `TESTED` | LEVEL_1_2 | Threshold is evaluated by the notification poller; no per-host custom threshold UI beyond settings |
| SES-001 | Session creation and hosting | `TESTED` | LEVEL_1_2 | Single control-plane instance |
| SES-002 | Least-load host selection and weights | `TESTED` | LEVEL_1_2 | Only one real host tested |
| SES-003 | Session owner binding and cross-user denial | `TESTED` | LEVEL_1_2 | Auth-session expiry is not re-checked on an already-attached socket; no socket/token cap |
| SES-004 | Reconnect after browser/host interruption | `IMPLEMENTED` | PARTIAL | Agent process must survive; no live migration |
| SES-005 | Administrator session termination | `TESTED` | LEVEL_1_2 | Admin termination is separate from explicit-consent shadowing (SES-007); no bulk session kill |
| SES-006 | Session messaging | `TESTED` | LEVEL_1_2 | No acknowledgement from the user; read-only observers do not receive operator messages |
| SES-007 | Session shadowing with consent/notification | `TESTED` | LEVEL_1_2 | Single control-plane instance: observer sockets/consent timers are process-local; no recording of observed sessions; no  |
| SES-008 | Session recording | `TESTED` | LEVEL_1_2 | Evidence-rate only; admin UI E2E not automated; no shadowing; local storage/retention; privacy/consent is deployment res |
| SES-009 | Idle/max duration sweeper | `VERIFIED` | LEVEL_1_2 | 30s sweep granularity |
| SES-010 | Sticky sessions / new-session failover | `IN_PROGRESS` | NONE | No gateway failover or live migration; reconnect only |
| TR-001 | Authenticated WebSocket JPEG/WebP frame transport | `VERIFIED` | LEVEL_1_2 | Not RDP/WebRTC; H.264 needs TLS and an operator-provided ffmpeg; proxy adds a Node hop; no input-to-photon benchmark |
| TR-002 | Adaptive quality/FPS/scale and backpressure | `TESTED` | LEVEL_1_2 | Signal is send-side socket backlog only: no RTT/loss/fairness feedback and no P95 input-to-photon benchmark; H.264 is a  |
| TR-003 | HTML5 RDP-compatible browser client | `IN_PROGRESS` | NONE | Unproven against a live guacd/RDP host; the default portal transport remains the native captured-frame WebSocket |
| TR-004 | Browser session resolution/DPI scaling | `IMPLEMENTED` | PARTIAL | No explicit server-side DPI negotiation yet |
| TR-005 | Native WebRTC media/input transport | `IN_PROGRESS` | NONE | LAN/same-host only; no real coturn/TURN/TLS or WAN NAT traversal (no public endpoint/Docker daemon); max 2 bridges, 960x |
| TR-006 | Audio output redirection | `TESTED` | LEVEL_1_2 | Whole-system mix, not per-application; no per-process loopback; audible routing/level not measured; device-loss path not |
| TR-007 | Microphone redirection | `IN_PROGRESS` | NONE | Monitor only: browser mic plays on host speakers; a published application cannot see it. App-level microphone needs a si |
| TR-008 | Multi-monitor support | `TESTED` | LEVEL_1_2 | This host has one display, so physical multi-head/hot-plug/orientation/per-monitor DPI acceptance is BLOCKED; the UI can |
| TR-009 | Touch gestures and mobile virtual keyboard | `IMPLEMENTED` | PARTIAL | Not tested on physical mobile; no pinch-zoom |
| TR-010 | Connection quality/latency/FPS indicators | `VERIFIED` | LEVEL_1_2 | Latency is network RTT, not true input-to-photon |
| UI-001 | Persian-first RTL portal | `VERIFIED` | LEVEL_1_2 | Some English page copy partial |
| UI-002 | English LTR interface option | `IMPLEMENTED` | PARTIAL | Admin detail copy not fully translated |
| UI-003 | Light/dark themes | `IMPLEMENTED` | PARTIAL | Contrast audit pending |
| UI-004 | Responsive mobile layout | `IMPLEMENTED` | PARTIAL | No physical mobile test |
| UI-005 | PWA install/offline shell | `IMPLEMENTED` | PARTIAL | Install prompt not tested; offline only shell |
| UI-006 | Application portal catalog/search/categories/favorites | `VERIFIED` | LEVEL_1_2 | Favorites E2E pending |
| UI-007 | Active sessions/reconnect controls | `VERIFIED` | LEVEL_1_2 | Reconnect after host restart not verified |
| UI-008 | Admin center modules (users/groups/apps/hosts/sessions/audit/security/reports/settings/monitoring) | `IMPLEMENTED` | PARTIAL | Not all mutations E2E automated; the role editor supports create/edit/delete with backend escalation guards and integrat |
| UI-009 | Web portal customization/branding | `TESTED` | LEVEL_1_2 | No per-tenant host mapping or automatic TLS certificate issuance; no full page templates or localization editor; custom  |
| UI-010 | Maintenance mode / announcements | `IMPLEMENTED` | PARTIAL | Not E2E tested |
| UI-011 | Accessibility (keyboard/focus/labels/validation) | `IN_PROGRESS` | NONE | No screen-reader or physical-device audit; automated axe/keyboard coverage only (E2); two admin routes are not in the ax |
| UI-012 | TSplus Web App / PWA native-like client | `IMPLEMENTED` | PARTIAL | Not packaged as store app |
| SEC-001 | Brute-force protection / progressive lockout | `TESTED` | LEVEL_1_2 | No global distributed rate limiter/Redis |
| SEC-002 | IP blocking/allowlist/denylist | `TESTED` | LEVEL_1_2 | Not a host firewall; Windows Firewall integration is separate; no connection-flood limiter or honeypot listener yet |
| SEC-003 | Geographic access policies | `TESTED` | LEVEL_1_2 | Real licensed MMDB is operator-supplied; no bundled data; P-025 environment gate remains |
| SEC-004 | Working-hours restrictions | `TESTED` | LEVEL_1_2 | Application tiles stay listed outside hours (launch is enforced); an already-running session is closed on reconnect, not |
| SEC-005 | Trusted device policies | `TESTED` | LEVEL_1_2 | Software key, no hardware attestation/counter; XSS in the portal origin can sign; cloned browser profiles are not detect |
| SEC-006 | Ransomware risk mitigation / EDR | `IN_PROGRESS` | NONE | Control-plane host only, not fleet/agent-reported; Defender readback is not an EDR integration, detection/response capab |
| SEC-007 | Windows Firewall integration | `IN_PROGRESS` | NONE | No scheduler/history/alerting or enforcement; only NetPlus* rules are inspected, so a foreign allow rule on the port is  |
| SEC-008 | TLS/HTTPS/WSS deployment | `IMPLEMENTED` | PARTIAL | No built-in certificate manager/TLS server |
| SEC-009 | CSP, Helmet, secure cookie flags, CSRF | `TESTED` | LEVEL_1_2 | Full CSP review pending |
| SEC-010 | Structured audit/security events | `TESTED` | LEVEL_1_2 | No SIEM/webhook export yet |
| SEC-011 | SQL injection / IDOR / auth bypass tests | `TESTED` | LEVEL_1_2 | No full penetration test |
| SEC-012 | Signed update verification | `TESTED` | LEVEL_1_2 | No production release signing key and no real published release, so the end-to-end trust chain is not exercised outside  |
| SEC-013 | SBOM and dependency security scan | `IN_PROGRESS` | NONE | No green scheduled GitHub Actions run observed in this session; independent penetration test remains E3; the i18next 26. |
| SEC-014 | 2FA web portal parity | `TESTED` | LEVEL_1_2 | No SMS/email provider; no AD password change integration |
| OPS-001 | Health endpoint and agent count | `IMPLEMENTED` | PARTIAL |  |
| OPS-002 | Prometheus metrics | `IMPLEMENTED` | PARTIAL | No OpenTelemetry |
| OPS-003 | Usage reports and CSV export | `IMPLEMENTED` | PARTIAL | No PDF export |
| OPS-004 | Configuration export (secrets excluded) | `IMPLEMENTED` | PARTIAL | No import yet |
| OPS-005 | Database backup/restore automation | `TESTED` | LEVEL_1_2 | Encryption and -RetainDays exist; scheduled/off-host job, key rotation, RPO/RTO and production DR rehearsal remain absen |
| OPS-006 | Server farm/gateway management | `IN_PROGRESS` | NONE | No central farm sync/live migration |
| OPS-007 | Alerts and notifications | `TESTED` | LEVEL_1_2 | Operator SMTP/webhook credentials are external; no retry/backoff queue or delivery receipts; no DKIM/SPF automation |
| OPS-008 | Session audit CSV export | `IMPLEMENTED` | PARTIAL | No scheduled daily export |
| PERF-001 | Measured WebSocket transport FPS/bandwidth/latency | `VERIFIED` | LEVEL_1_2 | No RDP/WebRTC comparison; no controlled network matrix |
| PERF-002 | P95 input-to-display latency benchmark | `IN_PROGRESS` | NONE | 2026-12-09 NetPlus-only input→software-display, 20 samples: JPEG P50 106.6 ms/P95 136.6 (0 failures); H.264 P50 448.9/P9 |
| PERF-003 | WebRTC/native codec benchmarks | `IN_PROGRESS` | NONE | H.264/JPEG transport and encoder micro-benchmarks exist (H.264 lower bandwidth, JPEG lower input latency here). WebRTC V |
| COMP-001 | Windows 10/11 host process launch/capture/input | `VERIFIED` | LEVEL_1_2 | Windows Server/other builds not tested |
| COMP-002 | Chrome browser session | `VERIFIED` | LEVEL_1_2 | Edge/Firefox/Safari not tested |
| COMP-003 | Win32 applications (.NET/WPF/Office/Electron apps) | `IN_PROGRESS` | NONE | Office/.NET/WPF/UWP/single-instance matrix incomplete |
| COMP-004 | Windows Server/RDS compatibility | `IN_PROGRESS` | NONE | Agent/reconnect/service-capture/resource evidence on Server absent; guest ~1-1.5 GiB and host 8 GB; no CALs, broker or p |
| REF-005 | Universal/virtual printer | `BLOCKED` | NONE | No universal/virtual printer, print-dialog capture, queue/preview/cancel, printer discovery or RDP/Guacamole printing. A |
| REF-006 | File transfer | `IN_PROGRESS` | NONE | Not drive redirection; no virtual drive/drive letters, per-org storage quota or shared spool. Resume is per-file re-sele |
| REF-007 | Secured folder sharing / client-side file open | `IN_PROGRESS` | NONE | Server-side storage only; no drive letter, WebDAV/SMB, Explorer integration, Open/Save-dialog redirection, grant-editing |
| REF-008 | Webcam bridge / audio redirection | `TESTED` | LEVEL_1_2 | Preview only; applications cannot see a virtual camera; AVICap32/DirectShow ~3-5 fps on this host; Media Foundation path |
| REF-009 | Farm/gateway/load balancing/logon ticket | `IN_PROGRESS` | NONE | Host registry/least-load selection; no gateway redundancy/farm sync |
| FILE-001 | Server-mediated session file transfer (upload/download) with policy enforcement | `TESTED` | LEVEL_1_2 | No drive redirection, malware/DLP/content scanning, file preview, resumable/cancel, admin transfer browser, per-org quot |
| REF-010 | HTML5 clipboard/file transfer/audio | `IN_PROGRESS` | NONE | Text clipboard, server-mediated session transfer, secure shared folders, host audio loopback and webcam preview exist; n |
| REF-011 | AD SSO / SAML portal / Web Credentials | `BLOCKED` | NONE |  |
| REF-012 | Session audit CSV journal | `IMPLEMENTED` | PARTIAL | On-demand CSV, not daily scheduled journal |
| REF-013 | Phone-to-session / mobile app / web app | `IN_PROGRESS` | NONE | No physical-phone camera scan, real mobile browser session or real host reconnect; no native mobile app; no cleanup job  |
| REF-014 | Advanced Security IP/geo/trusted device/hours/ransomware/firewall parity | `BLOCKED` | NONE | SEC-005 has no attestation/hardware acceptance; SEC-006 has no EDR adapter/detection; SEC-007 has no enforcement/schedul |
| REF-015 | Remote support and server monitoring products | `NOT_APPLICABLE` | PARTIAL | Separate products by design; only integration research remains |
| REF-016 | Multi-user concurrent Windows sessions / RDS licensing parity | `BLOCKED` | NONE | RDS CALs and production licensing absent; single standalone host; no connection broker/deployment; evaluation terms only |
| REF-017 | Electron client/admin equivalents | `IN_PROGRESS` | NONE | Code signing, auto-update apply/rollback, tray acceptance, packaged protocol registration, real printer smoke, full admi |
| REF-018 | Installers / signed updates / rollback | `IN_PROGRESS` | NONE | Unsigned; no real MSI apply/service wiring or Authenticode trusted chain; the x64 0.1.0→0.1.1 clean-lifecycle matrix pas |
| REF-019 | Full parity audit against reference product | `BLOCKED` | NONE | Inventory and public-documentation delta only; no runtime reference observation or comparative performance |
