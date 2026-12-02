# Code graph audit — launch authorization, session tokens, host-agent trust

Date: 2026-12-02 (Asia/Tehran)  
Auditor: Graphify maintenance/audit subagent  
Tool: `graphify 0.9.124` (AST code-only; no semantic LLM extraction)  
Repository HEAD: `af5f9e3` (working tree was dirty during the audit; see snapshot caveat)

> **Non-claim:** Graphify edges are navigation data, not runtime proof. Every finding below was checked against the cited source. No test was executed as part of this audit, and no production source was edited. Findings marked **STATIC** need a regression test before they are treated as reproduced runtime defects.

## 1. Snapshot and rebuild

The previous graph was stale: it was built from commit `9a93996e`, while HEAD was `af5f9e3`, and two new TypeScript files existed (`playwright.config.ts`, `tests/e2e/portal.spec.ts`). A concurrent session was also adding `apps/electron-client/` while this audit ran. The graph was rebuilt twice from the working tree; the final snapshot includes the Electron work in progress.

Commands used (all local; no docs/images sent to an LLM, no API key used):

```powershell
graphify extract . --code-only --out . --allow-dedup-shrink
graphify cluster-only . --no-viz --no-label
graphify update .
graphify cluster-only . --no-viz --no-label
```

The first `extract` hit Graphify's shrink guard (1,307 → 1,294 after exact dedup) and refused to write. The previous graph was already backed up under `graphify-out/2026-12-02/`, so the dedup shrink was accepted with `--allow-dedup-shrink`. The final `update` picked up concurrently-added Electron files and produced the snapshot below.

### Final graph counts

| Metric | Value |
|---|---:|
| Nodes | **1,417** |
| Edges | **3,711** |
| Communities | **81** |
| Source files represented | **165** |
| Node types | 1,326 code, 85 concept, 6 rationale |
| Edge confidence | 3,655 EXTRACTED (98%), 56 INFERRED (2%), 0 AMBIGUOUS |
| Relationship counts (top) | contains 1,091; calls 947; imports 812; imports_from 572; re_exports 103 |
| Directed flag in `graph.json` | **false** (undirected graph) |
| Self-loop edges | 2 |
| Graph report | `graphify-out/GRAPH_REPORT.md` (built from `af5f9e30`) |

The prior snapshot recorded in `AGENTS.md:123` (1,307 nodes / 3,542 edges / 73 communities) is stale and should not be used for line-number work. `docs/CODE_GRAPH.md` was updated by this audit; `AGENTS.md` is edit-protected in this environment and remains stale.

### Extraction caveats

- `apps/api/migrations/001_init.sql` contributed **nothing** to the graph because `tree_sitter_sql` is not installed. All schema claims below were verified by reading the SQL directly, not from graph nodes.
- 21 code files yielded no symbols (mostly PowerShell/Spec Kit scripts and small config files).
- `--code-only` skipped 167 non-code files (161 docs, 6 images). No docs or images were sent anywhere.
- The graph was built from the working tree, not a clean commit. Untracked `apps/electron-client/` and `nul` existed during the run. The security-critical files cited below were unchanged after the graph build, but this is not a clean-release snapshot.

### Audited-file hashes (SHA-256, working tree at audit time)

```text
cbb3c0ad78c06005a657a304d78bfdc3b9d4dfba7431c8e103020d722980a19a  apps/api/src/services/authorization.ts
51cc37fee0f832b47b3412de0031f5787c5e12800cac0e78170f057af1d8b756  apps/api/src/services/sessions.ts
6e89e4255210940dcc5d92e5b0338ac527844dcf209a5dd0bae1a58e492a000d  apps/api/src/services/session-policy.ts
a0e0e537e4d72fe77fb774cf1ffc0557d666e08885f69a99e40616141ea5d55e  apps/api/src/ws/gateway.ts
0e503e1e8c1a3cf97128795fd6a8784d0240b3cc35798698a82f9beddce470e1  apps/api/src/services/agent-hub.ts
e1e924d69218e476adcab3e5ae718a2abc7957ec85253222c6e4e1dff6610cf7  apps/api/src/routes/portal.ts
1497cba72e6c7b7a8e67c1d4ed0759d57e182eb15b19ba4a8c71a90600de4fd6  apps/api/src/routes/hosts.ts
ece93fcc43bb4e2b3de1f29e0f584d67a932a9befc0e141e58d941f2aababb14  apps/api/src/auth/context.ts
676794441caac1f692eae4562605aea6a65730baa2402a271448ef440fb3b93c  apps/api/src/auth/service.ts
3dac7d1d0181cab28850fc63726479b94740cb44f2f7992c22a7d180d9c91f7b  apps/api/src/lib/crypto.ts
191451abec81337bf91888f174a397143d3c25b1825d1d678f8076485f091644  apps/host-agent/src/agent.ts
d611b6c6ca9ff38d2701c2ae3cf6d597ebc0c9236bd3aa485afc26770a4eeeee  apps/host-agent/src/token.ts
ecda4facf1443d6229bbd487eee953fb96b203b6d85c6725f32d415bafaeab6f  apps/host-agent/src/config.ts
7edefc6f17777a09f4fe7505afbfbc88df31d25f3a88122cd300a09b334869f6  packages/shared/src/access.ts
1c3acbdd72de05ee12ad86f40653901d72643d8d8c3bde609abd703c75df4637  packages/shared/src/protocol.ts
```

## 2. Graph-level observations

### God nodes (top 20)

```text
cn() 83; Button() 54; useI18n() 50; Badge() 40; ApplicationEditorPage() 38;
useAuth() 35; useToast() 33; PageHeader() 32; LoadingPanel() 30; StatusBadge() 30;
useApi() 30; Input() 30; ErrorPanel() 29; AgentHub 28; App() 26; fa() 25;
EmptyPanel() 25; registerAuthRoutes() 24; AdminSessionsPage() 24; recordAudit() 24
```

The highest-connectivity nodes are UI composition components, not security services. `AgentHub` (degree 28), `registerAuthRoutes()` (24) and `recordAudit()` (24) are the highest security-relevant hubs. Do not use god-node rank as a security signal.

### Security-node degrees

