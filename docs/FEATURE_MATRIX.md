# NetPlus Feature Matrix

Generated from `docs/FEATURE_MATRIX.json`. Reference product: TSplus Remote Access v19.50 and Advanced Security 7.5 (documentation/installer metadata baseline).

> **Important:** runtime TSplus analysis is blocked by the absence of an isolated VM. `VERIFIED`/`TESTED` below describe **our** evidence. `verifiedOrTestedPercent` is not a claim of runtime parity with TSplus.

Generated at: **2026-12-06T04:48:49+03:30**.

## Status legend

- **VERIFIED** — real-host or manual acceptance evidence exists (screenshot, recording, scripted report).
- **TESTED** — an automated unit/integration/E2E test covers the row; it does not imply production readiness.
- **IMPLEMENTED** — code exists but no dedicated test or acceptance evidence is linked.
- **IN_PROGRESS** — code exists and part of the requirement/acceptance is still missing or unverified.
- **BLOCKED** — required implementation or acceptance cannot be completed in this environment, or a critical part is missing; code may exist partially.
- **DISCOVERED** — backlog item with no implementation.
- **NOT_APPLICABLE** — out of scope by design.

## Summary

- BLOCKED: **26**
- DISCOVERED: **2**
- IMPLEMENTED: **29**
- IN_PROGRESS: **12**
- NOT_APPLICABLE: **1**
- TESTED: **38**
- VERIFIED: **20**
- Total tracked features: **128**
- Verified or tested: **58** (45.3% of tracked scope)

## Matrix

