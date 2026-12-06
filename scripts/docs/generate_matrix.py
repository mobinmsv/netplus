#!/usr/bin/env python3
"""Generate the single-source feature matrix and traceability exports.

Only evidence-backed statuses are used. BLOCKED stays visible. The TSplus
reference version is the document/changelog baseline; runtime behavior was not
verified because no isolated VM was available.
"""
import csv
import json
from datetime import datetime, timezone
from pathlib import Path

REF = "TSplus Remote Access"
REF_EDITION = "Trial/Enterprise (documented)"
REF_VERSION = "19.50.0.0 (docs v19)"
SEC = "TSplus Advanced Security"
SEC_VERSION = "7.5.0.0"

R = []


def add(**kw):
    row = {
        "id": "",
        "referenceProduct": REF,
        "referenceEdition": REF_EDITION,
        "referenceVersion": REF_VERSION,
        "evidence": "",
        "feature": "",
        "priority": "P1",
        "spec": "",
        "module": "",
        "status": "DISCOVERED",
        "unitTest": "",
        "integrationTest": "",
        "e2eTest": "",
        "securityTest": "",
        "acceptance": "",
        "limitations": "",
        "blocker": "",
        "parity": "",
    }
    row.update(kw)
    R.append(row)


# Reference discovery
add(id="REF-001", referenceProduct=REF, feature="Official trial installer acquisition and metadata (Remote Access)", evidence="research/evidence/reference-products.json; SHA-256 recorded; Authenticode Valid", priority="P0", spec="025-reference-parity-validation", module="research/reference-products/", status="VERIFIED", acceptance="Bootstrapper downloaded, signature verified, hash recorded", limitations="Installer not executed; no runtime feature observation", blocker="B-01", parity="Discovery only")
add(id="REF-002", referenceProduct=SEC, referenceVersion=SEC_VERSION, feature="Official trial installer acquisition and metadata (Advanced Security)", evidence="research/evidence/reference-products.json; SHA-256 33E7...4897; Authenticode Valid", priority="P0", spec="025-reference-parity-validation", module="research/reference-products/", status="VERIFIED", acceptance="Bootstrapper downloaded and verified", limitations="Not installed/analyzed at runtime", blocker="B-01", parity="Discovery only")
add(id="REF-003", referenceProduct=REF, feature="Official documentation and changelog inventory", evidence="research/evidence/tsplus-changelog.html; docs.tsplus.net navigation; v19.50 release 2026-09-22", priority="P0", spec="025-reference-parity-validation", module="research/reports/", status="VERIFIED", acceptance="Feature inventory grounded in official documentation", limitations="Documentation may omit hidden/enterprise-only behavior", parity="Inventory coverage")
add(id="REF-004", referenceProduct=REF, feature="Authorized runtime behavioral analysis in isolated Windows VM", evidence="No VM available (Hyper-V present, no images, 8 GB RAM)", priority="P0", spec="025-reference-parity-validation", module="research/behavioral-analysis/", status="BLOCKED", acceptance="", limitations="Cannot claim runtime parity", blocker="B-01", parity="Blocked")

# Identity/auth
add(id="AUTH-001", referenceProduct="Product requirement", feature="Local portal user accounts and password login", evidence="tests/integration/auth-security.test.ts", spec="002-identity-authentication", module="apps/api/src/auth/service.ts; routes/admin-identity.ts", status="TESTED", unitTest="tests/unit/crypto.test.ts", integrationTest="tests/integration/auth-security.test.ts", securityTest="auth-security.test.ts", acceptance="Login, wrong password, hashing, no secret leakage pass", limitations="No Windows local account linkage yet", parity="Implemented core equivalent")
add(id="AUTH-002", referenceProduct="TSplus Remote Access", feature="Users/groups and role administration", evidence="docs.tsplus.net/tsplus/quickstart-guide (Users and Groups); tests", spec="003-users-groups-rbac", module="admin-identity.ts; UsersPage.tsx; GroupsPage.tsx", status="TESTED", integrationTest="tests/integration/acceptance.test.ts", acceptance="Create/suspend/reset/group membership work; suspension revokes sessions", limitations="No AD sync; role editor UI partial", parity="Core equivalent")
add(id="AUTH-003", referenceProduct="TSplus Remote Access", feature="Password policies, account lockout", evidence="docs.tsplus.net/tsplus/web-lockout; tests", spec="002-identity-authentication", module="auth/service.ts; lib/crypto.ts", status="TESTED", integrationTest="tests/integration/auth-security.test.ts", securityTest="5-failure lockout test", acceptance="5 failures lock account; audit events recorded", limitations="Policy values not per-organization configurable yet", parity="Equivalent core behavior")
add(id="AUTH-004", referenceProduct="TSplus Two-Factor Authentication", feature="TOTP two-factor authentication", evidence="docs.tsplus.net/tsplus/twofactorauthentication; implementation + tests", spec="002-identity-authentication", module="lib/totp.ts; routes/auth.ts; ProfilePage.tsx", status="TESTED", unitTest="tests/unit/crypto.test.ts (RFC vector)", integrationTest="tests/integration/auth-security.test.ts", securityTest="MFA replay + lockout tests", acceptance="Enrollment, login enforcement, replay rejection and MFA lockout pass", limitations="No email/SMS OTP; TOTP only", parity="Partial equivalent")
add(id="AUTH-005", feature="Recovery codes for MFA", priority="P1", spec="002-identity-authentication", module="auth/service.ts; routes/auth.ts", status="TESTED", unitTest="tests/unit/crypto.test.ts (generation)", integrationTest="tests/integration/auth-security.test.ts", acceptance="Ten codes generated once and stored hashed; login accepts a normalised (case/separator-insensitive) code exactly once, rejects replay, audits auth.recovery_code_used and counts wrong codes toward lockout", limitations="No recovery-code regeneration UI test in the browser", parity="Implemented")
add(id="AUTH-006", feature="CSRF protection for cookie sessions", spec="002-identity-authentication", module="auth/context.ts", status="TESTED", integrationTest="acceptance + auth-security", securityTest="CSRF_INVALID test", acceptance="Missing CSRF header rejected", limitations="", parity="Implemented")
add(id="AUTH-007", feature="Immediate session revocation", spec="002-identity-authentication", module="auth/service.ts; admin-identity.ts", status="TESTED", integrationTest="auth-security.test.ts", acceptance="Suspended user's cookie becomes invalid; password reset revokes", limitations="", parity="Implemented")
add(id="AUTH-008", referenceProduct="TSplus Remote Access", feature="Windows local account integration", evidence="docs.tsplus.net/tsplus (TSplus creates local users)", spec="002-identity-authentication", module="", status="DISCOVERED", limitations="Portal identities are separate from Windows execution identities", blocker="", parity="Not implemented")
add(id="AUTH-009", referenceProduct="TSplus Remote Access", feature="Active Directory / LDAP / Entra ID / SAML / OIDC SSO", evidence="docs.tsplus.net/tsplus/enable-windows-integrated-auth; web-portal-with-sso; docs/OIDC_SSO.md; docs/LDAP_AD.md", spec="002-identity-authentication", module="apps/api/src/auth/oidc.ts; apps/api/src/routes/auth-oidc.ts; apps/api/src/auth/directory/ldap.ts; apps/api/src/routes/auth-directory.ts; apps/api/src/routes/admin-directory.ts; apps/web/src/pages/admin/IdentityProvidersPage.tsx; apps/web/src/pages/LoginPage.tsx", status="IN_PROGRESS", unitTest="tests/unit/oidc-config.test.ts (7), ldap-filter.test.ts (15), ldap-config.test.ts (10), ldap-adapter.test.ts (18)", integrationTest="tests/integration/oidc.test.ts (10), directory-auth.test.ts (5)", securityTest="OIDC state/nonce/PKCE, wrong issuer/audience/expiry/signature and replay; LDAP RFC 4515 escaping, unique-result search, separate user bind, AES-GCM bind secret, explicit group-to-role mapping, no email auto-link, TOTP/lockout refusal", acceptance="Generic OIDC Authorization Code + PKCE passes against a loopback mock IdP; LDAP/AD simple-bind login, admin config, group-to-role mapping and JIT provisioning pass against an injected fake directory client (5 integration + 43 unit); SAML and real-AD acceptance remain absent", limitations="No SAML, Entra-specific claims, Kerberos/WIA, nested or primary AD groups, directory MFA step-up or real AD/Entra acceptance; single-org resolution", blocker="B-08 (SAML and real-AD acceptance only)", parity="Partial")
add(id="AUTH-010", referenceProduct=SEC, feature="WebAuthn / passkeys", spec="002-identity-authentication;015-advanced-security", module="apps/api/src/auth/webauthn.ts; apps/api/src/routes/auth-webauthn.ts; apps/web/src/lib/webauthn.ts; apps/web/src/pages/LoginPage.tsx; apps/web/src/pages/ProfilePage.tsx", status="TESTED", unitTest="tests/unit/webauthn-config.test.ts (5 passed)", integrationTest="tests/integration/webauthn.test.ts (9 passed)", e2eTest="tests/e2e/webauthn.spec.ts (Chromium CDP virtual authenticator, 1 passed)", securityTest="challenge replay, counter regression, origin/RP binding, CSRF, disabled/locked account, secret-leak checks", evidence="9 integration + 5 unit with real ES256 soft authenticator + 1 CDP virtual-authenticator E2E; docs/WEBAUTHN.md", acceptance="Registration/login/challenge replay/counter/CSRF/disabled account; passkey remove; virtual authenticator only", limitations="Physical authenticator/platform passkey, attestation/MDS trust policy, conditional UI and admin revocation of other users' passkeys not tested", blocker="", parity="Partial")
add(id="AUTH-011", feature="Helpdesk/security/auditor roles", spec="003-users-groups-rbac", module="packages/shared/src/permissions.ts; seed", status="IMPLEMENTED", integrationTest="role-based accesses in tests; rbac-escalation.test.ts", securityTest="delegated-admin cannot self-elevate or manage higher roles", acceptance="Seeded roles and permission checks exist; delegated administrators cannot grant permissions beyond their own", limitations="Custom role management UI limited", parity="Implemented")
add(id="AUTH-012", feature="Per-organization tenant isolation", spec="003-users-groups-rbac", module="schema org_id + scoped queries", status="IMPLEMENTED", acceptance="All control-plane queries are org-scoped", limitations="No multi-tenant onboarding UI; single seeded org", parity="Partial")

