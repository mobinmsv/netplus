# Independent security audit - NetPlus / RemoteAccess Enterprise

> **Latest addendum (2026-12-09, HEAD `ce41423`):** the Phase 6 claim re-verification, artifact/signing check and release decision are in **Independent security audit - 2026-12-09 - HEAD `ce41423`** at the end of this file. The 2026-12-07 addenda below are historical for their snapshots.
>
> **Post-audit changes (2026-12-09, after `ce41423`):** F-019 session epoch, F-020 fresh step-up, the i18next 26.3.4 override (0 advisories) and a re-run of the AppContainer probe (5/5) are **not covered by this audit snapshot**. F-001 remains open because the app still runs on the interactive desktop with no session worker.
>
> **Earlier addendum (2026-12-07, Phase 6 final):** the trusted-browser (`SEC-005`) and read-only posture (`SEC-006/007`) audit of **HEAD `1466a7d`** is in **Addendum - 2026-12-07 (Phase 6 final)** at the end of this file. The earlier `Addendum - 2026-12-07` audited the pre-SEC-005 snapshot `e25481c`; it is historical and its "SEC-005 does not exist" statement is no longer true at HEAD. The 2026-12-02 findings remain historical too.

Date: 2026-12-02  
Auditor: independent subagent review (read-only source audit, local test database, no external systems)  
Product version: 0.1.0 (pre-release)  
Snapshot: working tree at 2026-12-02 20:15 +0330, HEAD af5f9e3 plus uncommitted changes to <code>gateway.ts</code>, <code>sessions.ts</code>, <code>authorization.ts</code>, <code>portal.ts</code>, <code>admin-applications.ts</code>, <code>session-policy.ts</code>, the shared schemas, the Electron client, docs and lockfile. The audit includes those uncommitted changes. The worktree changed during the audit; re-confirm line references after committing.

## Scope and method

Reviewed the Fastify control plane, PostgreSQL schema, browser portal, Windows host agent, Electron source shell, shared policy/schema code, WebSocket gateway, migrations, tests and security documentation.

Performed:
- Full read of the authentication, authorization, session, host-enrollment, WebSocket, admin, audit, export and host-agent paths.
- <code>pnpm test</code>: 68 unit/integration tests passed against the real PostgreSQL test database at 20:12. One earlier full run under load timed out the acceptance <code>beforeAll</code> at 60s (58 passed, 8 skipped); the acceptance file passed alone, and the current full run is green. The 60s hook timeout remains tight for the current 178-second run, including the new RBAC, schedule, MFA-lockout, application-PATCH, host-binding, instance-limit, WS-validation and agent-control tests.
- <code>pnpm audit --prod --json</code> and <code>pnpm audit --json</code> (production and full dependency trees).
- Live read-only probes of the local API on 127.0.0.1:8080: security headers, CSP, CORS, metrics/health exposure, static path traversal variants, malformed URL variants.
- Temporary Vitest harnesses against the disposable <code>netplus_test</code> database to verify RBAC escalation, application PATCH semantics, logout/session behavior, schedule re-evaluation, and host-agent message validation. The temporary test files were removed after each run; no production source was modified.

No external system was attacked, no brute-force or exploitation was run against a live deployment, and no real Windows host was used for adversarial isolation testing.

## Release conclusion

NetPlus is **not production-ready**. The hardening pass during this audit closed several high-impact issues (RBAC escalation, agent crash, application PATCH reset, logout socket revocation, schedule re-evaluation, MFA lockout, no-store, source maps, CSV injection and host-scoped hub messages), and the current suite passes 68/68. The remaining release blockers are the documented OS-isolation gap (A-01/F-001), the external TLS requirement (F-003), and the Electron client distribution/update residual (A-25) for any distributed client. A-04 is fixed on this host; installer/documentation enforcement remains a deployment residual. The production dependency audit is now 0 advisories across 183 packages; that is a point-in-time result, not a maintained CVE programme. A-07/A-08/A-09 are closed for the tested paths; their residuals are recorded below. Authentication, CSRF, the tested deny-by-default application path and the five fixes listed in the current-status section are materially better than a typical prototype.

## Current status after the hardening pass (20:15)

The source changed repeatedly during the audit. The table below is the authoritative current disposition; detailed sections for closed items preserve the original pre-fix evidence and should be read as historical context.

Verified fixes:
- **A-02 closed.** Permission-subset/target-privilege checks, self-role and self-status guards, and role-creation/editing checks are in place; <code>tests/integration/rbac-escalation.test.ts</code> passes 4/4. Residual: self group-membership changes can still grant group-assigned application access.
- **A-03 closed.** Gateway and agent runtime validation plus dispatch try/catch; <code>ws-validation</code> and <code>agent-control-validation</code> pass.
- **A-06 closed.** Default-free update schema and focused PATCH preservation test pass.
- **A-07 closed for logout.** Open sockets are closed via <code>session-sockets.ts</code>; acceptance asserts 4003 for the open stream and the old token. Residual: token reuse and auth-session expiry after attach (A-26).
- **A-08 closed.** Reconnect and sweeper re-evaluate the schedule; <code>schedule-enforcement.test.ts</code> passes.
- **A-09 closed.** Wrong MFA codes count toward lockout and are audited; recovery consumption is atomic; test passes.
- **A-05, A-15, A-16, A-17, A-19, A-22, A-23, A-24 closed.** Dependencies upgraded and production audit is 0/183; SBOM regenerated with matching lock hash; no-store API hook, CSP connect-src pinning, source maps disabled, CSV formula prefixing, and host-scoped hub/inventory waiters are implemented.
- **A-18 JTI portion closed.** Durable JTI store with restart/prune/corrupt-state tests; ticket-to-executable/spec binding remains open.

Partially mitigated: **A-04** (current host fixed: .env/agent/control ACLs verified; installer/docs residual), **A-13** (/metrics token/loopback; /health still open), **A-11** (all message types validated/limited; PowerShell per clipboard and socket cap remain), **A-14** (placeholders/COOKIE_SECURE fixed; MFA key rotation remains), **A-21** (<code>COOKIE_SECURE=false</code> production rejected; <code>__Host-</code> and startup HTTP refusal remain).

Still open: A-01 (OS isolation), A-04 installer/docs residual, A-10 (durable offline termination), A-12 (global login/multi-tenant), A-13 residual (unauthenticated /health), A-17 residual (inline styles), A-18 residual (launch-spec binding), A-20 residual (legacy hash upgrade/test timing), A-25 residual (unsigned Electron installer/runtime), A-26 residual (WS token reuse).

## Findings summary

| ID | Severity | Finding | Blocks production release? |
|---|---|---|---|
| A-01 | Critical | Application-only capture/input is not an OS isolation boundary; host process, filesystem, desktop, clipboard and foreground input remain shared | **Yes** (confirmed F-001; do not claim isolation) |
| A-02 | Closed during audit (was High) | Permission-subset and target-privilege checks block self role assignment, super_admin grants, super_admin reset/suspend and over-broad role creation; the RBAC test passes. Residual: a <code>users.write</code>/<code>groups.write</code> holder can still change self group membership and gain group-assigned app access | No for the tested escalation; residual self-group grant |
| A-03 | Closed during audit (was High) | Gateway and agent validate input/quality/clipboard messages, rate-limit them, and catch dispatch errors; ws-validation and agent-control-validation tests pass | No |
| A-04 | Low residual (current host fixed) | <code>.env</code> now has an explicit Administrators/current-user-only ACL; the legacy agent config is DPAPI-sealed with no PEM material; the configured control key directory ACL was verified. Residual: the code is best-effort and installer/docs must enforce ACLs on new hosts | No; installer/documentation residual |
| A-05 | Closed during audit (was High) | Upgraded to fastify 5.12.8, @fastify/static 11.0.0, @fastify/websocket 11.3.8, @fastify/cookie 11.1.5, @fastify/cors 11.4.3, @fastify/helmet 13.2.0, @fastify/rate-limit 11.3.0, ws 8.23.1, zod 4.6.7, react-router-dom 7.18.7; <code>pnpm audit --prod --json</code> reports 0 advisories across 183 dependencies | No at this snapshot; point-in-time only |
| A-06 | Closed during audit (was High) | One-field application PATCH used to apply create-time defaults and reset enabled/schedule/policy/timeouts. Fixed in the working tree at 17:56; a focused PATCH test now preserves unrelated fields. Residual schedule revocation is tracked as A-08 | No (commit and add regression test) |
| A-07 | Closed for logout (was Medium) | Logout closes already-open session sockets with 4003 and auth-session-bound tokens reject reattachment; the acceptance test covers both. Residual token reuse/auth-session expiry is A-26 | No for logout; see A-26 |
| A-08 | Closed during audit (was Medium) | Reconnect re-evaluates effective access and the sweeper terminates scheduled sessions outside the window; the schedule test passes | No for tested path; 30s/500 sweep latency remains |
| A-09 | Closed during audit (was Medium) | Wrong second-factor codes increment the lockout counter and write auth.mfa_failed; recovery consumption is atomic; the MFA lockout test passes. Residual TOTP last-step race is low | No |
| A-10 | Medium | Session termination is not durable when the host is offline; an app process can keep running after access is revoked, and reconnect reconciliation does not send terminate | Yes if revocation must stop running apps |
| A-11 | Low/Medium (mostly fixed) | Input/quality/clipboard are validated and limited to 500/30/10 per second, but each clipboard message still spawns PowerShell and per-session socket count is uncapped | No, harden |
| A-12 | Medium | Login identifiers are global while users are org-scoped; duplicate identifiers across orgs collide. Multi-tenant org-scoping claim AUTH-012 is overstated | No for current single-org beta; blocks multi-tenant claim |
| A-13 | Low (mostly fixed) | <code>/metrics</code> now requires a bearer token or loopback and is no longer rate-limit exempt; <code>/health</code> remains unauthenticated, rate-limit exempt and performs a DB query | No with proxy/token; harden health |
| A-14 | Low residual | Minimum length is 32; the production regex rejects change-me/development/example/replace-with placeholders and <code>COOKIE_SECURE=false</code>. Residual: MFA secret key versioning/rotation is absent | No, harden |
| A-15 | Closed during audit (was Low/Medium) | <code>mergePolicy</code> now only tightens <code>captureMode</code> to window; <code>audio</code> defaults false; the new access unit test covers both | No |
| A-16 | Closed during audit (was Low) | onSend sets Cache-Control: no-store for /api/ responses | No |
| A-17 | Closed for connect-src (was Low) | CSP now pins connect-src to <code>self</code>, the portal origin and its ws variant; inline styles remain (<code>style-src unsafe-inline</code>) | No |
| A-18 | Low (JTI fixed) | Durable JTI store rejects replay across agent restarts; the ticket still does not bind executable/arguments/environment/limits and the policy hash claim is unused | No; disclose |
| A-19 | Closed during audit (was Low) | Production source maps are disabled in vite.config.ts | No |
| A-20 | Low residual | scrypt/recovery/TOTP replay are fixed; legacy N=16384 hashes are not rehashed on login, and the 60s test hook is tight under load | No |
| A-21 | Low residual | Production rejects <code>COOKIE_SECURE=false</code>; residual: no <code>__Host-</code> prefix and no startup refusal for a non-loopback HTTP production listener | No; F-003 remains |
| A-22 | Closed during audit (was Low) | CSV cells beginning with formula characters are prefixed with a quote | No |
| A-23 | Closed for SBOM (was Low) | SBOM regenerated from the production license tree (147 components), embeds the lockfile SHA-256 (verified equal), and production audit is 0. Dev-only advisories remain outside the production gate | No |
| A-24 | Closed during audit (was Low) | Agent-hub tracks session host and host-binds disconnect notifications and inventory waiters | No |
| A-25 | Low/Medium residual | Electron IPC/deep-link/file-navigation issues are fixed; residual: unsigned NSIS/portable installers, no signed update path, Electron/Chromium runtime not covered by production audit | No for API-only beta; yes for a distributed client |
| A-26 | Low | Auth-session expiry is re-checked every 30s; a WS token can still open multiple sockets until its 15-minute expiry (no JTI/socket cap), and the registry is single-instance | No |

## A-01 - Critical - App-only capture is not isolation; host execution, input and clipboard remain shared

**Release blocking: YES. This confirms the existing F-001 / ENF-004 / ENF-005 / ENF-006 entries. Do not claim application isolation.**

Evidence:
- <code>apps/host-agent/src/process.ts:134-147</code>: the agent spawns the administrator-defined executable with <code>shell: false</code> (good), but with the agent's own Windows token, full inherited environment, no restricted token, no private desktop, no AppLocker/WDAC and no NTFS ACL restriction.
- <code>apps/host-agent/src/capture.ts:20-48</code>: application-only mode filters windows by PID only. It does not verify process creation time, ownership, integrity level or desktop. PID reuse can capture a different process. Child-process windows are not captured, so this is a privacy/presentation control,
not containment.
- <code>apps/host-agent/src/win32.ts:174-219</code>: keyboard and mouse are injected with global <code>SendInput</code>/<code>mouse_event</code>; no check that the foreground window belongs to the launched PID.
- <code>apps/host-agent/src/win32.ts:241-251</code>: <code>focusWindow()</code> is best-effort and ignores <code>SetForegroundWindow</code> failure. If Windows refuses the foreground change, keystrokes go to whichever window is actually focused.
- <code>apps/host-agent/src/win32.ts:261-294</code>: clipboard is the host-global OS clipboard via PowerShell. A read-enabled app sees whatever the host user copied in any application; a write-enabled app overwrites the host clipboard.
- <code>apps/host-agent/src/process.ts:139-152</code>: the kill-on-close Job Object is created but assigned after <code>spawn</code>. A child spawned in that window is not guaranteed to be in the job. The job is lifecycle cleanup, not a security boundary.
- <code>docs/SECURITY_FINDINGS.md:7</code> and <code>docs/FEATURE_MATRIX.md:56-58</code> already state that F-001/ENF-004/005/006 are open or blocked.

Impact: any user authorized to launch a published app can access host files, network, other applications and the host user's clipboard through that app. Publishing <code>cmd.exe</code>, PowerShell, Explorer, a browser or a file manager is effectively remote code execution as the agent's Windows account. Remote input can also reach an unrelated foreground window rather than the captured app. This is a critical residual risk and a hard release blocker for any isolation or multi-user claim.

Residual risk after mitigation requires a Windows service plus per-user session worker, restricted token, private desktop, AppLocker/WDAC, NTFS ACLs, process creation-time verification, foreground-window ownership checks and adversarial real-host tests.

Verification: code review plus the existing app-only capture tests. No adversarial shell-escape test was run because that would require an authorized isolated Windows lab; see "Not verified" below. A safe local check is to publish a harmless console app and observe that its child windows/filesystem remain reachable; do not publish shells or admin tools on a shared host.

## A-02 - Closed during audit (was High) - Administrator escalation to super_admin

**Current status (18:25): closed.** The RBAC checks and <code>rbac-escalation.test.ts</code> are described in the current-status section; the evidence below is the original pre-fix finding. Residual self-group membership is noted there.

**Release blocking: No - closed during the audit; the residual self-group grant is a separate least-privilege item.**

Evidence:
- <code>packages/shared/src/permissions.ts:38-42</code>: the administrator role receives every permission except <code>security.write</code> and <code>backups.write</code>, including <code>users.write</code> and <code>roles.write</code>.
- <code>apps/api/src/routes/admin-identity.ts:162-188</code>: <code>PATCH /api/v1/admin/users/:id</code> accepts any role id in the same org and replaces the target's role. There is no check that the actor may grant that role, no check that the target has lower privilege, and no self-elevation guard.
- <code>apps/api/src/routes/admin-identity.ts:224-250</code>: <code>POST /api/v1/admin/users/:id/reset-password</code> requires only <code>users.write</code>. It resets any same-org user, including a super_admin, and returns the temporary password to the caller.
- <code>apps/api/src/routes/admin-identity.ts:274-282</code>: a <code>users.write</code> holder can suspend any same-org user except itself, including the only super_admin.
- <code>apps/api/src/routes/admin-identity.ts:111-159</code> plus <code>UserCreateSchema</code> (<code>packages/shared/src/schemas.ts:62-73</code>) allow creation of a new user with any role id in the org, including super_admin.
- <code>apps/api/src/routes/admin-identity.ts:478-506</code>: <code>roles.write</code> can edit any non-system role, so a custom role assigned to the actor can be edited to add <code>users.write</code> or <code>security.write</code>; permissions are reloaded per request.
- The audit log for user changes records only <code>Object.keys(body)</code> (<code>admin-identity.ts:219</code>), not old/new role or target privilege, so the escalation is not evident in the audit detail.

Verification (executed against the disposable test database):
1. An administrator-role user logged in, confirmed it had <code>users.write</code> and did not have <code>security.write</code>.
2. It called <code>PATCH /api/v1/admin/users/{own id}</code> with the super_admin role id. The request returned 200; <code>/auth/me</code> then reported <code>roleKeys: [super_admin]</code> and <code>security.write</code>.
3. In a second run, the same administrator called <code>POST /api/v1/admin/users/{super_admin id}/reset-password</code>, received a temporary password, logged in as the super_admin, changed the password, and obtained <code>security.write</code>. The test output showed the reset response containing a temporary password; the value is intentionally not reproduced here.

Reproduction outline (requires a test database and existing helpers):
- Create a user with the administrator role via <code>POST /api/v1/admin/users</code>.
- Log in as that user, then <code>PATCH /api/v1/admin/users/&lt;self&gt;</code> with the super_admin role id, or <code>POST /api/v1/admin/users/&lt;super_admin id&gt;/reset-password</code>.
- Read <code>/api/v1/auth/me</code> after re-login and observe the super_admin permissions.

Impact: the administrator/security separation advertised by the role model is not enforced. A delegated administrator can take over the super_admin account, gain <code>security.write</code>/<code>backups.write</code>, and then change settings, roles and other accounts. The same is true for any custom role that receives <code>users.write</code> or <code>roles.write</code>.

Recommended fix: require super_admin (or a dedicated role-management permission) for role assignment, password reset and suspension of higher-privileged users; reject self-role changes; enforce that granted permissions are a subset of the actor's permissions; prevent editing a role that is assigned to the actor; record old/new role and target privilege in the audit event; consider a re-authentication step for these actions.

## A-03 - Closed during audit (was High) - Agent crash via malformed WebSocket messages

**Current status (18:25): closed.** Gateway/agent validation and the control-validation tests are described in the current-status section; the evidence below is the original pre-fix finding.

**Release blocking: No - closed; gateway/agent validation and dispatch catches are verified.**

Evidence:
- <code>apps/api/src/ws/gateway.ts:347-357</code>: browser messages are only size-checked (64 KiB) and JSON-parsed. <code>message.event</code> and <code>message.quality</code> are forwarded to the agent without any schema validation.
- <code>apps/host-agent/src/agent.ts:100-103</code>: the WebSocket message handler calls <code>handleMessage()</code> with no try/catch.
- <code>apps/host-agent/src/agent.ts:185-200</code>: the quality branch reads <code>message.quality.maxFps</code>, <code>.quality</code> and <code>.scale</code> without checking that <code>quality</code> is an object.
- <code>apps/host-agent/src/agent.ts:428-437</code>: the input branch reads <code>event.x</code>/<code>event.y</code> without checking that <code>event</code> is an object.
- <code>apps/host-agent/src/index.ts</code> installs signal handlers but no <code>uncaughtException</code> handler; Node's default behavior on an uncaught exception is process exit.

Verification (executed against the source in a temporary Vitest unit test):
- A <code>HostAgent</code> instance with a synthetic running session was given <code>{"type":"session.quality","sessionId":"s","quality":null}</code>. <code>handleMessage</code> threw a TypeError.
- The same instance was given <code>{"type":"session.input","sessionId":"s","event":null}</code>. <code>handleInput</code> threw a TypeError.
- The test asserted the throws and passed. In the real agent the exception is thrown inside the <code>ws</code> message listener, where it is not caught.

Impact: any authenticated portal user with one running session can send <code>quality:null</code> or <code>event:null</code> over the session WebSocket. That crashes the single Node agent process serving all sessions on the host, drops every browser connection, and (depending on process supervision and Job Object assignment) may leave launched applications in an uncertain state. The user can repeat the attack after any restart. A malformed quality object with non-numeric fields can also force <code>maxFps</code> to NaN and a near-zero capture interval, causing CPU exhaustion without an immediate crash.

Recommended fix: define runtime Zod schemas for every ClientToServer and ServerToAgent message; validate in the gateway and again in the agent; wrap the agent message handler in try/catch; reject invalid quality/input and log a bounded error; add a regression test that sends null/empty objects. This is independent of the OS isolation gap.

## A-04 - Low residual (current host fixed) - Secret ACLs and agent key at rest

**Current status (20:00): fixed on the current host; residual deployment/installer hardening. Release blocking: No for this host; installer/docs must reproduce the ACLs.**

Verified:
- <code>.env</code> now has an explicit ACL with only <code>BUILTIN/Administrators</code> and the current user, inheritance removed (<code>icacls .env</code>); it is no longer readable by <code>Authenticated Users</code>.
- <code>.data/agent-demo.json</code> also has only the current user, and its <code>privateKeyPem</code> is <code>dpapi:v1:...</code>; a direct read found no <code>PRIVATE KEY</code> material. The agent migration/encryption tests pass.
- The configured control key directory receives an explicit ACL via <code>restrictWindowsAcl</code>; a temporary key directory created through <code>loadOrCreateControlKeys</code> was restricted to Administrators and the current user.
- The legacy plaintext agent config has been migrated by the restarted agent.

Residual: <code>chmod(0600)</code> remains a no-op on Windows, so the enforcement is the best-effort <code>icacls</code>/DPAPI path plus installer ACLs. A new host, a non-default service account, or an agent that never loads the legacy file can still leave weaker ACLs. Installer/documentation must apply ACLs to the service directory, key directory, agent config and <code>.env</code>, and verify as a non-admin user.