| Node | Degree | Graph evidence |
|---|---:|---|
| `AgentHub` | 28 | `apps/api/src/services/agent-hub.ts:25` |
| `launchApplication()` | 13 | `apps/api/src/services/sessions.ts:85` |
| `.launchSession()` | 13 | `apps/host-agent/src/agent.ts:246` |
| `requireApplicationLaunchAccess()` | 7 | `apps/api/src/services/authorization.ts:158` |
| `verifyCompactToken()` (API) | 6 | `apps/api/src/lib/crypto.ts:82` |
| `issueSessionToken()` | 4 | `apps/api/src/services/sessions.ts:34` |
| `loadSessionPolicy()` | 3 | `apps/api/src/services/session-policy.ts:9` |
| `verifyCompactToken()` (agent) | 3 | `apps/host-agent/src/token.ts:16` |
| `verifyAgentSignature()` | 2 | `apps/api/src/ws/gateway.ts:41` |
| `signCompactToken()` (agent) | 1 | `apps/host-agent/src/token.ts:4` — no caller |

### Cycles and self-loops

`graphify cycles --max-length 6 --top 30` reported:

```text
No circular import dependencies detected.
```

This is a file-level import check only. It does not prove there are no runtime loops. The graph has two self-loop edges:

- `apps/host-agent/src/agent.ts:115` — reconnect `this.connect()` scheduled from the socket close handler. Expected reconnect behavior, not an import cycle.
- `packages/ui/src/lib/utils.ts:9` — `cn()` self-reference; likely an extractor artifact. `cn()` is the top god node (83 edges), so treat its self-loop as graph noise, not a bug.

`graphify diagnose multigraph` found 1,417 nodes, 3,711 raw edges, 0 missing/dangling endpoints, 0 duplicate edges, 0 collapsed same-endpoint edges, and 2 self-loops. The graph is marked **undirected** (`directed: false`), so `graphify path` without `--undirected` can miss real runtime dependency paths; see §6.

## 3. Audit A — application launch authorization

### Source-verified launch path

```text
POST /api/v1/portal/applications/:id/launch
  apps/api/src/routes/portal.ts:74-102
  ├─ requirePasswordCurrent(req)                         portal.ts:77
  ├─ assertCsrf(req)                                     portal.ts:78
  ├─ maintenance-mode check                              portal.ts:79-82
  └─ launchApplication(...)                              portal.ts:84-91
       apps/api/src/services/sessions.ts:85-209
       ├─ requireApplicationLaunchAccess(...)            sessions.ts:98-105
       │    apps/api/src/services/authorization.ts:158-188
       │    ├─ evaluateAccessForUser(...)                authorization.ts:86-107
       │    │    └─ evaluateApplicationAccess(...)        packages/shared/src/access.ts:152-211
       │    ├─ recordAudit("session.launch_denied")      authorization.ts:168-182
       │    └─ throw forbidden(...)                      authorization.ts:183-186
       ├─ active-instance count check                    sessions.ts:109-117
       ├─ chooseHostForApplication(...)                  sessions.ts:118-119
       │    └─ selectHost(...)                            apps/api/src/services/broker.ts:15-27
       ├─ INSERT sessions (status=launching)             sessions.ts:121-128
       ├─ INSERT launch_tickets (expires in 60s)         sessions.ts:129-134
       ├─ signCompactToken(typ=launch, jti/sid/sub/app/host/policy)
       │                                                 sessions.ts:135-149
       ├─ hub.sendToAgent({type:"launch", ticket, app})  sessions.ts:173-186
       └─ issueSessionToken(15 min)                      sessions.ts:201-207

Agent side:
  apps/host-agent/src/agent.ts:156-339
  ├─ handleMessage("launch")                            agent.ts:176-178
  └─ .launchSession(message)                            agent.ts:246-339
       ├─ verifyCompactToken(ticket, control public key) agent.ts:252
       ├─ claim binding: typ/sid/app/host/jti            agent.ts:258-267
       ├─ usedJti replay check                           agent.ts:268-273
       ├─ launchProcess({executablePath,...})            agent.ts:282-287
       └─ session.status "running"                       agent.ts:325-331

Control plane acknowledges ticket use:
  apps/api/src/ws/gateway.ts:159-172
  └─ approveTicketUse(session.id)                       apps/api/src/services/session-policy.ts:4-6
```

### Graph evidence for the path

```text
graphify explain "requireApplicationLaunchAccess"
  degree 7; calls evaluateAccessForUser() :167; calls applicationPolicy() :188;
  calls recordAudit() :169; calls forbidden() :183; called by launchApplication() :98

graphify explain "launchApplication"
  degree 13; calls requireApplicationLaunchAccess() :98; chooseHostForApplication() :118;
  signCompactToken() :135; issueSessionToken() :201; sendToAgent() :173

graphify explain ".launchSession()"
  degree 13; calls verifyCompactToken() :252; launchProcess() :282;
  startCapture() :334; called by handleMessage() :177

graphify query "Where is application launch authorization enforced..."
  513 nodes found at depth 2; start nodes included launchApplication(),
  verifyAgentSignature(), approveTicketUse(), authorization.ts, agent.ts.
```

The graph edges above are **EXTRACTED** call/import edges, not runtime evidence. The source was read to confirm every hop.

### A1. HIGH — assignment policy overrides are not propagated to launch/runtime

**Status: STATIC, OPEN.** This is the most important finding.

`evaluateApplicationAccess()` computes the effective policy, including assignment `policyOverrides`, into `decision.policy`:

- `packages/shared/src/access.ts:200-211` — applies `mergePolicy(effective, a.policyOverrides)` for every matching allow and returns the tightened policy in `decision.policy`.
- Unit tests confirm this: `tests/unit/access.test.ts:140-150` expects `result.policy.clipboard === "read"` after an override.

However, `requireApplicationLaunchAccess()` discards `decision.policy` and returns a policy built only from the application row:

- `apps/api/src/services/authorization.ts:154-156` — `applicationPolicy(row)` merges only `DEFAULT_APPLICATION_POLICY` + `row.policy`.
- `apps/api/src/services/authorization.ts:188` — returns `policy: applicationPolicy(application)`, **not** `decision.policy`.
- `apps/api/src/services/sessions.ts:98-105` — `launchApplication()` destructures the returned `policy`.
- `apps/api/src/services/sessions.ts:144` — signs the base-policy hash into the ticket.
- `apps/api/src/services/sessions.ts:158-171` — sends the base policy to the agent as `app.policy`.

The admin/portal preview uses the correct effective policy:

- `apps/api/src/routes/admin-applications.ts:292-297` — `policy: result.decision.policy`.
- `apps/api/src/routes/admin-applications.ts:311-319` — same for effective applications.
- `apps/api/src/routes/portal.ts:35-47` — portal listing filters on `decision.allowed` and returns `decision.policy`.