# Application publishing
add(id="PUB-001", referenceProduct=REF, feature="Application publishing via AdminTool (Apps)", evidence="docs.tsplus.net/tsplus/application-publishing", spec="004-application-publishing", module="routes/admin-applications.ts; ApplicationEditorPage.tsx", status="TESTED", integrationTest="acceptance.test.ts; application-patch.test.ts", acceptance="Create/edit/disable/delete applications with real DB persists; PATCH preserves unspecified security fields", limitations="No signed app package format; path based", parity="Core equivalent")
add(id="PUB-002", referenceProduct=REF, feature="Publish applications to individual users", evidence="docs.tsplus.net/tsplus/assigning-applications-to-users-or-groups", spec="004-application-publishing", module="application_assignments", status="TESTED", unitTest="tests/unit/access.test.ts", integrationTest="acceptance.test.ts", securityTest="A cannot launch B", acceptance="USER_A sees only App_A", limitations="", parity="Equivalent core behavior")
add(id="PUB-003", referenceProduct=REF, feature="Publish applications to groups", spec="004-application-publishing", module="application_assignments", status="TESTED", unitTest="tests/unit/access.test.ts", acceptance="Group membership grants access; removal revokes", limitations="Group assignment E2E not in browser test yet", parity="Equivalent core behavior")
add(id="PUB-004", feature="Explicit deny precedence", spec="004-application-publishing", module="packages/shared/src/access.ts", status="TESTED", unitTest="tests/unit/access.test.ts", securityTest="deny-over-allow test", acceptance="Group deny beats user allow", limitations="", parity="Implemented")
add(id="PUB-005", feature="Effective access preview", spec="004-application-publishing", module="admin-applications.ts; editor UI", status="IMPLEMENTED", acceptance="API returns allow/reason/policy; UI displays", limitations="No E2E screenshot assertion", parity="Implemented")
add(id="PUB-006", feature="Application categories, search, favorites", spec="010-web-client", module="PortalPage.tsx; user_preferences", status="IMPLEMENTED", acceptance="Portal search/category/favorites persist", limitations="Favorites E2E not automated", parity="Implemented")
add(id="PUB-007", feature="Application icon/display metadata", spec="004-application-publishing", module="admin-applications.ts; services/app-icon.ts; portal.ts", status="IMPLEMENTED", acceptance="Safe data/https icon URL support; best-effort original EXE icon extracted and served for portal tiles and desktop icons", limitations="Icon extraction only when the published executable exists on the control-plane host (single-host deployments); no unit test of the extractor itself; falls back to the configured icon or a letter tile", parity="Equivalent core behavior")
add(id="PUB-008", feature="Command-line arguments/environment/working directory", spec="004-application-publishing", module="ApplicationEditorPage.tsx; host-agent/process.ts", status="IMPLEMENTED", acceptance="Fixed admin values only; no user-supplied path/args", limitations="No signature/hash pinning of executable yet", parity="Equivalent core behavior")
add(id="PUB-009", feature="Schedules and availability windows", spec="004-application-publishing", module="access.ts", status="TESTED", unitTest="tests/unit/access.test.ts", integrationTest="schedule-enforcement.test.ts", acceptance="Timezone and overnight windows evaluated; reconnect refused and live session terminated after schedule exclusion", limitations="UI schedule editor not E2E tested", parity="Implemented")
add(id="PUB-010", feature="Per-user/application policy overrides (clipboard/file/print)", spec="004-application-publishing", module="access.ts; gateway.ts", status="TESTED", unitTest="tests/unit/access.test.ts", acceptance="Overrides tighten only; clipboard enforced server-side", limitations="File/print/audio policies are not enforced because those features are blocked", parity="Partial")
add(id="PUB-011", feature="Application inventory discovery", spec="004-application-publishing", module="inventory.ts; hosts.ts", status="TESTED", integrationTest="acceptance.test.ts inventory scan", acceptance="Agent returns registry apps; admin scans", limitations="DisplayIcon only; no UWP/Store complete discovery", parity="Partial")
add(id="PUB-012", feature="Instance limits, session/idle timeout, revoke active sessions", spec="007-session-broker", module="sessions.ts", status="TESTED", integrationTest="acceptance.test.ts revocation; instance-limit.test.ts concurrent launches", acceptance="Assignment removal terminates live session; idle timeout observed on real host; instance-limit check serialized per user+app (concurrent test: one 201, one 409)", limitations="Timeout sweeper coarse 30s; no load test beyond two concurrent launches", parity="Implemented")
add(id="PUB-013", referenceProduct=REF, feature="RemoteApp-style seamless application window", evidence="docs.tsplus.net/tsplus/remoteapp-seamless-connection-clients", spec="010-web-client", module="host-agent capture + browser canvas", status="VERIFIED", acceptance="Real Character Map window captured and displayed app-only", limitations="Single window surface; separate child-process popups may not be captured", parity="Approximation, not native RemoteApp")
add(id="PUB-014", feature="Full desktop publishing as separate authorized application", spec="004-application-publishing", module="applications.kind=desktop; host-agent capture", status="IMPLEMENTED", integrationTest="desktop denied to USER_A", acceptance="Desktop access requires explicit assignment", limitations="Real desktop capture path not visually verified yet", parity="Implemented core")