## A-05 - Closed during audit (was High) - Production dependencies upgraded

**Current status (18:43): closed for the production dependency tree. Release blocking: No at this snapshot; this is a point-in-time audit, not a maintained CVE programme.**

Verified:
- Installed versions: fastify 5.12.8, @fastify/static 11.0.0, @fastify/websocket 11.3.8, @fastify/cookie 11.1.5, @fastify/cors 11.4.3, @fastify/helmet 13.2.0, @fastify/rate-limit 11.3.0, ws 8.23.1, zod 4.6.7, react-router-dom 7.18.7.
- <code>pnpm audit --prod --json</code>: 183 production dependencies, 0 info/low/moderate/high/critical advisories (0 advisory objects).
- The full <code>pnpm audit --json</code> tree still contains dev/test-package advisories (e.g. vitest/tinypool/electron-builder/tar). They are not in the API/agent/web production runtime, but CI should still track them.
- <code>docs/SBOM.json</code> is regenerated from the production license tree (CycloneDX 1.5, 147 components) and embeds the lockfile SHA-256; the auditor recomputed <code>pnpm-lock.yaml</code> SHA-256 and it matches the SBOM property.

Residual: dependency freshness is a snapshot, not a continuous advisory subscription; no independent CVE exploit test or pentest was performed. Re-run <code>pnpm audit --prod</code> on every release and keep the SBOM lock hash check in CI.

## A-06 - Closed during audit - One-field application PATCH reset security controls

**Current status: fixed in the working tree at 17:56 and verified by the auditor. No longer an open finding; the regression test already exists and passes.**

Previous issue: <code>ApplicationCreateSchema.partial()</code> retained create-time defaults, so a PATCH containing only <code>description</code> wrote <code>enabled=true</code>, <code>instanceLimit=1</code>, <code>sessionTimeoutSeconds=28800</code>, <code>idleTimeoutSeconds=1800</code>, <code>reuseSessions=false</code>, <code>policy={}</code>, <code>schedule=null</code>, empty arguments/environment and a default category. A disabled app was silently re-enabled, a schedule was removed, timeouts were extended, and the audit event listed only the supplied field.

Current fix:
- <code>packages/shared/src/schemas.ts:101-147</code>: a default-free <code>ApplicationFieldsSchema</code> is used for updates; <code>ApplicationCreateSchema</code> applies defaults explicitly with <code>extend</code>; <code>ApplicationUpdateSchema = ApplicationFieldsSchema.partial()</code>.
- <code>apps/api/src/routes/admin-applications.ts:131-160</code>: the route validates the next effective executable path when <code>kind</code> is application, and only supplied fields are pushed into the SQL update.
- <code>apps/api/src/services/sessions.ts:119-141</code>: the resolved policy is stored in <code>sessions.metadata.policy</code> for later gateway checks.

Verification (executed against the disposable test database after the fix):
- Created an application with <code>enabled=false</code>, instance limit 7, 300-second session/idle timeouts, policy clipboard readwrite/audio false, custom arguments, environment and an all-day schedule.
- Sent <code>PATCH /api/v1/admin/applications/{id}</code> with only <code>{"description":"changed"}</code>.
- Re-read the application: description changed; enabled stayed false; limits and timeouts stayed 7/300/300; reuseSessions stayed true; policy clipboard/audio stayed readwrite/false; arguments, environment, category and schedule stayed unchanged. The temporary test passed.

Residual: <code>securityRelevant</code> in <code>admin-applications.ts:162-164</code> still does not include <code>schedule</code> or timeout changes, so a deliberate schedule or timeout change does not terminate running sessions in that route; the reconnect/sweeper path now enforces schedule (A-08 closed). The fixed schema has no update-time superRefine; the route compensates for executable path validation, and this should remain covered by tests.

## Fixes verified during this audit (source changed while the audit ran)

These fixes were landed during the audit and re-tested against the current files. They are real improvements, not assumptions.

1. Effective assignment policy at launch. <code>authorization.ts:188-190</code> returns <code>decision.policy</code>; <code>sessions.ts:130-140</code> stores it in <code>metadata.policy</code>; <code>session-policy.ts:20-38</code> prefers the stored effective policy. <code>tests/integration/acceptance.test.ts:98-99</code> asserts the fake agent receives <code>clipboard: disabled</code> from an assignment override. Verified by the passing 68-test suite.
2. Auth-session binding for session WebSockets. <code>sessions.ts:35-52</code> adds <code>asid</code>; <code>ws/gateway.ts:304-316</code> rejects a handshake whose auth session is missing, revoked or expired; <code>tests/integration/acceptance.test.ts:132-147</code> logs out, confirms the old token closes with 4003, then logs back in. Verified by the passing suite. Residuals: logout closes open sockets (A-07 is closed for that path), but auth-session expiry is not re-checked after attach and the token is not one-time (A-26).
3. Host binding for agent clipboard messages. <code>ws/gateway.ts:215-217</code> loads the session and requires <code>session.host_id === host.id</code>; <code>tests/integration/host-binding.test.ts</code> proves a wrong-host clipboard message is dropped and the owning host's message is delivered. Verified by the passing suite.
4. Instance-limit serialization. <code>sessions.ts:119-141</code> wraps the limit check, session insert and launch-ticket insert in <code>withTransaction</code> with <code>pg_advisory_xact_lock(hashtext(userId:applicationId))</code>; <code>tests/integration/instance-limit.test.ts</code> proves two concurrent launches produce exactly one 201 and one 409. Verified by the passing suite. Residual: the transaction does not cover assignment revocation, so a revoke racing a launch can still leave one session created after the revocation scan; consider a lock/epoch on the authorization path.
5. Current test baseline: <code>pnpm test</code> passed 68/68 on 2026-12-02 at 20:12. The Electron source-shell E2E is opt-in and unsigned installers remain outside CI.

## A-07 - Closed for logout (was Medium) - Open session sockets are now closed

**Current status (18:25): closed for logout/password change.** <code>session-sockets.ts</code> closes registered sockets; the acceptance test asserts an open stream closes with 4003. The evidence below is historical; the token-reuse/auth-expiry residual is A-26.

**Release blocking: No for logout - open sockets are closed; token reuse/auth expiry residual is A-26.**

Evidence:
- <code>apps/api/src/routes/auth.ts:89-104</code>: logout revokes only the current <code>auth_sessions</code> row and clears the cookies. It does not call <code>terminateSessionsForUser</code>, does not close hub session clients, and does not stop the agent process.
- <code>apps/api/src/ws/gateway.ts:343-353</code>: the newly added <code>asid</code> claim and auth-session lookup reject a new WebSocket handshake after logout. This is a real improvement: reattaching with the old token returns close code 4003.
- <code>apps/api/src/ws/gateway.ts:332-376</code>: an already attached socket is not re-checked; it continues to receive frames and send input after logout.
- The same gap applies to self-service password change: <code>apps/api/src/routes/auth.ts:115-136</code> revokes other auth sessions but does not close their existing session sockets. Admin suspension and admin password reset do terminate remote sessions (<code>admin-identity.ts:202-207</code>, <code>:224-236</code>), which is the correct behavior.
- Residuals after the <code>asid</code> fix: an existing socket is not closed on logout or auth-session expiry; the gateway checks the auth session only during the handshake; a token can be replayed for multiple concurrent sockets until its 15-minute expiry because there is no JTI/nonce or per-session socket cap. The acceptance test comment itself says the remote session remains alive after logout.

Verification (executed against the disposable test database with the current working tree):
- Launched an app, connected the session WebSocket, and waited for the ready message.
- Called <code>POST /api/v1/auth/logout</code>; the cookie session became invalid (401 on <code>/auth/me</code>).
- After 250 ms the existing WebSocket was still in OPEN state (readyState 1), and a binary frame sent by the fake agent was delivered to it.
- A new WebSocket with the same token was rejected with code 4003.

Impact: a user who logs out on a shared or compromised browser session leaves the remote desktop window live in another tab or window; a stolen session can continue until the remote session ends. Because the remote session can run for up to the application session timeout (default 8 hours), this is a meaningful revocation gap. It does not permit a new attachment, but it preserves existing control and screen access.

Recommended fix: associate hub session clients with the auth session id, close all clients for that auth session on logout and password change, and decide explicitly whether logout terminates the remote app session (recommended for a remote-access product). Add an end-to-end test that logs out while a socket is open and asserts closure and process/session termination.

## A-08 - Closed during audit (was Medium) - Schedule re-evaluation

**Current status (18:25): closed.** Reconnect and sweeper re-evaluation plus <code>schedule-enforcement.test.ts</code> are described in the current-status section; the evidence below is historical.

**Release blocking: No for reconnect/sweeper - schedule is re-evaluated; 30s/500 sweep latency remains.**

Evidence:
- <code>apps/api/src/services/authorization.ts:158-190</code> evaluates the schedule only in the launch path.
- <code>apps/api/src/services/sessions.ts:233-249</code>: <code>reconnectSession</code> checks ownership, status and host liveness only; it does not reload the application or call <code>evaluateApplicationAccess</code>.
- <code>apps/api/src/services/sessions.ts:335-363</code>: the sweeper checks launching, absolute session duration, disconnected timeout and a heartbeat-based idle timeout. It never evaluates the application schedule.
- <code>apps/api/src/services/sessions.ts:346-347</code>: the server idle check uses <code>last_heartbeat_at</code>, which the gateway updates on frames (approximately every 5 seconds), not on user input. The agent has a separate input-based watchdog, but a host/agent bug or missing limit leaves the server check ineffective. This is a defense-in-depth weakness even where the agent watchdog works.
- <code>apps/api/src/routes/admin-applications.ts:162-163</code>: <code>schedule</code> is not in the <code>securityRelevant</code> list, so a deliberate schedule change alone does not terminate running sessions (the A-06 reset bug was fixed during the audit, but this gap remains).

Verification (executed against the disposable test database):
- Created an application with an all-day UTC schedule, launched it, and waited for the session to reach <code>running</code>.
- Updated the stored schedule to a day that excluded the current UTC day (direct DB update to isolate the reconnect check; the HTTP PATCH route now preserves fields but still does not treat a schedule change as session-revoking).
- <code>POST /api/v1/portal/sessions/{id}/reconnect</code> returned 200 with a fresh WebSocket token; the session remained active.

Impact: a user who launches just before the allowed window ends can keep using the app for the remainder of the configured maximum session (up to 24 hours by schema; default 8 hours), and can reconnect after the schedule excludes them. This defeats a common "working hours" security control.

Recommended fix: re-evaluate effective access, including schedule, on reconnect and periodically in the sweeper; terminate sessions when outside the window; include schedule changes in session revocation; use input-based activity for server-side idle enforcement (or state explicitly that the agent watchdog is authoritative).

## A-09 - Closed during audit (was Medium) - MFA failure lockout and audit

**Current status (18:25): closed.** MFA failures now count/lock/audit and recovery consumption is atomic; the test is described in the current-status section; the evidence below is historical.

**Release blocking: No - MFA failures now lock and audit; the TOTP last-step race is a low residual.**

Evidence:
- <code>apps/api/src/auth/service.ts:84-101</code>: only an incorrect password increments <code>failed_login_count</code> and can lock the account.
- <code>apps/api/src/auth/service.ts:104-129</code>: an incorrect TOTP or recovery code throws <code>MFA_REQUIRED</code> without incrementing the counter, without an audit event, and without a delay.
- <code>apps/api/src/routes/auth.ts:70-72</code>: the login route has only a per-IP rate limit (default 10/min). An attacker who knows the password can distribute attempts across IPs; the TOTP space is 10^6 and there is no per-account MFA lockout.
- The verification query (<code>auth/service.ts:117-124</code>) and the last-step update (<code>:109-112</code>) are not atomic; two concurrent correct codes can both succeed, and two concurrent uses of one recovery code can both succeed.

Impact: an attacker with a valid password can brute-force TOTP or recovery codes without triggering the account lockout or a security alert. Recovery codes are 48-bit values hashed with unsalted SHA-256, and the default set is ten. The risk is lower than a password compromise but is material for an enterprise remote-access product.

Recommended fix: count and audit all second-factor failures, apply a per-account progressive delay/lockout after a small number of failures, use atomic conditional updates for <code>totp_last_step</code> and recovery-code consumption, use a stronger recovery-code hash/length, and consider a WebAuthn/passkey option for administrators.

## A-10 - Medium - Session termination is not durable when the host agent is offline

**Release blocking: YES if access revocation must stop a running application; otherwise disclose as a residual risk.**

Evidence:
- <code>apps/api/src/services/sessions.ts:264-291</code>: <code>terminateSession</code> updates the database to <code>ended</code>, then calls <code>hub.sendToAgent(...)</code> and ignores the boolean result. There is no durable terminate queue or desired-state column.
- <code>apps/host-agent/src/agent.ts:103-110</code>: on reconnect the agent reports every locally running session as <code>running</code>.
- <code>apps/api/src/ws/gateway.ts:198-206</code>: the server only updates a session to running if its database status is still active. If the session was already ended while the agent was offline, the status update is dropped and no terminate message is sent back.
- <code>apps/api/src/services/sessions.ts:326-363</code>: the sweeper can end sessions while a host is offline. A subsequent agent reconnect does not reconcile the local process list with the ended database state.
- Agent stop/cleanup only runs on a received <code>terminate</code>, a process exit, SIGINT/SIGTERM, or a local watchdog. It is not driven by a server-side generation or epoch.

Impact: if an administrator revokes an assignment, disables/deletes an application, suspends a user, or ends a session while the host is offline, the launched Windows process can keep running after the server has ended the session. The user cannot view it through the gateway, but the process may still hold file handles, network connections and credentials. On reconnect the agent does not kill it. This undermines the "termination" and "access revoked" guarantees in a way that is not obvious from the session status.

Recommended fix: persist a desired session state/terminate reason with a monotonically increasing generation; on every agent reconnect, send the authoritative active-session list and terminate any local session not present or whose generation is stale; have the agent acknowledge termination; keep a durable pending-command table until acknowledged.

## A-11 - Low/Medium (mostly fixed) - WebSocket flood and clipboard residuals

**Current status (18:25): mostly fixed.** Input, quality and clipboard messages are runtime-validated; budgets are 500/30/10 per second; the agent has a bounded rejection counter. The residual is per-socket clipboard PowerShell spawning (still capped at 10/s per socket but unlimited sockets) and no per-session client cap. The original finding below is retained as historical evidence.

**Release blocking: No, but fix before public exposure.**

Evidence:
- <code>apps/api/src/ws/gateway.ts:352-369</code>: the 500 events/s budget covers only <code>input</code>. <code>quality</code> and <code>clipboard.set</code>/<code>clipboard.read</code> have no per-second or per-session budget; the 64 KiB per-message limit still allows many messages.
- <code>apps/host-agent/src/win32.ts:287-294</code>: every accepted clipboard write spawns a new <code>powershell.exe</code> process. The bridge has no queue, coalescing or process cap.
- <code>apps/host-agent/src/win32.ts:174-182</code>: <code>typeUnicode</code> loops over every character and calls <code>SendInput</code> twice per code unit; a single input event can carry up to roughly 64 KiB of text.
- <code>apps/api/src/services/agent-hub.ts:73-87</code>: there is no limit on the number of browser sockets attached to one session.
- <code>apps/host-agent/src/agent.ts:191-196</code>: malformed numeric quality fields become NaN, and a NaN frame interval can produce a near-zero timer.

Impact: an authenticated user with a session can spawn many PowerShell processes, burn host CPU with large text input, open many duplicate viewer sockets to amplify egress, or trigger the crash in A-03. This is a denial-of-service risk against the host and other sessions on the same host.

Recommended fix: validate and rate-limit every browser message type; cap clipboard messages per interval; coalesce clipboard writes; cap clients per session; validate quality numbers and reject NaN; consider a native clipboard API instead of PowerShell (F-011).

## A-12 - Medium - Login is global while users are org-scoped; AUTH-012 overstates tenant isolation

**Release blocking: No for the current single-organization beta; blocks any multi-tenant claim.**

Evidence:
- <code>apps/api/src/auth/service.ts:50-55</code>: login resolves <code>lower(email) OR lower(username)</code> across all organizations with <code>ORDER BY created_at ASC LIMIT 1</code>; there is no organization selector or org slug in the login request.
- <code>apps/api/migrations/001_init.sql:46-48</code>: uniqueness is only <code>(org_id, username)</code> and <code>(org_id, lower(email))</code>. Two organizations may therefore have the same identifier.
- <code>docs/FEATURE_MATRIX.md:38</code> (AUTH-012) says "All control-plane queries are org-scoped" and is marked IMPLEMENTED. That is not true for login and several global counters.
- <code>apps/api/src/routes/system.ts:55-95</code> and <code>:150</code>: metrics and the overview <code>hostsOnline</code> counter are global, not org-scoped. The metrics endpoint is unauthenticated.
- <code>apps/api/migrations/001_init.sql</code> has no database row-level security and no constraints that <code>user_roles</code>, <code>group_members</code> or <code>application_assignments</code> principals share an org. Application code checks these today, but a single missed check is not contained by the schema.

Impact: in a multi-org deployment, a duplicate email/username causes the wrong account to be selected (login failure/DoS, or authentication against unexpected credentials); global metrics leak aggregate cross-tenant counts. The current single seeded organization means this is not exploitable today, but the documented isolation claim is too strong.

Recommended fix: authenticate with an explicit org/tenant (slug, subdomain or globally unique identifier), make identifiers globally unique or scope the login lookup, add org consistency constraints/RLS, and scope every metric and overview count.

## A-13 - Low (mostly fixed) - Health/metrics exposure

**Current status (19:30): mostly fixed.** <code>/metrics</code> requires <code>METRICS_TOKEN</code> or a loopback request and is no longer in the global rate-limit allowlist. <code>/health</code> remains unauthenticated, rate-limit exempt and performs a DB query. The evidence below is historical for metrics; the health residual remains.

**Release blocking: No if the reverse proxy restricts them; yes if the API is directly reachable.**

Evidence:
- <code>apps/api/src/app.ts:107-111</code>: the global rate limiter allowlists <code>/health</code> and <code>/metrics</code>.
- <code>apps/api/src/routes/system.ts:40-53</code> and <code>:55-95</code>: both endpoints execute database queries; <code>/metrics</code> runs five queries per request.
- Live probe: three consecutive requests to <code>http://127.0.0.1:8080/metrics</code> returned 200 each, with no authentication.
- <code>docs/SECURITY_FINDINGS.md:16</code> (F-010) already accepts this with a proxy restriction. The independent finding is that the rate-limit exemption increases the DoS surface and is not enforced by the application.

Impact: an unauthenticated client can generate database load and read aggregate counts (users, hosts, sessions, security events). If the API is exposed without the documented proxy restriction, this is a remote DoS and information leak.

Recommended fix: require a scrape token or loopback-only binding for metrics/health, remove the allowlist exemption or apply a separate strict limit, and document the proxy rule as mandatory rather than advisory.

## A-14 - Low residual - MFA key rotation/versioning absent

**Current status (20:00): placeholder and cookie guard fixed; key rotation remains. Release blocking: No.**

Verified: <code>apps/api/src/config.ts:67</code> rejects <code>change-me</code>, <code>development</code>, <code>example</code> and <code>replace-with</code> placeholders in production; <code>:70-72</code> rejects <code>COOKIE_SECURE=false</code>; <code>SESSION_SECRET</code> requires 32 characters. The example <code>replace-with-at-least-32-random-bytes</code> is now rejected.

Residual: the MFA AES-256-GCM key is still derived from <code>SESSION_SECRET</code> with a fixed HKDF salt/info and no key-version envelope. Rotating the secret makes existing TOTP secrets undecryptable unless a migration/re-encryption path is added. Recommended: add a key-version envelope and re-encrypt on login, or document a planned re-enrollment procedure.

## A-15 - Closed during audit (was Low/Medium) - Policy monotonicity and audio default

**Current status (20:00): closed.** <code>packages/shared/src/access.ts:105</code> now applies <code>captureMode: window</code> only when the override requests window; an override can no longer widen a window app to desktop. <code>:62</code> sets <code>DEFAULT_APPLICATION_POLICY.audio = false</code>. <code>tests/unit/access.test.ts:132-138</code> asserts both. Residual: empty allowlists still mean "no restriction" in <code>intersectStrings</code>; this only matters if future agent enforcement interprets them literally. No release blocker.

## A-16 - Closed during audit (was Low) - API responses are no-store

**Current status (18:43): closed.** <code>apps/api/src/app.ts</code> registers an <code>onSend</code> hook that sets <code>Cache-Control: no-store</code> on every response whose URL starts with <code>/api/</code>. The prior test observed <code>null</code> before the hook existed; the source change is the current evidence. No independent authenticated proxy-cache test was run, which is a residual verification gap, not an open finding.

## A-17 - Closed for connect-src (was Low) - CSP connect target restricted

**Current status (18:43): closed for the original connect-src issue.** <code>apps/api/src/app.ts:99</code> now sets <code>connect-src</code> to <code>'self'</code>, <code>config.PUBLIC_ORIGIN</code> and the ws variant of that origin, rather than any <code>ws:</code>/<code>wss:</code>. The live headers captured earlier in the audit showed the old broad directive; restart the API to observe the new header. <code>style-src 'unsafe-inline'</code> remains, and no DOM XSS sink was found; CSS-injection hardening is the low residual.

## A-18 - Low (JTI fixed) - Launch-specification binding remains incomplete

**Current status (18:25): JTI replay is fixed.** <code>jti-store.ts</code> persists consumed identifiers, prunes expiry, fails closed on corruption and is wired into the agent; <code>jti-store.test.ts</code> passes 4/4. The remaining issue is launch-specification binding: executable path, arguments, environment, limits and the unused policy hash are still not covered by the ticket. The original memory-only description below is historical.

**Release blocking: No; disclose and harden.**