Consequence: an assignment override that tightens clipboard from `readwrite` to `disabled` is visible in the admin preview, but the launched session receives `readwrite` and both the gateway and agent allow clipboard. The same mismatch applies to any future enforced policy field. This contradicts the documented claim that overrides tighten and clipboard is enforced server-side:

- `docs/SECURITY_ARCHITECTURE.md:24` — “policy overrides only tighten.”
- `docs/SECURITY_ARCHITECTURE.md:25` — “The same function is used by portal listing, admin preview and launch.”
- `docs/SECURITY_ARCHITECTURE.md:49` — “Clipboard is text-only, policy-checked in both control plane and agent.”
- `docs/FEATURE_MATRIX.md:48` (PUB-010) — “Overrides tighten only; clipboard enforced server-side” marked **TESTED**.

The allow/deny decision is correct; only the effective policy propagation is wrong. No integration test covers an override at launch; `tests/e2e/portal.spec.ts:74` and `tests/helpers/server.ts:144` use empty `policyOverrides`.

**Recommended fix:** return `decision.policy` from `requireApplicationLaunchAccess()` (or make `applicationPolicy()` take the decision), use it for the ticket hash and `AgentLaunchApp.policy`, and add an integration test that sets a restrictive clipboard override and asserts the ticket/app policy and WS behavior. Do not mark PUB-010 complete until this is fixed.

### A2. MEDIUM — instance-limit enforcement is check-then-insert

`launchApplication()` counts active sessions and then inserts a new one:

- `apps/api/src/services/sessions.ts:109-117` — `SELECT count(*)` for `user_id + application_id` with active statuses.
- `apps/api/src/services/sessions.ts:121-128` — `INSERT INTO sessions ...`.
- Schema: `apps/api/migrations/001_init.sql:166-186` has indexes but no uniqueness/constraint that enforces `instance_limit`.
- `instance_limit` itself is constrained to 1–100 at `apps/api/migrations/001_init.sql:138`.

Two concurrent launch requests can both pass the count and insert, exceeding the configured limit. There is no transaction or advisory lock around the check/insert. The acceptance test is sequential (`tests/integration/acceptance.test.ts:89-129`). **Status: STATIC, OPEN.** Add a serializable transaction/advisory lock or a DB-enforced counter; add a concurrent test.

### A3. LOW — signed ticket claims that are not enforced

`launchApplication()` signs `policy: sha256Hex(JSON.stringify(policy))` into the ticket (`apps/api/src/services/sessions.ts:144`). The agent verifies `typ`, `sid`, `app`, `host`, and `jti` (`apps/host-agent/src/agent.ts:258-267`), but never reads `claims.policy` and never compares it with the `app.policy` object it receives. `claims.sub` is also not checked by the agent. The ticket therefore carries a policy binding that is not enforced. This is harmless while the control plane is trusted, but it is a dead security claim rather than defense in depth.

Related: `launch_tickets.used_at` is written by `approveTicketUse()` (`apps/api/src/services/session-policy.ts:4-6`, called from `apps/api/src/ws/gateway.ts:170`), but `grep -rn "launch_tickets" apps/api/src` shows no read of `used_at` for enforcement. Replay protection is the agent's in-memory `usedJti` set, not the database (see §5, CGA-06).

### A4. Positive controls verified in source

- Deny-by-default, explicit-deny precedence, no-allow denial, schedule evaluation: `packages/shared/src/access.ts:152-199`; tested at `tests/unit/access.test.ts:51-118`.
- Denied launch is audited with reason and matched assignment: `apps/api/src/services/authorization.ts:168-186`.
- Portal launch requires a current-password auth context, CSRF, maintenance check, and route rate limit: `apps/api/src/routes/portal.ts:74-102`.
- Host selection only chooses online, non-maintenance hosts and honors pinned hosts only when usable: `apps/api/src/services/broker.ts:15-27`.
- Every launch writes a `session_events` row and an audit event: `apps/api/src/services/sessions.ts:187-200`.

## 4. Audit B — browser session token lifecycle

There are four distinct credentials. They must not be conflated.

| Credential | Format / storage | TTL | Verification | Revocation |
|---|---|---|---|---|
| HTTP session cookie `np_session` | Random 32-byte token; SHA-256 hash in `auth_sessions` | 12 h default | `getAuthContext()` joins `auth_sessions` + `users`, checks `revoked_at`, expiry, user status | DB row update; immediate |
| CSRF cookie/header `np_csrf` | Random 32-byte token; SHA-256 hash in `auth_sessions.csrf_hash` | same as session | double-submit + constant-time hash compare | with auth session |
| WebSocket session token | `np1.<body>.<sig>` Ed25519, payload `typ=session,sid,sub,iat,exp` | 15 min | Signature + `typ` + `sid` + owner + active session status at connect | **No DB link / no revocation list** |
| Agent WS handshake | Ed25519 signature over `hostId.ts.nonce` | timestamp ±180 s, nonce | Host public key + nonce cache | host key / nonce cache |

### Source-verified flow

```text
Login:
  apps/api/src/routes/auth.ts:70-87
  └─ login()                                apps/api/src/auth/service.ts:43-184
       ├─ scrypt verify / lockout / TOTP    service.ts:84-142
       ├─ random auth token + CSRF token    service.ts:148-150
       └─ INSERT auth_sessions (hashes)     service.ts:151-155
  setSessionCookies(): HttpOnly np_session, non-HttpOnly np_csrf,
  SameSite=Lax, Secure when configured      apps/api/src/routes/auth.ts:19-35

HTTP auth:
  getAuthContext()                          apps/api/src/auth/context.ts:59-108
  ├─ Bearer or cookie token                 context.ts:62-68
  ├─ SHA-256 lookup in auth_sessions        context.ts:70-82
  └─ reject revoked/expired/suspended       context.ts:83-85
  assertCsrf() for cookie mutations         context.ts:133-142

Logout:
  POST /api/v1/auth/logout                  apps/api/src/routes/auth.ts:89-105
  └─ UPDATE auth_sessions SET revoked_at    auth.ts:92
     (does not terminate remote sessions or revoke WS tokens)

Launch -> WS token:
  issueSessionToken(sessionId,userId,900s)  apps/api/src/services/sessions.ts:34-51
  ├─ payload: v,typ=session,sid,sub,iat,exp sessions.ts:39-49
  └─ signCompactToken(control private key)  sessions.ts:39-49
  returned as wsToken                       apps/api/src/routes/portal.ts:92-102

WS connect:
  GET /ws/session/:sessionId                apps/api/src/ws/gateway.ts:271-368
  ├─ Origin allowlist                       gateway.ts:274-286
  ├─ read npv1.<token> subprotocol          gateway.ts:287-295
  ├─ verifyCompactToken + typ + sid         gateway.ts:296-300
  ├─ session.user_id === token.sub          gateway.ts:301-306
  ├─ session status active                  gateway.ts:307-310
  ├─ host online                            gateway.ts:311-315
  └─ attachSessionClient                     gateway.ts:316-317

Reconnect:
  POST /portal/sessions/:id/reconnect       apps/api/src/routes/portal.ts:120-131
  └─ reconnectSession()                     apps/api/src/services/sessions.ts:225-240
       ├─ session owned by user             sessions.ts:232-236
       ├─ active status + host online       sessions.ts:234-237
       └─ issue fresh 15-min token          sessions.ts:238-239

Termination:
  terminateSession()                        apps/api/src/services/sessions.ts:247-282
  ├─ DB status=ended                        sessions.ts:257-264
  ├─ send terminate to agent                sessions.ts:265
  ├─ notify/close session clients           sessions.ts:266-267
  └─ audit                                  sessions.ts:269-280
```