# Isolation/enforcement
add(id="ENF-001", feature="Server-side launch authorization (defense in depth)", spec="005-application-isolation", module="services/authorization.ts; sessions.ts", status="TESTED", unitTest="access.test.ts", integrationTest="acceptance.test.ts", securityTest="direct API bypass; assignment override enforced at launch", acceptance="Direct API and modified client cannot bypass assignment; launch uses the tightened effective decision policy (assignment overrides), not the base app policy", limitations="", parity="Implemented")
add(id="ENF-002", feature="Signed short-lived one-time launch authorization", spec="005-application-isolation", module="lib/crypto.ts; host-agent/token.ts", status="TESTED", unitTest="crypto.test.ts; jti-store.test.ts", integrationTest="fake agent verifies claims", securityTest="tamper/expiry tests", acceptance="Ticket bound to user/session/app/host and expiry; JTI replay rejected; replay store has pruning tests", limitations="In-memory/process-local replay state; no cross-instance shared store claimed", parity="Implemented")
add(id="ENF-003", feature="Host agent verifies ticket and pinned control key", spec="006-windows-host-agent", module="host-agent/agent.ts", status="VERIFIED", acceptance="Real host launched only after valid signed ticket", limitations="No formal key rotation flow", parity="Implemented")
add(id="ENF-004", feature="OS-level restricted session/desktop/shell isolation", spec="005-application-isolation", module="apps/host-agent/src/appcontainer.ts; apps/host-agent/src/isolation.ts; apps/host-agent/src/agent.ts; apps/api/src/services/isolation.ts; packages/shared/src/isolation.ts", status="IN_PROGRESS", evidence="docs/APPCONTAINER_ISOLATION.md (end-to-end section); tests/windows/appcontainer.test.ts (4 passed, opt-in: token, capability, visible window, adversarial probe); tests/unit/agent-appcontainer-cleanup.test.ts (2 passed); tests/unit/appcontainer-policy.test.ts; tests/windows/isolation.test.ts (6 passed)", unitTest="tests/unit/agent-appcontainer-cleanup.test.ts; tests/unit/appcontainer-policy.test.ts", securityTest="tests/windows/appcontainer.test.ts (opt-in, Windows host); fail-closed API/agent gate", acceptance="Restricted application launches run inside the measured AppContainer boundary when health reports it, fail closed otherwise, and delete the per-launch profile; a real portal launch captured a frame. Full OS desktop/shell isolation, per-desktop worker and restricted-user/RDS adversarial acceptance are NOT met", limitations="AppContainer runs on the interactive desktop and only for compatible executables (winver/mmc work; charmap/notepad/mspaint/regedit do not); no per-desktop session worker; app-only capture is not isolation", blocker="B-05", parity="Partial: enforced file boundary for compatible apps")
add(id="ENF-005", feature="AppLocker/WDAC child-process and executable control", spec="005-application-isolation", module="apps/host-agent/src/isolation-policy.ts; apps/host-agent/src/isolation.ts", status="BLOCKED", evidence="docs/WINDOWS_ISOLATION_IMPLEMENTATION.md; tests/unit/isolation-policy-generation.test.ts (13 passed); tests/unit/isolation-effective-policy.test.ts (7 passed)", unitTest="tests/unit/isolation-policy-generation.test.ts (13), isolation-effective-policy.test.ts (7)", acceptance="AppLocker XML/WDAC intent documents are generated and validated; the machine effective AppLocker policy is read back through Get-AppLockerPolicy -Effective and compared (empty -> not-configured, partial or AuditOnly -> invalid, exact Enforced -> validated). Readback returned not-configured on this host. No policy is applied or deployed", limitations="Readback only; no machine enforcement, policy deployment or signing. Child-process control is not active until an administrator deploys a policy in an isolated lab; WDAC readback needs elevation and is not probed", blocker="B-05", parity="Source only")
add(id="ENF-006", feature="NTFS ACL / filesystem restrictions and Open/Save dialog safety", spec="005-application-isolation", module="apps/host-agent/src/appcontainer.ts (session-directory DACL); apps/host-agent/src/isolation.ts (session-directory DACL provisioning)", status="IN_PROGRESS", evidence="docs/APPCONTAINER_ISOLATION.md; tests/windows/appcontainer.test.ts (outside read/write denied); tests/windows/isolation.test.ts (6 passed)", unitTest="tests/windows/appcontainer.test.ts (opt-in)", acceptance="Restricted launches use a real AppContainer file boundary with a runtime-verified protected DACL on the session directory; the ACL-only fallback does not isolate the same Windows user; Open/Save dialog authorization is not separately verified", limitations="Only AppContainer launches provide a per-session file boundary; the lab ACL-only fallback shares the user SID; Open/Save dialogs and same-user access outside the directory remain unverified", blocker="B-05", parity="Partial")
add(id="ENF-007", feature="Job Object process-tree lifecycle cleanup", spec="006-windows-host-agent", module="host-agent/process.ts", status="IMPLEMENTED", acceptance="Job Object kill-on-close plus taskkill fallback", limitations="Job object is not a security boundary; real forced-exit test pending", parity="Implemented")
add(id="ENF-008", feature="Application-only capture does not show unrelated windows", spec="006-windows-host-agent", module="host-agent/capture.ts", status="VERIFIED", acceptance="Real capture filtered to launched PID window", limitations="A child process with its own window is not included; complex apps may be incompatible", parity="Privacy control only")
add(id="ENF-009", feature="Multi-user independent Windows sessions with RDS licensing", spec="005-application-isolation", module="", status="BLOCKED", limitations="No RDS/VM lab; no licensing bypass", blocker="B-06", parity="Missing")
add(id="ENF-010", feature="VM isolation for high-risk apps", spec="005-application-isolation", module="", status="DISCOVERED", limitations="Design not implemented", parity="Missing")