Evidence:
- <code>apps/api/src/services/sessions.ts:143-155</code>: the signed ticket contains typ, jti, sid, sub, app id, host id, a policy hash, iat and exp. It does not contain the executable path, arguments, environment, working directory or launch limits.
- <code>apps/host-agent/src/agent.ts:258-273</code>: the agent verifies typ, sid, app id, host id, jti, signature and expiry, but never compares the <code>policy</code> hash to the policy it receives, and does not bind the executable/arguments/environment.
- The launch message with <code>app</code> and <code>limits</code> travels alongside the ticket on the authenticated agent WebSocket. A TLS-terminating proxy or a compromised control-plane-to-agent path could alter the executable or policy while the ticket still verifies.
- The JTI store is now durable (<code>jti-store.ts</code>), so the old in-memory/restart replay issue is closed; the remaining A-18 issue is that the ticket does not bind the full launch specification.

Impact: the signature protects the session/app/host identity but not all launch parameters. This is a defense-in-depth gap consistent with the documented external-TLS trust assumption; it is not an unauthenticated browser bypass. The ENF-002 caveat is now historical for JTI storage; the remaining gap is launch-spec binding.

Recommended fix: include a hash of the full launch specification (path, arguments, environment, working directory, limits, effective policy) in the ticket and have the agent recompute and compare it; compact or sequence the replay set; persist used JTIs server-side for audit/revocation; keep the 60-second expiry.

## A-19 - Closed during audit (was Low) - Source maps disabled

**Current status (18:25): closed.** <code>sourcemap: false</code> is in the current Vite config; the old build artifact must not be deployed. The evidence below is historical.

**Release blocking: No.**

Evidence:
- <code>apps/web/vite.config.ts:24-26</code> sets <code>sourcemap: true</code>.
- The current built tree contains <code>apps/web/dist/assets/index-CdPZWknv.js.map</code> (about 2.3 MB), and a live request returned 200 with <code>application/json</code> for the map.
- The map exposes original source structure and comments to any unauthenticated visitor.

Impact: source disclosure aids vulnerability discovery; no secret material was found in the map. This is a hardening issue, not 
not a direct compromise.

Recommended fix: disable or hidden-source-map production builds and upload maps to an authenticated error tracker instead.

## A-20 - Low residual - Legacy password-hash upgrade and test timing

**Current status (20:10): mostly fixed. Release blocking: No.** scrypt now uses N=32768 with a 64 MiB maxmem bound and bounded stored parameters; recovery codes are 80-bit and consumed atomically; the TOTP last-step update is now conditional (<code>auth/service.ts:109-118</code>). The original replay-race finding is closed.

Residual: hashes created with the older N=16384 are still accepted and are not rehashed on successful login, so legacy credentials remain at the older cost indefinitely. The higher scrypt cost also made one loaded full-suite run hit the 60s acceptance hook timeout; the current run is green, but CI should allow a larger hook timeout and monitor per-login memory. Recommended: rehash on login when the stored parameters are below the current target.

## A-21 - Low residual - Cookie prefix and HTTP startup guard

**Current status (20:00): COOKIE_SECURE guard fixed; two hardening items remain. Release blocking: No; F-003 remains separate.**

Verified: <code>apps/api/src/config.ts:70-72</code> rejects <code>COOKIE_SECURE=false</code> in production, so production cookies remain Secure by default.

Residual: the session/CSRF cookies still lack a <code>__Host-</code> prefix, and <code>apps/api/src/index.ts:6</code> still listens without refusing a non-loopback plain-HTTP production configuration. The external TLS requirement (F-003) remains a release blocker independent of the cookie flag.

## A-22 - Closed during audit (was Low) - CSV formula injection neutralized

**Current status (18:25): closed.** The CSV escape prefix is in place; the evidence below is historical.

**Release blocking: No.**

Evidence:
- <code>apps/api/src/routes/system.ts:29-32</code>: <code>csvEscape</code> quotes values containing comma, quote or newline but does not prefix cells beginning with <code>=</code>, <code>+</code>, <code>-</code> or <code>@</code>.
- <code>apps/api/src/routes/system.ts:261-287</code> exports session rows containing user email, application name, host name and end reason.

Impact: if an operator opens the CSV in Excel/LibreOffice, a crafted application/host/end-reason value could execute a formula or external link. Most source fields are administrator-controlled, so this is a low-severity integrity issue rather than an unauthenticated injection.

Recommended fix: prefix dangerous cells with a single quote or space and document the export as untrusted; keep the BOM.

## A-23 - Closed for SBOM (was Low) - SBOM regenerated and lock-hash verified

**Current status (18:43): closed for the SBOM finding.** <code>docs/SBOM.json</code> is CycloneDX 1.5 with 147 production components and embeds <code>netplus:pnpmLockSha256 = 555efe24fbf16dbf</code>; the auditor recomputed the <code>pnpm-lock.yaml</code> SHA-256 and it matches. The full-tree <code>pnpm audit --json</code> still reports dev/test advisories (35 advisory objects: 4 critical, 20 high, 12 moderate, 1 low), which are outside the production gate but should remain in CI. Production audit is 0/183.

## A-24 - Closed during audit (was Low) - Host-scoped hub messages

**Current status (18:25): closed.** Host-scoped session maps and inventory waiters are in place; the evidence below is historical.

**Release blocking: No.**

Evidence:
- <code>apps/api/src/services/agent-hub.ts:43-56</code>: <code>unregister()</code> iterates every <code>sessionClients</code> entry and sends a disconnected status to all clients, not only clients of the disconnected host. A single agent disconnect therefore makes unrelated browser sessions display a disconnected notice.
- <code>apps/api/src/services/agent-hub.ts:119-143</code>: inventory waiters are keyed only by request id; <code>resolveInventory(hostId, message)</code> ignores <code>hostId</code>. A compromised agent that learns a request id could resolve another host's pending scan.
- <code>apps/api/src/ws/gateway.ts:59,118-124</code>: the session policy cache is unbounded and never evicted; long-running process memory grows with session count.

Impact: cross-host availability/UI noise and a small cross-host data-integrity risk; UUID request ids make the inventory case unlikely. Memory growth is a slow DoS over a long uptime.

Recommended fix: scope the disconnect notification to the host's sessions, store the host id in the inventory waiter and verify it, and evict or bound the session policy cache.

## A-25 - Low/Medium residual - Electron distribution and privileged setup surface

**Current status (20:10): the IPC/deep-link/file-navigation issues are fixed; residual client-distribution risk remains. Release blocking: No for the API-only beta; yes for a signed/distributed Electron client until the installer/update gaps are closed.**

Verified in the current Electron source:
- <code>save-config</code> and <code>get-config</code> now require <code>isSetupFrame(event)</code>; only the exact local <code>setup.html</code> path may save the server profile (<code>main.mjs:238-252</code>).
- <code>will-navigate</code> permits only the app's own <code>setup.html</code>/<code>error.html</code> file pages; other file:// navigation is blocked, and non-trusted https links open externally (<code>main.mjs:128-144</code>).
- Deep links only bring an existing window forward and cannot change the server profile (<code>main.mjs:272-286</code>).
- BrowserWindow sandbox/contextIsolation/no-nodeIntegration, permission handlers and print/external-link origin checks are present.

Residual: the NSIS/portable installers are unsigned, there is no signed update path, and Electron 45.6.0 is a devDependency so <code>pnpm audit --prod</code> does not track Electron/Chromium runtime advisories. The local setup page remains a privileged IPC surface; its CSP and exact-path check are the controls. No independent Electron pentest was performed.

## A-26 - Low - Session WebSocket token reuse remains

**Current status (20:10): auth-session expiry is now re-checked every 30 seconds; token reuse remains. Release blocking: No.**

Verified:
- <code>gateway.ts:394-407</code> runs a 30-second auth-session lookup and closes the socket with 4003 if the auth session is revoked/expired. Logout, self password change and administrator suspension/reset also close registered sockets via <code>session-sockets.ts</code>.
- The 30-second interval leaves a small expiry window; the interval is cleared on socket close.

Residual: a signed session token can still be used to open multiple concurrent sockets until its 15-minute expiry; there is no JTI/nonce, per-session client cap or one-time token. The socket registry is in-memory and single-instance, so a multi-instance deployment would not close sockets on another node (F-007). A stolen token can therefore create several viewers during its lifetime.

Recommended: add a token JTI/reuse check, cap sockets per session, and use a shared revocation signal when scaling beyond one API instance.

## Positive controls verified

The following controls were confirmed by code review, live header probes or the current 68-test suite:
- Deny-by-default application access, explicit deny precedence, group/user assignments, and cross-user session deletion returning 404.
- Server-side launch authorization, signed Ed25519 launch tickets, ticket expiry and JTI checking, and control-key pinning by the agent.
- Effective assignment policy now reaches the launch message; the A-06 PATCH reset is fixed; the instance-limit transaction is serialized.
- Cookie session HttpOnly/SameSite=Lax (Secure by default in production), CSRF double-submit on every reviewed cookie mutation, and bearer/agent separation.
- TOTP replay rejection, recovery-code hash storage, MFA secret encryption at rest, and account lockout after password failures.
- Suspension/password reset revoke auth sessions and terminate remote sessions; assignment removal/disable terminates active sessions.
- Session WebSocket token in the <code>Sec-WebSocket-Protocol</code> header rather than the URL, Origin allowlist, user/session ownership check, auth-session binding, and host binding for agent clipboard messages.
- No SQL injection found in the reviewed parameterized queries; no shell interpolation in process launch (<code>spawn</code> with <code>shell:false</code>, numeric taskkill, base64 clipboard); no server-side SSRF in icon/logo handling.
- Static path-traversal probes returned 403 in this configuration; CORS rejected an unlisted Origin; Helmet CSP/HSTS/CORP/COOP headers are present.
- 68/68 tests pass on the current working tree, including the new RBAC, schedule, MFA-lockout, application-PATCH, host-binding, instance-limit, WS-validation and agent-control tests.

## What could not be verified

- **OS-level isolation or escape**: no adversarial Windows lab, restricted token, AppLocker/WDAC or multi-user session test was run. A-01 is therefore a code/design finding, not an exploitation result.
- **Production TLS/reverse proxy**: the audit used the local HTTP listener; certificate validation, HSTS at the edge, proxy query redaction and real-client-IP handling were not tested. F-003 remains blocked.
- **Multi-organization isolation**: only one seeded organization exists. Cross-org IDOR, duplicate-identifier behavior and RLS effectiveness could not be exercised.
- **Real host-agent process crash**: malformed control messages are rejected by the gateway, Zod parser, and dispatch guard in unit/integration tests; a real Windows agent process kill and recovery were not executed.
- **Auth-session expiry and WS token replay after attach**: code paths were reviewed; an expiry-while-open and multi-socket replay test was not run. The open-socket-after-logout closure is now covered by the acceptance test (4003).
- **Host key plaintext/ACL**: the current host is fixed (.env restricted, agent config DPAPI-sealed, control key directory ACL verified). The production installer path and service-account ACL were not available; persistence of these ACLs across upgrades/other hosts is unverified.
- **Dependency exploitability**: the current production audit reports 0 advisories across 183 packages; no CVE exploit or pentest was performed, and dev/test-package advisories remain. Common static traversal and malformed URL probes did not produce a bypass in this configuration.
- **Electron packaged installers**: the E2E test is opt-in; the unsigned installed binary, auto-update and OS protocol registration were not executed in this audit.
- **Backup encryption/restore, audit WORM/SIEM, WebAuthn/LDAP/SAML/OIDC, RDP/WebRTC, file transfer, printing, audio/microphone, multi-monitor** are not implemented or not covered by this audit.

## Recommended release gate

Minimum before a production release, regardless of the OS-isolation roadmap:
1. Fix the remaining hard blockers: A-01 (OS isolation), F-003 (external TLS/startup guard), and A-25 residual (signed Electron installers/update and Electron runtime advisory tracking) before distributing the client; keep the A-04 installer/documentation ACL checks. A-10 is required if access revocation must stop a running app while the host is offline.
2. Treat A-12 (global login/multi-tenant), A-13 residual (/health exposure), A-17 residual (inline styles), A-20 residual (TOTP last-step race) and A-26 (WS token reuse/auth expiry) as required hardening for the corresponding claims; remove the claim or document the boundary if not fixed. Production dependencies and the SBOM are now clean at this snapshot; re-run the audit each release.
3. Commit the fixes that landed during this audit and keep the new regression tests: RBAC escalation, schedule enforcement, MFA lockout, application PATCH preservation, host binding, instance limit, WS validation, agent control validation, JTI replay and agent-key-at-rest. Add tests for an auth session expiring while a socket is open, multiple sockets with one token, offline termination/reconciliation, and the Electron save-config sender check.
4. Regenerate the SBOM and run <code>pnpm audit --prod</code> in CI; record the result and update <code>docs/SECURITY_FINDINGS.md</code>/<code>docs/FEATURE_MATRIX.md</code> with the current status rather than the older overclaims.
5. Keep the honest non-claims: app-only capture is not isolation, the API has no built-in TLS, the Electron installers are unsigned, and real-host acceptance is not CI.

---

# Addendum - 2026-12-07 - Phase 6 auth / identity / authorization / session / audit

Auditor: independent read-only subagent. Snapshot: `HEAD e25481c` (2026-12-07 13:59 +0330) plus untracked work-in-progress files (`apps/api/src/routes/admin-security-endpoint.ts`, `apps/api/src/services/endpoint-protection.ts`, `apps/api/src/services/firewall-audit.ts`, web posture panel). No production code, schema, configuration or database row was changed. Line numbers are for this snapshot; re-confirm after the next commit.

Commands executed for evidence:

```powershell
pnpm audit --prod --json                       # exit 0, 0 advisories (info/low/moderate/high/critical)
node scripts/release/generate-sbom.mjs --check # exit 1 - committed SBOM is stale (P6-10)
git status --porcelain                         # shows the untracked WIP posture files
```

Not performed: exploit traffic against any deployment, destructive database tests, PowerShell endpoint execution, full `pnpm test` (the 669/2 baseline was not re-run in this pass).

**Scope correction that changes the question.** SEC-005 "trusted devices" does not exist in this snapshot: no table, column, route or policy. `docs/FEATURE_MATRIX.md:122` marks SEC-005 **BLOCKED**, `.project-state/PARITY_PROGRAM.md:64` (P-010) is **backlog**, and a search for `trusted device|device_id|deviceId` in `apps/api/src`, `apps/api/migrations` and `packages/shared/src` returns no product code. SEC-006/007 have no committed implementation either; the untracked read-only posture routes are WIP. The answers below therefore audit the nearest existing trust primitives: WebAuthn credentials, MFA recovery codes, `auth_sessions`, and the signed WebSocket session token.

## Direct answers to the six questions

1. **Trusted device:** absent. The nearest equivalent, a WebAuthn passkey, **can be enrolled from any authenticated session with no password/MFA re-authentication** and **survives logout, password change and administrator password reset** (P6-01). Recovery codes behave the same way. The assertion ceremony itself is replay-resistant. Missing session binding: `auth_sessions` has no `device_id`, authentication method/`amr`, or `step_up_at`; IP/user-agent are stored but never compared; the WS token has no JTI/one-time use (P6-03).
2. **Open sockets:** logout, self password change, admin reset and suspension close the registered `/ws/session` and `/ws/rdp` sockets and stop WebRTC (`apps/api/src/ws/session-sockets.ts:23-44`, `apps/api/src/ws/gateway.ts:1405-1415`, `apps/api/src/ws/rdp.ts:379-392`). Gaps: observer sockets are outside that registry (<=30 s lag), the registry is per process (no multi-instance), and IP-denial/network-policy/role downgrades do not close sockets (P6-04).
3. **IDOR/tenant:** no IDOR found in sessions, audit, IP denials, working hours, directory or shadow routes; all filter `org_id` and return 404 cross-org. The new read-only EDR/firewall posture endpoints are **global**, not org-scoped, and spawn PowerShell per request (P6-07). No device/firewall mutation endpoint exists.
4. **Audit:** unknown-user and non-active-account login attempts, CSRF failures, permission-denied 403s and session-token reuse/open-close are not audited; the audit table is mutable and cascades on org delete; an agent-controlled log line is written unbounded (P6-06). The "must not log" list is honoured in the reviewed paths.
5. **Credential weaknesses that affect trust:** no step-up for credential enrolment/rotation; `must_change_password` is ignored; temporary passwords never expire; MFA is optional with no admin enforcement; LDAP login failures never increment the local lockout; account lockout can be kept active by an attacker (P6-01/P6-02/P6-05 and Q5 residuals).
6. **Design constraints:** see the final section. They are implementable with the existing WebAuthn table and `auth_sessions`, but physical-authenticator, real-IdP/AD and multi-replica behaviour cannot be validated on this one host.

## Findings, ranked

| ID | Severity | Finding | Blocks production release? |
|---|---|---|---|
| P6-01 | **High** | Passkey enrolment and recovery-code regeneration are persistent credentials minted with no password/MFA step-up, and survive password change and admin reset | **Yes** for any deployment offering passkeys/recovery codes; fix before a security-sensitive beta |
| P6-02 | Medium | `mustChangePassword` is accepted then ignored; admin temporary passwords never expire or force rotation | No, but the admin reset contract is false |
| P6-03 | Medium | No trusted-device model and no session device/step-up binding; IP/user-agent recorded but unused; WS token reusable | No extra beyond F-012/A-26; **blocks any SEC-005 claim** |
| P6-04 | Medium | Open-socket revocation incomplete at the edges: observers, single-instance registry, IP/policy/role changes | Conditional: yes for "immediate revocation" claims on those paths |
| P6-05 | Medium | Directory login never increments the local lockout; directory login/OIDC start/unknown identifiers sit outside the network policy | No for local-only beta; yes if directory login is a supported path |
| P6-06 | Low/Medium | Audit gaps plus mutable audit and agent-controlled log injection | No |
| P6-07 | Low/Medium | WIP EDR/firewall posture routes are global, spawn PowerShell per request, and return raw error text | No if kept read-only, org-gated and sanitized; do not ship the untracked WIP as-is |
| P6-08 | Low | RDP one-time ticket accepted in the URL query string | No |
| P6-09 | Low | Cookie hardening residual (no `__Host-`, `SameSite=Lax`, non-HttpOnly CSRF cookie) | No |
| P6-10 | Low (release hygiene) | Committed SBOM is stale vs `pnpm-lock.yaml`; supply-chain CI would fail | Yes as a release/CI gate, not a runtime vulnerability |

## P6-01 - High - A stolen session can mint durable credentials (passkey, recovery codes) with no step-up

**Release blocking: YES** for any deployment where passkeys or MFA recovery codes are offered.

Evidence:
- `apps/api/src/auth/context.ts:115-119`: `requirePasswordCurrent()` is just `requireAuth()`; the comment says password changes are optional. Every "current password" call site is therefore protected only by a session cookie and CSRF.
- `apps/api/src/routes/auth-webauthn.ts:118-124` and `:126-143`: register options/verify use that no-op hook + CSRF, so any live session can add a passkey.
- `apps/api/src/routes/auth.ts:223-239`: `POST /auth/mfa/recovery-codes` regenerates ten recovery codes from session + CSRF and returns them in plaintext; it requires no TOTP code, no password and no recent step-up.
- `apps/api/src/auth/webauthn.ts:351-464`: passkey login verifies the assertion and calls `issueSessionForUser` directly (`:463-464`); it never checks `totp_enabled`. A passkey is a complete alternative to password + TOTP.
- `apps/api/src/routes/auth.ts:117-140` (self password change) and `apps/api/src/routes/admin-identity.ts:294-324` (admin reset) update the password, revoke sessions, close sockets and terminate remote sessions, but never delete or revoke `webauthn_credentials` or `mfa_recovery_codes`.
- `apps/api/src/auth/webauthn.ts:85-88`: the only credential deletion path is the user's own `DELETE /api/v1/auth/webauthn/credentials/:id`; there is no administrative revoke.

Impact: transient cookie theft (shared PC, proxy/log leak, malicious extension) escalates to durable account takeover. "Change your password" and "reset the user's password" do not evict the attacker; a passkey also bypasses TOTP. Regenerating recovery codes invalidates the victim's existing set, which is both a lockout and a persistence primitive.

Replay is **not** the weakness here: the WebAuthn challenge is single-use (`apps/api/src/auth/webauthn.ts:115-132`), bound to an HttpOnly browser cookie (`apps/api/src/routes/auth-webauthn.ts:88-100`), and the counter is compare-and-set (`apps/api/src/auth/webauthn.ts:429-444`). The weakness is enrolment/rotation.

Verification commands (read-only):

```powershell
grep -rn "DELETE FROM webauthn_credentials" apps/api/src   # only auth/webauthn.ts:86
grep -rn "DELETE FROM mfa_recovery_codes" apps/api/src     # auth.ts:209 (disable) / service.ts:277 (enrol)
grep -rn "requirePasswordCurrent" apps/api/src             # all resolve to requireAuth
```

Reproduction outline (disposable `netplus_test`, not executed destructively in this pass): log in; `POST /api/v1/auth/webauthn/register/options` then `/verify` with a virtual authenticator; change the password and log out; the new passkey still signs in. The same session can call `POST /api/v1/auth/mfa/recovery-codes` and receive ten codes. The code paths make this deterministic; a temporary Vitest harness would confirm it but was not added because this audit is read-only.

Minimum fix: require a fresh first factor (password or a fresh assertion from an already-trusted credential) no older than ~5 minutes for passkey add/remove, recovery-code regeneration and MFA enable/disable; store `step_up_at` on `auth_sessions` and check it server-side. On admin password reset, revoke/soft-delete the user's passkeys and recovery codes (keep audit rows), and notify the user. Residual after that fix: a stolen session can still do anything the session is allowed to do until revoked; document that.

## P6-02 - Medium - `mustChangePassword` is accepted but never enforced; temporary passwords never expire