| ID | Feature | Reference | Priority | Status | Spec | Evidence / limitation |
|---|---|---|---|---|---|---|
| REF-001 | Official trial installer acquisition and metadata (Remote Access) | TSplus Remote Access | P0 | **VERIFIED** | 025-reference-parity-validation | research/evidence/reference-products.json; SHA-256 recorded; Authenticode Valid<br>⚠ Installer not executed; no runtime feature observation |
| REF-002 | Official trial installer acquisition and metadata (Advanced Security) | TSplus Advanced Security | P0 | **VERIFIED** | 025-reference-parity-validation | research/evidence/reference-products.json; SHA-256 33E7...4897; Authenticode Valid<br>⚠ Not installed/analyzed at runtime |
| REF-003 | Official documentation and changelog inventory | TSplus Remote Access | P0 | **VERIFIED** | 025-reference-parity-validation | research/evidence/tsplus-changelog.html; docs.tsplus.net navigation; v19.50 release 2026-09-22<br>⚠ Documentation may omit hidden/enterprise-only behavior |
| REF-004 | Authorized runtime behavioral analysis in isolated Windows VM | TSplus Remote Access | P0 | **BLOCKED** | 025-reference-parity-validation | No VM available (Hyper-V present, no images, 8 GB RAM)<br>⚠ Cannot claim runtime parity |
| AUTH-001 | Local portal user accounts and password login | Product requirement | P1 | **TESTED** | 002-identity-authentication | tests/integration/auth-security.test.ts<br>⚠ No Windows local account linkage yet |
| AUTH-002 | Users/groups and role administration | TSplus Remote Access | P1 | **TESTED** | 003-users-groups-rbac | docs.tsplus.net/tsplus/quickstart-guide (Users and Groups); tests<br>⚠ No AD sync; role editor UI partial |
| AUTH-003 | Password policies, account lockout | TSplus Remote Access | P1 | **TESTED** | 002-identity-authentication | docs.tsplus.net/tsplus/web-lockout; tests<br>⚠ Policy values not per-organization configurable yet |
| AUTH-004 | TOTP two-factor authentication | TSplus Two-Factor Authentication | P1 | **TESTED** | 002-identity-authentication | docs.tsplus.net/tsplus/twofactorauthentication; implementation + tests<br>⚠ No email/SMS OTP; TOTP only |
| AUTH-005 | Recovery codes for MFA | TSplus Remote Access | P1 | **IMPLEMENTED** | 002-identity-authentication | Codes generated once, hashed, one-time use code path implemented<br>⚠ Recovery login not covered by an automated test yet |
| AUTH-006 | CSRF protection for cookie sessions | TSplus Remote Access | P1 | **TESTED** | 002-identity-authentication | Missing CSRF header rejected |
| AUTH-007 | Immediate session revocation | TSplus Remote Access | P1 | **TESTED** | 002-identity-authentication | Suspended user's cookie becomes invalid; password reset revokes |
| AUTH-008 | Windows local account integration | TSplus Remote Access | P1 | **DISCOVERED** | 002-identity-authentication | docs.tsplus.net/tsplus (TSplus creates local users)<br>⚠ Portal identities are separate from Windows execution identities |
| AUTH-009 | Active Directory / LDAP / Entra ID / SAML / OIDC SSO | TSplus Remote Access | P1 | **IN_PROGRESS** | 002-identity-authentication | docs.tsplus.net/tsplus/enable-windows-integrated-auth; web-portal-with-sso; docs/OIDC_SSO.md<br>⚠ OIDC only; no SAML, LDAP/AD, Entra-specific claim mapping, group/role claim mapping, IdP-initiated/SLO or commercial-IdP acceptance |
| AUTH-010 | WebAuthn / passkeys | TSplus Advanced Security | P1 | **TESTED** | 002-identity-authentication;015-advanced-security | 9 integration + 5 unit with real ES256 soft authenticator + 1 CDP virtual-authenticator E2E; docs/WEBAUTHN.md<br>⚠ Physical authenticator/platform passkey, attestation/MDS trust policy, conditional UI and admin revocation of other users' passkeys not tested |
| AUTH-011 | Helpdesk/security/auditor roles | TSplus Remote Access | P1 | **IMPLEMENTED** | 003-users-groups-rbac | Seeded roles and permission checks exist; delegated administrators cannot grant permissions beyond their own<br>⚠ Custom role management UI limited |
| AUTH-012 | Per-organization tenant isolation | TSplus Remote Access | P1 | **IMPLEMENTED** | 003-users-groups-rbac | All control-plane queries are org-scoped<br>⚠ No multi-tenant onboarding UI; single seeded org |
| PUB-001 | Application publishing via AdminTool (Apps) | TSplus Remote Access | P1 | **TESTED** | 004-application-publishing | docs.tsplus.net/tsplus/application-publishing<br>⚠ No signed app package format; path based |
| PUB-002 | Publish applications to individual users | TSplus Remote Access | P1 | **TESTED** | 004-application-publishing | docs.tsplus.net/tsplus/assigning-applications-to-users-or-groups |
| PUB-003 | Publish applications to groups | TSplus Remote Access | P1 | **TESTED** | 004-application-publishing | Group membership grants access; removal revokes<br>⚠ Group assignment E2E not in browser test yet |
| PUB-004 | Explicit deny precedence | TSplus Remote Access | P1 | **TESTED** | 004-application-publishing | Group deny beats user allow |
| PUB-005 | Effective access preview | TSplus Remote Access | P1 | **IMPLEMENTED** | 004-application-publishing | API returns allow/reason/policy; UI displays<br>⚠ No E2E screenshot assertion |
| PUB-006 | Application categories, search, favorites | TSplus Remote Access | P1 | **IMPLEMENTED** | 010-web-client | Portal search/category/favorites persist<br>⚠ Favorites E2E not automated |
| PUB-007 | Application icon/display metadata | TSplus Remote Access | P1 | **IMPLEMENTED** | 004-application-publishing | Safe data/https icon URL support<br>⚠ No automatic EXE icon extraction yet |
| PUB-008 | Command-line arguments/environment/working directory | TSplus Remote Access | P1 | **IMPLEMENTED** | 004-application-publishing | Fixed admin values only; no user-supplied path/args<br>⚠ No signature/hash pinning of executable yet |
| PUB-009 | Schedules and availability windows | TSplus Remote Access | P1 | **TESTED** | 004-application-publishing | Timezone and overnight windows evaluated; reconnect refused and live session terminated after schedule exclusion<br>⚠ UI schedule editor not E2E tested |
| PUB-010 | Per-user/application policy overrides (clipboard/file/print) | TSplus Remote Access | P1 | **TESTED** | 004-application-publishing | Overrides tighten only; clipboard enforced server-side<br>⚠ File/print/audio policies are not enforced because those features are blocked |
| PUB-011 | Application inventory discovery | TSplus Remote Access | P1 | **TESTED** | 004-application-publishing | Agent returns registry apps; admin scans<br>⚠ DisplayIcon only; no UWP/Store complete discovery |
| PUB-012 | Instance limits, session/idle timeout, revoke active sessions | TSplus Remote Access | P1 | **TESTED** | 007-session-broker | Assignment removal terminates live session; idle timeout observed on real host; instance-limit check serialized per user+app (concurrent test: one 201, one 409)<br>⚠ Timeout sweeper coarse 30s; no load test beyond two concurrent launches |
| PUB-013 | RemoteApp-style seamless application window | TSplus Remote Access | P1 | **VERIFIED** | 010-web-client | docs.tsplus.net/tsplus/remoteapp-seamless-connection-clients<br>⚠ Single window surface; separate child-process popups may not be captured |
| PUB-014 | Full desktop publishing as separate authorized application | TSplus Remote Access | P1 | **IMPLEMENTED** | 004-application-publishing | Desktop access requires explicit assignment<br>⚠ Real desktop capture path not visually verified yet |
| ENF-001 | Server-side launch authorization (defense in depth) | TSplus Remote Access | P1 | **TESTED** | 005-application-isolation | Direct API and modified client cannot bypass assignment; launch uses the tightened effective decision policy (assignment overrides), not the base app policy |
| ENF-002 | Signed short-lived one-time launch authorization | TSplus Remote Access | P1 | **TESTED** | 005-application-isolation | Ticket bound to user/session/app/host and expiry; JTI replay rejected; replay store has pruning tests<br>⚠ In-memory/process-local replay state; no cross-instance shared store claimed |
| ENF-003 | Host agent verifies ticket and pinned control key | TSplus Remote Access | P1 | **VERIFIED** | 006-windows-host-agent | Real host launched only after valid signed ticket<br>⚠ No formal key rotation flow |
| ENF-004 | OS-level restricted session/desktop/shell isolation | TSplus Remote Access | P1 | **BLOCKED** | 005-application-isolation | docs/WINDOWS_ISOLATION_IMPLEMENTATION.md; tests/windows/isolation.test.ts (6 passed); tests/unit/isolation-policy.test.ts (29 passed)<br>⚠ Critical gap: AppContainer launch adapter, per-desktop session worker and real restricted-user/RDS adversarial test are missing; app-only capture is not isolation |
| ENF-005 | AppLocker/WDAC child-process and executable control | TSplus Remote Access | P1 | **BLOCKED** | 005-application-isolation | docs/WINDOWS_ISOLATION_IMPLEMENTATION.md; tests/unit/isolation-policy-generation.test.ts (13 passed)<br>⚠ Policy generation only; no machine enforcement, deployment, signing or effective-policy readback |
| ENF-006 | NTFS ACL / filesystem restrictions and Open/Save dialog safety | TSplus Remote Access | P1 | **BLOCKED** | 005-application-isolation | docs/WINDOWS_ISOLATION_IMPLEMENTATION.md; tests/windows/isolation.test.ts (6 passed)<br>⚠ ACL-only boundary does not isolate the same Windows user; AppContainer/alternate identity and Open/Save dialog authorization are missing |
| ENF-007 | Job Object process-tree lifecycle cleanup | TSplus Remote Access | P1 | **IMPLEMENTED** | 006-windows-host-agent | Job Object kill-on-close plus taskkill fallback<br>⚠ Job object is not a security boundary; real forced-exit test pending |
| ENF-008 | Application-only capture does not show unrelated windows | TSplus Remote Access | P1 | **VERIFIED** | 006-windows-host-agent | Real capture filtered to launched PID window<br>⚠ A child process with its own window is not included; complex apps may be incompatible |
| ENF-009 | Multi-user independent Windows sessions with RDS licensing | TSplus Remote Access | P1 | **BLOCKED** | 005-application-isolation | —<br>⚠ No RDS/VM lab; no licensing bypass |
| ENF-010 | VM isolation for high-risk apps | TSplus Remote Access | P1 | **DISCOVERED** | 005-application-isolation | —<br>⚠ Design not implemented |
| HOST-001 | Host enrollment with one-time token and Ed25519 key | TSplus Remote Access | P1 | **VERIFIED** | 006-windows-host-agent | Real host enrolled; private key stays local and is stored at rest rather than plaintext in config<br>⚠ Token shown once; no automatic rotation UI; Windows ACL hardening still installer-dependent |
| HOST-002 | Agent authenticated WebSocket and reconnect | TSplus Remote Access | P1 | **VERIFIED** | 006-windows-host-agent | Signed handshake; reconnect observed during API restarts; malformed control/input messages are rejected<br>⚠ Single control-plane instance |
| HOST-003 | Approved process launch | TSplus Remote Access | P1 | **VERIFIED** | 006-windows-host-agent | Real App_A/App_B launched<br>⚠ Single-instance app process reuse can fail window discovery |
| HOST-004 | App-only JPEG frame capture | TSplus Remote Access | P1 | **VERIFIED** | 006-windows-host-agent | Live Character Map frames at 13–17 FPS on test host<br>⚠ CPU-heavy software JPEG; no WebRTC/hardware encoder |
| HOST-005 | Desktop capture | TSplus Remote Access | P1 | **IMPLEMENTED** | 006-windows-host-agent | Primary-monitor path exists; requires desktop app assignment<br>⚠ Not visually verified in this session |
| HOST-006 | Mouse/keyboard/touch input delivery | TSplus Remote Access | P1 | **VERIFIED** | 006-windows-host-agent | Mouse toggled Advanced view; keyboard inserted a character into a real app<br>⚠ No IME/composition perfect handling; mobile touch not device-tested |
| HOST-007 | Text clipboard redirection policy | TSplus Remote Access | P1 | **TESTED** | 006-windows-host-agent | tests/integration/host-binding.test.ts (1 passed: clipboard text from a foreign host is dropped, owning host accepted)<br>⚠ PowerShell clipboard bridge; no image/file clipboard; full browser clipboard E2E pending |
| HOST-008 | Installed-application inventory | TSplus Remote Access | P1 | **TESTED** | 006-windows-host-agent | Registry scan returns verified executable paths<br>⚠ Real scan not run in automated test; UWP apps incomplete |
| HOST-009 | Windows service + per-user session worker | TSplus Remote Access | P1 | **BLOCKED** | 006-windows-host-agent | installer/windows/README.md; installer/windows/BUILD_EVIDENCE.md<br>⚠ Service packaging only; no clean-VM service install/start/stop/enroll test; agent still runs as one interactive user; no per-user session worker |
| HOST-010 | Signed host installer/repair/uninstall | TSplus Remote Access | P1 | **BLOCKED** | 021-installers | installer/windows/README.md; installer/windows/SHA256SUMS; installer/windows/BUILD_EVIDENCE.md<br>⚠ No Authenticode signing/timestamping, clean-VM install/upgrade/repair/uninstall or service start/stop acceptance |
| HOST-011 | Agent heartbeat/last-seen health | TSplus Remote Access | P1 | **TESTED** | 006-windows-host-agent | tests/integration/notifications.test.ts (heartbeat threshold)<br>⚠ Threshold is evaluated by the notification poller; no per-host custom threshold UI beyond settings |
| SES-001 | Session creation and hosting | TSplus Remote Access | P1 | **TESTED** | 007-session-broker | docs.tsplus.net/tsplus (Sessions/Farm)<br>⚠ Single control-plane instance |
| SES-002 | Least-load host selection and weights | TSplus Remote Access | P1 | **TESTED** | 007-session-broker | Sessions/weight ratio, maintenance, pinned host<br>⚠ Only one real host tested |
| SES-003 | Session owner binding and cross-user denial | TSplus Remote Access | P1 | **TESTED** | 007-session-broker | USER_B cannot delete USER_A session; session WS token carries the auth-session id and is rejected after logout<br>⚠ Auth-session expiry is not re-checked on an already-attached socket; no socket/token cap |
| SES-004 | Reconnect after browser/host interruption | TSplus Remote Access | P1 | **IMPLEMENTED** | 007-session-broker | Reconnect endpoint rotates WS token and reattaches<br>⚠ Agent process must survive; no live migration |
| SES-005 | Administrator session termination | TSplus Remote Access | P1 | **TESTED** | 007-session-broker | Admin termination sends terminate to agent and ends DB session<br>⚠ Shadowing not available |
| SES-006 | Session messaging | TSplus Remote Access | P1 | **IMPLEMENTED** | 007-session-broker | Message delivered to connected browser, audited<br>⚠ Not E2E tested |
| SES-007 | Session shadowing with consent/notification | TSplus Remote Access | P1 | **TESTED** | 015-advanced-security | tests/unit/session-shadow-policy.test.ts; tests/integration/session-shadowing.test.ts; real agent session: observer ready, 77 KB frame delivered, observer input refused, audit chain requested/started/input_denied/ended<br>⚠ Notification-first: the owner is notified and can stop it, but there is no pre-attach approval prompt; max 2 observers; process-local socket registry (single control-plane instance); no recording of observed sessions |
| SES-008 | Session recording | TSplus Remote Access | P1 | **TESTED** | 015-advanced-security | docs/SESSION_RECORDING.md; tests/integration/recording.test.ts (1 passed)<br>⚠ Evidence-rate only; admin UI E2E not automated; no shadowing; local storage/retention; privacy/consent is deployment responsibility |
| SES-009 | Idle/max duration sweeper | TSplus Remote Access | P1 | **VERIFIED** | 007-session-broker | Real session ended on idle timeout<br>⚠ 30s sweep granularity |
| SES-010 | Sticky sessions / new-session failover | TSplus Remote Access | P1 | **IN_PROGRESS** | 017-server-farm | —<br>⚠ No gateway failover or live migration; reconnect only |
| TR-001 | Authenticated WebSocket JPEG/WebP frame transport | TSplus Remote Access | P1 | **VERIFIED** | 009-webrtc-transport | Real frames rendered in Chrome<br>⚠ Not RDP/WebRTC; proxy adds Node hop |
| TR-002 | Adaptive quality/FPS/scale and backpressure | TSplus Remote Access | P1 | **TESTED** | 009-webrtc-transport | tests/unit/adaptive-quality.test.ts; tests/unit/agent-hub-backpressure.test.ts; real agent session: congested client stepped 30/65 -> 23/55 -> 15/50 -> 15/45/x0.75<br>⚠ Signal is send-side socket backlog only: no RTT/loss/fairness feedback, JPEG only, and no P95 input-to-photon benchmark |
| TR-003 | HTML5 RDP-compatible browser client | TSplus Remote Access | P1 | **BLOCKED** | 008-rdp-transport | docs.tsplus.net/tsplus (HTML5 client)<br>⚠ Our browser client uses the native frame transport, not RDP |
| TR-004 | Browser session resolution/DPI scaling | TSplus Remote Access | P1 | **IMPLEMENTED** | 010-web-client | docs.tsplus.net/tsplus/html5-client-mobile-devices-resolution<br>⚠ No explicit server-side DPI negotiation yet |
| TR-005 | Native WebRTC media/input transport | TSplus Remote Access | P1 | **BLOCKED** | 009-webrtc-transport | —<br>⚠ Not implemented |
| TR-006 | Audio output redirection | TSplus Remote Access | P1 | **BLOCKED** | 013-file-redirection | —<br>⚠ Not implemented |
| TR-007 | Microphone redirection | TSplus Remote Access | P1 | **BLOCKED** | 013-file-redirection | —<br>⚠ Not implemented |
| TR-008 | Multi-monitor support | TSplus Remote Access | P1 | **BLOCKED** | 010-web-client | —<br>⚠ Primary monitor only |
| TR-009 | Touch gestures and mobile virtual keyboard | TSplus Remote Access | P1 | **IMPLEMENTED** | 010-web-client | Pointer events and text input panel implemented<br>⚠ Not tested on physical mobile; no pinch-zoom |
| TR-010 | Connection quality/latency/FPS indicators | TSplus Remote Access | P1 | **VERIFIED** | 010-web-client | FPS, bandwidth and ping latency visible in real session<br>⚠ Latency is network RTT, not true input-to-photon |
| UI-001 | Persian-first RTL portal | TSplus Remote Access | P1 | **VERIFIED** | 010-web-client | docs.tsplus.net changelog: completed Persian AdminTool translation; VibeFarsi MCP<br>⚠ Some English page copy partial |
| UI-002 | English LTR interface option | TSplus Remote Access | P1 | **IMPLEMENTED** | 010-web-client | Locale switch adjusts lang/dir and navigation strings<br>⚠ Admin detail copy not fully translated |
| UI-003 | Light/dark themes | TSplus Remote Access | P1 | **IMPLEMENTED** | 010-web-client | Lapis and light token sets; persisted<br>⚠ Contrast audit pending |
| UI-004 | Responsive mobile layout | TSplus Remote Access | P1 | **IMPLEMENTED** | 010-web-client | Responsive grids/drawers implemented<br>⚠ No physical mobile test |
| UI-005 | PWA install/offline shell | TSplus Remote Access | P1 | **IMPLEMENTED** | 010-web-client | Manifest and service worker shipped<br>⚠ Install prompt not tested; offline only shell |
| UI-006 | Application portal catalog/search/categories/favorites | TSplus Remote Access | P1 | **VERIFIED** | 010-web-client | Playwright: admin creates user/app/assignment, user sees only the assigned tile and no admin control<br>⚠ Favorites E2E pending |
| UI-007 | Active sessions/reconnect controls | TSplus Remote Access | P1 | **VERIFIED** | 010-web-client | Real session displayed, reconnect opened live canvas<br>⚠ Reconnect after host restart not verified |
| UI-008 | Admin center modules (users/groups/apps/hosts/sessions/audit/security/reports/settings/monitoring) | TSplus Remote Access | P1 | **IMPLEMENTED** | 012-admin-center | All pages call real APIs; build succeeds; manual screenshots<br>⚠ Not all mutations E2E automated; role editor limited |
| UI-009 | Web portal customization/branding | TSplus Remote Access | P1 | **IMPLEMENTED** | 012-admin-center | docs.tsplus.net/tsplus/webportal-customization<br>⚠ Custom domain and full page templates not implemented |
| UI-010 | Maintenance mode / announcements | TSplus Remote Access | P1 | **IMPLEMENTED** | 012-admin-center | Maintenance blocks non-super-admin launches; announcement shown<br>⚠ Not E2E tested |
| UI-011 | Accessibility (keyboard/focus/labels/validation) | TSplus Remote Access | P1 | **IN_PROGRESS** | 024-production-hardening | Axe WCAG 2.2 A/AA: 0 serious/critical on login, admin overview, portal (dark/light, desktop+mobile), dialog focus trap and canvas keyboard capture<br>⚠ Supplemental admin-route sweep skipped; no screen-reader or physical-device audit; one mobile contrast incomplete manually checked |
| UI-012 | TSplus Web App / PWA native-like client | TSplus Remote Access | P1 | **IMPLEMENTED** | 010-web-client | docs.tsplus.net/tsplus/web-app<br>⚠ Not packaged as store app |
| SEC-001 | Brute-force protection / progressive lockout | TSplus Advanced Security | P1 | **TESTED** | 015-advanced-security | TSplus Advanced Security docs; local implementation<br>⚠ No global distributed rate limiter/Redis |
| SEC-002 | IP blocking/allowlist/denylist | TSplus Advanced Security | P1 | **TESTED** | 015-advanced-security | docs/NETWORK_ACCESS_CONTROL.md; migration 011_ip_denials.sql<br>⚠ Not a host firewall; Windows Firewall integration is separate; no connection-flood limiter or honeypot listener yet |
| SEC-003 | Geographic access policies | TSplus Advanced Security | P1 | **TESTED** | 015-advanced-security | docs/NETWORK_ACCESS_CONTROL.md; real DB-IP Lite 2026-12 manual probe<br>⚠ Real licensed MMDB is operator-supplied; no bundled data; P-025 environment gate remains |
| SEC-004 | Working-hours restrictions | TSplus Advanced Security | P1 | **TESTED** | 015-advanced-security | docs/WORKING_HOURS.md; migration 010_access_windows.sql<br>⚠ Application tiles stay listed outside hours (launch is enforced); an already-running session is closed on reconnect, not by a clock sweep; one explicit IANA timezone per window; not an OS isolation boundary |
| SEC-005 | Trusted device policies | TSplus Advanced Security | P1 | **BLOCKED** | 015-advanced-security | —<br>⚠ Not implemented |
| SEC-006 | Ransomware risk mitigation / EDR | TSplus Advanced Security | P1 | **BLOCKED** | 015-advanced-security | —<br>⚠ No false guarantee; not implemented |
| SEC-007 | Windows Firewall integration | TSplus Advanced Security | P1 | **BLOCKED** | 015-advanced-security | —<br>⚠ Not modifying production firewall |
| SEC-008 | TLS/HTTPS/WSS deployment | TSplus Remote Access | P1 | **IMPLEMENTED** | 016-gateway | Documented; cookie Secure in production<br>⚠ No built-in certificate manager/TLS server |
| SEC-009 | CSP, Helmet, secure cookie flags, CSRF | TSplus Remote Access | P1 | **TESTED** | 024-production-hardening | Helmet CSP; HttpOnly/SameSite verified; CSRF enforced<br>⚠ Full CSP review pending |
| SEC-010 | Structured audit/security events | TSplus Remote Access | P1 | **TESTED** | 018-monitoring | Denied launches, logins, mutations audited<br>⚠ No SIEM/webhook export yet |
| SEC-011 | SQL injection / IDOR / auth bypass tests | TSplus Remote Access | P1 | **TESTED** | 024-production-hardening | SQLi login rejected; cross-user session denied; CSRF enforced<br>⚠ No full penetration test |
| SEC-012 | Signed update verification | TSplus Remote Access | P1 | **BLOCKED** | 020-update-system | —<br>⚠ Not implemented |
| SEC-013 | SBOM and dependency security scan | TSplus Remote Access | P1 | **IN_PROGRESS** | 024-production-hardening | CycloneDX 1.5 SBOM (119 production components, lockfile SHA-256 embedded) + license inventory; pnpm audit --prod reports 0 advisories / 183 production deps at point-in-time<br>⚠ Point-in-time only; no maintained CI CVE programme or independent penetration test |
| SEC-014 | 2FA web portal parity | TSplus Two-Factor Authentication | P1 | **TESTED** | 002-identity-authentication | docs.tsplus.net/tsplus/twofactorauthentication<br>⚠ No SMS/email provider; no AD password change integration |
| OPS-001 | Health endpoint and agent count | TSplus Remote Access | P1 | **IMPLEMENTED** | 018-monitoring | Live DB + hub health |
| OPS-002 | Prometheus metrics | TSplus Remote Access | P1 | **IMPLEMENTED** | 018-monitoring | Live counts emitted<br>⚠ No OpenTelemetry |
| OPS-003 | Usage reports and CSV export | TSplus Remote Access | P1 | **IMPLEMENTED** | 018-monitoring | Queries real sessions; CSV with BOM<br>⚠ No PDF export |
| OPS-004 | Configuration export (secrets excluded) | TSplus Remote Access | P1 | **IMPLEMENTED** | 019-backup-recovery | JSON export without hashes/MFA/enrollment tokens<br>⚠ No import yet |
| OPS-005 | Database backup/restore automation | TSplus Remote Access | P1 | **TESTED** | 019-backup-recovery | backup/restore test verified users/apps/audit/migrations in a throwaway DB<br>⚠ Encryption/retention/scheduled automation still pending |
| OPS-006 | Server farm/gateway management | TSplus Remote Access | P1 | **IN_PROGRESS** | 016-gateway;017-server-farm | Host registry/routing works; no gateway redundancy<br>⚠ No central farm sync/live migration |
| OPS-007 | Alerts and notifications | TSplus Remote Access | P1 | **TESTED** | 018-monitoring | tests/integration/smtp-sink.test.ts; tests/integration/notifications.test.ts<br>⚠ Operator SMTP/webhook credentials are external; no retry/backoff queue or delivery receipts; no DKIM/SPF automation |
| OPS-008 | Session audit CSV export | TSplus Remote Access | P1 | **IMPLEMENTED** | 018-monitoring | CSV export of session history<br>⚠ No scheduled daily export |
| PERF-001 | Measured WebSocket transport FPS/bandwidth/latency | TSplus Remote Access | P1 | **VERIFIED** | 022-performance-optimization | 13–17 FPS observed on 2-core host for a small window; 2.0 MB/s<br>⚠ No RDP/WebRTC comparison; no controlled network matrix |
| PERF-002 | P95 input-to-display latency benchmark | Product requirement | P1 | **BLOCKED** | 022-performance-optimization | —<br>⚠ No instrumented RDP/TSplus baseline/VM |
| PERF-003 | WebRTC/native codec benchmarks | TSplus Remote Access | P1 | **BLOCKED** | 022-performance-optimization | —<br>⚠ No WebRTC implementation |
| COMP-001 | Windows 10/11 host process launch/capture/input | TSplus Remote Access | P1 | **VERIFIED** | 023-compatibility | Windows 11 Pro build 22000 test host<br>⚠ Windows Server/other builds not tested |
| COMP-002 | Chrome browser session | TSplus Remote Access | P1 | **VERIFIED** | 023-compatibility | Chrome real session/frames/input<br>⚠ Edge/Firefox/Safari not tested |
| COMP-003 | Win32 applications (.NET/WPF/Office/Electron apps) | TSplus Remote Access | P1 | **IN_PROGRESS** | 023-compatibility | Classic Win32 Character Map verified<br>⚠ Office/.NET/WPF/Electron/single-instance matrix incomplete |
| COMP-004 | Windows Server/RDS compatibility | TSplus Remote Access | P1 | **BLOCKED** | 023-compatibility | —<br>⚠ No Server/RDS test environment |
| REF-005 | Universal/virtual printer | TSplus Remote Access | P1 | **BLOCKED** | 014-printing | docs.tsplus.net/tsplus/universal-printer |
| REF-006 | File transfer | TSplus Remote Access | P1 | **IN_PROGRESS** | 013-file-redirection | docs.tsplus.net/tsplus/file-transfer; docs/FILE_TRANSFER.md<br>⚠ Not drive redirection; no virtual drive/drive letters, malware/DLP, preview, resume/cancel or shared spool |
| REF-007 | Secured folder sharing / client-side file open | TSplus Remote Access | P1 | **BLOCKED** | 013-file-redirection | — |
| REF-008 | Webcam bridge / audio redirection | TSplus Remote Access | P1 | **BLOCKED** | 013-file-redirection | — |
| REF-009 | Farm/gateway/load balancing/logon ticket | TSplus Remote Access | P1 | **IN_PROGRESS** | 016-gateway;017-server-farm | docs.tsplus.net/tsplus/farm-overview<br>⚠ Host registry/least-load selection; no gateway redundancy/farm sync |
| FILE-001 | Server-mediated session file transfer (upload/download) with policy enforcement | TSplus Remote Access | P1 | **TESTED** | 004-application-publishing | docs/FILE_TRANSFER.md; 6 integration + 12 unit + 1 real-Windows filesystem smoke<br>⚠ No drive redirection, malware/DLP/content scanning, file preview, resumable/cancel, admin transfer browser, per-org quota, shared spool/HA or real-application file-dialog acceptance |
| REF-010 | HTML5 clipboard/file transfer/audio | TSplus Remote Access | P1 | **IN_PROGRESS** | 008-rdp-transport;013-file-redirection | —<br>⚠ Text clipboard and server-mediated session file transfer exist; no audio redirection, drive redirection or full HTML5 parity |
| REF-011 | AD SSO / SAML portal / Web Credentials | TSplus Remote Access | P1 | **BLOCKED** | 002-identity-authentication | — |
| REF-012 | Session audit CSV journal | TSplus Remote Access | P1 | **IMPLEMENTED** | 018-monitoring | —<br>⚠ On-demand CSV, not daily scheduled journal |
| REF-013 | Phone-to-session / mobile app / web app | TSplus Remote Access | P1 | **IN_PROGRESS** | 010-web-client | —<br>⚠ PWA only; no native mobile app/QR flow |
| REF-014 | Advanced Security IP/geo/trusted device/hours/ransomware/firewall parity | TSplus Advanced Security | P1 | **BLOCKED** | 015-advanced-security | Advanced Security 7.5 product docs |
| REF-015 | Remote support and server monitoring products | TSplus Remote Access | P1 | **NOT_APPLICABLE** | 025-reference-parity-validation | —<br>⚠ Separate products by design; only integration research remains |
| REF-016 | Multi-user concurrent Windows sessions / RDS licensing parity | TSplus Remote Access | P1 | **BLOCKED** | 005-application-isolation | — |
| REF-017 | Electron client/admin equivalents | TSplus Remote Access | P1 | **IN_PROGRESS** | 011-electron-client | sandboxed Electron shell (contextIsolation, sandbox, no nodeIntegration) + source E2E; unsigned NSIS/portable built<br>⚠ Code signing, auto-update/rollback, full admin/native multi-window/printing parity and host-agent MSI/service still incomplete |
| REF-018 | Installers / signed updates / rollback | TSplus Remote Access | P1 | **IN_PROGRESS** | 020-update-system;021-installers | installer/windows/README.md; installer/windows/BUILD_EVIDENCE.md; installer/windows/SHA256SUMS<br>⚠ Unsigned; no clean-VM install, service start/stop, upgrade/rollback, auto-update or Authenticode acceptance |
| REF-019 | Full parity audit against reference product | TSplus Remote Access | P1 | **BLOCKED** | 025-reference-parity-validation | —<br>⚠ Inventory coverage only; runtime analysis blocked |