# Host agent
add(id="HOST-001", referenceProduct=REF, feature="Host enrollment with one-time token and Ed25519 key", spec="006-windows-host-agent", module="routes/hosts.ts; config.ts", status="VERIFIED", unitTest="agent-config-secrets.test.ts", integrationTest="FakeAgent enrollment; real enrollment", acceptance="Real host enrolled; private key stays local and is stored at rest rather than plaintext in config", limitations="Token shown once; no automatic rotation UI; Windows ACL hardening still installer-dependent", parity="Implemented")
add(id="HOST-002", feature="Agent authenticated WebSocket and reconnect", spec="006-windows-host-agent", module="ws/gateway.ts; agent.ts", status="VERIFIED", unitTest="agent-control-validation.test.ts", integrationTest="ws-validation.test.ts", acceptance="Signed handshake; reconnect observed during API restarts; malformed control/input messages are rejected", limitations="Single control-plane instance", parity="Implemented")
add(id="HOST-003", feature="Approved process launch", spec="006-windows-host-agent", module="process.ts", status="VERIFIED", acceptance="Real App_A/App_B launched", limitations="Single-instance app process reuse can fail window discovery", parity="Implemented core")
add(id="HOST-004", feature="App-only JPEG frame capture", spec="006-windows-host-agent", module="capture.ts", status="VERIFIED", acceptance="Live Character Map frames at 13–17 FPS on test host", limitations="CPU-heavy software JPEG; no WebRTC/hardware encoder", parity="Implemented fallback transport")
add(id="HOST-005", feature="Desktop capture", spec="006-windows-host-agent", module="capture.ts", status="IMPLEMENTED", acceptance="Primary-monitor path exists; requires desktop app assignment", limitations="Not visually verified in this session", parity="Implemented path")
add(id="HOST-006", feature="Mouse/keyboard/touch input delivery", spec="006-windows-host-agent", module="win32.ts; SessionPage.tsx", status="VERIFIED", acceptance="Mouse toggled Advanced view; keyboard inserted a character into a real app", limitations="No IME/composition perfect handling; mobile touch not device-tested", parity="Implemented core")
add(id="HOST-007", feature="Text clipboard redirection policy", spec="006-windows-host-agent", module="win32.ts; gateway.ts; SessionPage.tsx", status="TESTED", integrationTest="host-binding.test.ts", evidence="tests/integration/host-binding.test.ts (1 passed: clipboard text from a foreign host is dropped, owning host accepted)", acceptance="Read/write paths implemented and policy-checked; agent clipboard messages are accepted only from the session's owning host", limitations="PowerShell clipboard bridge; no image/file clipboard; full browser clipboard E2E pending", parity="Partial")
add(id="HOST-008", feature="Installed-application inventory", spec="006-windows-host-agent", module="inventory.ts", status="TESTED", integrationTest="fake inventory scan", acceptance="Registry scan returns verified executable paths", limitations="Real scan not run in automated test; UWP apps incomplete", parity="Partial")
add(id="HOST-009", feature="Windows service + per-user session worker", spec="006-windows-host-agent", module="installer/windows/NetPlus-HostAgent.wxs; installer/windows/scripts/configure-host-agent.ps1", status="BLOCKED", evidence="installer/windows/README.md; installer/windows/BUILD_EVIDENCE.md", acceptance="Unsigned WiX MSI registers a demand-start WinSW service and a separate configure/enroll step; per-user session-worker split is not implemented", limitations="Service packaging only; no clean-VM service install/start/stop/enroll test; agent still runs as one interactive user; no per-user session worker", blocker="B-07", parity="Partial packaging")
add(id="HOST-010", feature="Signed host installer/repair/uninstall", spec="021-installers", module="installer/windows/NetPlus-HostAgent.wxs; installer/windows/build-installers.ps1; installer/windows/scripts/sign-windows-artifacts.ps1", status="BLOCKED", evidence="installer/windows/README.md; installer/windows/SHA256SUMS; installer/windows/BUILD_EVIDENCE.md; docs/CODE_SIGNING.md", acceptance="Signing pipeline rehearsed on copies of the real server EXE, host-agent MSI and beta EXE on 2026-12-07: all three SIGNED_UNTRUSTED_LAB (untrusted, untimestamped); the delivery artifacts themselves remain NotSigned (MSI 379d0096...)", limitations="No CA certificate or RFC3161 timestamp, so no trusted signature; no clean-VM install/upgrade/repair/uninstall or service start/stop acceptance", blocker="B-07", parity="Unsigned build only")
add(id="HOST-011", feature="Agent heartbeat/last-seen health", spec="006-windows-host-agent", module="apps/api/src/services/notifications.ts; gateway.ts", status="TESTED", evidence="tests/integration/notifications.test.ts (heartbeat threshold)", integrationTest="tests/integration/notifications.test.ts (10 passed)", acceptance="Ping/pong and last_seen updates; an offline host crosses the heartbeat threshold and raises one deduplicated alert", limitations="Threshold is evaluated by the notification poller; no per-host custom threshold UI beyond settings", parity="Implemented")

# Sessions/broker
add(id="SES-001", referenceProduct=REF, feature="Session creation and hosting", evidence="docs.tsplus.net/tsplus (Sessions/Farm)", spec="007-session-broker", module="services/sessions.ts", status="TESTED", integrationTest="acceptance.test.ts", acceptance="Launch creates session, fake/real agent transitions to running", limitations="Single control-plane instance", parity="Core equivalent")
add(id="SES-002", feature="Least-load host selection and weights", spec="007-session-broker", module="services/broker.ts", status="TESTED", unitTest="tests/unit/broker.test.ts", acceptance="Sessions/weight ratio, maintenance, pinned host", limitations="Only one real host tested", parity="Implemented")
add(id="SES-003", feature="Session owner binding and cross-user denial", spec="007-session-broker", module="ws/gateway.ts", status="TESTED", integrationTest="acceptance cross-delete; WS token claims; logout rejects old WS token (close 4003)", securityTest="cross-user test; auth-session binding", acceptance="USER_B cannot delete USER_A session; session WS token carries the auth-session id and is rejected after logout", limitations="Auth-session expiry is not re-checked on an already-attached socket; no socket/token cap", parity="Implemented")
add(id="SES-004", feature="Reconnect after browser/host interruption", spec="007-session-broker", module="SessionPage.tsx; sessions.ts", status="IMPLEMENTED", acceptance="Reconnect endpoint rotates WS token and reattaches", limitations="Agent process must survive; no live migration", parity="Implemented core")
add(id="SES-005", feature="Administrator session termination", spec="007-session-broker", module="admin-sessions.ts", status="TESTED", integrationTest="acceptance.test.ts", acceptance="Admin termination sends terminate to agent and ends DB session", limitations="Shadowing not available", parity="Implemented")
add(id="SES-006", feature="Session messaging", spec="007-session-broker", module="admin-sessions.ts; SessionPage", status="TESTED", integrationTest="tests/integration/session-messaging.test.ts", acceptance="Operator message reaches the connected owner socket as a notice, is recorded as a session event and audited; caller without sessions.manage is refused", limitations="No acknowledgement from the user; read-only observers do not receive operator messages", parity="Implemented")
add(id="SES-007", referenceProduct=REF, feature="Session shadowing with consent/notification", evidence="tests/unit/session-shadow-policy.test.ts; tests/integration/session-shadowing.test.ts; real agent session: observer ready, 77 KB frame delivered, observer input refused, audit chain requested/started/input_denied/ended", spec="015-advanced-security", module="services/session-observer.ts; ws/gateway.ts; routes/admin-sessions.ts; SessionObserverPage.tsx; AdminSessionsPage.tsx", status="TESTED", unitTest="tests/unit/session-shadow-policy.test.ts", integrationTest="tests/integration/session-shadowing.test.ts", acceptance="Read-only observer with one-time 60 s ticket and 15 min window; org-scoped; owner notice and instant owner stop; input/clipboard/window/quality refused and audited; start/end/expiry audited; owner disconnect ends observation", limitations="Notification-first: the owner is notified and can stop it, but there is no pre-attach approval prompt; max 2 observers; process-local socket registry (single control-plane instance); no recording of observed sessions", parity="Core equivalent with notification")
add(id="SES-008", referenceProduct=REF, feature="Session recording", spec="015-advanced-security", module="apps/api/src/services/recording.ts; apps/api/src/routes/admin-sessions.ts; apps/web/src/pages/admin/AdminSessionsPage.tsx", status="TESTED", evidence="docs/SESSION_RECORDING.md; tests/integration/recording.test.ts (1 passed)", integrationTest="tests/integration/recording.test.ts", securityTest="effective-policy opt-in, owner-only admin list/download, disabled policy stores nothing, frame host binding", acceptance="Opt-in effective policy records throttled frames; admin list/download; disabled policy records nothing; recording view is audited", limitations="Evidence-rate only; admin UI E2E not automated; no shadowing; local storage/retention; privacy/consent is deployment responsibility", blocker="B-11", parity="Partial")
add(id="SES-009", feature="Idle/max duration sweeper", spec="007-session-broker", module="services/sessions.ts", status="VERIFIED", acceptance="Real session ended on idle timeout", limitations="30s sweep granularity", parity="Implemented")
add(id="SES-010", feature="Sticky sessions / new-session failover", spec="017-server-farm", module="sessions host_id", status="IN_PROGRESS", limitations="No gateway failover or live migration; reconnect only", parity="Partial")