Evidence:
- `packages/shared/src/schemas.ts:97`: `UserCreateSchema.mustChangePassword` defaults to `true`.
- `apps/api/src/routes/admin-identity.ts:186-189`: the insert hardcodes `must_change_password` to `false` and ignores the body field.
- `apps/api/src/routes/admin-identity.ts:303`: admin reset sets `must_change_password=false` and `:323` returns the temporary password; there is no expiry.
- `apps/api/src/auth/context.ts:115-119` and the absence of any `must_change_password` gate in `getAuthContext`/`requirePermission`: the flag is never enforced.
- `apps/api/src/db/seed.ts:55-60`: the bootstrap administrator is also created with `false`.

Impact: an administrator-issued temporary password remains a permanent credential, known to the administrator indefinitely, contradicting the "temporary password / forced change" workflow exposed in the UI. Combined with P6-01, a password reset is not a remediation.

Verification: `grep -rn "must_change_password" apps/api/src` — the flag is selected and displayed, never required. Release: No; fix or remove the flag so the contract is honest.

## P6-03 - Medium - No trusted-device model; session binding is missing

Evidence:
- `docs/FEATURE_MATRIX.md:122` (SEC-005 BLOCKED), `.project-state/PARITY_PROGRAM.md:64` (P-010 backlog); no `trusted_devices`/`device_id` in `apps/api/migrations` or `apps/api/src`.
- `apps/api/migrations/001_init.sql:71-82`: `auth_sessions` stores `ip` and `user_agent` (`:76-77`) but no `device_id`, authentication method, `amr`, `step_up_at` or rotation epoch.
- `apps/api/src/auth/context.ts:59-108`: the context never compares stored IP/user-agent with the request; there is no new-device or impossible-travel signal.
- `apps/api/src/services/sessions.ts:41-58`: the WS token claims are `typ,sid,sub,asid,iat,exp`; no JTI, device, audience or one-time marker.
- `apps/api/src/lib/crypto.ts:117-134`: verification checks signature and expiry only. `apps/api/src/ws/gateway.ts:947-980` accepts the token until its 15-minute expiry, for multiple concurrent sockets (existing A-26).

Impact: a stolen cookie or WS token works from any network and user agent until TTL. There is no "unknown device requires MFA" gate to sell as SEC-005, no per-device session list, and no user-security page to revoke one device (only "revoke all other sessions" via password change).

Verification: `grep -rni "device_id|trusted" apps/api/src apps/api/migrations` returns nothing product-side; decode an `np1.` session token to see the claims above. Release: no additional blocker beyond the already-disclosed F-012/A-26, but SEC-005 must stay BLOCKED.

## P6-04 - Medium - Revocation of open sockets is incomplete at the edges

Evidence:
- Observer sockets are not in the revocation registry: `apps/api/src/ws/gateway.ts:846` calls `registerObserverSocket`, while `apps/api/src/ws/session-sockets.ts:17-21` only holds owner/RDP sockets. If the **observer's** auth session is logged out/revoked, the observer keeps receiving frames for up to 30 s until `apps/api/src/ws/gateway.ts:882-893` notices. (Owner logout does end the observation: `apps/api/src/ws/gateway.ts:1408-1414`.)
- The registry is a process-local `Set` (`apps/api/src/ws/session-sockets.ts:9`). In a multi-instance deployment only the node that processed the logout closes its sockets (F-007).
- IP denials and network-policy changes are evaluated only at HTTP request / WS upgrade time (`apps/api/src/security/network-access.ts:432-531`); the open-socket timer re-checks only `auth_sessions` (`apps/api/src/ws/gateway.ts:1030-1041`), never the org policy. An admin who blocks an attacker's IP does not cut an open stream.
- A role-permission downgrade via `PATCH /api/v1/admin/roles/:id` (`apps/api/src/routes/admin-identity.ts:557-586`) does not revoke auth sessions, close sockets or terminate running sessions; only user role/group changes do (`:267-274`).
- Host agent: there is no key-revoke/rotation route (`apps/api/src/routes/hosts.ts` has only enroll/patch/delete). `DELETE /hosts/:id` is blocked by `sessions.host_id ... ON DELETE RESTRICT` (`apps/api/migrations/001_init.sql:171`) once a session has ever existed, and the open agent socket is not closed on a host-row change. The handshake nonce cache is in-memory (`apps/api/src/services/agent-hub.ts:34`, `:222-229`), so a captured signed handshake (`hostId.ts.nonce`, ±180 s at `apps/api/src/ws/gateway.ts:130-141`) can be replayed after a restart within that window unless it expired.

Impact: "immediate revocation" is true for logout/password/suspension on the same API instance, but false for observers (<=30 s), multi-instance, IP/geo policy changes, permission downgrades and host-key compromise. Working-hours sessions are also only closed on reconnect/sweeper for scheduled apps (`apps/api/src/services/sessions.ts:446-462`), which is already disclosed for SEC-004.

Verification: code refs; the existing acceptance test covers logout closing an owner socket (`tests/integration/acceptance.test.ts:140-147`) but not observer logout, policy change or multi-instance. Release: conditional on which revocation claims are made; the single-instance and offline-termination residuals are already accepted in F-007/A-10, the observer/role/policy gaps are not.

## P6-05 - Medium - Directory login bypasses local lockout and the network policy

Evidence:
- `apps/api/src/auth/directory/ldap.ts:675-702` audits `auth.directory_login_failed`; the only counter write is the reset on success at `:1110`. A wrong directory password never increments `users.failed_login_count` and never sets `locked_until`. Brute force is bounded only by the 10/min/IP login rate limit and the directory's own policy.
- `apps/api/src/security/network-access.ts:440-486`: the guard resolves an org only for `/auth/login`, `/auth/webauthn/login/options`, `/auth/webauthn/login/verify`, the OIDC callback, or an already-authenticated request. `POST /api/v1/auth/directory/login` (`apps/api/src/routes/auth-directory.ts:42-61`) and `GET /api/v1/auth/oidc/start` (`apps/api/src/routes/auth-oidc.ts:54`) fall through, as do password logins with an unknown identifier.
- Consequence for the network policy: an IP-denied or geo-denied client can still complete the directory bind and receive cookies, and an unknown identifier gets a different response than a known one, which is an account-existence oracle. Subsequent `/api` calls are rejected by the guard, so this is not a full access bypass, but it contradicts "enforced on login" and allows credential checking from blocked networks.

Impact: SEC-001 progressive lockout does not apply to the directory path; an attacker can spray directory passwords at the per-IP rate (distributed if many IPs) without a NetPlus account penalty. Additional enumeration surfaces: WebAuthn login options return a populated `allowCredentials` for a known user with a passkey (`apps/api/src/auth/webauthn.ts:289-303`), and password login reveals account-lock state before verifying the password (`apps/api/src/auth/service.ts:69-82`).

Verification: code; an integration test can send N wrong directory logins and read `users.failed_login_count` (unchanged). Release: no for local-only beta; yes if directory login is offered alongside the SEC-001 lockout claim.

## P6-06 - Low/Medium - Audit coverage gaps, audit mutability, agent log injection

Missing events (all verified by code):
- Unknown-identifier failed login: `apps/api/src/auth/service.ts:62-67` throws before `recordAudit`; a non-active account at `:68` is also unlogged. Only known-user bad passwords and MFA failures are audited.
- CSRF failures: `apps/api/src/auth/context.ts:131-140` throws 403 without an audit event.
- Permission-denied 403s on admin/portal routes: no audit (only network-policy denials are audited).
- Session WebSocket open/close, `reconnect` token issuance (`apps/api/src/services/sessions.ts:291-334` has no audit) and token reuse are not recorded, so a stolen WS token cannot be detected from the audit trail.

Log integrity:
- `audit_events` is a normal table with `ON DELETE CASCADE` from organizations (`apps/api/migrations/001_init.sql:208-225`); no append-only/WORM, hash chain or SIEM export. A DB or org-delete actor can erase history (already disclosed as a residual).
- Agent-controlled `log` messages are written with an unbounded `console.info` (`apps/api/src/ws/gateway.ts:700-703`); a compromised/buggy agent can forge or flood logs up to the 8 MiB WS payload.
- The 500 handler logs the full error object (`apps/api/src/app.ts:235`), which can include PostgreSQL `detail` values (for example duplicate-key values); SQL errors that leak PII are possible in logs even though responses are generic.

Must not be logged, and are not logged in the reviewed paths: passwords/current passwords, TOTP and recovery codes, WebAuthn challenge/attestation/assertion/`userHandle`, CSRF/session/WS tokens, launch tickets, OIDC code/state/nonce/verifier/ID token, LDAP bind password, agent private key, clipboard/file content. Positive evidence: login audit records only `{method}` (`apps/api/src/auth/service.ts:221-231`); directory audit deliberately excludes DN/filter/password (`apps/api/src/auth/directory/ldap.ts:1116-1128`); WebAuthn audit records only device type/backup/transports (`apps/api/src/auth/webauthn.ts:446-461`); the logger redacts auth/cookie/code/state/token fields (`apps/api/src/app.ts:92-113`). Keep that property when adding trusted-device events; device public keys and challenges are still sensitive metadata.

Release: no. Fix before claiming non-repudiation or SIEM readiness; add CSRF/403/unknown-user events and a durable revocation/log pipeline before multi-instance.

## P6-07 - Low/Medium - WIP EDR/firewall posture routes are global, spawn PowerShell per request, and return raw errors

Evidence:
- `apps/api/src/routes/admin-security-endpoint.ts:12-20`: two GET routes guarded by `security.read`, no `orgId`, no cache.
- `apps/api/src/services/endpoint-protection.ts:47-143` and `apps/api/src/services/firewall-audit.ts:48-159`: each call spawns `powershell.exe` with a 20-30 s timeout; the raw error message is returned at `:143` and `:159`.
- The files are untracked WIP; `docs/FEATURE_MATRIX.md:122-124` still marks SEC-006/SEC-007 BLOCKED, and `docs/KNOWN_LIMITATIONS.md:42` still claims no EDR/firewall integration. Both need reconciliation before shipping.

Impact: any `security.read` holder in any organization (including the read-only `auditor` role, `packages/shared/src/permissions.ts:65`) triggers host-level PowerShell and sees the API server's Defender/firewall posture. This is correct least-privilege *within* a tenant but global across tenants, and the read-only role becomes a local process-spawn lever (up to the 600/min global limit). It is read-only, with no endpoint or firewall mutation, which is the right choice; keep it that way.

Verification: code; a load test would be needed to prove the DoS impact. Release: no if the route is kept read-only, org-gated, cached, and error strings are mapped to bounded codes; do not ship untracked WIP as a claimed SEC-006/007 control.

## P6-08 - Low - RDP one-time ticket accepted in the URL query

`apps/api/src/ws/rdp.ts:244-262` prefers `?ticket=` and accepts it if it matches the subprotocol. F-002 moved the browser session token to `Sec-WebSocket-Protocol` for exactly the proxy/access-log reason; the RDP ticket is one-time and 30 s, and the JTI store is in-process, so the practical impact is small. Still, remove query support or require proxy query redaction. Release: no.

## P6-09 - Low - Cookie hardening residual

`apps/api/src/routes/auth.ts:20-36` sets `np_session`/`np_csrf` with `SameSite=Lax`, `path=/`, no `__Host-` prefix, and `Secure` from config (production guard at `apps/api/src/config.ts:352-354`). The CSRF cookie is intentionally non-HttpOnly for double-submit. A sibling subdomain under the same registrable domain can attempt cookie tossing because there is no `__Host-` prefix; SameSite=Lax permits top-level GET navigation but no reviewed GET changes state. No XSS sink was found and CSP is strong (`apps/api/src/app.ts:142-167`). Release: no.

## P6-10 - Low (release hygiene) - Committed SBOM is stale; the documented "freshness PASS" is false at this snapshot

Verified:

```
node scripts/release/generate-sbom.mjs --check
  metadata: pnpmLockSha256: 9ae6a6cc28895a548f5fe03265b95d71dcd80e13f0c6f0197fcb6ebe56f0b631 -> efa0f098fe4c3e498c021e64c628030f3223041570d6377dc36774e951ffca0d
  added: @roamhq/wrtc-win32-x64@0.10.0, @roamhq/wrtc@0.10.0, domexception@4.0.0, webidl-conversions@7.0.0
  RESULT: FAIL - the committed SBOM is stale.
```

`pnpm audit --prod --json` independently reports **0** advisories (info/low/moderate/high/critical), so this is not a known-CVE finding. But the committed SBOM does not describe the shipped tree, and `.github/workflows/supply-chain.yml` would fail on push, contradicting the release claim in `AGENTS.md`/`SECURITY_FINDINGS.md`. Regenerate and commit `docs/SBOM.json`, then keep the check green. Release gate: yes for CI hygiene, no runtime impact. The Phase 5 lockfile change (`@roamhq/wrtc`) is the cause.

## Q5 residuals (not separate release blockers)

- **Lockout is an availability lever and does not decay**: after 5 failures the account is locked for 15 min (`apps/api/src/auth/service.ts:86-88`); `failed_login_count` is not reset when the lock expires, so the next single wrong password re-locks it (`:69-82`, `:84-102`). An attacker who knows a username can keep it locked with one request per 15 min. Only a successful login or admin unlock resets it (`apps/api/src/routes/admin-identity.ts:326-347`).
- **MFA is optional with no org/role policy** (F-013). An administrator or super_admin can authenticate without a second factor; passkey enrolment is the only strong-factor path and it is not enforced.
- **Attestation trust is absent**: `attestationType: "none"` (`apps/api/src/auth/webauthn.ts:170`), no AAGUID policy or physical-authenticator acceptance (F-009). Virtual-authenticator tests do not cover real hardware.
- **TOTP ±1 step accepts a future step** (`apps/api/src/lib/totp.ts:66-75`); harmless replay-wise (last-step CAS at `apps/api/src/auth/service.ts:122-126`) but can briefly lock out the correct current step after a clock-skewed success.
- **MFA secret encryption has no key version/rotation** (`apps/api/src/lib/crypto.ts:170-187`, fixed HKDF salt/info); rotating `SESSION_SECRET` makes TOTP secrets undecryptable (A-14 residual).
- **Recovery codes are 80-bit and consumed atomically** (`apps/api/src/lib/totp.ts:83-90`, `apps/api/src/auth/service.ts:128-144`) — adequate. `enrollRecoveryCodes` deletes then inserts outside a transaction (`apps/api/src/auth/service.ts:275-285`); a mid-way failure can lock the user out of their old codes. Low reliability, not a credential-strength issue.
- **No maximum auth sessions per user** and no self-service "active sessions/device" list; only password change revokes all others.

## Positive controls verified in this snapshot

- CSRF: every cookie-authenticated state-changing route reviewed calls `assertCsrf`; the only POST/PUT/PATCH/DELETE routes without it are the pre-auth login/WebAuthn ceremonies, host enrollment (one-time token), and the read-only network test. Bearer clients are exempt by design and still need the token.
- Admin route audit: every `/api/v1/admin/*` route requires a permission except `/api/v1/admin/capabilities`, which requires only authentication and returns feature flags (low information value; it also reports stale `sessionShadowing:false` while shadowing exists).
- Multi-tenant scoping: sessions, audit, IP denials, working hours, directory, shadow and portal routes consistently filter `org_id`; cross-org lookups return 404. Single-org beta is honest; no multi-org lab exists.
- SQL: all reviewed queries are parameterized; no string interpolation of user input. No shell interpolation in reviewed spawns; the PowerShell scripts are constants.
- Rate limits: global 600/min, login/WebAuthn/OIDC 10/min, enrollment 10/min, launch 20/min; WS input/quality/clipboard/window/cursor budgets are enforced.
- Headers: CSP with pinned `connect-src`, `frame-ancestors 'none'`, `object-src 'none'`; HSTS only when secure cookies are on; `no-store` on `/api/` responses.
- Passwords: scrypt N=32768/r=8/p=1, per-hash salt, `timingSafeEqual`, dummy work for unknown users, legacy-hash upgrade on login.
- Host/agent: Ed25519 signed handshake, ±180 s timestamp, per-process nonce replay cache, one-time enrollment token consumed in a transaction, control-key pinning, Ed25519 launch tickets with JTI replay store.
- WebAuthn: single-use challenge + HttpOnly browser binding + origin/RP validation + counter CAS; registration and deletion audited.
- Revocation: suspension and admin reset revoke auth sessions, close sockets and terminate remote sessions; the acceptance test covers logout closing an owner socket and rejecting the old WS token.
- Secrets at rest: agent key DPAPI-sealed, MFA secret AES-256-GCM, password/TOTP/recovery never returned except the one-time recovery set and the admin temporary password; log redaction list in `apps/api/src/app.ts:92-113`.

## What could not be verified on this one host

- No SEC-005 implementation to test; no `trusted_devices` schema, policy, UI or step-up flow exists.
- No physical authenticator/attestation, no real AD/Entra, no real OIDC provider, no real SMS/email notification for credential changes; the existing WebAuthn tests use a virtual authenticator and the directory tests use an injected fake.
- No multi-instance/HA deployment: socket revocation, nonce replay and rate limits are process-local, so cross-node behaviour is unproven (F-007).
- No production TLS/reverse proxy, no real subdomain/cookie-tossing test, no proxy access-log redaction test, no real-client-IP test behind a proxy.
- No destructive database test of the P6-01 reproduction, no PowerShell endpoint execution and no load test for P6-07; those findings are code/schema evidence plus the deterministic endpoint order.
- No full `pnpm test` in this addendum; the 669/2 baseline was not re-run, and the prior suite's timing under load is not re-verified.
- No independent penetration test. This remains a read-only audit with two command-verified results (production advisory audit and SBOM drift), not an exploit validation.

## Minimum secure design constraints for trusted devices (SEC-005)

**Do not implement a trusted device as a bearer cookie.** A "remember this device" cookie is a second bearer credential that inherits exactly the P6-01/P6-03 problems. The smallest secure model on top of what already exists:

1. **Credential, not identifier.** A trusted device is a public-key credential bound to one user and one org. For browsers, reuse WebAuthn (`webauthn_credentials`) and add a `device_id` (or use the credential row id) to `auth_sessions`; for non-browser agents, use a per-device Ed25519 keypair with the public key stored in a `trusted_devices` row and a challenge signed over a domain-separated string (`netplus-device-v1|userId|nonce|ts|origin`). Never trust a client-supplied `deviceId` or user-agent string.
2. **Step-up is server state, not a token claim.** Add `step_up_at` and `step_up_method` to `auth_sessions`; require `now - step_up_at <= 5 min` for passkey add/remove, recovery-code regeneration, MFA enable/disable and admin-sensitive actions. Step-up must verify the password **or** a fresh assertion from an already-trusted credential; bind it to `auth_sessions.id`, and clear it on privilege change or re-login. `requirePasswordCurrent` should either do this or be deleted.
3. **Revocation is explicit and cascades.** `trusted_devices.revoked_at`; revoking a device sets `revoked_at`, revokes every `auth_sessions` row with that `device_id`, closes the registered sockets, and audits. Password change revokes all other devices/sessions; admin reset revokes **all** devices and marks WebAuthn credentials/recovery codes revoked (do not silently keep them valid). A suspension must not be reversible into access by an unreviewed credential.
4. **No silent trust from IP/UA.** Store the first-seen IP/ASN and a UA hash for display and risk signals; a change should require step-up, not auto-deny and not auto-trust. Never use a raw IP as a device identity (mobile/NAT). `auth_sessions.ip`/`user_agent` already exist but are unused; wire them into a "new network" step-up, not into authorization.
5. **Per-org policy, admin-safe defaults.** `trusted_device_max_age_days`, `require_step_up_on_new_device`, and an explicit rule that admin/super_admin roles always require MFA regardless of device trust. Device trust must never downgrade the required factor count for privileged roles.
6. **Audit without secrets.** Register/use/fail/revoke events with device id, credential id (DB id, not raw key), IP/UA, reason and actor. Never log the public key, challenge, assertion, recovery code, session/CSRF token or launch ticket.
7. **Scope honestly.** App-only capture, agent trust and "trusted device" do not isolate the host at OS level (F-001). The design above protects the control plane's authentication; it does not make a compromised endpoint safe.

What this design still cannot prove on this host: physical-authenticator attestation and AAGUID policy, real AD/IdP group mapping, multi-replica revocation propagation, TLS/proxy cookie integrity, resistance to a compromised browser/OS, and load behaviour. Those require an authorized lab/pentest and must remain disclosed as unverified.

# Addendum - 2026-12-07 (Phase 6 final) - Trusted browsers and read-only posture at HEAD

Snapshot: **HEAD `1466a7d`** (`feat(phase6): add trusted browsers and read-only security posture`). Auditor: independent read-only subagent. No production code, schema, configuration, host setting or database row was changed by this audit. Line numbers are for this commit and should be re-confirmed after the next one. The worktree also contained unrelated uncommitted changes from parallel work (`AGENTS.md`, `.project-state/CURRENT_PHASE.md`, `docs/SBOM.json`, `apps/web/src/lib/auth.tsx`, `playwright.config.ts`, backup scripts); the API/web trusted-browser and posture files audited here match HEAD, and the only file this audit wrote is `docs/INDEPENDENT_SECURITY_AUDIT.md`.

Scope: `apps/api/src/auth/trusted-devices.ts`, `routes/auth-devices.ts`, `routes/admin-security-devices.ts`, migration `017_trusted_devices.sql`, `auth/context.ts`, `auth/service.ts`, `auth/security-credentials.ts`, `routes/auth.ts`, `routes/auth-webauthn.ts`, `routes/admin-identity.ts`, `services/endpoint-protection.ts`, `services/firewall-audit.ts`, `routes/admin-security-endpoint.ts`, `scripts/security/audit-security-posture.ps1`, `scripts/windows/netplus-firewall-policy.ps1`, and the web `device-key.ts`, `auth.tsx`, `TrustedBrowsersCard.tsx`, `TrustedDevicesPanel.tsx`, `SecurityPosturePanel.tsx`.