Graph evidence: `graphify affected "issueSessionToken" --depth 2` reports only `launchApplication()` (`sessions.ts:201`) and `reconnectSession()` (`sessions.ts:238`) as callers, plus the portal route. `graphify explain "issueSessionToken"` shows degree 4 and only the `sessions.ts` contains/import edges and the two callers. The graph does **not** connect token issuance to `registerGateway()`; see §6.

### B1. MEDIUM — logout/revocation does not revoke already-issued WS session tokens

The HTTP session is immediately revocable (`apps/api/src/auth/context.ts:83-85`; `apps/api/src/routes/auth.ts:89-105`). The WS session token is stateless and has no `auth_sessions.id`, `jti`, or revocation lookup:

- Payload contains only `v, typ, sid, sub, iat, exp` (`apps/api/src/services/sessions.ts:39-49`).
- The gateway checks signature, `typ`, `sid`, owner, session status, and host online (`apps/api/src/ws/gateway.ts:296-315`), but never checks whether the browser's HTTP auth session was revoked.
- Logout revokes `auth_sessions` only (`apps/api/src/routes/auth.ts:92`), and password change revokes other HTTP sessions only (`apps/api/src/routes/auth.ts:124-125`); neither calls `terminateSessionsForUser()` or closes WS clients.
- Admin suspension/reset does terminate remote sessions (`apps/api/src/routes/admin-identity.ts:202-208`, `:235-236`), and `terminateSession()` closes attached clients (`apps/api/src/services/sessions.ts:266-267`). So the gap is specifically logout/password-change, not admin suspension.

Practical effect: after logout, an already-open session WebSocket remains attached until the remote session ends or the process closes it; a copied WS token can open a new connection until its `exp` (up to 15 minutes) as long as the remote session is still active. This may be an intentional “remote session outlives portal logout” product decision, but it is not stated as such, and it weakens the “immediate session revocation” wording for the WS credential. **Status: STATIC, OPEN / product decision needed.** Either terminate or mark remote sessions at logout, or add a token `jti`/auth-session link and a revocation check in the gateway, or document the residual explicitly.

Tests reviewed: `tests/integration/auth-security.test.ts:143-150` verifies only HTTP `/auth/me` after logout; no test connects a WS session token after logout.

### B2. LOW — compact-token verifier is fail-open on a missing `exp`

`verifyCompactToken()` in the API checks expiry only when `exp > 0`:

- `apps/api/src/lib/crypto.ts:91-95` — `const exp = Number(payload.exp ?? 0); if (Number.isFinite(exp) && exp > 0 && ...) reject expired`.

A correctly signed token without `exp` would be accepted. Tokens are signed by the control-plane private key, and `issueSessionToken()`/`launchApplication()` always set `exp` (`apps/api/src/services/sessions.ts:46`, `:146`), so this is not externally forgeable. Still, for a security-critical verifier, a missing expiry should be a rejection, not a pass. The agent-side verifier has the same pattern (`apps/host-agent/src/token.ts:24-26`). **Status: STATIC, LOW.**

### B3. Positive controls verified in source

- Cookie token is random, stored only as SHA-256; CSRF token is a separate random value stored as SHA-256 (`apps/api/src/auth/service.ts:148-155`).
- `np_session` is HttpOnly, SameSite=Lax; `Secure` follows production config (`apps/api/src/routes/auth.ts:19-35`).
- CSRF double-submit plus constant-time hash compare (`apps/api/src/auth/context.ts:133-142`).
- Revoked/expired/suspended checks happen on every HTTP request (`apps/api/src/auth/context.ts:83-85`).
- WS token is not accepted from the URL; it must be the `npv1.<token>` subprotocol (`apps/api/src/ws/gateway.ts:287-300`), matching the mitigation recorded in `docs/SECURITY_FINDINGS.md:8`.
- WS ownership is checked against `sessions.user_id` before attach (`apps/api/src/ws/gateway.ts:301-306`).

## 5. Audit C — host-agent trust boundary

### Source-verified trust chain

```text
Enrollment (unauthenticated endpoint, one-time token):
  POST /api/v1/hosts/enroll                    apps/api/src/routes/hosts.ts:21-82
  ├─ token_hash lookup + expiry/used check     hosts.ts:25-34
  ├─ createPublicKey validation                hosts.ts:35-39
  ├─ transaction: INSERT hosts + consume token hosts.ts:40-62
  └─ audit + return hostId/control public key  hosts.ts:63-81
  Admin creates token with hosts.enroll        hosts.ts:84-107
  Schema: token_hash UNIQUE, used_by_host FK   apps/api/migrations/001_init.sql:113-122

Agent enrollment:
  enroll()                                     apps/host-agent/src/config.ts:125-170
  ├─ generate Ed25519 keypair                  config.ts:129-131
  ├─ POST token + public key + capabilities    config.ts:133-153
  └─ save config (privateKeyPem included)      config.ts:158-168

Agent WS handshake:
  signHandshake(hostId.ts.nonce)               apps/host-agent/src/config.ts:172-177
  GET /ws/agent?hostId&ts&nonce&sig            apps/host-agent/src/agent.ts:73-77
  verifyAgentSignature()                       apps/api/src/ws/gateway.ts:41-52
  ├─ required credentials                      gateway.ts:42
  ├─ timestamp ±180 s                          gateway.ts:43-44
  ├─ Ed25519 verify host key                   gateway.ts:45-48
  ├─ hub.useNonce(hostId,nonce)                gateway.ts:89-92
  └─ register + host online + hello            gateway.ts:93-100
  Nonce cache: in-memory, 180 s expiry          apps/api/src/services/agent-hub.ts:145-153

Key pinning:
  Agent receives hello.controlPublicKey        apps/api/src/ws/gateway.ts:95-100
  Compares with enrolled config                apps/host-agent/src/agent.ts:164-171
  Mismatch -> close 4003 + refuse              agent.ts:165-169

Launch ticket:
  Control plane signs ticket                   apps/api/src/services/sessions.ts:129-149
  Agent verifies signature/claims/replay       apps/host-agent/src/agent.ts:252-273
  Agent launches server-provided app path      agent.ts:282-287

Host message scoping:
  binary frames: cached.hostId + active status apps/api/src/ws/gateway.ts:118-125
  session.status: session.host_id check        gateway.ts:161-162
  session.metrics: session.host_id check       gateway.ts:199-200
  session.clipboard: NO host check             gateway.ts:215-220  <-- see C1
```