# Transport
add(id="TR-001", feature="Authenticated WebSocket JPEG/WebP frame transport", spec="009-webrtc-transport", module="gateway.ts; SessionPage.tsx; capture.ts", status="VERIFIED", acceptance="Real frames rendered in Chrome", limitations="Not RDP/WebRTC; proxy adds Node hop", parity="Secure fallback transport")
add(id="TR-002", feature="Adaptive quality/FPS/scale and backpressure", evidence="tests/unit/adaptive-quality.test.ts; tests/unit/agent-hub-backpressure.test.ts; real agent session: congested client stepped 30/65 -> 23/55 -> 15/50 -> 15/45/x0.75", spec="009-webrtc-transport", module="services/adaptive-quality.ts; agent-hub.ts; ws/gateway.ts; SessionPage.tsx", status="TESTED", unitTest="tests/unit/adaptive-quality.test.ts; tests/unit/agent-hub-backpressure.test.ts", acceptance="Browser preset is the ceiling; control plane steps down when >20% of frames are skipped by a backed-up client socket and back up after two clean 5 s windows; UI shows auto", limitations="Signal is send-side socket backlog only: no RTT/loss/fairness feedback, JPEG only, and no P95 input-to-photon benchmark", parity="Basic adaptation")
add(id="TR-003", referenceProduct=REF, feature="HTML5 RDP-compatible browser client", evidence="docs.tsplus.net/tsplus (HTML5 client)", spec="008-rdp-transport", module="apps/web/src/pages/RdpSessionPage.tsx; apps/api/src/transport/rdp-gateway/; apps/api/src/routes/rdp.ts", status="IN_PROGRESS", e2eTest="18 RDP transport tests; real guacd not installed, RDP_GATEWAY_ENABLED defaults false", acceptance="Guacamole tunnel client and gateway are implemented; not exercised against a real guacd in this environment", limitations="Unproven against a live guacd/RDP host; the default portal transport remains the native captured-frame WebSocket", blocker="B-02", parity="Implemented but unverified; native frame transport is the shipping path")
add(id="TR-004", referenceProduct=REF, feature="Browser session resolution/DPI scaling", evidence="docs.tsplus.net/tsplus/html5-client-mobile-devices-resolution", spec="010-web-client", module="SessionPage.tsx", status="IMPLEMENTED", acceptance="Canvas object-fit containment and normalized input mapping", limitations="No explicit server-side DPI negotiation yet", parity="Partial")
add(id="TR-005", feature="Native WebRTC media/input transport", spec="009-webrtc-transport", module="", status="BLOCKED", limitations="Not implemented", blocker="B-03", parity="Missing")
add(id="TR-006", feature="Audio output redirection", spec="013-file-redirection", module="", status="BLOCKED", limitations="Not implemented", blocker="B-13", parity="Missing")
add(id="TR-007", feature="Microphone redirection", spec="013-file-redirection", module="", status="BLOCKED", limitations="Not implemented", blocker="B-13", parity="Missing")
add(id="TR-008", feature="Multi-monitor support", spec="010-web-client", module="SessionPage.tsx; services/display.ts; ws/gateway.ts", status="TESTED", integrationTest="tests/integration/multi-monitor.test.ts", acceptance="Host reports all displays; desktop launch targets a chosen monitor; running session switches monitor without relaunch; malformed/unknown ids and application sessions are refused", limitations="Physical multi-head and per-monitor DPI acceptance not run; guacd/RDP path still denies multiMonitor", parity="Partial")
add(id="TR-009", feature="Touch gestures and mobile virtual keyboard", spec="010-web-client", module="SessionPage.tsx", status="IMPLEMENTED", acceptance="Pointer events and text input panel implemented", limitations="Not tested on physical mobile; no pinch-zoom", parity="Partial")
add(id="TR-010", feature="Connection quality/latency/FPS indicators", spec="010-web-client", module="SessionPage.tsx; agent.ts", status="VERIFIED", acceptance="FPS, bandwidth and ping latency visible in real session", limitations="Latency is network RTT, not true input-to-photon", parity="Implemented")

# Browser/UI
add(id="UI-001", referenceProduct=REF, feature="Persian-first RTL portal", evidence="docs.tsplus.net changelog: completed Persian AdminTool translation; VibeFarsi MCP", spec="010-web-client", module="apps/web; packages/ui", status="VERIFIED", acceptance="Login/portal/admin screens visually verified in Chrome RTL", limitations="Some English page copy partial", parity="Design/product equivalent")
add(id="UI-002", feature="English LTR interface option", spec="010-web-client", module="lib/i18n.tsx", status="IMPLEMENTED", acceptance="Locale switch adjusts lang/dir and navigation strings", limitations="Admin detail copy not fully translated", parity="Partial")
add(id="UI-003", feature="Light/dark themes", spec="010-web-client", module="theme.tsx; theme.css", status="IMPLEMENTED", acceptance="Lapis and light token sets; persisted", limitations="Contrast audit pending", parity="Implemented")
add(id="UI-004", feature="Responsive mobile layout", spec="010-web-client", module="layouts; pages", status="IMPLEMENTED", acceptance="Responsive grids/drawers implemented", limitations="No physical mobile test", parity="Partial")
add(id="UI-005", feature="PWA install/offline shell", spec="010-web-client", module="manifest.webmanifest; sw.js", status="IMPLEMENTED", acceptance="Manifest and service worker shipped", limitations="Install prompt not tested; offline only shell", parity="Implemented core")
add(id="UI-006", feature="Application portal catalog/search/categories/favorites", spec="010-web-client", module="PortalPage.tsx", status="VERIFIED", e2eTest="tests/e2e/portal.spec.ts", acceptance="Playwright: admin creates user/app/assignment, user sees only the assigned tile and no admin control", limitations="Favorites E2E pending", parity="Implemented")
add(id="UI-007", feature="Active sessions/reconnect controls", spec="010-web-client", module="PortalPage; MySessionsPage", status="VERIFIED", acceptance="Real session displayed, reconnect opened live canvas", limitations="Reconnect after host restart not verified", parity="Implemented")
add(id="UI-008", feature="Admin center modules (users/groups/apps/hosts/sessions/audit/security/reports/settings/monitoring)", spec="012-admin-center", module="apps/web/src/pages/admin", status="IMPLEMENTED", acceptance="All pages call real APIs; build succeeds; manual screenshots", limitations="Not all mutations E2E automated; role editor limited", parity="Broad partial equivalent")
add(id="UI-009", referenceProduct=REF, feature="Web portal customization/branding", evidence="docs.tsplus.net/tsplus/webportal-customization", spec="012-admin-center", module="settings", status="IMPLEMENTED", acceptance="Organization name/logo/color/theme/announcement persisted", limitations="Custom domain and full page templates not implemented", parity="Partial")
add(id="UI-010", referenceProduct=REF, feature="Maintenance mode / announcements", spec="012-admin-center", module="settings; portal", status="IMPLEMENTED", acceptance="Maintenance blocks non-super-admin launches; announcement shown", limitations="Not E2E tested", parity="Partial")
add(id="UI-011", feature="Accessibility (keyboard/focus/labels/validation)", spec="024-production-hardening", module="UI components", status="IN_PROGRESS", e2eTest="tests/e2e/accessibility.spec.ts (login, admin/portal dark+light, dialog, mobile; supplemental 15-route sweep incl. /admin/sessions/:id/observe passes with E2E_A11Y_FULL=1, 2026-12-06)", acceptance="Axe WCAG 2.2 A/AA: 0 serious/critical on login, admin overview/portal (dark/light, desktop+mobile), dialog focus trap and every admin route including the observer page; the observer warning strip now uses --warning tokens after axe found a real contrast violation", limitations="No screen-reader or physical-device audit; the session-canvas keyboard-capture test is stale after the RemoteApp shell change (canvas hidden until the first real frame) and currently fails, so remote keyboard capture is not covered by E2E", parity="Incomplete")
add(id="UI-012", referenceProduct=REF, feature="TSplus Web App / PWA native-like client", evidence="docs.tsplus.net/tsplus/web-app", spec="010-web-client", module="PWA shell", status="IMPLEMENTED", acceptance="PWA manifest/service worker", limitations="Not packaged as store app", parity="Partial")