## Commands executed (read-only)

```powershell
git log -1 --oneline
# 1466a7d feat(phase6): add trusted browsers and read-only security posture

pnpm exec vitest run tests/unit/trusted-devices.test.ts tests/unit/security-posture.test.ts
# 2 files, 40 tests passed (24 trusted-devices + 16 security-posture)

pnpm audit --prod --json
# 0 advisories (info/low/moderate/high/critical), 253 production entries

node scripts/release/generate-sbom.mjs --check
# PASS - docs/SBOM.json matches the installed production tree

grep -c "  it(" tests/integration/trusted-devices.test.ts
# 12
```

Not run: the integration suite, the full `pnpm test` 724/2 baseline, the Chrome Playwright E2E, PowerShell endpoint/firewall integration calls, and any exploit traffic. Those limits are stated again under "What could not be verified".

## Verdict

**Conditional fail for a production release.** The trusted-browser core is substantially implemented and the tested properties (strict JWK, single-use 60-second challenge, signature verification, cookie flags, device-bound revocation, org-scoped admin routes) hold by code inspection and by the unit tests. The posture feature is genuinely read-only and its limitations are stated honestly.

The release still fails on two independent grounds:

1. **Pre-existing Critical:** app-only capture/input is not OS isolation (F-001/A-01). This was not re-audited and is not fixed by Phase 6.
2. **High residual in the Phase 6 fix:** `requireRecentAuth` is a 10-minute session-age check, not a step-up. A freshly created **single-factor** session (OIDC/LDAP) or a stolen fresh session can still register a passkey, recovery codes or a new TOTP secret. A passkey login is then labelled `multi_factor`, which unlocks trusted-browser enrolment and management. The `F-018` "MITIGATED" status is therefore too strong for deployments that offer passkeys and federation.

Do not describe SEC-005 as device-bound MFA or "stolen-cookie-proof"; keep SEC-005 PARTIAL, SEC-006/007 IN_PROGRESS and REF-014 BLOCKED as the repository already does.

## Findings (new/remaining at HEAD)

| ID | Severity | Finding | Blocks production release? |
|---|---|---|---|
| F6-01 | **High** | `requireRecentAuth` only checks session age; fresh single-factor (OIDC/LDAP) or stolen sessions can mint passkeys/recovery codes/TOTP, and passkey sessions are `multi_factor`. Passkeys and recovery codes survive a user password change (admin reset does delete them). Residual of F-018/P6-01. | **Yes** for a security-sensitive release that offers passkeys/SSO and claims MFA-gated credential enrolment; otherwise explicit accept with disclosure |
| F6-02 | Medium | MFA disable deletes recovery codes and revokes device-bound sessions but does not revoke other active sessions and does not delete passkeys; `SECURITY_ARCHITECTURE.md:70` says it revokes passkeys. | No; correct the doc and decide the intended revocation contract |
| F6-03 | Medium | `/auth/mfa/disable` verifies a 6-digit TOTP with no route rate limit and no failed-attempt/lockout counter (global 600/min per IP only). A stolen session can brute-force the second factor over many source IPs. | No; harden before broad exposure |
| F6-04 | Medium (conditional) | The Defender/firewall posture endpoints are **control-plane-global, not org-scoped**; any `security.read` holder in any organization sees host firewall rules/remote subnets and Defender detail, and can trigger PowerShell. The 20-second cache has no in-flight promise dedupe, so concurrent misses can stampede processes. | No for the current single-org beta; blocks any multi-tenant claim |
| F6-05 | Medium | `mustChangePassword` is still accepted then ignored: creation hardcodes `false`, admin reset writes `false`, and no `getAuthContext`/`requirePermission` gate enforces it. Temporary passwords are permanent (P6-02 remains open). | No, but the admin-reset contract is false |
| F6-06 | Low | The profile trusted-browser list returns revoked rows and renders every one as "فعال" (active); error-code mapping uses `DEVICE_LIMIT`/`REAUTH_REQUIRED` while the server emits `DEVICE_LIMIT_REACHED`/`STEP_UP_REQUIRED`. | No |
| F6-07 | Low | `audit-security-posture.ps1:21` collects `ExclusionPath`, while the API and docs say Defender exclusions are not collected. The committed evidence is sanitized; a raw script run can leak operator paths. | No |
| F6-08 | Low | Trusted-device challenge rows are never swept, revoked device rows are unlimited, and the policy row is read without a lock (an in-flight registration can complete just after an admin sets mode `off`; the device is inert while off). The challenge retention is disclosed in `docs/TRUSTED_DEVICES.md`. | No |

## F6-01 - High - Recent-auth is not step-up; a single-factor session can mint durable credentials

**Release blocking: YES for any release offering passkeys plus OIDC/LDAP and claiming MFA-gated enrolment.**

Evidence:

- `apps/api/src/auth/context.ts:156-167`: `requireRecentAuth()` compares `Date.now()` with `auth.authenticatedAt`, which is `auth_sessions.created_at` (`context.ts:111`). It does not ask for a password, TOTP, passkey assertion or any new proof. The comment says it "must prove the human is still present"; that is not what the code does.
- `apps/api/src/routes/auth-webauthn.ts:121-132`: passkey `register/options` and `register/verify` require only `requireRecentAuth(req)` + CSRF. They do not call `requireMultiFactor` and do not re-verify a password.
- `apps/api/src/auth/service.ts:255-260`: passkey sessions are assigned `multi_factor`; OIDC and directory sessions are `single_factor`.
- `apps/api/src/routes/auth.ts:258-262`: recovery-code regeneration requires only `requireRecentAuth`; it returns ten new plaintext second-factor codes (`auth.ts:262, 286`). It is not gated by `requireMultiFactor`.
- `apps/api/src/routes/auth.ts:177-219`: MFA `setup` and `enable` require only `requireAuth` (no recent-auth check at all). A session can install a TOTP secret it controls when TOTP is not already enabled.
- `apps/api/src/routes/auth.ts:133-166`: self password change revokes other sessions and trusted devices, but does not delete passkeys or recovery codes. `revokeUserSecurityCredentials` is only called from admin reset/suspend/delete (`apps/api/src/routes/admin-identity.ts:277,323,379`; `apps/api/src/auth/security-credentials.ts:8-11`).
- `tests/integration/trusted-devices.test.ts:746-775` explicitly expects `passkey` to be `multi_factor` but does not test a single-factor session attempting to register a passkey/recovery codes.

Impact: an attacker with a fresh OIDC/LDAP login (compromised IdP or directory password), or a stolen `np_session` cookie within 10 minutes of login, can register a passkey. Thereafter the passkey logs in without the local password or TOTP and produces a `multi_factor` session, which is the gate for trusted-browser enrolment and management (`routes/auth-devices.ts:69`; `trusted-devices.ts:457-529, 674-677`). A later user password change does not evict the passkey or the attacker-generated recovery codes; only an administrator reset/suspension does. This is not a pre-authentication bypass - it requires a valid session - but it defeats the stated step-up intent and the F-018 mitigation for federated/first-factor sessions.

Reproduction outline (not executed in this read-only pass; the existing `SoftAuthenticator` helper makes it deterministic):

1. Log in through the OIDC mock or directory path; observe `auth_sessions.assurance = 'single_factor'` for that session.
2. With that session, call `POST /api/v1/auth/webauthn/register/options` and `/verify` using a software authenticator (the pattern in `tests/integration/webauthn.test.ts`).
3. Log out; log in with the passkey; observe the new `auth_sessions` row is `multi_factor`.
4. `POST /api/v1/auth/devices/register/options` now passes the `requireMultiFactor` gate.

Verification commands:

```powershell
git grep -n "requireRecentAuth\|requireMultiFactor" -- apps/api/src/routes/auth-webauthn.ts apps/api/src/routes/auth.ts
git grep -n "revokeUserSecurityCredentials" -- apps/api/src/routes/auth.ts apps/api/src/routes/admin-identity.ts apps/api/src/auth/security-credentials.ts
git grep -n "assurance\|passkey" -- apps/api/src/auth/service.ts | head
```

Residual risk after any fix: a compromise of the browser/XSS can still sign for the trusted browser and use the session; recent-auth is not attestation. The minimum design constraint already recorded in this file (fresh password or existing-trusted-credential assertion, not mere session age) is not implemented.

## F6-02 - Medium - MFA disable leaves other sessions and passkeys; architecture claim is false

Evidence:

- `apps/api/src/routes/auth.ts:221-256`: the disable route verifies the TOTP code, deletes `mfa_recovery_codes`, and calls `revokeAllTrustedDevices(..., exceptSessionId)`. It does **not** call `revokeAllUserSessions` and does not call `revokeUserSecurityCredentials`.
- `apps/api/src/auth/trusted-devices.ts:861-867` only revokes rows with `device_id = ANY(...)`; password+TOTP sessions and OIDC/directory sessions have `device_id = NULL` and survive.
- `docs/SECURITY_ARCHITECTURE.md:70` states that "MFA disable also revoke trusted devices, passkeys and unused recovery codes". The passkey part is false; recovery codes are deleted and devices are revoked, but passkeys remain.

Impact: if a user disables MFA as a response to suspected compromise, other already-authenticated sessions (including a stolen password+TOTP session on another browser) remain valid, and any passkey remains a full login credential. This is weaker than the password-change and recovery-code paths, which revoke all other sessions. Whether passkeys should survive TOTP disable is a product decision; the current documentation says they do not.

Verification: `git grep -n "revokeAllUserSessions\|revokeUserSecurityCredentials" -- apps/api/src/routes/auth.ts` shows calls only in change-password and recovery-code regeneration, not in the disable route. The integration test at `tests/integration/trusted-devices.test.ts:523-549` checks only the device-bound session.

Release: no; fix the doc and either revoke all other sessions on disable or state the deliberate contract.

## F6-03 - Medium - MFA disable has no TOTP rate limit or lockout

Evidence:

- `apps/api/src/routes/auth.ts:221-233` verifies `body.code` with `verifyTotp` and throws a generic 400 on failure. There is no route-specific `rateLimit`, no `failed_login_count` increment and no `locked_until` update.
- The only relevant limits are the global 600/minute per-IP limit (`apps/api/src/app.ts:170-177`) and the login route's `LOGIN_RATE_LIMIT_PER_MINUTE` (`apps/api/src/routes/auth.ts:77-79`), which does not apply to `/auth/mfa/disable`.
- By contrast, wrong MFA codes at login increment the lockout counter (`apps/api/src/auth/service.ts:185-200`).

Impact: an attacker with a stolen authenticated session and CSRF token can brute-force a 6-digit TOTP code to disable the second factor. At the global limit the work is measured in hours per source IP, but source IPs can be rotated and there is no account penalty. The code space and the 30-second window make this non-trivial but not negligible against a motivated attacker.

Verification: `git grep -n "rateLimit" -- apps/api/src/routes/auth.ts` (only the login route); no test covers failed `/auth/mfa/disable` attempts.

Release: no; add the same failure-count/lockout and a route limit before describing MFA disable as resistant to stolen-session brute force.

## F6-04 - Medium (conditional) - Posture endpoints are global and can spawn PowerShell on every cache miss

Evidence:

- `apps/api/src/routes/admin-security-endpoint.ts:11-20`: both routes require only `security.read`; there is no `org_id`, no org parameter and no per-org cache. The underlying resource is the **control-plane host**, so every organization with a `security.read` role sees the same host data.
- `apps/api/src/services/endpoint-protection.ts:209-235` and `apps/api/src/services/firewall-audit.ts:231-267`: a 20-second cache exists, but it is populated only after the child process completes. Concurrent requests during the miss each spawn `powershell.exe` (20 s and 30 s timeouts), so a `security.read` holder can create a process stampede within the global 600/min per-IP limit.
- The response includes firewall rule names, local ports, remote addresses (possibly internal CIDRs) and Defender signature/AV/running-mode data. It is honest about being read-only and control-plane-only, and there is no mutation route (also asserted by `tests/integration/security-posture.test.ts:69-74`).

Impact: no cross-org data is returned today because this is a single-org beta, but the route is not tenant-scoped. In a multi-organization deployment this is cross-tenant host metadata (network reconnaissance) exposed to a read-only role in another tenant; the process-spawn lever is also available to that read-only role. The prior P6-07 finding remains relevant, now with a cache and bounded error strings.

Verification: `git grep -n "security.read\|orgId" -- apps/api/src/routes/admin-security-endpoint.ts apps/api/src/services/endpoint-protection.ts apps/api/src/services/firewall-audit.ts` (no org scoping).

Release: no for single-org; yes for any multi-tenant claim. Keep read-only; add in-flight dedupe/org gate if multi-tenant is offered.

## F6-05 - Medium - `mustChangePassword` remains a false contract

Evidence:

- `packages/shared/src/schemas.ts:135` gives `UserCreateSchema.mustChangePassword` a default of `true`.
- `apps/api/src/routes/admin-identity.ts:188-190` hardcodes the inserted `must_change_password` to `false` and ignores `body.mustChangePassword`.
- `apps/api/src/routes/admin-identity.ts:312` writes `must_change_password=false` while returning a newly generated temporary password at `:339`.
- `apps/api/src/auth/context.ts` loads the flag but no `requireAuth`/`requirePermission`/`getAuthContext` path blocks on it; `requirePasswordCurrent` is only `requireAuth` (`context.ts:132-136`). The web login `finishLogin` (`apps/web/src/pages/LoginPage.tsx:76-79`) ignores the flag.

Impact: an administrator-issued temporary password is a permanent credential, known indefinitely to the administrator and anyone who observed the reset response. This is the already-recorded P6-02; it is still open at HEAD and is especially relevant because admin reset is now also the path that revokes durable credentials.

Verification: `git grep -n "must_change_password\|mustChangePassword" -- apps/api/src apps/web/src packages/shared/src` shows selection/display but no enforcement; unit/integration tests do not assert a forced-change gate.

Release: no, but the reset workflow/UI and docs should not claim a forced change until the flag is enforced.

## F6-06 - Low - Revoked trusted browsers are displayed as active

Evidence:

- `apps/api/src/auth/trusted-devices.ts:682-692` returns every device row for the user, including `status='revoked'`, with the status field.
- `apps/web/src/components/TrustedBrowsersCard.tsx:145-155` maps every returned row and always renders `<Badge variant="success">فعال</Badge>`; it never reads `device.status`.
- `apps/web/src/components/TrustedBrowsersCard.tsx:15-31` maps server error codes `DEVICE_LIMIT` and `REAUTH_REQUIRED`, but the server emits `DEVICE_LIMIT_REACHED` (`trusted-devices.ts:291`) and `STEP_UP_REQUIRED` (`context.ts:164`).

Impact: after an administrator revokes a browser, the user's profile can still show it as "active", which overstates trust and obscures why MFA is required again. The admin panel correctly filters `status === "active"` (`TrustedDevicesPanel.tsx:96`), so the discrepancy is user-facing only. Wrong error-code mapping falls back to the server's message, so it is cosmetic.

Release: no.

## F6-07 - Low - The posture audit script collects Defender exclusion paths

Evidence:

- `scripts/security/audit-security-posture.ps1:21` selects `ExclusionPath` from `Get-MpPreference` into `defenderPreferences`.
- `apps/api/src/services/endpoint-protection.ts:13,45,68,147` and `docs/SECURITY_ARCHITECTURE.md:73-78` state that exclusions are not collected / require elevation. The API service does not collect them; the separate script does.
- The committed evidence at `docs/evidence/phase6-security-2026-12-07/host-posture.json` currently has no `ExclusionPath` key (observed), so this is a tooling/claim precision issue, not a repository leak.

Impact: an operator who shares the raw JSON can leak local exclusion paths, which are sensitive configuration (excluded malware directories, credential paths). The API docs' statement should be scoped to the API; the script should sanitize or omit the field if its output is used as evidence.

Release: no.

## F6-08 - Low - Challenge/revoked-row growth and a policy read race

Evidence:

- `apps/api/src/auth/trusted-devices.ts:294-310` inserts a challenge row for every registration/assertion step-up; there is no sweeper (`docs/TRUSTED_DEVICES.md` discloses the retention). `MAX_TRUSTED_DEVICES_PER_USER` counts only `status='active'` (`trusted-devices.ts:280-287`), so enroll/revoke cycles grow revoked rows without a cap.
- `loadTrustedDevicePolicy` (`trusted-devices.ts:218-227`) is a plain read. An enrollment/assert transaction that already passed the route check can commit after an admin sets mode `off`; the device is inert while the policy is off, but it becomes trusted again if the policy is re-enabled. Similarly, an in-flight assertion under policy `optional` can complete just after disable.
- `trusted_devices` stores both `org_id` and `user_id` but the schema has no composite foreign key tying the user to the org (`migrations/017_trusted_devices.sql:31-53`); application code sets both consistently, so this is defense-in-depth only.

Impact: slow storage growth and a narrow policy-change race; no direct credential bypass. The docs already disclose challenge retention.

Release: no.

## Carried-forward blockers and non-claims (unchanged at HEAD)

These are not new Phase 6 findings; they are the current blockers/non-claims that must not be lost while looking at the new code.

| Item | Status at HEAD | Evidence / note |
|---|---|---|
| **F-001 / A-01 Critical** - app-only capture/input is not OS isolation | **OPEN / release blocker** | A published app runs in the interactive host session with the agent token; window filtering by PID is a presentation/privacy control, not containment. `docs/SECURITY_FINDINGS.md:7`, `docs/INDEPENDENT_SECURITY_AUDIT.md:76-94`, `docs/FEATURE_MATRIX.md` ENF rows. Phase 6 does not change this. |
| **F-003 High** - TLS is external; HTTP exposure breaks confidentiality | **BLOCKED** for public deployment | `apps/api/src/config.ts:352-354` rejects `COOKIE_SECURE=false` in production, but a non-loopback HTTP listener is not refused. Keep reverse proxy/TLS requirement. |
| **A-18 residual** - launch tickets do not bind executable/arguments/environment | Low/Medium residual | `apps/api/src/services/sessions.ts:199-216` signs `jti/sid/sub/app/host/policyHash`; the agent checks `sid/app/host/jti` (`apps/host-agent/src/agent.ts:1015-1070`) but the `app` spec (path/args/env) travels outside the ticket. JTI replay store is durable. Do not claim launch-spec integrity. |
| **A-10 / P6-04** - offline/session revocation and open sockets | Known residual | Revocation is DB-backed and closes in-process sockets (`apps/api/src/ws/session-sockets.ts`), but the registry is per-process; observers are outside it (<=30 s auth re-check); role/policy/network changes are not socket-broadcast. Do not claim multi-instance immediate revocation. |
| **A-26 / F-012** - session cookie is not cryptographically device-bound; WS token reusable | Known residual | `auth_sessions.device_id` is revocation metadata, not authentication binding. A stolen `np_session` works without the P-256 key until revocation/expiry; a WS token can open multiple sockets until its 15-minute expiry. The docs say this in F-012; keep it explicit. |
| **P6-05** - account enumeration / lockout oracle; directory login outside local lockout | Known residual | Unknown user dummy hash is equalized (`auth/service.ts:76-80`), but disabled/locked accounts return distinct codes before password verification (`service.ts:82-96`); WebAuthn options return `allowCredentials` for a known user (`auth-webauthn.ts:289-303`). Directory login remains a separate path. |
| **F-008** - no independent penetration test | Open | The dependency audit/SBOM results are point-in-time; 0 advisories across 253 production entries here, not a maintained CVE guarantee. |
| **MFA is optional; no org policy** (F-013) | Open | Admin/super_admin can operate without a second factor; SEC-005 does not change that. |

## Verified positive controls in this scope

- **Trusted-device cryptography:** strict public JWK (exactly `kty/crv/x/y`, canonical 32-byte coordinates, on-curve construction) at `trusted-devices.ts:145-186`; raw P1363 64-byte signature only (`:188-216`); challenge is 32 random bytes, 60 s, single-use on assertion, burned before signature verification (`:294-310, 557-575`); `FOR UPDATE` on the challenge/device row (`:562,585`); cookie hash only in the DB and rotated on every successful assertion (`:652-658`); session issuance rejects a trusted-device session without a device id (`service.ts:261-263`).
- **Enrolment gates:** multi-factor session + recent auth + policy on + TOTP on + secure cookies + 10-active-device cap; user-row `FOR UPDATE` serializes cap and TOTP-disable races (`routes/auth-devices.ts:68-84`; `trusted-devices.ts:366-398`); duplicate active public key rejected (`:403-412`); failed registrations audited without key/signature/hash (`routes/auth-devices.ts:97-112`).
- **Revocation:** device revoke sets status, revokes `auth_sessions` by `device_id`, closes in-process sockets, and audits (`trusted-devices.ts:759-825, 827-889`). Admin routes are org-scoped and CSRF-protected (`admin-security-devices.ts:26-99`). The integration test's assertion/revoke race is real and asserts the final zero-active state (`tests/integration/trusted-devices.test.ts:359-408`; not re-run here).
- **Cookies/session:** `np_device` is HttpOnly, SameSite=Lax, Secure-when-configured, path `/api/v1/auth`, 180 days (`trusted-devices.ts:127-135`); session/CSRF cookies are HttpOnly/SameSite/Secure as configured (`routes/auth.ts:26-42`); `no-store` on `/api/` responses (`app.ts:209-214`).
- **No secrets in device APIs/audit:** list/summary never includes `public_key_jwk` or `cookie_hash` (`trusted-devices.ts:312-320, 694-753`); registered/failed/revoked audit details contain labels, reasons and counts only. The integration test asserts the absence of key/hash/signature in responses (`tests/integration/trusted-devices.test.ts:217-228, 713-721`).
- **Posture is read-only:** no mutation route (`tests/integration/security-posture.test.ts:69-74`); services only read Defender/firewall; fixed PowerShell scripts use absolute `SystemRoot` path and constant arguments (`endpoint-protection.ts:6,226-230`; `firewall-audit.ts:6,262-266`); the firewall apply/rollback script requires elevation, explicit `-Execute`, exact rule name, Domain/Private profiles, LocalSubnet default and rejects `Any` (`scripts/windows/netplus-firewall-policy.ps1:24-38,61-87`).
- **CSP/headers:** `default-src 'self'`, `script-src 'self'`, `connect-src` pinned to the portal origin and its ws variant, `object-src 'none'`, `frame-ancestors 'none'`, HSTS only with secure cookies (`app.ts:144-167`). Residuals: `style-src 'unsafe-inline'`, no `form-action`, no `__Host-` prefix, SameSite=Lax (known P6-09; no new XSS sink found in the reviewed code).