### C1. MEDIUM — agent `session.clipboard` messages are not bound to the authenticated host

The agent WebSocket is authenticated as a specific `host` (`apps/api/src/ws/gateway.ts:68-93`). Three agent message paths correctly re-check that the target session belongs to that host:

- Binary frames: `apps/api/src/ws/gateway.ts:118-125` checks `cached.hostId !== host.id` and active status.
- `session.status`: `apps/api/src/ws/gateway.ts:161-162` checks `session.host_id !== host.id`.
- `session.metrics`: `apps/api/src/ws/gateway.ts:199-200` checks `session.host_id !== host.id`.

The `session.clipboard` path does not:

- `apps/api/src/ws/gateway.ts:215-220` — `loadSessionPolicy(db, message.sessionId)`, then `hub.sendToSessionClients(message.sessionId, { type: "clipboard", text: message.text })`.
- `apps/api/src/services/session-policy.ts:20-24` — the policy query joins `sessions` to `applications` by session id only; it does not filter `org_id` or `host_id`.

Effect: any authenticated host agent that knows another session's UUID can inject clipboard text into that session's browser clients, including a session on another host (and in another org, if multi-tenant data exists). Session UUIDs are random and an agent normally learns only its own session IDs, so this is a defense-in-depth/tenant-boundary gap rather than a trivially reachable exploit. It is still a missing authorization check on a cross-host message. **Status: STATIC, OPEN.** Add `getSession(db, message.sessionId)` and require `session.host_id === host.id` (and ideally `org_id` consistency) before forwarding; add a fake-agent cross-host test.

### C2. MEDIUM — host private key is stored in plaintext JSON, conflicting with the stated secret invariant

`AGENTS.md:93` says host private keys “must never be logged, returned in API responses, committed, or stored in plaintext.” The agent currently writes the PKCS#8 private key PEM directly into `agent.json`:

- `apps/host-agent/src/config.ts:12` — `privateKeyPem: string` in `AgentConfig`.
- `apps/host-agent/src/config.ts:158-168` — `enroll()` builds the config including `privateKeyPem`.
- `apps/host-agent/src/config.ts:119-123` — `saveConfig()` writes `JSON.stringify(config)` with `mode: 0o600` and `chmod(..., 0o600).catch(...)`.
- On Windows, POSIX mode/chmod is not a Windows ACL. `docs/SECURITY_FINDINGS.md:12` (F-006) already records this ACL gap: “Agent private key/config file ACLs rely on user profile defaults on Windows; `chmod` is not a Windows ACL.”

F-006 covers ACLs but not the plaintext-at-rest conflict. The private key never leaves the host and the file is permission-restricted where supported, but the literal invariant (“not stored in plaintext”) is not met. The control-plane signing key is also a PEM file under `CONTROL_KEY_DIR` (`apps/api/src/lib/crypto.ts:107-123`), with the same Windows ACL caveat. **Status: STATIC, OPEN.** Either encrypt the agent key with Windows DPAPI/Credential Manager (and optionally the control key with a DPAPI/secret store), or explicitly amend the invariant and record the accepted risk; also enforce `icacls` in the installer per F-006.

### C3. LOW/MEDIUM — launch-ticket replay protection is process-local, bounded, and resets on agent restart

The control plane issues a 60-second ticket (`apps/api/src/services/sessions.ts:129-149`). The agent verifies the signature and binds `typ`, `sid`, `app`, `host`, `jti` (`apps/host-agent/src/agent.ts:252-267`), then keeps a process-local `usedJti: Set<string>`:

- `apps/host-agent/src/agent.ts:42` — `private readonly usedJti = new Set<string>();`
- `apps/host-agent/src/agent.ts:268-273` — reject duplicate, add jti, and `clear()` the whole set when size > 5000.

Consequences:

- Restarting the agent clears the replay set; a captured ticket that has not expired (≤60 s) can be replayed to the restarted agent.
- After 5,000 tickets, the set is cleared wholesale, potentially re-allowing a still-valid older jti inside the 60-second window.
- The DB `launch_tickets.used_at` is written only after `running` (`apps/api/src/services/session-policy.ts:4-6`; `apps/api/src/ws/gateway.ts:170`) and is never read for enforcement. The database is not the replay authority.
- There is no real-agent replay test; `tests/helpers/fake-agent.ts:97-99` verifies the signature but does not reject a repeated `jti`.

The 60-second expiry bounds the exposure, so this is not a critical bypass, but it is weaker than the “replay-checked by the agent” phrasing in `AGENTS.md:89`/`docs/SECURITY_ARCHITECTURE.md:34`. **Status: STATIC, OPEN (bounded).** Consider an LRU/TTL replay set or a server-side ticket-use check; document the restart window.

### C4. INFO — policy fields other than clipboard are carried but not enforced by the agent

`AgentLaunchApp.policy` includes `fileTransfer`, `printing`, `audio`, `microphone`, `allowedChildProcesses`, `allowedDirectories`, `allowedExtensions`, `fileSizeLimitMb`, `network`, and `sessionRecording` (`packages/shared/src/protocol.ts:12-24`). A grep of `apps/host-agent/src` shows only clipboard is read:

- `apps/host-agent/src/agent.ts:205` — clipboard write policy.
- `apps/host-agent/src/agent.ts:501` — clipboard read policy.