# Security
add(id="SEC-001", referenceProduct=SEC, feature="Brute-force protection / progressive lockout", evidence="TSplus Advanced Security docs; local implementation", spec="015-advanced-security", module="auth/service.ts", status="TESTED", integrationTest="auth-security.test.ts", securityTest="lockout + rate limit", acceptance="5 failures lock; route rate limit configurable", limitations="No global distributed rate limiter/Redis", parity="Core equivalent")
add(id="SEC-002", referenceProduct=SEC, feature="IP blocking/allowlist/denylist", evidence="docs/NETWORK_ACCESS_CONTROL.md; migration 011_ip_denials.sql", spec="015-advanced-security", module="apps/api/src/security; apps/api/src/security/denylist.ts; apps/api/src/routes/admin-security-denials.ts; apps/web/src/pages/admin/SecurityPage.tsx", status="TESTED", unitTest="tests/unit/network-policy.test.ts; tests/unit/ip-denials.test.ts (3 passed)", integrationTest="tests/integration/network-access.test.ts; tests/integration/ip-denials.test.ts (2 passed)", e2eTest="tests/e2e/security-network-a11y.spec.ts", securityTest="trusted proxy + CIDR + audit denial; expiring denial outranks allow rules and lifts automatically", acceptance="Org-scoped IPv4/IPv6 allow/deny enforced on login, API, launch and reconnect; 403 ACCESS_NETWORK_DENIED; every denial audited; time-boxed IP denials enforced and self-expiring", limitations="Not a host firewall; Windows Firewall integration is separate; no connection-flood limiter or honeypot listener yet", parity="Core equivalent")
add(id="SEC-003", referenceProduct=SEC, feature="Geographic access policies", evidence="docs/NETWORK_ACCESS_CONTROL.md; real DB-IP Lite 2026-12 manual probe", spec="015-advanced-security", module="apps/api/src/security; scripts/geoip/update-geoip.ts", status="TESTED", unitTest="tests/unit/network-policy.test.ts; tests/unit/geoip-download.test.ts", integrationTest="tests/integration/network-access.test.ts", e2eTest="tests/e2e/security-network-a11y.spec.ts", securityTest="fail-closed unresolved geo + audit", acceptance="Country allow/deny with pluggable local MMDB; unavailable/invalid resolver fails closed and is visible", limitations="Real licensed MMDB is operator-supplied; no bundled data; P-025 environment gate remains", parity="Partial")
add(id="SEC-004", referenceProduct=SEC, feature="Working-hours restrictions", evidence="docs/WORKING_HOURS.md; migration 010_access_windows.sql", spec="015-advanced-security", module="packages/shared/src/access.ts; apps/api/src/services/working-hours.ts; apps/api/src/routes/admin-security-hours.ts; apps/web/src/components/WorkingHoursPanel.tsx", status="TESTED", unitTest="tests/unit/working-hours.test.ts (8 passed)", integrationTest="tests/integration/working-hours.test.ts (4 passed)", securityTest="server-side launch denial + audit, reconnect termination, org scoping, permission split, CSRF on writes", acceptance="Org/group/user windows with stricter-wins AND across principals and OR within a principal; overnight and DST handled; launch 403 OUTSIDE_WORKING_HOURS with audit; reconnect terminates the session; admin CRUD audited", limitations="Application tiles stay listed outside hours (launch is enforced); an already-running session is closed on reconnect, not by a clock sweep; one explicit IANA timezone per window; not an OS isolation boundary", blocker="", parity="Core equivalent")
add(id="SEC-005", referenceProduct=SEC, feature="Trusted device policies", spec="015-advanced-security", module="", status="BLOCKED", limitations="Not implemented", blocker="B-09", parity="Missing")
add(id="SEC-006", referenceProduct=SEC, feature="Ransomware risk mitigation / EDR", spec="015-advanced-security", module="", status="BLOCKED", limitations="No false guarantee; not implemented", blocker="B-09", parity="Missing")
add(id="SEC-007", referenceProduct=SEC, feature="Windows Firewall integration", spec="015-advanced-security", module="", status="BLOCKED", limitations="Not modifying production firewall", blocker="B-09", parity="Missing")
add(id="SEC-008", feature="TLS/HTTPS/WSS deployment", spec="016-gateway", module="reverse proxy responsibility", status="IMPLEMENTED", acceptance="Documented; cookie Secure in production", limitations="No built-in certificate manager/TLS server", blocker="B-10", parity="Deployment responsibility")
add(id="SEC-009", feature="CSP, Helmet, secure cookie flags, CSRF", spec="024-production-hardening", module="app.ts; auth", status="TESTED", securityTest="CSRF/cookie tests", acceptance="Helmet CSP; HttpOnly/SameSite verified; CSRF enforced", limitations="Full CSP review pending", parity="Implemented core")
add(id="SEC-010", feature="Structured audit/security events", spec="018-monitoring", module="lib/audit.ts; audit page", status="TESTED", integrationTest="acceptance + auth", acceptance="Denied launches, logins, mutations audited", limitations="No SIEM/webhook export yet", parity="Implemented core")
add(id="SEC-011", feature="SQL injection / IDOR / auth bypass tests", spec="024-production-hardening", module="API", status="TESTED", securityTest="auth-security + acceptance", acceptance="SQLi login rejected; cross-user session denied; CSRF enforced", limitations="No full penetration test", parity="Core security tests")
add(id="SEC-012", feature="Signed update verification", spec="020-update-system", module="apps/api/src/services/updates.ts; apps/host-agent/src/updater.ts", status="TESTED", tests="tests/integration/updates.test.ts (17), tests/unit/update-manifest.test.ts (22), update-keys.test.ts (3), agent-updater.test.ts (10), sign-update-script.test.ts (3)", acceptance="Signed-manifest publish, artifact hash+size verification, pinned key ring with revocation/expiry, admin routes and agent-side updater are implemented and tested", limitations="No production release signing key and no real published release, so the end-to-end trust chain is not exercised outside tests", blocker="B-07", parity="Implemented and tested; production key/rollout outstanding")
add(id="SEC-013", feature="SBOM and dependency security scan", spec="024-production-hardening", module="docs/SBOM.json; docs/THIRD_PARTY_LICENSES.md; scripts/release/generate-sbom.mjs", status="IN_PROGRESS", acceptance="CycloneDX 1.5 SBOM (119 production components, lockfile SHA-256 embedded) + license inventory; pnpm audit --prod reports 0 advisories / 183 production deps at point-in-time", limitations="Point-in-time only; no maintained CI CVE programme or independent penetration test", blocker="", parity="Partial")
add(id="SEC-014", referenceProduct="TSplus Two-Factor Authentication", feature="2FA web portal parity", evidence="docs.tsplus.net/tsplus/twofactorauthentication", spec="002-identity-authentication", module="TOTP", status="TESTED", integrationTest="MFA test", acceptance="TOTP enrollment/login/replay covered", limitations="No SMS/email provider; no AD password change integration", parity="Partial equivalent")