## Test claims: what exists and what it actually asserts

| Claim | Status |
|---|---|
| `tests/unit/trusted-devices.test.ts` 24 passed | **Verified**: ran; 24 passed. Covers policy matrix, strict JWK rejection (private/extras/off-curve), real P-256 P1363 and DER rejection. |
| `tests/unit/security-posture.test.ts` 16 passed | **Verified**: ran; 16 passed. Covers Defender parse/fail-closed and firewall drift cases, plus a source-string guard against mutation commands. |
| `tests/integration/trusted-devices.test.ts` 12 passed | **Exists, 12 `it` blocks, not run** (unit-only restriction). Read: asserts gates, cookie flags, strict JWK/duplicate key, step-up/rotation/replay, revocation race, cap race, policy/UA/expiry fallbacks, reciprocal revocation, self-removal, admin permission/audit and the assurance matrix. Gaps: no single-factor/federated passkey or recovery-code enrolment test; no test that MFA disable revokes other non-device sessions; no browser-login E2E. |
| `tests/e2e/device-key.spec.ts` 1 passed | **Exists, not run.** Asserts non-extractable private key, stripped four-member public JWK, 86-character signature and verification of `netplus-device-v1\n<challenge>`. `docs/TRUSTED_DEVICES.md` itself says a full browser login E2E is still missing. |
| `pnpm test` 724 passed + 2 skipped | **Not run**; cannot confirm from this audit. |
| `pnpm audit --prod` 0 advisories / SBOM current | **Verified now**: 0 advisories, 253 production entries; SBOM `--check` PASS. The AGENTS/SECURITY_FINDINGS text says 245 entries, a minor stale count. OSV scan not re-run. |

## What could not be verified

- No integration/PostgreSQL run, so the revocation race, cap race, migration 017, audit writes and cross-org 404 behaviour were read, not executed.
- No full `pnpm test` (724/2) and no Chrome Playwright `e2e:device-key` run; browser IndexedDB non-extractability is asserted by the test source but not observed in this pass.
- No real Windows Defender/Windows Firewall execution and no PowerShell integration run; only the pure parsers were unit-tested. The `host-posture.json` evidence predates this pass.
- No real OIDC provider, LDAP/AD domain, multi-org deployment, reverse proxy/TLS, multi-instance control plane, physical authenticator/attestation, or a real Windows host for app-isolation testing.
- No OSV scan, no external penetration test, no adversarial browser/XSS test and no load test for the posture process-spawn path.
- The migration was inspected but not applied/rolled back on a live database in this pass.

## Explicit non-claims that must remain

- SEC-005 is a **software-key trusted browser** (non-extractable WebCrypto P-256 + HttpOnly bearer cookie), not hardware attestation, TPM/Secure Enclave binding or "device-bound MFA". XSS on the portal origin can sign; a cloned browser profile is not detectable; a stolen cookie jar plus profile can pass.
- `auth_sessions.device_id` is revocation metadata, **not** cryptographic session binding. A stolen `np_session` works without the device key until revoked/expired. The 60-second challenge prevents assertion replay, not session replay.
- Revocation is immediate only inside one control-plane process; observers, other replicas, policy/role changes and offline hosts have the documented lag. Do not claim global immediate revocation.
- Recent-auth (`≤10 min`) is not a new authentication event. The F-018 "MITIGATED" label is not a claim that a fresh OIDC/LDAP session cannot mint a passkey or recovery codes.
- The posture endpoints are **read-only Defender/firewall readback on the control-plane host**, not EDR, detection/response, fleet reporting, enforcement, scheduling, alerting or a ransomware guarantee; GPO/local admins can change the state after the read; only `NetPlus*` rules are inspected.
- App-only capture is **not OS isolation** (F-001). Publishing shells/Explorer/a browser is effectively remote code execution as the agent account. The Windows agent Job Object is lifecycle cleanup, not a security boundary.
- Launch tickets are signed, short-lived and JTI replay-checked, but do not bind the executable/arguments/environment; host-agent trust is not a sandbox, and the agent private-key ACL handling is best-effort (F-006).
- TLS is external (F-003); `Secure` cookies require correct proxy/TLS deployment; `np_session`/`np_csrf` have no `__Host-` prefix; the CSRF cookie is intentionally readable by JavaScript.
- The audit table is mutable, not WORM/SIEM; some failure paths are not audited; no independent penetration test has been performed (F-008). Dependency/SBOM results are point-in-time.

---

# Independent verification pass - 2026-12-07 (HEAD `1466a7d`)

Auditor: a separate read-only subagent. This pass re-checked the Phase 6 trusted-browser and posture work and the surrounding auth/session/WS/file paths; it is not a copy of the addendum above and does not replace it. No production code, migration, database row, host setting, Defender/Firewall setting or VM was changed. The only file written by this pass is this document. Line numbers are for HEAD `1466a7d`; the worktree also contained parallel uncommitted changes (`apps/web/src/lib/auth.tsx`, backup scripts, `docs/SBOM.json`, this file), so re-confirm after the next commit.

## Verdict

**Conditional FAIL for a production release.** The trusted-browser cryptographic core is sound in the reviewed paths and the production dependency/SBOM gates pass at this snapshot, but the release still cannot be called production-ready:

1. **Critical, unchanged:** application-only capture and global input are not OS isolation (F-001/A-01). The optional AppContainer slice is real but limited and does not close this.
2. **High, unchanged/confirmed:** "recent auth" is only session age, not a new proof; a fresh single-factor (OIDC/LDAP) or stolen fresh session can mint a passkey/recovery codes, and MFA setup has no recent-auth gate. Passkey sessions are then labelled `multi_factor`, unlocking trusted-browser enrollment. An admin password reset does **not** clear a `totp_enabled` secret, so an attacker-enrolled TOTP can survive the reset and lock the owner out. This makes the `F-018` "MITIGATED" label too strong for passkey/SSO deployments.
3. **Medium:** MFA disable and self password change verify a secret without a per-account failure counter; revocation around admin reset/suspend is a sequence of independent statements, not an atomic epoch; the Defender/firewall posture endpoints are control-plane-global and can spawn PowerShell on concurrent cache misses; `mustChangePassword` remains a false contract.
4. **Low:** a cross-org existence oracle in host deletion, at-rest spool/recording/blob directories that rely on deployment ACLs, full-tree dev dependency advisories, RDP ticket-in-query, `/health`/loopback-metrics deployment caveats, and documentation drift (including one false passkey-revocation claim).

Carried-forward release blocker not re-risked by Phase 6: **F-003 (High) - TLS is external**. `apps/api/src/config.ts:352-354` rejects `COOKIE_SECURE=false` in production, but the listener does not refuse a non-loopback plain-HTTP production configuration and there is no built-in TLS. Exposing the API directly leaks cookies, WS tokens and launch material; a reverse proxy with a valid certificate and WSS is a deployment requirement, not an application control.

No unauthenticated auth bypass, CSRF bypass, SQL injection, shell injection, path traversal, or cross-user session IDOR was found in the reviewed paths. The trusted-browser challenge/signature/replay/revocation mechanics held under code review and the unit tests that were run.

## Findings (this pass)

| ID | Severity | Finding | Blocks production? |
|---|---|---|---|
| V-01 | **Critical** | App-only capture/input is not OS isolation; the AppContainer slice is optional, interactive-desktop-only and limited to compatible executables | **Yes** |
| V-02 | **High** | Recent-auth is not step-up; passkey/recovery/MFA enrollment can mint durable credentials from a fresh single-factor or stolen session; admin reset does not clear TOTP | **Yes** for passkey/SSO/MFA-sensitive releases; otherwise explicit accept |
| V-03 | Medium | `/auth/mfa/disable` and `/auth/change-password` verify a secret with no per-account failure counter or route limit | No |
| V-04 | Low/Medium (race) | Admin reset/suspend revokes sessions and credentials in separate statements; an in-flight passkey/recovery login can insert a session after the session revocation | No; verify/serialize before claiming atomic revocation |
| V-05 | Medium (conditional) | Defender/firewall posture endpoints are global, not org-scoped, and concurrent cache misses can spawn several PowerShell processes | No for single-org; **yes** for any multi-tenant claim |
| V-06 | Medium | `mustChangePassword` is accepted then ignored; temporary passwords do not expire or force rotation | No, but the reset contract is false |
| V-07 | Low | `DELETE /api/v1/admin/hosts/:id` checks active sessions before checking the host's organization, creating a cross-org oracle | No |
| V-08 | Low | File-transfer spool, recordings and shared-folder blobs rely on deployment ACLs; POSIX `mode` is not a Windows ACL and the paths are not explicitly restricted | No; deployment hardening |
| V-09 | Low (release hygiene) | Full dependency tree has 4 critical / 23 high dev/build advisories; the production gate and Electron runtime coverage are narrower than a full-tree claim | No for API-only; relevant before distributing Electron |
| V-10 | Low | RDP ticket accepted in URL query; `/health` unauthenticated and DB-backed with a rate-limit exemption; metrics loopback check uses `req.ip` behind a proxy | No with proxy restrictions |
| V-11 | Low | Documentation accuracy: one false passkey-revocation claim, a false "all queries org-scoped" claim, and several stale underclaims/counts | No (release documentation hygiene) |

## V-01 - Critical - App-only capture and input are still not an OS boundary

Evidence:

- `apps/host-agent/src/process.ts:142-187` spawns the administrator-defined executable with `shell:false` but with the agent's own Windows token, inherited environment, no restricted token and no private desktop. The Job Object is lifecycle cleanup, not containment.
- `apps/host-agent/src/capture.ts:63-112` selects windows by PID/process tree and, after four seconds, by executable name. `refreshWindow()` can re-attach to another instance of the same executable. This is a presentation/privacy filter, not isolation.
- `apps/host-agent/src/win32.ts:211,214-219,437-450` injects keyboard/mouse globally and only best-effort focuses the launched window; input can reach the actual foreground window if Windows refuses the focus change. Clipboard is the host-global OS clipboard (`win32.ts:558-630`).
- The AppContainer path is genuine but limited: `apps/host-agent/src/agent.ts:1110-1122` uses it only when measured health says `fileBoundary === "appcontainer"`; `docs/APPCONTAINER_ISOLATION.md:27-42,109-114,156-158` records interactive-desktop operation, missing private desktop, and incompatible executables (`notepad`, `mspaint`, `regedit`, `charmap`). The production gate (`apps/api/src/config.ts:379`, `services/sessions.ts:152-160`) can refuse non-isolated launches, but it cannot turn app-only capture into containment.
- `docs/SECURITY_FINDINGS.md:7` (F-001), `docs/KNOWN_LIMITATIONS.md:6` and `docs/FEATURE_MATRIX.md` ENF-004/006 already disclose this.

Impact: any user authorized to launch a published app can use that app's own privileges to read/write host files, reach the network and act as the agent account. Publishing `cmd.exe`, PowerShell, Explorer, a browser or a file manager is effectively remote code execution as the agent's Windows account. Remote input can also be routed to an unrelated foreground window. This remains a hard release blocker for any isolation or multi-user claim; AppContainer only narrows the file boundary for compatible applications.

Release blocking: **yes**.

## V-02 - High - Recent-auth is not step-up; durable credentials can survive the reset

Evidence:

- `apps/api/src/auth/context.ts:161-167`: `requireRecentAuth()` only compares `Date.now()` with `auth.authenticatedAt`, which is `auth_sessions.created_at` (`context.ts:111`). It does not verify a password, TOTP, passkey assertion or any new proof.
- `apps/api/src/routes/auth-webauthn.ts:121-143`: passkey registration requires only `requireRecentAuth` + CSRF, not `requireMultiFactor` and not a password re-check.
- `apps/api/src/auth/service.ts:255-263`: a passkey session is assigned `multi_factor`; OIDC and directory sessions are `single_factor`.
- `apps/api/src/routes/auth.ts:258-286`: recovery-code regeneration requires only `requireRecentAuth` + CSRF and returns ten new plaintext codes; it is not multi-factor gated.
- `apps/api/src/routes/auth.ts:177-219`: MFA `setup` and `enable` require only `requireAuth`. A stolen session on an account without TOTP can install a TOTP secret it controls and enable it. There is no recent-auth gate on setup/enable.
- `apps/api/src/routes/auth.ts:133-153`: self password change revokes other auth sessions and trusted devices but does not delete passkeys or recovery codes. `apps/api/src/auth/security-credentials.ts:8-11` deletes only passkeys and recovery codes, and only admin reset/suspend/delete calls it.
- `apps/api/src/routes/admin-identity.ts:312-323`: admin password reset updates the password, revokes trusted devices, revokes auth sessions and deletes passkeys/recovery codes, but it never clears `users.totp_enabled` or `users.totp_secret`. An attacker-enrolled TOTP therefore survives the reset.

Impact: an attacker with a fresh OIDC/LDAP session (or a stolen `np_session` within ten minutes) can register a passkey; a passkey login then produces a `multi_factor` session, which passes `requireMultiFactor` for trusted-browser enrollment (`routes/auth-devices.ts:68-84`). A user password change does not evict passkeys/recovery codes. Separately, an attacker with a stolen session can enroll TOTP on a no-MFA account; an admin password reset does not remove it, so the owner cannot complete login and there is no admin MFA-reset route. This is not a pre-authentication bypass, but it defeats the stated step-up intent and the F-018 mitigation for federated/first-factor sessions.

Reproduction outline (not executed; the existing `tests/helpers/soft-authenticator.ts` makes it deterministic):

1. Log in through the OIDC mock or directory path and observe `auth_sessions.assurance='single_factor'`.
2. With that fresh session, call `POST /api/v1/auth/webauthn/register/options` and `/verify` with the soft authenticator.
3. Log out, log in with the passkey, and observe a `multi_factor` session; call `POST /api/v1/auth/devices/register/options`.
4. On a no-MFA account with a stolen session, call `/auth/mfa/setup` + `/auth/mfa/enable`; reset the password as an administrator and observe `totp_enabled`/`totp_secret` remain.

Verification commands:

```powershell
git grep -n "requireRecentAuth\|requireMultiFactor" -- apps/api/src/routes/auth-webauthn.ts apps/api/src/routes/auth.ts
git grep -n "revokeUserSecurityCredentials" -- apps/api/src/routes/auth.ts apps/api/src/routes/admin-identity.ts apps/api/src/auth/security-credentials.ts
git grep -n "totp_enabled\|totp_secret" -- apps/api/src/routes/admin-identity.ts apps/api/src/auth/security-credentials.ts
```

Release blocking: **yes** for a release that offers passkeys/SSO and claims MFA-gated credential enrollment; otherwise explicit operator acceptance with the limitation documented. Residual after a fix: XSS/compromised browser can still sign for the trusted browser; this is not attestation.

## V-03 - Medium - MFA disable and password change have no per-account failure counter

Evidence:

- `apps/api/src/routes/auth.ts:221-233`: `/auth/mfa/disable` verifies a 6-digit TOTP and returns a generic 400 on failure. It has no route `rateLimit`, no `failed_login_count` increment and no `locked_until` update.
- `apps/api/src/routes/auth.ts:133-141`: `/auth/change-password` verifies `currentPassword` without incrementing the account failure counter or lockout.
- The only limits are the global 600/minute per-IP limiter (`apps/api/src/app.ts:170-177`) and the login route's `LOGIN_RATE_LIMIT_PER_MINUTE` (`routes/auth.ts:77-79`), which do not apply here.

Impact: an attacker with a stolen authenticated session and CSRF token can brute-force the current password or the TOTP to disable MFA without an account penalty; source IP rotation increases the budget. The TOTP window limits a single-window attempt set, but there is no durable failure signal. This is the P6-03/F6-03 residual and remains open.

Verification: `git grep -n "rateLimit" -- apps/api/src/routes/auth.ts` (only login); `git grep -n "failed_login_count" -- apps/api/src/routes/auth.ts apps/api/src/auth/service.ts`.

Release blocking: no; harden before broad exposure.

## V-04 - Low/Medium (race, not reproduced) - Admin reset revocation is not atomic

Evidence:

- `apps/api/src/routes/admin-identity.ts:312-325`: password update, trusted-device revocation, `revokeAllUserSessions` (`:322`), `revokeUserSecurityCredentials` (`:323`), socket close and remote-session termination are separate statements with no user-row lock or auth epoch.
- A passkey login can be in flight in `apps/api/src/auth/webauthn.ts:363-464`: it consumes the challenge, verifies the credential, updates the counter and calls `issueSessionForUser`. A recovery-code login can similarly insert a session in `apps/api/src/auth/service.ts:216-222`.
- If the admin's `revokeAllUserSessions` runs before the in-flight login inserts its session, but the credential deletion runs after the credential was loaded, the new session is not revoked. `issueSessionForUser` re-checks user status/`locked_until` but not the reset epoch, so an active user passes.

Impact: under a narrow race, a session created with a passkey or recovery code can survive an admin password reset. This is a revocation-contract gap, not a demonstrated exploit; no test currently exercises it. A transaction or per-user auth epoch checked at session insertion would close it.

Release blocking: no; document or serialize before claiming atomic "immediate" revocation.

## V-05 - Medium (conditional) - Posture endpoints are global and can stampede PowerShell

Evidence:

- `apps/api/src/routes/admin-security-endpoint.ts:11-20`: both routes require only `security.read`; there is no `org_id` parameter or per-org gating. The resource is the control-plane host, so every organization's `security.read` holder sees the same host firewall/Defender data.
- `apps/api/src/services/endpoint-protection.ts:207-235` and `apps/api/src/services/firewall-audit.ts:229-267`: a 20-second cache is populated only after the child process completes; concurrent misses each spawn `powershell.exe` with a 20/30-second timeout.
- The routes are read-only and there is no mutation endpoint; `tests/integration/security-posture.test.ts` asserts that. The responses include rule names, ports, remote addresses and Defender state.

Impact: no cross-tenant leak in the current single-org beta, but this is host metadata exposure for any multi-tenant claim, and a read-only role becomes a local process-spawn lever. This confirms the prior P6-07/F6-04 residual.

Release blocking: no for single-org; **yes** for a multi-tenant claim. Keep read-only; add org gating/in-flight dedupe if multi-tenant is offered.

## V-06 - Medium - `mustChangePassword` is still a false contract

Evidence:

- `packages/shared/src/schemas.ts:133-137`: `UserCreateSchema.mustChangePassword` defaults to `true`.
- `apps/api/src/routes/admin-identity.ts:188-190` hardcodes the inserted `must_change_password` to `false` and ignores the body field.
- `apps/api/src/routes/admin-identity.ts:312` writes `must_change_password=false` while returning a generated temporary password at `:339`; there is no expiry.
- `apps/api/src/auth/context.ts` loads the flag but no `requireAuth`/`requirePermission` path blocks on it; `apps/web/src/pages/LoginPage.tsx:76-79` ignores it after login.

Impact: an administrator-issued temporary password is a permanent credential known to the administrator and anyone who observed the reset response. This is P6-02/F6-05, still open at HEAD.

Release blocking: no, but the UI/docs must not claim forced change until the flag is enforced.

## V-07 - Low - Cross-org oracle in host deletion

Evidence:

- `apps/api/src/routes/hosts.ts:171-181`: the active-session count is queried by `host_id` only (`:175-178`), before the `DELETE ... AND org_id=$2` check. An admin in organization A who knows an organization B host UUID gets `409 HOST_HAS_SESSIONS` when that host has active sessions and `404` otherwise, instead of an unconditional 404.

Impact: a low-value cross-tenant existence/activity oracle; no cross-org deletion is possible because the DELETE is org-filtered. It contradicts the blanket "cross-org lookups return 404" claim.

Release blocking: no; move the org check before the session count.

## V-08 - Low - At-rest spool, recordings and shared blobs rely on deployment ACLs

Evidence:

- `apps/api/src/services/file-transfer.ts:203-204,292,357` and `apps/api/src/services/shared-folders.ts:98-100,547` create spool/blob directories with `mode: 0o700`; `apps/api/src/services/recording.ts:50-55` creates recording directories with no mode/ACL. On Windows, POSIX mode is not an ACL.
- `docs/FILE_TRANSFER.md:109-110` correctly states that spool files are not encrypted at rest and rely on deployment ACLs; `docs/SESSION_RECORDING.md` and `docs/SHARED_FOLDERS.md` do not state the local-ACL requirement.
- The control-key directory and agent config have separate ACL/DPAPI handling (`apps/api/src/lib/crypto.ts:28-37`, `apps/host-agent/src/secret-store.ts`), but the file-transfer/recording/shared directories do not.

Impact: uploaded/downloaded files, print PDFs and recorded screen frames are sensitive; on a host where `.data` inherits broad permissions, another local user could read them. This is deployment-dependent, not a remote bypass. BitLocker/volume encryption and an explicit `icacls` installer step are the existing deployment guidance; verify them before claiming at-rest protection.

Release blocking: no.

## V-09 - Low (release hygiene) - Production dependency gate is clean, but the full tree is not

Commands/results from this pass:

```powershell
node scripts/release/audit-prod.mjs --json-report artifacts/audit-prod-audit.json
# PASS - 253 production dependencies, 0 advisories (info/low/moderate/high/critical)
node scripts/release/osv-scan.mjs --fail-on-unknown
# PASS - 185 SBOM components, 0 advisories, 0 unknown
node scripts/release/generate-sbom.mjs --check
# PASS - committed SBOM matches the installed production tree (185 components)
pnpm audit --json
# full tree metadata: 4 critical, 23 high, 15 moderate, 1 low across 777 dependencies
# (39 advisory objects; the production-only audit above remains clean)
```