`file transfer`, `printing`, `audio`, `microphone`, and `session recording` are already documented as absent (`docs/KNOWN_LIMITATIONS.md:5-13`), and `allowedChildProcesses`/`allowedDirectories`/`allowedExtensions` are not an isolation boundary (`docs/SECURITY_FINDINGS.md:7`, F-001). The risk is representational: the protocol carries fields that look enforced. Keep the non-claims explicit and avoid UI copy that implies they are active.

### C5. Positive controls verified in source

- One-time enrollment token is stored as SHA-256, consumed atomically inside a transaction, and bound to `used_by_host` (`apps/api/src/routes/hosts.ts:25-54`; schema `apps/api/migrations/001_init.sql:113-122`).
- Host public key is validated with `createPublicKey()` before insert (`apps/api/src/routes/hosts.ts:35-39`).
- Agent handshake is Ed25519-signed over `hostId.ts.nonce`, timestamp-bounded to ±180 s, and nonce-replayed (`apps/api/src/ws/gateway.ts:41-52`, `:89-92`).
- Agent pins the control-plane public key and refuses a changed key without re-enrollment (`apps/host-agent/src/agent.ts:164-171`).
- Agent private key is generated locally and only the public key is enrolled (`apps/host-agent/src/config.ts:129-142`); plaintext/ACL caveats are C2.
- Agent verifies the launch ticket signature, expiry, claim binding, and duplicate jti before launching (`apps/host-agent/src/agent.ts:252-273`). The agent does not accept executable paths from the browser; the path comes only from the authenticated control plane (`docs/SECURITY_ARCHITECTURE.md:46`, source `agent.ts:282-287`).
- Plain HTTP to a non-local server is refused unless `--allow-http` is explicitly set (`apps/host-agent/src/config.ts:101-107`).

## 6. Audit D — duplicated implementations and suspicious coupling

### D1. LOW — two independent compact-token implementations

The API and host agent each implement the `np1` token format:

- API: `apps/api/src/lib/crypto.ts:69-99` (`signCompactToken` :69, `verifyCompactToken` :82).
- Agent: `apps/host-agent/src/token.ts:4-29` (`signCompactToken` :4, `verifyCompactToken` :16).

They already differ:

- API verifier checks `nbf` (`apps/api/src/lib/crypto.ts:92-94`); agent verifier does not (`apps/host-agent/src/token.ts:24-26`).
- Agent `signCompactToken()` has **degree 1** in the graph (only its containing file) and no production caller; `grep` finds no import of it. Only `verifyCompactToken` is imported by `apps/host-agent/src/agent.ts:8`. It is dead code that still looks like an issuing capability.

The graph cannot connect the issuing side to the consuming side at the function level: `graphify path "issueSessionToken()" "registerGateway()"` returns no directed path. With `--undirected` it finds a 3-hop route through `sessions.ts` and `app.ts`, but the weakest hop is `contains`, not a call/import of the token API. The token contract is implicit and duplicated, so format drift is guarded only by tests (`tests/unit/crypto.test.ts:23-34` covers API signing/verification) and the fake agent, not by a shared module. **Status: LOW / maintainability.** Consolidate the format into `packages/shared` or add cross-implementation conformance tests; remove the unused agent signer or use it.

### D2. LOW — policy resolution is duplicated and the gateway/agent use the base policy

There are two policy resolvers:

- Shared effective resolver: `packages/shared/src/access.ts:56-69` (`DEFAULT_APPLICATION_POLICY`), `:87-103` (`mergePolicy`), `:200-211` (assignment overrides applied).
- Control-plane shortcut: `apps/api/src/services/authorization.ts:154-156` (`applicationPolicy(row)` merges only default + row policy).
- Gateway/agent policy reader: `apps/api/src/services/session-policy.ts:20-37` selects `applications.policy` and `kind` only; it never joins `application_assignments` and re-implements defaults for clipboard/fileTransfer/printing/audio/microphone/captureMode/directories/extensions/fileSizeLimitMb.

The gateway uses this base-policy reader for clipboard gating on both the agent->browser path (`apps/api/src/ws/gateway.ts:216-219`) and the browser->agent path (`apps/api/src/ws/gateway.ts:316`, checks at `:344-353`). The agent uses the `app.policy` object sent by launch (`apps/host-agent/src/agent.ts:205`, `:501`). Because launch also uses the base policy (CGA-01), all three layers agree on the **wrong** (base) policy when an assignment override exists. If CGA-01 is fixed only at launch, the gateway's `loadSessionPolicy()` would still be base-only; it must be fixed too, or it will disagree with the agent. **Status: LOW as a duplication finding, but it is the mechanism behind CGA-01.** Resolve the effective policy once, persist/derive it for the session, and use the same value in launch, gateway, and agent.

### D3. INFO — graph community coupling

The security-relevant functions cluster in `auth.ts`, `gateway.ts`, `agent.ts`, and `sessions.ts` communities, but `AgentHub` is in the `SessionPage.tsx` community and `launchApplication()` was clustered with UI pages. Community labels are navigation aids only; community membership is not an architecture or trust-boundary statement. The UI god nodes dominate connectivity; security review should start from the source-verified paths in §3–§5, not from community membership.

## 7. Audit E — cycles and dead-end security paths

### Cycles

- `graphify cycles --max-length 6 --top 30` → **no circular import dependencies detected**.
- 2 self-loops: `apps/host-agent/src/agent.ts:115` (reconnect) and `packages/ui/src/lib/utils.ts:9` (`cn()`; extractor artifact).
- `graphify diagnose multigraph` → 0 duplicate/collapsed edges, 0 missing/dangling endpoints.

A clean import-cycle check is not proof of runtime safety. It does not cover scheduled callbacks, recursive reconnect, or protocol-level loops.

### Dead-end security fields / paths

| Item | Evidence | Assessment |
|---|---|---|
| `launch_tickets.used_at` write-only | Written at `apps/api/src/services/session-policy.ts:5`; no read in `apps/api/src` (grep) | DB field is informational; replay enforcement is agent-memory only (CGA-06) |
| Ticket `policy` claim | Signed at `apps/api/src/services/sessions.ts:144`; agent checks only `typ/sid/app/host/jti` at `apps/host-agent/src/agent.ts:258-267` | Dead binding claim; no verification |
| Ticket `sub` claim | Signed at `sessions.ts:141`; not checked by agent | Informational only |
| Agent `signCompactToken()` | `apps/host-agent/src/token.ts:4-8`; graph degree 1; no imports | Dead issuing code |
| `AgentLaunchApp.policy` non-clipboard fields | `packages/shared/src/protocol.ts:12-24`; only clipboard read at `apps/host-agent/src/agent.ts:205`, `:501` | Carried but unenforced; covered by known non-claims |
| `session.file` | `apps/host-agent/src/agent.ts:223-225` always returns “not implemented”; protocol at `packages/shared/src/protocol.ts:41` | Known limitation (file transfer absent) |
| `ClientToServer` `resize` | Declared at `packages/shared/src/protocol.ts:83`; gateway handles only input/quality/clipboard/ping (`apps/api/src/ws/gateway.ts:337-357`) | Dead protocol message; not security-critical |