# Operations/monitoring
add(id="OPS-001", feature="Health endpoint and agent count", spec="018-monitoring", module="routes/system.ts", status="IMPLEMENTED", acceptance="Live DB + hub health", limitations="", parity="Implemented")
add(id="OPS-002", feature="Prometheus metrics", spec="018-monitoring", module="routes/system.ts", status="IMPLEMENTED", acceptance="Live counts emitted", limitations="No OpenTelemetry", parity="Partial")
add(id="OPS-003", feature="Usage reports and CSV export", spec="018-monitoring", module="routes/system.ts; ReportsPage", status="IMPLEMENTED", acceptance="Queries real sessions; CSV with BOM", limitations="No PDF export", parity="Partial")
add(id="OPS-004", feature="Configuration export (secrets excluded)", spec="019-backup-recovery", module="routes/system.ts", status="IMPLEMENTED", acceptance="JSON export without hashes/MFA/enrollment tokens", limitations="No import yet", parity="Partial")
add(id="OPS-005", feature="Database backup/restore automation", spec="019-backup-recovery", module="scripts/backup; scripts/test/backup-restore.ps1", status="TESTED", evidence="backup/restore test verified users/apps/audit/migrations in a throwaway DB", acceptance="pg_dump, pg_restore and count verification pass", limitations="Encryption/retention/scheduled automation still pending", parity="Partial")
add(id="OPS-006", feature="Server farm/gateway management", spec="016-gateway;017-server-farm", module="hosts/broker", status="IN_PROGRESS", acceptance="Host registry/routing works; no gateway redundancy", limitations="No central farm sync/live migration", blocker="B-02", parity="Partial")
add(id="OPS-007", feature="Alerts and notifications", evidence="tests/integration/smtp-sink.test.ts; tests/integration/notifications.test.ts", spec="018-monitoring", module="apps/api/src/services/notifications.ts; routes/admin-notifications.ts; apps/api/migrations/007_notifications.sql", status="TESTED", unitTest="tests/unit/notifications.test.ts (18 passed)", integrationTest="tests/integration/notifications.test.ts (10 passed); tests/integration/smtp-sink.test.ts", securityTest="cooldown/dedupe, no delivery without a configured channel", acceptance="Alert rules persist, cooldown/dedupe suppress repeats, test-send works through a local SMTP sink and webhook policy is stored", limitations="Operator SMTP/webhook credentials are external; no retry/backoff queue or delivery receipts; no DKIM/SPF automation", blocker="", parity="Core equivalent")
add(id="OPS-008", feature="Session audit CSV export", spec="018-monitoring", module="sessions CSV", status="IMPLEMENTED", acceptance="CSV export of session history", limitations="No scheduled daily export", parity="Partial")

# Performance/compat
add(id="PERF-001", feature="Measured WebSocket transport FPS/bandwidth/latency", spec="022-performance-optimization", module="agent/SessionPage", status="VERIFIED", acceptance="13–17 FPS observed on 2-core host for a small window; 2.0 MB/s", limitations="No RDP/WebRTC comparison; no controlled network matrix", parity="Local measurement only")
add(id="PERF-002", referenceProduct="Product requirement", feature="P95 input-to-display latency benchmark", spec="022-performance-optimization", module="", status="BLOCKED", limitations="No instrumented RDP/TSplus baseline/VM", blocker="B-01", parity="Missing")
add(id="PERF-003", feature="WebRTC/native codec benchmarks", spec="022-performance-optimization", module="", status="BLOCKED", limitations="No WebRTC implementation", blocker="B-03", parity="Missing")
add(id="COMP-001", feature="Windows 10/11 host process launch/capture/input", spec="023-compatibility", module="host-agent", status="VERIFIED", acceptance="Windows 11 Pro build 22000 test host", limitations="Windows Server/other builds not tested", parity="One verified platform")
add(id="COMP-002", feature="Chrome browser session", spec="023-compatibility", module="web", status="VERIFIED", acceptance="Chrome real session/frames/input", limitations="Edge/Firefox/Safari not tested", parity="One verified browser")
add(id="COMP-003", feature="Win32 applications (.NET/WPF/Office/Electron apps)", spec="023-compatibility", module="host-agent", status="IN_PROGRESS", acceptance="Classic Win32 Character Map verified", limitations="Office/.NET/WPF/Electron/single-instance matrix incomplete", parity="Partial")
add(id="COMP-004", referenceProduct=REF, feature="Windows Server/RDS compatibility", spec="023-compatibility", module="", status="BLOCKED", limitations="No Server/RDS test environment", blocker="B-01", parity="Missing")