The full-tree critical/high entries are dev/build packages (for example `vitest`, `tinypool`, `tar`, `app-builder-lib`, `builder-util-runtime`, and a dev `ws`); the production runtime tree is clean at this snapshot. Electron/Chromium is a devDependency and is not covered by `pnpm audit --prod`; the packaged Electron client would need its own runtime advisory gate. This is the known F-008/A-25 residual, not a new runtime vulnerability. The SBOM/OSV results are point-in-time, not a maintained CVE programme.

Release blocking: no for API-only; relevant before shipping a distributed Electron client or claiming full-tree supply-chain cleanliness.

## V-10 - Low - RDP ticket in query, health/metrics exposure and an auth-path policy gap

- `apps/api/src/ws/rdp.ts:244-266` accepts `?ticket=` and even permits it alongside the subprotocol. The ticket is one-time and 30 seconds by default, but it can appear in proxy/access logs, the same class of issue F-002 fixed for the browser session token. Prefer the subprotocol only, or require proxy query redaction.
- `apps/api/src/routes/system.ts:59-70` exposes `/health` unauthenticated and performs a DB query; `apps/api/src/app.ts:170-175` exempts it from rate limiting. `apps/api/src/routes/system.ts:74-84` restricts `/metrics` to a bearer token or loopback using `req.ip`; behind a local reverse proxy with `TRUST_PROXY=false`, every request can look loopback. The documented proxy restriction is mandatory, not defense-in-depth.
- `apps/api/src/security/network-access.ts:440-486` resolves an org for password/WebAuthn login, the OIDC callback and authenticated requests, but not for `/api/v1/auth/devices/assert`, `/api/v1/auth/directory/login` or `/api/v1/auth/oidc/start`. The fresh-session creation by device assertion is therefore not re-checked against the org IP/geo policy. The password login that produced the challenge was checked, so this is a narrow policy-consistency gap, not a full bypass; it is the same family as P6-05.
- `apps/api/src/app.ts:117` passes `TRUST_PROXY` to Fastify; `apps/api/src/app.ts:175` keys the rate limiter on `req.ip`. With `TRUST_PROXY=true` and no `TRUSTED_PROXIES` restriction, a direct client can spoof `X-Forwarded-For` to rotate its rate-limit bucket and audit IP. `docs/NETWORK_ACCESS_CONTROL.md:44-46` warns that `TRUST_PROXY` is not a security boundary, but it is still a configuration footgun for per-IP login throttling.

Release blocking: no with proxy/network restrictions; fix the claim or the paths.

## V-11 - Low - Documentation accuracy (overclaims and stale underclaims)

No false EDR, firewall-enforcement, attestation or pentest claim was found: `FEATURE_MATRIX` SEC-006/007 are IN_PROGRESS with explicit "not EDR/enforcement" limits, SEC-005 is TESTED/PARTIAL with no hardware claim, and the audit documents repeatedly state that no independent penetration test exists. The following are still inaccurate:

- **Overclaim:** `docs/SECURITY_ARCHITECTURE.md:70` says MFA disable revokes "trusted devices, passkeys and unused recovery codes." The route (`apps/api/src/routes/auth.ts:221-256`) deletes recovery codes and revokes devices but does **not** delete passkeys or revoke other password+TOTP/OIDC sessions.
- **Overclaim:** `docs/FEATURE_MATRIX.md:50` (AUTH-012) says "All control-plane queries are org-scoped." Login resolves identifiers globally (`apps/api/src/auth/service.ts:64-74`), metrics/health are global (`routes/system.ts:59-125`), and the posture endpoints are global (`routes/admin-security-endpoint.ts:11-20`).
- **Status too strong:** `docs/SECURITY_FINDINGS.md:24` marks F-018 MITIGATED; its own required action still says "review MFA setup when disabled," and V-02 shows the step-up gap remains for fresh single-factor sessions and TOTP enrollment.
- **Stale/underclaims:** `docs/SECURITY_ARCHITECTURE.md:7` says scrypt `N=16384` (actual `32768`); `docs/KNOWN_LIMITATIONS.md:42` says there are no IP/geo/trusted-device policies or EDR/firewall integration (Phase 6 implements the first and the read-only second); `docs/THREAT_MODEL.md:41` says "no device binding" and "open sockets are not force-closed on logout" (Phase 6 adds `device_id` metadata and logout closes owner/RDP sockets). Dependency counts differ across `AGENTS.md` (245 production entries), `FEATURE_MATRIX` SEC-013 (216/152) and this run (253/185). `docs/KNOWN_LIMITATIONS.md:30` says backup encryption is pending while the backup script now supports optional `-Encrypt`.

Release blocking: no, but reconcile before publishing a security dossier.

## Positive controls independently confirmed

- **Trusted-browser cryptography:** strict four-member public JWK with canonical 32-byte coordinates and on-curve construction (`apps/api/src/auth/trusted-devices.ts:145-186`); raw 64-byte P1363 signature only (`:188-216`); 60-second, 32-byte challenge; challenge consumed under `FOR UPDATE` before signature verification (`:557-575`); device row locked for assertion/revocation (`:577-586`, `:777-787`); cookie hash stored, never returned, rotated on success (`:652-658`); trusted-device session issuance rejects a missing device id (`apps/api/src/auth/service.ts:261-263`).
- **Enrollment gates:** multi-factor session + recent auth + policy on + TOTP on + secure cookies + 10-active-device cap; user row `FOR UPDATE` serializes cap/TOTP-disable races (`apps/api/src/routes/auth-devices.ts:68-84`; `trusted-devices.ts:366-398`); duplicate active key rejected (`:403-412`); failed registrations audited without key/signature/hash (`routes/auth-devices.ts:97-112`).
- **Revocation:** device revocation sets status, revokes `auth_sessions` by `device_id`, closes the in-process session-socket registry and audits (`trusted-devices.ts:759-889`); admin device routes are org-scoped and CSRF-protected (`routes/admin-security-devices.ts:26-99`); the integration suite contains a revocation race test (not re-run here).
- **Cookies/headers:** `np_device` is HttpOnly, SameSite=Lax, Secure when configured, path `/api/v1/auth`; session cookie HttpOnly/SameSite/Secure as configured; CSRF double-submit on every reviewed cookie mutation; `no-store` on `/api/`; CSP `script-src 'self'`, pinned `connect-src`, `object-src 'none'`, `frame-ancestors 'none'`, HSTS only with secure cookies (`apps/api/src/app.ts:144-167,209-214`). Residuals: `style-src 'unsafe-inline'`, no `__Host-` prefix, no `form-action`.
- **Launch tickets/JTI:** Ed25519-signed, 60-second expiry, bound to `sid/sub/app/host/jti`; the agent checks type/session/app/host/jti and a durable JTI store reject replay (`apps/api/src/services/sessions.ts:198-213`; `apps/host-agent/src/agent.ts:1020-1073`; `apps/host-agent/src/jti-store.ts`). The launch specification (path/args/env/limits) and policy hash are still not bound/verified (A-18 residual).
- **File/path handling:** host-side real-path containment, symlink rejection, target-parent checks and per-session directories (`apps/host-agent/src/file-transfer.ts:38-232`); server uses UUID-based spool names and re-checks owner/session/direction; preview types are served as inert text or images with `nosniff` and a sandbox CSP (`apps/api/src/lib/preview.ts`, `routes/file-transfers.ts:548-630`). No traversal bypass was found.
- **Command/SQL:** reviewed spawns use `shell:false` or fixed PowerShell programs; clipboard text is base64-encoded; `execFile` arguments are constants/validated; no user string interpolation into SQL was found in the reviewed paths. This is a source review, not an exploit test.
- **Dependency/SBOM:** production audit, OSV and SBOM check all PASS at this snapshot (see V-09).
- **Unit tests run:** `pnpm exec vitest run tests/unit/trusted-devices.test.ts tests/unit/agent-config-secrets.test.ts` → 27 passed; `tests/unit/security-posture.test.ts` → 16 passed.

## What could not be verified

- No API server was running on `127.0.0.1:8080` (a `curl --max-time 2` probe returned no connection). No live request-level/header/WS probes were run.
- No integration/PostgreSQL run; migration 017, revocation races, cap races, audit writes and cross-org 404 behavior were reviewed, not executed. The full `pnpm test` 724/2 baseline, Chrome Playwright device-key E2E and Electron suites were not run.
- No real Windows host: AppContainer/file-boundary measurement, WGC capture, Defender/firewall PowerShell execution, Job Object behavior, and the watchdog were not reproduced.
- No real OIDC provider, LDAP/AD domain, physical authenticator/TPM, multi-org deployment, TLS reverse proxy, multi-instance control plane, or load test was available. DNS-rebinding/SSRF, proxy query logging and cookie-tossing were not tested.
- No exploit traffic was sent, no brute-force or CSRF/IDOR simulation was performed, and no independent penetration test exists. The OS-isolation finding is a code/design result, not an escape demonstration.
- Full-tree dev dependency advisories were summarized, not triaged for exploitability; Electron/Chromium runtime advisories are outside `pnpm audit --prod`.
- Line numbers are for HEAD `1466a7d`; concurrent uncommitted edits (including this file) may shift them.

## Explicit non-claims

- This is a **read-only audit**, not a penetration test, certification or production-readiness approval.
- App-only capture is **not** OS isolation; AppContainer is an optional, measured file/token boundary for compatible apps on the interactive desktop, not a private desktop or multi-user isolation guarantee. Publishing shells/Explorer/a browser remains effectively remote code execution as the agent account.
- SEC-005 is a **software-key trusted browser** (non-extractable WebCrypto P-256 + HttpOnly bearer cookie), not hardware attestation, TPM/Secure Enclave binding or "device-bound MFA." XSS on the portal origin can sign; a cloned browser profile is not detectable.
- `auth_sessions.device_id` is revocation metadata, **not** cryptographic session binding; a stolen `np_session` works without the device key until revoked/expired. WS session tokens remain reusable for multiple sockets until their 15-minute expiry; observers and other instances have the documented revocation lag.
- The posture endpoints are **read-only control-plane-host readback**, not EDR, detection/response, firewall enforcement, scheduling, alerting, fleet reporting or a ransomware guarantee.
- Launch tickets are signed and replay-checked but do not bind the executable/arguments/environment/policy hash; host-agent trust is not a sandbox, and agent key/host ACL hardening is best-effort.
- TLS is external (F-003); `Secure` cookies require correct proxy/TLS deployment. There is no `__Host-` prefix and the CSRF cookie is intentionally JavaScript-readable.
- The audit table is mutable, not WORM/SIEM; some failure paths are not audited. Dependency/SBOM results are point-in-time, not a maintained CVE programme.



## Phase 7 final reconciliation (2026-12-07, after the audits above)

The findings above were captured before the Phase 7 fixes. The current state:

- `auth_sessions.reauth_at` (migration 018) and `POST /api/v1/auth/reauth` now exist. Password/passkey/trusted-device logins set it; OIDC/LDAP sessions must step up. MFA setup/enable require recent auth; admin reset clears TOTP, passkeys, unused recovery codes, devices and sessions; MFA disable revokes other sessions and is rate-limited.
- A fresh MFA session is still treated as a recent-auth proof; the residual stolen-fresh-session risk remains and F-018 is **PARTIALLY MITIGATED**, not closed.
- `revokeAllTrustedDevices` now revokes all device-bound sessions for the user even when no active device rows remain.
- `/auth/devices/assert` is included in the network-access org resolution.
- Firewall expected port follows `NETPLUS_FIREWALL_PORT` or `PORT` (default 8080), not a hardcoded 18020.
- Defender requires a blocking ASR rule and known tamper state; posture reads dedupe in-flight PowerShell.
- Backup encryption/retention and restore were executed; see `docs/BACKUP_RESTORE_GUIDE.md`.
- SBOM/audit/OSV numbers are 185/253/185, not the older figures above.
- The final release verdict remains **NOT PRODUCTION READY**: F-001 isolation, TLS/signing, stale shipped MSI, no independent pentest and LGPL/WebRTC notice work remain.

---

# Independent security audit - 2026-12-09 - HEAD `ce41423`

Auditor: independent read-only subagent. Snapshot: `HEAD ce41423` (`docs(phase6): record verification counts and commit`), initial worktree clean; parallel uncommitted release-doc/test changes appeared during the audit (`FEATURE_MATRIX`, traceability, Playwright/mobile tests) and were not fully audited. This section is an addendum; the 2026-12-02 and 2026-12-07 sections above are preserved as historical audits. No production source, migration, production database row, host setting, Defender/Firewall setting or delivery artifact was modified. The only database changed was the disposable `netplus_test` schema used by the repository's own tests.

## Verdict

**A Stable/GA release is NOT supportable at this snapshot.** The repository's latest release documents themselves say `Gate C: NOT PASSED` and `NOT PRODUCTION READY`; this pass confirms that verdict and finds no document that validly claims Stable/GA. The release blockers are real and independently reproducible: the OS-isolation gap (F-001), the step-up gap (F-020/F6-01), external TLS (F-003), unsigned/unverifiable installer artifacts, and the absence of an independent penetration test and real IdP/AD/RDS acceptance.

The overstatements that do exist are narrower but material to release operations:

1. `installer/windows/SHA256SUMS` does not match the current installer bytes, and `installer/windows/README.md` / `BUILD_EVIDENCE.md` claim a verification that fails.
2. Some stale documents still say "0 advisories / 253 / 185" while the current production tree reports **1 moderate / 261 / 193**.
3. `docs/FEATURE_MATRIX.md` still says all control-plane queries are org-scoped, which is false for login, health/metrics, capabilities and the posture endpoints.
4. A few historical counters and a capability flag are stale.

No evidence was found that any delivery artifact carries a CA/trusted Authenticode signature, or that the lab certificate was represented as production trust. The delivery installers are `NotSigned`; the lab certificate is untrusted and explicitly documented as such.

## Findings ordered by severity

| ID | Severity | Finding | Blocks Stable/GA? |
|---|---|---|---|
| AU-01 | **Critical** | App-only capture/input is not OS isolation; published apps execute with the agent's Windows token (F-001) | **Yes** |
| AU-02 | **High** | `reauth_at` is set at login; fresh single-factor/stolen sessions can mint passkeys/recovery codes/TOTP (F-020/F6-01) | **Yes** for any MFA-gated credential-enrollment or Stable/GA claim |
| AU-03 | **High** | Installer checksums/manifests do not match shipped bytes; docs claim a passing check that fails | **Yes** for distributing the installers; no for source-only internal alpha |
| AU-04 | **High** | TLS is external; no non-loopback plain-HTTP refusal in production (F-003) | **Yes** for public deployment |
| AU-05 | **Important** | No independent penetration test, no real Entra/AD/OIDC acceptance, no licensed RDS load/soak (F-008/E3) | **Yes** for Stable/GA evidence; not a code vulnerability |
| AU-06 | **Important** | AUTH-012 "all queries org-scoped" is false; login/health/metrics/posture are global (multi-tenant claim) | **Yes** for any multi-tenant claim; no for the single-org beta |
| AU-07 | **Important** | Directory login bypasses the local lockout counter and the org network-policy resolution | Conditional: yes if LDAP is offered with those claims |
| AU-08 | **Important** | Admin reset/suspend revocation is not atomic; observer sockets are outside the logout registry (F-019/P6-04) | Conditional: yes for "immediate/atomic revocation" claims |
| AU-09 | **Important** | A `users.write` holder can add themselves to any org group and gain group-assigned application access (A-02 residual) | No; least-privilege issue |
| AU-10 | **Important** | `/auth/mfa/disable` and `/auth/change-password` verify secrets without a per-account failure counter | No; harden before broad exposure |
| AU-11 | **Important** | Launch tickets do not bind executable path/arguments/environment/policy hash (A-18) | No; defense-in-depth, disclose |
| AU-12 | **Minor** | Admin GETs (`alerts`, `capabilities`, `permissions`) require only authentication; `sessionShadowing:false` is stale | No |
| AU-13 | **Minor** | Security-document drift: advisory counts, scrypt cost, bundle count, historical test counts, old hash claim | No |
| AU-14 | **Minor** | Untrusted lab PFX and password remain on disk under `.data` | No; hygiene |

## AU-01 - Critical - App-only capture and input are not an OS isolation boundary (F-001 confirmed)

**Release blocking: YES.**

Evidence (current HEAD):

- `apps/host-agent/src/process.ts:165-172`: the launched executable is spawned with `env: { ...process.env, ...spec.environment }`, `shell: false`, but with the agent's own Windows token, no restricted token, no private desktop and no NTFS/DACL containment. The Job Object is lifecycle cleanup, not containment.
- `apps/host-agent/src/capture.ts:72-86` and `:100-108`: application-only capture selects windows by PID/descendant or, after four seconds, by executable name. It is a presentation/privacy filter, not a security boundary; it does not verify process creation time or foreground ownership.
- `apps/host-agent/src/win32.ts:209-211`, `:437-446`, `:559-563`: keyboard/mouse are injected with global `SendInput`/`mouse_event`; `focusWindow()` is best-effort and ignores `SetForegroundWindow` failure; the clipboard is the host-global OS clipboard through PowerShell.
- `apps/api/src/config.ts:379` and `apps/host-agent/src/agent.ts:1122-1168`: a production isolation gate and an optional AppContainer path exist, but AppContainer is limited to compatible apps, runs on the interactive desktop and has no per-user desktop/session worker. `docs/KNOWN_LIMITATIONS.md:6`, `docs/SECURITY_FINDINGS.md:7` and `docs/THREAT_MODEL.md:70` already disclose this.

Impact: any user authorized to launch a published application can use that application's own privileges to read/write host files, reach the network and act as the agent's Windows account. Publishing `cmd.exe`, PowerShell, Explorer, a browser or a file manager is effectively remote code execution as the agent account. Remote input can also reach an unrelated foreground window. This is a hard blocker for any isolation or multi-user claim.

Verification: source review only. No adversarial Windows lab test was run in this pass. The finding is a code/design result, not an escape demonstration.

Minimum fix: Windows service plus per-user session worker, restricted token, private desktop, AppLocker/WDAC, NTFS ACLs, process creation-time and foreground-window ownership checks, and adversarial real-host tests. AppContainer alone does not close this.

## AU-02 - High - Recent-auth is login age, not a step-up (F-020/F6-01 confirmed)

**Release blocking: YES for any passkey/SSO/MFA-gated enrollment claim and for Stable/GA.**

Evidence:

- `apps/api/src/auth/service.ts:258-266`: password/passkey/trusted-device logins set `reauth_at` at session creation; OIDC/LDAP sessions leave it NULL.
- `apps/api/src/auth/context.ts:160-170`: `requireRecentAuth()` only compares `Date.now()` with `reauth_at`; it does not ask for a password, TOTP, passkey assertion or any new proof.
- `apps/api/src/routes/auth-webauthn.ts:121-131`: passkey registration requires only `requireRecentAuth` + CSRF, not `requireMultiFactor` and not a password re-check.
- `apps/api/src/routes/auth.ts:268-300` and `:355-359`: MFA setup/enable and recovery-code regeneration require only `requireRecentAuth`.
- `apps/api/src/auth/service.ts:258-263`: a passkey login is labelled `multi_factor`, which unlocks trusted-browser enrollment (`apps/api/src/routes/auth-devices.ts`).
- `tests/integration/trusted-devices.test.ts:583-601`: the regression test only backdates `reauth_at` by 11 minutes; it does not test a fresh single-factor or stolen session minting a passkey/recovery code/TOTP.

Impact: an attacker with a fresh single-factor password session (or a stolen `np_session` within ten minutes of login) can register a passkey and/or recovery codes and enable a TOTP secret they control. The passkey then creates a `multi_factor` session and unlocks trusted-browser enrollment. A user password change does not delete passkeys or recovery codes; an administrator reset does clear TOTP, passkeys, recovery codes, devices and sessions (verified in `apps/api/src/routes/admin-identity.ts:312-326` and `apps/api/src/auth/security-credentials.ts:8-11`). This is not a pre-authentication bypass, but it defeats the stated step-up intent. F-018 is only PARTIALLY MITIGATED.

Verification: code review; the flow was not executed in this read-only pass. The existing test only proves that an 11-minute-old `reauth_at` is rejected.

Minimum fix: store an explicit `step_up_at` set only by a fresh password/TOTP or trusted-credential assertion, and require it for passkey add/remove, recovery-code regeneration, TOTP setup/enable and trusted-device enrollment. Add a federated/fresh-session test. Do not describe `reauth_at` as proof of user presence.

## AU-03 - High - Installer checksums/manifests do not match the shipped bytes, and the docs claim they do

**Release blocking: YES for distributing the installers; not for a source-only internal alpha.**

Verified commands and results:

```text
cd installer/windows
sha256sum -c SHA256SUMS
# NetPlus-Beta-Setup-x64.exe: FAILED
# WARNING: 1 computed checksum did NOT match

sha256sum NetPlus-Beta-Setup-x64.exe NetPlus-Host-Agent-x64.msi NetPlus-Server-Setup-x64.exe
# 75bf7e50...  NetPlus-Beta-Setup-x64.exe (137,661,420 bytes)
# 379d0096...  NetPlus-Host-Agent-x64.msi (53,249,806 bytes)
# 2d1a279b...  NetPlus-Server-Setup-x64.exe (65,555,862 bytes)

Get-AuthenticodeSignature <the three files>
# NotSigned on all three
```

The mismatch is concrete:

- `installer/windows/SHA256SUMS:1` records `4eb86ff7...` for the Beta EXE; the file on disk is `75bf7e50...`.
- `installer/windows/README.md:15-18` says `SHA256SUMS` lists "the two new local installers"; it contains one line and does not list the current Server EXE or MSI.
- `installer/windows/README.md:31-32` records `01b999da...` / `56cf645f...` with sizes 65,508,263 / 53,237,518; the actual files are `2d1a279b...` / `379d0096...` with sizes 65,555,862 / 53,249,806.
- `installer/windows/BUILD_EVIDENCE.md:97-100` records the same old hashes and states "`sha256sum -c installer/windows/SHA256SUMS` passes for both new installers." It does not.
- `installer/windows/installer-manifest.json` records the Beta at 137,661,031 bytes / `4eb86ff7...`; the actual Beta in `installer/windows` is 137,661,420 bytes / `75bf7e50...`.
- `release/netplus-0.1.0-beta.1/RELEASE_MANIFEST.json` records `setup.sha256 = 6f18e059...` and 137,411,938 bytes; the shipped file in that bundle is `faba7c00...` and 137,448,018 bytes. The bundle's own `SHA256SUMS.txt` says `faba7c00...`.
- `docs/RELEASE_ARTIFACTS.md:22` says "Only this bundle ... remain under `release/`; stale earlier bundles were removed." The workspace currently has 16 `netplus-*` bundle directories plus `release/docker`, including the Beta and several older builds.
- `docs/CODE_SIGNING.md:228-229` says the `faba7c00...` build is "no longer on disk"; it is present in `release/netplus-0.1.0-beta.1`.

There is **no** overclaim of a trusted signature: `docs/CODE_SIGNING.md:3-7,213-225`, `docs/RELEASE_ARTIFACTS.md:3,19,81`, `docs/RELEASE_NOTES.md:3` and the installer manifests all state UNSIGNED/NotSigned. The overclaim is about artifact verification, not signing.

Impact: an operator cannot verify which installer bytes are being distributed; a stale or wrong bundle can be shipped as if it were the verified artifact. This is a release-integrity failure, not a remote vulnerability.

Minimum fix: after the final build/sign step, regenerate `SHA256SUMS` and `installer-manifest.json` from the actual bytes, update or delete the stale README/BUILD_EVIDENCE tables, and add a CI check that fails on a mismatch. Remove or clearly label old bundles under `release/`.

## AU-04 - High - TLS is still external and the production listener does not refuse plain HTTP (F-003)

**Release blocking: YES for public deployment.**

Evidence:

- `apps/api/src/index.ts:5-7` listens on `config.HOST`/`config.PORT` with no non-loopback HTTPS refusal.
- `apps/api/src/config.ts:352-354` rejects `COOKIE_SECURE=false` in production, but does not prevent `HOST=0.0.0.0` with plain HTTP.
- `apps/api/src/routes/auth.ts:37-50` sets `Secure` only when `config.secureCookies`; `apps/api/src/app.ts:148-172` sends HSTS only when secure cookies are configured.
- `docs/SECURITY_FINDINGS.md:9` and `docs/THREAT_MODEL.md:71` already state the deployment requirement.

Impact: exposing the HTTP listener beyond loopback leaks session cookies, CSRF tokens, WebSocket tokens and launch material; a reverse proxy with a valid certificate and WSS is mandatory. Deployment-dependent, but a direct production exposure is a confidentiality break.

Verification: source review; no live TLS/proxy test was run.

Minimum fix: keep the reverse-proxy/TLS requirement mandatory; add a startup refusal or hard warning for a non-loopback production listener without an explicit TLS-terminating proxy acknowledgment; document proxy query redaction.

## AU-05 - Important release-gate finding - No independent pentest, no real IdP/AD, no licensed RDS/load evidence

The repository does **not** falsely claim a pentest: `docs/SECURITY_FINDINGS.md:14,93`, `docs/PHASE6_INTERNAL_SECURITY_REVIEW.md:23,75-83`, `docs/STABLE_RELEASE_CHECKLIST.md:50` and `docs/execution/PHASE_6_REPORT_FA.md:88-89` all state it is absent. The Phase 6 identity tests are explicitly against a local OIDC mock and an injected fake LDAP client; no real Entra/AD tenant is present. The RDS evidence is an Evaluation VM in grace with no CALs/broker (`docs/KNOWN_LIMITATIONS.md:2`).

Impact: this is a release-evidence gap, not a code vulnerability. Mock/fake IdP, a self-signed lab certificate, a single-host lab and a read-only source audit are not production acceptance evidence. Stable/GA cannot be supported without an independent pentest and real tenant/RDS acceptance.

Minimum fix: commission an external penetration test covering auth, sessions/WS, file transfer, admin/RBAC and secrets; run an Entra/AD acceptance and offboarding test; run a licensed multi-user RDS/load-and-soak test. Keep the current non-claims until then.

## AU-06 - Important (multi-tenant) - AUTH-012 "all control-plane queries are org-scoped" is false

Evidence:

- `docs/FEATURE_MATRIX.md:50` marks AUTH-012 IMPLEMENTED with "All control-plane queries are org-scoped."
- `apps/api/src/auth/service.ts:64-74`: login resolves `lower(email) OR lower(username)` across all organizations with `ORDER BY created_at ASC LIMIT 1`; there is no tenant selector or globally unique identifier.
- `apps/api/src/routes/system.ts:67-95`: `/health` is unauthenticated and global; `/metrics` is global (token/loopback-gated, not org-scoped).
- `apps/api/src/routes/admin-security-endpoint.ts:12-20`: the Defender/firewall posture endpoints are control-plane-global and require only `security.read`; there is no org parameter.
- `apps/api/src/routes/system.ts:414-436`: `/api/v1/admin/capabilities` is global and requires only authentication.

Impact: in a multi-organization deployment, duplicate identifiers can select the wrong account, and global endpoints expose cross-tenant operational/security metadata. The current single seeded organization limits practical impact; the documented isolation claim is still too strong.

Minimum fix: authenticate with an explicit tenant, make identifiers globally unique or tenant-scoped, org-scope or gate the global endpoints, and mark AUTH-012 PARTIAL until a multi-org test exists.

## AU-07 - Important (conditional) - Directory login bypasses local lockout and the network policy

Evidence:

- `apps/api/src/routes/auth-directory.ts:42-54`: directory login is a separate public endpoint with the login rate limit, sitting before `issueSessionForUser` with method `directory`.
- `apps/api/src/auth/directory/ldap.ts:700-709`: `failLogin` only audits; it does not increment `failed_login_count` or set `locked_until`. The only counter write is the reset on success at `:1110`.
- `apps/api/src/security/network-access.ts:441-503`: the guard resolves an org for password/WebAuthn login, WebAuthn verify, device assert, OIDC callback and authenticated requests, but not `/api/v1/auth/directory/login` or `GET /api/v1/auth/oidc/start`.
- `apps/api/src/auth/directory/ldap.ts:661-668`: a disabled/locked/TOTP-enabled local account decision is checked, but wrong directory passwords never feed the local lockout.

Impact: if LDAP/AD sign-in is enabled, an attacker can check directory passwords from an IP/geo-denied network at the per-IP login rate without any local account penalty; unknown/known identifiers have distinguishable responses. Subsequent API calls are still blocked by the network guard, so this is not a full access bypass. Directory acceptance is not proven against real AD anyway.

Minimum fix: include directory login and OIDC start in the network-policy resolution; increment a local failure counter/lockout for directory failures (or explicitly document that the directory's own policy is authoritative); keep responses generic.

## AU-08 - Important (conditional) - Revocation is not atomic; observers are outside the immediate-close registry

Evidence:

- `apps/api/src/routes/admin-identity.ts:312-328`: password update, trusted-device revocation, user-session revocation, credential deletion, socket close and remote-session termination are separate statements with no user-row lock or auth epoch.
- `apps/api/src/routes/auth-webauthn.ts` passkey login and `apps/api/src/auth/service.ts:216-222` recovery login can insert a session while a reset is in flight; `issueSessionForUser` re-checks status/lock but not a reset epoch. This is F-019; the race was not reproduced.
- `apps/api/src/ws/gateway.ts:854-861` registers an observer socket, but `apps/api/src/ws/session-sockets.ts:9-31` only registers owner and RDP sockets. `apps/api/src/ws/gateway.ts:883-894` re-checks the observer's auth session every 30 seconds; there is no immediate close on logout and the registry is process-local.

Impact: an "atomic/immediate revocation" claim is too strong for in-flight passkey/recovery logins and for observer sockets (up to 30 seconds). The rest of the owner/RDP path closes registered sockets on logout/password/reset (`apps/api/src/routes/auth.ts:138-139,233-235`). The single-instance boundary is already disclosed (F-007).

Minimum fix: add a per-user auth epoch/transaction checked at session insertion; register observer sockets with the revocation registry or publish a shared revocation event. Until then, scope the revocation claim and test the race.

## AU-09 - Important - A `users.write` holder can add themselves to any group and gain group-assigned app access

Evidence:

- `apps/api/src/routes/admin-identity.ts:228`: `assertCanManageTarget` is skipped when the target is the actor.
- `:240-244`: group IDs are checked only for existence in the org, not for whether the actor may grant that group's assignments or whether the group's application access is within the actor's own access.
- `:256-260`: group membership is replaced; a self-PATCH can add the actor to any org group.
- `apps/api/src/routes/admin-identity.ts:92-99`: `assertCanManageTarget` only compares the target user's permission set; it does not constrain group-assigned application access.

Impact: an administrator/helpdesk user with `users.write` can grant themselves access to applications assigned to a group they were not intended to join. This is the known A-02 residual; it is a least-privilege/application-authorization gap, not an unauthenticated bypass. It is not block-level for the single-org beta but should be fixed before claiming strict role separation.

Minimum fix: require `groups.write`/assignment-management permission and reject self group changes, or verify every added group's effective application access is within the actor's own access; audit old/new group membership.

## AU-10 - Important - MFA disable and password change have no per-account failure counter

Evidence:

- `apps/api/src/routes/auth.ts:224-233`: `/auth/change-password` verifies the current password and returns a generic failure; it does not increment `failed_login_count` or set `locked_until`.
- `apps/api/src/routes/auth.ts:312-327`: `/auth/mfa/disable` verifies a 6-digit TOTP and returns 400; the route has a 10/minute per-IP limit (`:314`) but no per-account failure counter.
- `apps/api/src/auth/service.ts:99-110`: only the login path increments the lockout counter.

Impact: an attacker with a stolen authenticated session and CSRF token can brute-force the current password or the TOTP second factor across source IPs without an account penalty. The TOTP window and 10/minute limit make this non-trivial but not negligible. This is F6-03/V-03.

Minimum fix: apply the same per-account failure counter/lockout and audit events to both routes; keep the route rate limit as defense-in-depth.

## AU-11 - Important (defense-in-depth) - Launch tickets do not bind the executable/arguments/environment/policy hash (A-18)

Evidence:

- `apps/api/src/services/sessions.ts:199-213`: the signed ticket contains `typ,jti,sid,sub,app,host,policy,iat,exp`; the policy value is a hash.
- `apps/api/src/services/sessions.ts:214-247`: the executable path, arguments, environment, working directory and limits travel in the separate `app`/`limits` fields of the launch message.
- `apps/host-agent/src/agent.ts:1056-1071`: the agent verifies `typ/sid/app/host/jti` and the signature/expiry, but never compares the `policy` hash or binds the launch specification.
- The JTI replay store is durable (`apps/host-agent/src/jti-store.ts:79-116`) and the agent tests cover replay (`tests/unit/jti-store.test.ts`, 4 passed).

Impact: a TLS-terminating proxy or a compromised control-plane-to-agent path could alter the executable/arguments/environment or policy while the ticket still verifies. This is consistent with the documented external-TLS trust assumption and is not a browser bypass; A-18 remains open/disclosed.

Minimum fix: include a hash of the full launch specification and effective policy in the ticket and have the agent recompute/compare it; keep the 60-second expiry and durable JTI store.

## AU-12 - Minor - Admin GETs are authentication-only, and the capability flag is stale

Evidence:

- `apps/api/src/routes/system.ts:403-410`: `/api/v1/admin/alerts` calls `requireAuth` only; any authenticated user can read org alerts.
- `apps/api/src/routes/system.ts:414-416`: `/api/v1/admin/capabilities` calls `requirePasswordCurrent` (which is `requireAuth`) only.
- `apps/api/src/routes/admin-identity.ts:540-543`: `/api/v1/admin/permissions` calls `requireAuth` only and returns the permission vocabulary.
- `apps/api/src/routes/system.ts:423`: `sessionShadowing: false` while shadowing is implemented and tested.

Impact: low information disclosure today (the alerts table has no writer in the reviewed code; capabilities is feature flags), but the routes violate the documented "every admin route requires a permission" expectation and the false flag can hide/mislabel a shipped feature.

Minimum fix: add explicit read permissions to the admin routes; set `sessionShadowing` from the actual implementation or remove it.

## AU-13 - Minor - Security-document drift and stale counters

These do not change the runtime verdict but must be corrected before a security dossier is published:

- `docs/SECURITY_FINDINGS.md:14,36-40,122` and `docs/KNOWN_LIMITATIONS.md:6` say 0 advisories / 253 production entries / 185 SBOM components; the current run is **1 moderate / 261 / 193** (see the command output below).
- `docs/SECURITY_ARCHITECTURE.md:7` says scrypt `N=16384`; the code uses `N=32768` (`apps/api/src/lib/crypto.ts:40`).
- `docs/KNOWN_LIMITATIONS.md:24` says there are no IP/geo/trusted-device policies or EDR/firewall integration, which contradicts the Phase 6 implementation; this is an underclaim, not a security overclaim.
- `docs/THREAT_MODEL.md:41` still says open sockets are not force-closed on logout and there is no device binding; both statements are stale.
- `docs/RELEASE_ARTIFACTS.md:22` says only one bundle remains under `release/`; 16 `netplus-*` bundle directories plus `release/docker` are present.
- `docs/CODE_SIGNING.md:228-229` says the `faba7c00...` beta build is no longer on disk; it is present in `release/netplus-0.1.0-beta.1`.
- `docs/PROJECT_STATUS.md:2` and `docs/RELEASE_CHECKLIST.md:4` call 726+2 the current AGENTS.md count; AGENTS.md now says 798+3.
- `installer/windows/README.md:24-25` references a `release/netplus-...-28160024899e-...` bundle that is not present.

Minimum fix: update or mark these sections historical; do not use stale counts as current evidence.

## AU-14 - Minor - The untrusted lab signing key remains on disk

`docs/CODE_SIGNING.md:104-127,371-389` documents the lab certificate as untrusted. The actual workspace still contains `.data/code-signing/netplus-lab-codesign.pfx`, the PFX password file, the PEM and the certificate; `icacls` restricts the directory to the current user, `SYSTEM` and `Administrators`, and `.data/` is git-ignored. The certificate is self-signed (`CN=NetPlus Lab Code Signing (UNTRUSTED)`), valid until 2026-12-12, and is not installed as a trust anchor. Delivery artifacts are `NotSigned`.

Impact: no trusted production signature exists and no delivery artifact is affected. The residual risk is lab-key misuse or accidental reuse with `-AllowUntrustedLab`; the signing script refuses an untrusted chain unless that explicit switch is passed. This is secret hygiene, not a release claim.

Minimum fix: delete the PFX/password after lab work, or retain only the public certificate; rotate/remove the key material before sharing the workspace.

## Accepted/known residuals not re-counted as new blockers

These are real but already disclosed; they should remain scoped in any release statement:

- RDP one-time ticket accepted in the URL query (`apps/api/src/ws/rdp.ts:244-263`); use the subprotocol or proxy query redaction (P6-08).
- `/health` is unauthenticated and DB-backed with a rate-limit exemption (`apps/api/src/routes/system.ts:67-80`, `apps/api/src/app.ts:174-179`); `/metrics` loopback detection uses `req.ip` and `TRUST_PROXY` is a deployment footgun (`apps/api/src/app.ts:117`).
- Agent-controlled log text is written unbounded (`apps/api/src/ws/gateway.ts:708-711`); 500-handler logging can include DB detail (`apps/api/src/app.ts:241`).
- Host deletion checks active sessions before the org filter, creating a cross-org existence/activity oracle (`apps/api/src/routes/hosts.ts:171-180`).
- Session WebSocket tokens are reusable for multiple sockets until their 15-minute expiry; no JTI/one-time token (A-26).
- Session cookies have no `__Host-` prefix; the CSRF cookie is intentionally JavaScript-readable; `SameSite=Lax` (`apps/api/src/routes/auth.ts:37-50`).
- CSP has `style-src 'unsafe-inline'`; Helmet also emits `form-action 'self'` and `script-src-attr 'none'` (`apps/api/src/app.ts:148-165`). No XSS sink was found.
- Observer consent/socket registries are process-local; observer logout revocation is up to 30 seconds.
- No physical WebAuthn attestation, no multi-instance HA, no distributed rate limiter.

## Positive controls independently confirmed

- **Full suite:** `pnpm test` re-ran to completion: **798 passed + 3 skipped across 98 files (97 passed + 1 skipped file), 0 failed**, exit 0, 820.37 s under load. This verifies the repository's 798+3 count at this snapshot; the duration differs from the recorded 456.84 s.
- **Shadowing consent:** `tests/integration/session-shadowing.test.ts` was re-run: **12/12 passed**. It asserts no frame before consent, approve/deny, ticket replay rejection, read-only control rejection, clipboard isolation, org 404, observer cap/DELETE, expiry, owner stop and owner disconnect. The migration `022_observer_consent.sql` adds `consent_at`/`consent_by_user_id`; `markObserverConnected` is single-use and `approveObserverConsent` is a conditional update (`apps/api/src/services/session-observer.ts:272-339`). Residual: the 60-second consent timeout path is code-only (no test), and timers/registries are process-local.
- **CSRF/cookies:** double-submit plus stored CSRF hash (`apps/api/src/auth/context.ts:173-184`); session cookie HttpOnly/SameSite=Lax/Secure-when-configured (`apps/api/src/routes/auth.ts:37-50`).
- **WebSocket token handling:** token is read from `Sec-WebSocket-Protocol` as `npv1.<token>`, not the URL; origin allowlist; session/sid binding (`apps/api/src/ws/gateway.ts:782-808`).
- **Launch tickets/JTI:** Ed25519-signed, 60-second expiry, bound to sid/sub/app/host/jti; durable replay store (`apps/host-agent/src/jti-store.ts`); 4 unit tests passed.
- **Org scoping in reviewed paths:** session/observer/file-transfer/player routes filter owner/org and return 404 for cross-org; shadow cross-org test passed.
- **Read-only posture:** endpoint-protection/firewall services only read; no mutation route (`apps/api/src/routes/admin-security-endpoint.ts:6-20`). The only mutation path is `scripts/windows/netplus-firewall-policy.ps1`, which requires elevation and explicit `-Execute` (`:24-38,61-87`).
- **CSP/headers:** `script-src 'self'`, pinned `connect-src`, `object-src 'none'`, `frame-ancestors 'none'`, HSTS only with secure cookies (`apps/api/src/app.ts:148-172`).
- **No shell injection found** in reviewed launch paths: `spawn(..., shell: false)` (`apps/host-agent/src/process.ts:165-172`); PowerShell scripts are constants; clipboard writes are base64; `execFile` scanner args are config-supplied.
- **Secrets:** host private key DPAPI-sealed and legacy migration tested (`agent-config-secrets` 3, `jti-store` 4 unit tests); MFA secrets AES-256-GCM; log redaction list (`apps/api/src/app.ts:92-120`).
- **Dependencies/SBOM:** `node scripts/release/audit-prod.mjs` -> 261 production entries, 0 high/critical, **1 moderate** (i18next 25.10.10); `node scripts/release/generate-sbom.mjs --check` -> PASS, 193 components. The moderate is not currently reachable in NetPlus's call path; it is not a waiver (Phase 6 report: `docs/PHASE6_INTERNAL_SECURITY_REVIEW.md:42-47`).

## What could not be verified

- No adversarial OS-isolation escape test, restricted-token/private-desktop test or real Windows multi-user acceptance was run; F-001 remains a code/design finding.
- The F-020 credential-minting flow was not executed; it is established from the route/code path. A fresh single-factor session test does not exist.
- No real Defender/Windows Firewall execution; only source review and unit tests. The Defender/firewall state in Phase 6 is a point-in-time host readback, not EDR or enforcement.
- No real Entra/AD tenant and no commercial OIDC provider; the identity evidence is a local mock IdP and an injected fake LDAP client. No SCIM/offboarding/nested groups.
- No independent penetration test; no external exploit validation.
- No TLS/reverse-proxy deployment test, no real-client-IP/proxy-query test and no cookie-tossing test.
- No multi-organization deployment; AUTH-012 and the posture endpoints were reviewed, not multi-tenant exercised.
- No clean-VM installer/upgrade/rollback acceptance; the shipped MSI is still the older 32-bit artifact and the installers are unsigned.
- No licensed RDS/load-and-soak test; the RDS evidence is an Evaluation VM in grace.
- No live host-agent malformed-message crash test in this pass; the gateway/agent validation tests from the earlier audits were not re-executed here.

## Release decision

**No Stable/GA release is supportable at HEAD `ce41423`.** The repository's own latest documents already say `Gate C: NOT PASSED` and `NOT PRODUCTION READY`; this audit confirms the reasons and does not find a valid Stable/GA claim. An internal alpha/beta may continue only with the existing explicit labels: ALPHA / INTERNAL EVALUATION / UNSIGNED / NOT STABLE, and without isolation, multi-tenant, MFA-gated-enrollment, signed-artifact or independent-security claims.

Before any Stable/GA decision: close or formally accept F-001 with real OS isolation, implement true step-up (AU-02), fix the artifact checksums/manifests and signing channel (AU-03), require TLS/proxy deployment (AU-04), complete an independent pentest and real IdP/AD acceptance (AU-05), and close the atomic-revocation and directory-policy gaps (AU-07/AU-08). The remaining Important findings should be fixed or explicitly accepted with owner/date. Mock IdP, fake directory, lab certificates and single-host lab evidence are not production evidence.