These are not all vulnerabilities. They are places where the graph shows a message/field path that does not terminate in an enforcement action, which is exactly where a future change can create a false security assumption.

## 8. Findings summary

| ID | Severity | Finding | Key evidence | Status |
|---|---|---|---|---|
| CGA-01 | **High** | Assignment `policyOverrides` are ignored at launch/runtime; effective decision policy is discarded | `apps/api/src/services/authorization.ts:188`; `apps/api/src/services/sessions.ts:98-171`; `packages/shared/src/access.ts:200-211`; preview uses `decision.policy` at `apps/api/src/routes/admin-applications.ts:296` | STATIC / OPEN |
| CGA-02 | **Medium** | Agent `session.clipboard` messages are not checked against the authenticated host | `apps/api/src/ws/gateway.ts:215-220` vs checks at `:118-125`, `:161-162`, `:199-200`; `apps/api/src/services/session-policy.ts:20-24` | STATIC / OPEN |
| CGA-03 | **Medium** | WS session token is not linked to revocable HTTP auth session; logout/password change leaves it valid until exp | `apps/api/src/services/sessions.ts:39-49`; `apps/api/src/ws/gateway.ts:296-315`; `apps/api/src/routes/auth.ts:92`, `:124-125` | STATIC / OPEN (decision needed) |
| CGA-04 | **Medium** | Instance-limit check is TOCTOU; concurrent launches can exceed limit | `apps/api/src/services/sessions.ts:109-128`; no DB constraint at `apps/api/migrations/001_init.sql:166-186` | STATIC / OPEN |
| CGA-05 | **Medium** | Host private key is stored in plaintext JSON; conflicts with AGENTS.md invariant; F-006 only covers ACLs | `apps/host-agent/src/config.ts:12`, `:119-123`, `:158-168`; `AGENTS.md:93`; `docs/SECURITY_FINDINGS.md:12` | STATIC / OPEN |
| CGA-06 | **Low/Medium** | Ticket replay protection is in-memory, clears at 5,000, resets on agent restart; ticket policy hash unverified | `apps/host-agent/src/agent.ts:42`, `:268-273`; `apps/api/src/services/sessions.ts:129-149`; `apps/api/src/services/session-policy.ts:5` | STATIC / OPEN (bounded by 60 s) |
| CGA-07 | **Low** | Two compact-token implementations drift; agent signer is dead code; API checks `nbf`, agent does not | `apps/api/src/lib/crypto.ts:69-99`; `apps/host-agent/src/token.ts:4-29`; `graphify explain` degree 1 | STATIC / OPEN |
| CGA-08 | **Low** | Policy defaults/effective resolution duplicated; gateway reads base `applications.policy` only | `apps/api/src/services/session-policy.ts:20-37`; `packages/shared/src/access.ts:56-69`; `apps/api/src/ws/gateway.ts:216`, `:316` | STATIC / OPEN (root cause with CGA-01) |
| CGA-09 | **Info** | Graph is undirected, 2 self-loops, 56 inferred edges; import-cycle check is not runtime proof | `graphify diagnose multigraph`; `graphify cycles`; `graph.json` `directed=false` | Informational |

### What is already correct (do not regress)

- Deny-by-default, explicit-deny precedence, no-allow denial, schedule checks: `packages/shared/src/access.ts:152-199`.
- Denied launches are audited with reason/matched assignment: `apps/api/src/services/authorization.ts:168-186`.
- Host enrollment token is hashed, one-time, transactional: `apps/api/src/routes/hosts.ts:25-54`.
- Agent WS handshake signature, timestamp, nonce, and key pinning: `apps/api/src/ws/gateway.ts:41-52`, `:89-92`; `apps/host-agent/src/agent.ts:164-171`.
- Ticket signature/claim/expiry check and duplicate-jti rejection exist: `apps/host-agent/src/agent.ts:252-273`.
- HTTP session cookie is DB-backed, hashed, HttpOnly, CSRF-protected, and immediately revocable: `apps/api/src/auth/context.ts:59-142`; `apps/api/src/routes/auth.ts:19-105`.
- Suspension/password reset terminate active remote sessions: `apps/api/src/routes/admin-identity.ts:202-208`, `:235-236`.

## 9. Recommended next actions (no production edits made)

1. **Fix CGA-01 first.** Propagate `decision.policy` from `requireApplicationLaunchAccess()` into the ticket hash and `AgentLaunchApp.policy`; update `loadSessionPolicy()` to resolve the effective policy. Add an integration test with a restrictive clipboard override and assert the launched policy and WS clipboard behavior. This is the only finding that directly contradicts a **TESTED** feature-matrix row.
2. Add the host/org check to the agent `session.clipboard` path and a fake-agent cross-host test (CGA-02).
3. Decide the logout semantics for remote sessions (CGA-03): terminate/mark them, or add a token `jti` + auth-session revocation check, or document the residual explicitly.
4. Serialize the instance-limit check (transaction/advisory lock) and add a concurrent launch test (CGA-04).
5. Resolve the host-key plaintext/ACL conflict (CGA-05): DPAPI/credential store plus `icacls`, or amend the invariant with an explicit accepted risk.
6. Strengthen ticket replay protection (CGA-06): durable/agent-lifetime TTL set, or server-side use enforcement; verify `claims.policy` or remove it.
7. Consolidate token format/policy resolution into shared modules or add conformance tests (CGA-07/CGA-08); delete the unused agent signer.
8. Keep the non-claims explicit: the graph confirms the clipboard/file/print/audio code paths are not equivalent to an isolation boundary, and `docs/KNOWN_LIMITATIONS.md` already lists most of them.

## 10. Commands run and output summaries

All commands were run from the repository root. No command sent repository docs/images to an external LLM; `--code-only` and `--no-label` were used, and token cost reported by Graphify was **0 input / 0 output**.

### Rebuild