# Blocked TSplus features / advanced security
add(id="REF-005", referenceProduct=REF, feature="Universal/virtual printer", evidence="docs.tsplus.net/tsplus/universal-printer", spec="014-printing", module="", status="BLOCKED", blocker="B-04", parity="Missing")
add(id="REF-006", referenceProduct=REF, feature="File transfer", evidence="docs.tsplus.net/tsplus/file-transfer; docs/FILE_TRANSFER.md", spec="013-file-redirection", module="apps/api/src/routes/file-transfers.ts; apps/host-agent/src/file-transfer.ts", status="IN_PROGRESS", acceptance="Server-mediated upload/download vertical slice with chunked resumable upload, owner cancellation, capped inert preview, policy enforcement and agent path confinement (11 integration tests, 3 new on 2026-12-06); no drive redirection", limitations="Not drive redirection; no virtual drive/drive letters, malware/DLP/content scanning, shared spool or admin transfer browser. Resume is per-file re-selection, not a persisted file handle; preview is text/image only", blocker="B-12", parity="Partial vertical slice")
add(id="REF-007", referenceProduct=REF, feature="Secured folder sharing / client-side file open", spec="013-file-redirection", module="", status="BLOCKED", blocker="B-12", parity="Missing")
add(id="REF-008", referenceProduct=REF, feature="Webcam bridge / audio redirection", spec="013-file-redirection", module="", status="BLOCKED", blocker="B-13", parity="Missing")
add(id="REF-009", referenceProduct=REF, feature="Farm/gateway/load balancing/logon ticket", evidence="docs.tsplus.net/tsplus/farm-overview", spec="016-gateway;017-server-farm", module="hosts/broker", status="IN_PROGRESS", limitations="Host registry/least-load selection; no gateway redundancy/farm sync", blocker="B-02", parity="Partial")
add(id="FILE-001", referenceProduct=REF, feature="Server-mediated session file transfer (upload/download) with policy enforcement", spec="004-application-publishing", module="apps/api/src/routes/file-transfers.ts; apps/api/src/services/file-transfer.ts; apps/api/src/services/file-transfer-tokens.ts; apps/host-agent/src/file-transfer.ts; packages/shared/src/files.ts; apps/web/src/components/SessionFilesDialog.tsx", status="TESTED", evidence="docs/FILE_TRANSFER.md; 6 integration + 12 unit + 1 real-Windows filesystem smoke", unitTest="tests/unit/agent-file-transfer.test.ts; tests/unit/file-transfer-token.test.ts; tests/unit/file-transfer-validation.test.ts; tests/unit/file-transfer-policy.test.ts", integrationTest="tests/integration/file-transfer.test.ts", securityTest="traversal/symlink/path-confinement, size/extension/one-way policy, cross-user 404, one-time token replay", acceptance="Upload/download happy path and audit, policy denial, traversal/symlink/size rejection, one-time token replay, cross-user denial", limitations="No drive redirection, malware/DLP/content scanning, file preview, resumable/cancel, admin transfer browser, per-org quota, shared spool/HA or real-application file-dialog acceptance", blocker="B-12", parity="Partial vertical slice")
add(id="REF-010", referenceProduct=REF, feature="HTML5 clipboard/file transfer/audio", spec="008-rdp-transport;013-file-redirection", module="WebSocket frames", status="IN_PROGRESS", limitations="Text clipboard and server-mediated session file transfer exist; no audio redirection, drive redirection or full HTML5 parity", blocker="B-12", parity="Partial")
add(id="REF-011", referenceProduct=REF, feature="AD SSO / SAML portal / Web Credentials", spec="002-identity-authentication", module="", status="BLOCKED", blocker="B-08", parity="Missing")
add(id="REF-012", referenceProduct=REF, feature="Session audit CSV journal", spec="018-monitoring", module="sessions CSV", status="IMPLEMENTED", limitations="On-demand CSV, not daily scheduled journal", parity="Partial")
add(id="REF-013", referenceProduct=REF, feature="Phone-to-session / mobile app / web app", spec="010-web-client", module="PWA", status="IN_PROGRESS", limitations="PWA only; no native mobile app/QR flow", parity="Partial")
add(id="REF-014", referenceProduct=SEC, feature="Advanced Security IP/geo/trusted device/hours/ransomware/firewall parity", evidence="Advanced Security 7.5 product docs", spec="015-advanced-security", module="", status="BLOCKED", blocker="B-09", parity="Missing")
add(id="REF-015", referenceProduct="TSplus Remote Access", feature="Remote support and server monitoring products", spec="025-reference-parity-validation", module="", status="NOT_APPLICABLE", limitations="Separate products by design; only integration research remains", parity="Out of scope")
add(id="REF-016", feature="Multi-user concurrent Windows sessions / RDS licensing parity", spec="005-application-isolation", module="", status="BLOCKED", blocker="B-06", parity="Missing")
add(id="REF-017", feature="Electron client/admin equivalents", spec="011-electron-client", module="apps/electron-client", status="IN_PROGRESS", evidence="sandboxed Electron shell (contextIsolation, sandbox, no nodeIntegration) + source E2E; unsigned NSIS/portable built", acceptance="Electron E2E: no require/process in renderer, server profile saves and portal opens; packaged win-unpacked app smoke-launches to the server-setup window", limitations="Code signing, auto-update/rollback, full admin/native multi-window/printing parity and host-agent MSI/service still incomplete", blocker="B-07", parity="Partial")
add(id="REF-018", feature="Installers / signed updates / rollback", spec="020-update-system;021-installers", module="installer/windows", status="IN_PROGRESS", evidence="installer/windows/README.md; installer/windows/BUILD_EVIDENCE.md; installer/windows/SHA256SUMS", acceptance="Unsigned server EXE and host-agent MSI built with real payload; build-test install/uninstall and dry-run migration/config passed", limitations="Unsigned; no clean-VM install, service start/stop, upgrade/rollback, auto-update or Authenticode acceptance", blocker="B-07", parity="Unsigned build only")
add(id="REF-019", feature="Full parity audit against reference product", spec="025-reference-parity-validation", module="docs/FEATURE_MATRIX", status="BLOCKED", limitations="Inventory coverage only; runtime analysis blocked", blocker="B-01", parity="Blocked")

# Calculate summary
statuses = {}
for row in R:
    statuses[row["status"]] = statuses.get(row["status"], 0) + 1
verified = statuses.get("VERIFIED", 0)
implemented = statuses.get("IMPLEMENTED", 0)
tested = statuses.get("TESTED", 0)
blocked = statuses.get("BLOCKED", 0)
total = len(R)
coverage = 100.0 * (verified + tested) / total

generated_at = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")

Path("docs").mkdir(exist_ok=True)
Path("docs/FEATURE_MATRIX.json").write_text(
    json.dumps(
        {
            "generatedAt": generated_at,
            "referenceProduct": REF,
            "referenceVersion": REF_VERSION,
            "securityReference": f"{SEC} {SEC_VERSION}",
            "note": "Reference runtime behavior was not verified (no isolated VM). VERIFIED/TESTED refer to our implementation evidence. Inventory coverage is not runtime parity.",
            "summary": {"total": total, "byStatus": statuses, "verified": verified, "tested": tested, "implemented": implemented, "blocked": blocked, "verifiedOrTestedPercent": round(coverage, 1)},
            "features": R,
        },
        ensure_ascii=False,
        indent=2,
    ),
    encoding="utf-8",
)

header = "| ID | Feature | Reference | Priority | Status | Spec | Evidence / limitation |"
md = [
    "# NetPlus Feature Matrix",
    "",
    "Generated from `docs/FEATURE_MATRIX.json`. Reference product: TSplus Remote Access v19.50 and Advanced Security 7.5 (documentation/installer metadata baseline).",
    "",
    "> **Important:** runtime TSplus analysis is blocked by the absence of an isolated VM. `VERIFIED`/`TESTED` below describe **our** evidence. `verifiedOrTestedPercent` is not a claim of runtime parity with TSplus.",
    "",
    f"Generated at: **{generated_at}**.",
    "",
    "## Status legend",
    "",
    "- **VERIFIED** — real-host or manual acceptance evidence exists (screenshot, recording, scripted report).",
    "- **TESTED** — an automated unit/integration/E2E test covers the row; it does not imply production readiness.",
    "- **IMPLEMENTED** — code exists but no dedicated test or acceptance evidence is linked.",
    "- **IN_PROGRESS** — code exists and part of the requirement/acceptance is still missing or unverified.",
    "- **BLOCKED** — required implementation or acceptance cannot be completed in this environment, or a critical part is missing; code may exist partially.",
    "- **DISCOVERED** — backlog item with no implementation.",
    "- **NOT_APPLICABLE** — out of scope by design.",
    "",
    "## Summary",
    "",
    *[f"- {key}: **{value}**" for key, value in sorted(statuses.items())],
    f"- Total tracked features: **{total}**",
    f"- Verified or tested: **{verified + tested}** ({coverage:.1f}% of tracked scope)",
    "",
    "## Matrix",
    "",
    header,
    "|---|---|---|---|---|---|---|",
]
for row in R:
    evidence = row["evidence"] or row["acceptance"] or "—"
    limitation = row["limitations"]
    cell = evidence + (f"<br>⚠ {limitation}" if limitation else "")
    md.append(f"| {row['id']} | {row['feature']} | {row['referenceProduct']} | {row['priority']} | **{row['status']}** | {row['spec']} | {cell} |")
Path("docs/FEATURE_MATRIX.md").write_text("\n".join(md) + "\n", encoding="utf-8")

with open("docs/REQUIREMENTS_TRACEABILITY.csv", "w", encoding="utf-8-sig", newline="") as fh:
    writer = csv.writer(fh)
    writer.writerow(
        [
            "Feature ID",
            "Reference product",
            "Reference edition",
            "Reference version",
            "Evidence",
            "Feature description",
            "Priority",
            "Specification ID",
            "Implementation module",
            "Implementation status",
            "Unit test ID",
            "Integration test ID",
            "E2E test ID",
            "Security test ID",
            "Acceptance result",
            "Known limitations",
            "Blockers",
            "Final parity status",
        ]
    )
    for row in R:
        writer.writerow(
            [
                row["id"],
                row["referenceProduct"],
                row["referenceEdition"],
                row["referenceVersion"],
                row["evidence"],
                row["feature"],
                row["priority"],
                row["spec"],
                row["module"],
                row["status"],
                row["unitTest"],
                row["integrationTest"],
                row["e2eTest"],
                row["securityTest"],
                row["acceptance"],
                row["limitations"],
                row["blocker"],
                row["parity"],
            ]
        )

print(f"generated {total} rows, statuses={statuses}, verified/tested={coverage:.1f}%")
