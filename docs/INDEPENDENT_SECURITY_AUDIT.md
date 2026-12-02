# Independent security audit - NetPlus / RemoteAccess Enterprise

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
| A-23 | Closed for SBOM (was Low) | SBOM regenerated from the production license tree (119 components), embeds the lockfile SHA-256 (verified equal), and production audit is 0. Dev-only advisories remain outside the production gate | No |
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
- <code>docs/SBOM.json</code> is regenerated from the production license tree (CycloneDX 1.5, 119 components) and embeds the lockfile SHA-256; the auditor recomputed <code>pnpm-lock.yaml</code> SHA-256 and it matches the SBOM property.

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

**Current status (18:43): closed for the SBOM finding.** <code>docs/SBOM.json</code> is CycloneDX 1.5 with 119 production components and embeds <code>netplus:pnpmLockSha256 = e4003cc2d220f0fc6ca7d5d50d461b6f9ce241029b2200cea5006c7184592e37</code>; the auditor recomputed the <code>pnpm-lock.yaml</code> SHA-256 and it matches. The full-tree <code>pnpm audit --json</code> still reports dev/test advisories (35 advisory objects: 4 critical, 20 high, 12 moderate, 1 low), which are outside the production gate but should remain in CI. Production audit is 0/183.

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