```powershell
graphify --version
# graphify 0.9.124

graphify extract . --code-only --out .
# incremental scan; 8 code files changed; 173 code files; --code-only skipped 165 non-code files
# AST cache 48/173; 125 extracted; 1 .sql skipped (tree_sitter_sql missing)
# refused to shrink 1307 -> 1294 nodes after exact dedup

graphify extract . --code-only --out . --allow-dedup-shrink
# 179 code files; 131 extracted; wrote 1373 nodes / 3640 edges / 82 communities

graphify update .
# 186 code files; 137 extracted; 21 files yielded no symbols; 1 .sql skipped
# rebuilt 1417 nodes / 3711 edges / 81 communities

graphify cluster-only . --no-viz --no-label
# 1417 nodes, 3711 edges; 81 communities; GRAPH_REPORT.md updated
```

### Graph inspection

```powershell
graphify god-nodes --top 20
# cn() 83; Button() 54; useI18n() 50; Badge() 40; ApplicationEditorPage() 38;
# ... AgentHub 28; registerAuthRoutes() 24; AdminSessionsPage() 24; recordAudit() 24

graphify cycles --max-length 6 --top 30
# No circular import dependencies detected.

graphify diagnose multigraph --max-examples 3
# 1417 nodes; 3711 raw edges; 0 missing/dangling; 0 duplicate/collapsed;
# 2 self-loops; effective_directed: False

graphify query "Where is application launch authorization enforced and how does the host agent verify the launch ticket?" --budget 1200
# 513 nodes found at depth 2; truncated at budget; starts include launchApplication(),
# verifyAgentSignature(), approveTicketUse(), authorization.ts, agent.ts

graphify query "How are browser session tokens issued validated reconnected and revoked across HTTP cookie sessions and WebSocket session tokens?" --budget 1000
# 331 nodes found at depth 2; starts include sessions.ts, SESSION_COOKIE, readCsrfCookie()

graphify query "Where is the host agent trust boundary: enrollment signed WebSocket handshake nonce key pinning launch ticket verification and replay protection?" --budget 1000
# 260 nodes found at depth 2; starts include HostAgent, signHandshake, .useNonce,
# approveTicketUse(), agent.ts

graphify query "Where are policy resolution or signed token logic duplicated between the API control plane and the host agent or WebSocket gateway?" --budget 1000
# 408 nodes found at depth 2; starts include gateway.ts, token.ts, session-policy.ts
```

### Targeted explain/affected/path

```powershell
graphify explain "requireApplicationLaunchAccess"
# degree 7; calls evaluateAccessForUser() :167; applicationPolicy() :188;
# recordAudit() :169; forbidden() :183; called by launchApplication() :98

graphify explain "launchApplication"
# degree 13; requireApplicationLaunchAccess() :98; chooseHostForApplication() :118;
# signCompactToken() :135; issueSessionToken() :201; sendToAgent() :173

graphify explain ".launchSession()"
# degree 13; verifyCompactToken() :252; launchProcess() :282; startCapture() :334

graphify explain "AgentHub"
# degree 28; 8 method edges plus imports/calls from app.ts, sessions.ts, routes

graphify explain "verifyAgentSignature"
# degree 2; contained by gateway.ts and called by registerGateway() :73

graphify explain "loadSessionPolicy"
# degree 3; imported by gateway.ts :17; called by registerGateway() :216

graphify explain "apps/host-agent/src/token.ts::signCompactToken()"
# degree 1; only token.ts contains it — no caller

graphify explain "verifyCompactToken"
# exit 3: ambiguous between apps/api/src/lib/crypto.ts and apps/host-agent/src/token.ts

graphify affected "evaluateApplicationAccess" --depth 3
# 16 nodes: evaluateAccessForUser, listEffectiveApplications, requireApplicationLaunchAccess,
# launchApplication, registerPortalRoutes, registerApplicationRoutes, access.test.ts, ...

graphify affected "requireApplicationLaunchAccess" --depth 3
# 12 nodes: launchApplication, registerPortalRoutes, app.ts, admin routes, gateway.ts, ...

graphify affected "issueSessionToken" --depth 2
# launchApplication() :201; reconnectSession() :238; registerPortalRoutes() :84; portal.ts

graphify path "issueSessionToken()" "registerGateway()"
# No directed path found.

graphify path "issueSessionToken()" "registerGateway()" --undirected
# Shortest path (3 hops): issueSessionToken() <-contains- sessions.ts
# <-imports_from- app.ts -imports-> registerGateway()
# Path confidence: EXTRACTED (weakest hop 1: contains)
```

## 11. Methodology and limitations

- **Graph is a navigation aid, not evidence.** This audit read the source for every cited path and distinguished EXTRACTED from INFERRED edges. `graph.json` is undirected and contains 56 inferred edges (2%).
- **SQL is not in the graph.** `apps/api/migrations/001_init.sql` was skipped because `tree_sitter_sql` is missing; all schema/constraint claims were checked by reading the SQL.
- **No tests executed.** Test files are cited only to show coverage gaps or existing coverage. The findings are static source analysis, not reproduced runtime defects.
- **Dirty working tree.** HEAD was `af5f9e3`; a concurrent session was adding Electron client/test files. The graph was rebuilt after those additions, but the snapshot is not a clean release commit. Security-critical file hashes are recorded in §1.
- **Graphify version drift.** `AGENTS.md:123` still contains the previous 1,307/3,542/73 snapshot (the file is edit-protected here); `docs/CODE_GRAPH.md` was updated to 1,417/3,711/81 by this audit.
- **No external LLM/upload.** The rebuild used `--code-only`, `--no-label`, and reported token cost 0. No docs, images, or graph data were sent externally.

## 12. Documentation drift observed

- `AGENTS.md:123` — stale graph counts (old 1,307/3,542/73; current 1,417/3,711/81). `docs/CODE_GRAPH.md` was updated by this audit.
- `docs/SECURITY_ARCHITECTURE.md:25`, `:49` and `docs/FEATURE_MATRIX.md:48` — claims that launch/effective policy/clipboard enforcement are complete; CGA-01 shows effective overrides are not propagated to runtime.
- `docs/SECURITY_FINDINGS.md:12` (F-006) — covers agent config ACLs but not plaintext key storage (CGA-05).
- `docs/KNOWN_LIMITATIONS.md:5` — says clipboard policy is enforced in control plane and agent; true for base policy, but not for assignment overrides until CGA-01 is fixed.
- `docs/SECURITY_ARCHITECTURE.md:34` — “agents verify signature/claims/expiry and reject reused JTIs”; true, but replay state is process-local and bounded (CGA-06).

These are documentation/implementation alignment issues, not graph defects. Fixing them should follow the normal definition-of-done process, with tests and evidence.
