# Real Windows host-agent smoke test

Updated: 2026-12-02  
Scope: the opt-in automated counterpart to the manual evidence in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`.

This test runs a **real Windows host agent**, enrolls it through the **real API**, launches a harmless application through the **real signed launch-ticket path**, receives a **real JPEG frame** over the authenticated session WebSocket, delivers **one real mouse click and one real key event**, terminates the session, and verifies that the **real process tree is gone** (Job Object plus an OS process query).

It is **not** a CI test, and it is **not** an isolation test. See the distinction at the end of this document.

## What it proves — and what it does not

Proves:

1. The agent can enroll, sign its WebSocket handshake, and report online.
2. The control plane issues a signed, short-lived launch ticket and the agent executes the assigned application.
3. App-only window capture produces a decodable JPEG frame that reaches a browser-equivalent authenticated session socket (`npv1.<token>` subprotocol).
4. Mouse and keyboard input from that socket reaches the real application (the generated harness writes a sentinel file after `Enter`; generic apps assert a post-input frame change).
5. Terminating the session through the API removes the launched root process and every descendant observed through the Windows parent/child process tree.
6. When the test starts its own hardened agent, `quality: null` and `input.event: null` are rejected by the agent without crashing it (audit finding A-03).
7. A newly enrolled agent config is written with the private key protected at rest (DPAPI on Windows), and the launch-ticket replay state file is created.

Does **not** prove:

- OS-level isolation, restricted tokens, private desktops, AppLocker/WDAC, filesystem isolation, or multi-user Windows sessions. The test application runs in the signed-in user's interactive session with that user's rights.
- RDP, WebRTC, audio, printing, file transfer, or clipboard acceptance.
- Performance/FPS parity or production readiness.

## Prerequisites

- Windows 10/11 with an **interactive desktop session** (the agent is not a service; Session 0 has no visible windows to capture).
- Start the development agent with a normal visible console, not `Start-Process -WindowStyle Hidden`. A hidden parent window caused the launched Character Map to be reported as `no_visible_window` in one local run; the same run passed when the agent was restarted visibly. This is a limitation of the development launch, not proof that a service/session-worker packaging works.
- Node.js 22+, `pnpm install` complete, native host-agent dependencies usable (`koffi`, `sharp`, `node-screenshots`).
- PostgreSQL and an API instance, by default `http://127.0.0.1:8080`.
- One of:
  - **Mode A (disposable fixture, recommended):** an admin login and a one-time host enrollment token. The test enrolls a host, starts the agent from source, and creates a temporary user + application + assignment.
  - **Mode B (least invasive):** an existing portal user, password, and an assigned application ID. The agent must already be online. The test creates no server objects except a session.
- A harmless test executable. The default is `C:\Windows\System32\wscript.exe`; the test generates a local VBS harness that opens two message boxes, starts one `ping.exe` child, and writes `child.pid` and `input-ok.flag` in a temporary evidence directory. If Windows Script Host is blocked by policy, use another harmless GUI application (for example `C:\Windows\System32\charmap.exe`) and set explicit arguments if needed.

No Windows service is installed. No firewall, UAC, AppLocker, licensing, or reboot change is made. Use loopback only.

## Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `NETPLUS_REAL_AGENT_TEST` | yes | Must be exactly `1`. Without it the smoke test is skipped. |
| `NETPLUS_REAL_API_URL` | no | API base URL. Default `http://127.0.0.1:8080`. |
| `NETPLUS_REAL_ADMIN_EMAIL` | Mode A | Admin login for the disposable fixture. |
| `NETPLUS_REAL_ADMIN_PASSWORD` | Mode A | Admin password. Never printed by the test. |
| `NETPLUS_REAL_HOST_TOKEN` | Mode A (enrollment) | One-time host enrollment token. |
| `NETPLUS_REAL_HOST_TOKEN_FILE` | Mode A alternative | File containing the enrollment token; avoids putting it in the shell environment. |
| `NETPLUS_REAL_AGENT_CONFIG` | Mode A | Path for the agent config. If the file exists it is reused; otherwise the test enrolls a host and writes it. |
| `NETPLUS_REAL_HOST_NAME` | no | Display name prefix for an enrolled host. Default `SMOKE-HOST-<suffix>`. |
| `NETPLUS_REAL_AGENT_REUSE` | Mode B | Must be `1`; tells the test not to enroll or spawn an agent. |
| `NETPLUS_REAL_USER_EMAIL` | Mode B | Existing portal user. |
| `NETPLUS_REAL_USER_PASSWORD` | Mode B | Existing portal password. Never printed. |
| `NETPLUS_REAL_APP_ID` | Mode B | UUID of an application assigned to that user. |
| `NETPLUS_REAL_TEST_EXE` | recommended | Harmless executable. Default `wscript.exe` on Windows. In Mode B it is also the process-name used to distinguish the launched process. |
| `NETPLUS_REAL_TEST_ARGS` | no | Fixed argument string for the application. If omitted and the executable is `wscript.exe`, the test generates the harness. |
| `NETPLUS_REAL_TEST_SCRIPT` | no | Explicit script path to pass as the first argument (quoted by the test). |
| `NETPLUS_REAL_INPUT_X`, `..._Y` | no | Normalized click coordinates, default `0.5`, `0.5`. |
| `NETPLUS_REAL_EXPECT_INPUT_EFFECT` | no | `1` requires the captured image to change after input. Use for static apps such as Character Map. |
| `NETPLUS_REAL_SMOKE_KEEP` | no | `1` keeps the local evidence directory (frames, result JSON, harness). Server-side fixture data is still cleaned up. |

The test never logs passwords, enrollment tokens, session WebSocket tokens, or private keys. Agent log output captured on failure is limited to the last 25 lines and redacted.

## Mode A — disposable fixture (full path)

PowerShell example (use a local shell, not a committed file):

```powershell
$env:NETPLUS_REAL_AGENT_TEST = "1"
$env:NETPLUS_REAL_API_URL = "http://127.0.0.1:8080"
$env:NETPLUS_REAL_ADMIN_EMAIL = "admin@netplus.local"
$env:NETPLUS_REAL_ADMIN_PASSWORD = "<admin password>"
$env:NETPLUS_REAL_HOST_TOKEN = "<one-time enrollment token>"
$env:NETPLUS_REAL_AGENT_CONFIG = ".data/real-agent-smoke/agent.json"
$env:NETPLUS_REAL_TEST_EXE = "C:\Windows\System32\wscript.exe"
$env:NETPLUS_REAL_SMOKE_KEEP = "1"
pnpm test:windows
```

What Mode A does:

1. Logs in as admin and enrolls a uniquely named host with the one-time token (Ed25519 key generated locally).
2. Starts `apps/host-agent/src/index.ts` with `node --import tsx` and waits for the signed handshake and admin "online" state.
3. Creates a disposable user, a disposable application pinned to that host, and an allow assignment.
4. Logs in as the disposable user, launches the app, and runs all frame/input/process assertions.
5. Terminates the session, stops the agent, deletes the assignment and application, suspends the user, and removes the agent config + JTI state it created (never an operator-provided config).

**Cleanup caveat:** `sessions.host_id` is `ON DELETE RESTRICT` for audit/history. A host that has ever launched a session cannot be deleted through the API even after the session ends. When deletion is refused, the test puts the host into maintenance mode and prints a warning instead of silently failing. For repeated clean runs, re-enroll one disposable host and reuse it (`NETPLUS_REAL_AGENT_REUSE=1`) rather than enrolling a new host per run. The normal test suite resets the disposable `netplus_test` database destructively on its next run.

### One-command disposable-database runner (no live admin credential)

If no live admin password is available, the repository includes a runner that resets the disposable `netplus_test` database, starts the real API in-process, creates a one-time host enrollment token, and executes the same smoke test:

```powershell
pnpm test:windows:disposable
```

It requires only a reachable PostgreSQL server (`TEST_DATABASE_URL`, default `netplus_test`), never touches the `netplus` database, and deletes the temporary agent config it created. Evidence is kept under `.data/real-agent-smoke/<run>/`. This is the path used for the Mode A verification below because the live development admin password was not available.

## Mode B — existing assignment (least invasive)

```powershell
$env:NETPLUS_REAL_AGENT_TEST = "1"
$env:NETPLUS_REAL_API_URL = "http://127.0.0.1:8080"
$env:NETPLUS_REAL_AGENT_REUSE = "1"
$env:NETPLUS_REAL_USER_EMAIL = "user.a@netplus.local"
$env:NETPLUS_REAL_USER_PASSWORD = "<user password>"
$env:NETPLUS_REAL_APP_ID = "<assigned application UUID>"
$env:NETPLUS_REAL_TEST_EXE = "C:\Windows\System32\charmap.exe"
$env:NETPLUS_REAL_EXPECT_INPUT_EFFECT = "1"
pnpm test:windows
```

Mode B creates only a session (`POST /api/v1/portal/applications/:id/launch`) and deletes it through the API. It does not create users, applications, hosts, or assignments. It discovers the launched process by diffing `<TEST_EXE>` process names before and after launch; a single-instance application that reuses an existing process fails with a clear message instead of guessing.

## Run only the smoke test

`pnpm test:windows` runs both `tests/windows/process-tree.test.ts` and the gated smoke test. To run only the smoke test:

```powershell
pnpm exec vitest run --config vitest.windows.config.ts tests/windows/real-agent-smoke.test.ts
```

Without `NETPLUS_REAL_AGENT_TEST=1`, the file still loads and prints one skipped test; the Job Object regression tests still run.

## Expected pass output

Mode A on 2026-12-02 (local disposable API + real source agent + `wscript.exe` harness):

```text
[real-agent-smoke] enrolled smoke host bb260b2b-271f-4585-9ec0-3b49ae0e0c8f
[real-agent-smoke] agent process 5016 authenticated
[real-agent-smoke] created disposable app 0407119c-cd53-4a62-98cd-f29db2bc38c5 and user 9f61ffd6-6b4e-4f27-8891-4c36b86d53a6
[real-agent-smoke] session aa6e0da8-72d0-4768-8a72-59f33f781278 requested
[real-agent-smoke] real process tree root pid=12816
[real-agent-smoke] harness child pid=21192 is alive
[real-agent-smoke] agent survived null quality/event payloads
[real-agent-smoke] sent mouse click (0.5,0.5) and key Enter
[real-agent-smoke] input sentinel file written by the real application
[real-agent-smoke] captured frame seq=0 410x200 5305B
[real-agent-smoke] post-input frame seq=3 sha256=256d70dd6ac2
[real-agent-smoke] session terminated through the real API
[real-agent-smoke] process tree reaped (12816,21192,19356)
[real-agent-smoke] PASS (evidence: .data/real-agent-smoke/<run>/result.json)
[real-agent-smoke] host bb260b2b-... remains as maintenance (historical sessions restrict deletion)
```

Mode B against the existing development agent (`DEMO-HOST`, App_A = Character Map):

```text
[real-agent-smoke] reusing existing app App_A (29e3ff6c-94e7-4003-8550-57c31eaef68e)
[real-agent-smoke] session a8946589-5d89-4c06-bb13-ec696d759270 requested
[real-agent-smoke] real process tree root pid=3824
[real-agent-smoke] sent mouse click (0.5,0.5) and key Tab
[real-agent-smoke] captured frame seq=0 474x381 43431B
[real-agent-smoke] post-input frame seq=1 sha256=5b44c2dbeb55
[real-agent-smoke] session terminated through the real API
[real-agent-smoke] process tree reaped (3824)
[real-agent-smoke] PASS
```

Failures are explicit and include the reason: `admin login failed (401)`, `host ... online not met`, `no visible window`, `session ended before first captured frame`, `input sentinel`, or `surviving process tree PIDs: ...`. If the test started the agent, the last 25 redacted log lines are printed on failure. Test data cleanup still runs in `finally`.

## Assertions in code

`tests/windows/real-agent-smoke.test.ts`:

- Gate: `NETPLUS_REAL_AGENT_TEST=1`; Windows only.
- `ready`/`status` control messages and a binary frame with `sessionId` matching the launched session.
- JPEG SOI (`FF D8`), width > 10, height > 10, image bytes > 100.
- Real input: WS `input` messages for a mouse click and one key press; the harness sentinel proves delivery. With `NETPLUS_REAL_EXPECT_INPUT_EFFECT=1`, a frame with a different SHA-256 must arrive.
- Process tree: the agent-reported PID (Mode A) or the unique new process (Mode B), plus every WMI descendant, plus the harness child PID; all must be dead within 15 s of API termination.
- A-03: when the test started its own agent, it sends `quality: null` and `input.event: null` through the real session socket before valid input and asserts the agent process is still alive.

`tests/windows/process-tree.test.ts` (no gate, Windows only):

1. Explicit `terminate()` kills a real `wscript -> cmd -> ping` tree.
2. A root that exits by itself leaves no surviving descendants. This is the regression that failed before the fix below.

## Job Object cleanup audit (real bug found and fixed)

**Bug:** `launchProcess()` only disposed the Job Object handle in `terminate()`. If the launched root process exited on its own, the agent removed the session but left the job handle open. `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` only fires when the handle is closed, so any child process still in the job survived forever and the handle leaked. A launcher/updater that exits while leaving helper processes would leak a process tree per session.

**Fix:** `disposeJob()` is idempotent and is called both by `terminate()` and by a `child.once("exit")` handler when the root exits by itself. It calls `TerminateJobObject` and then `CloseHandle`; the existing `taskkill /T /F` fallback remains for job-assignment failures. Failed `AssignProcessToJobObject`/`OpenProcess` calls now produce a warning instead of silent fallback.

**Regression proof:** the natural-exit test was run against the pre-fix code (exit handler temporarily removed) and failed with three surviving PIDs (`cmd.exe`, `ping.exe`, console host); the same test passes with the fix and cleans all descendants. This is a cleanup guarantee, not an isolation boundary.

## Security hardening landed with this test

These changes are in `apps/host-agent` (plus tests and documentation); the API/web/Electron source was not modified by this change set.

1. **Private key at rest** (`secret-store.ts`, `config.ts`):
   - Windows: DPAPI `CryptProtectData`/`CryptUnprotectData` in current-user scope through the existing `koffi` dependency. The on-disk JSON contains a `dpapi:v1:` envelope, not the PEM.
   - Non-Windows development: AES-256-GCM with a random key in `<config>.key`, mode `0600`; the config write is atomic.
   - Legacy plaintext configs are migrated automatically on `loadConfig`. A failed migration warns and keeps working (read-only file), but the next successful save protects the key.
   - Tests: `tests/unit/agent-config-secrets.test.ts` asserts the PEM and its body are absent from disk, round-trips the key, and proves the legacy migration.
   - Residual: DPAPI is user- and machine-bound; copying the config to another user/machine requires re-enrollment. The AES fallback key lives next to the config and depends on filesystem permissions.

2. **Durable launch-ticket replay protection** (`jti-store.ts`, `agent.ts`):
   - Consumed `jti` values and expiry are written to `<config>.jti.json` with an atomic write and restrictive permissions.
   - Expired entries are pruned; at most 5000 retained; a write failure fails the launch closed (`ticket_store_unavailable`).
   - A corrupt state file fails closed on every restart (it is left in place) rather than silently forgetting replay history.
   - Test: `tests/unit/jti-store.test.ts` proves a replay is rejected by a new store instance (simulated restart), expiry pruning, corruption failure across restarts, and the in-memory mode.
   - Residual: the state is local to this agent; deleting the file resets replay memory. It is not a distributed nonce store.

3. **Control-channel crash hardening (A-03)** (`control-validation.ts`, `agent.ts`):
   - Every `ServerToAgent` message is runtime-validated with Zod (hello, ping, launch, terminate, inventory, input, quality, clipboard, file, pong).
   - Input kinds, normalized coordinates, buttons, keys/text, and quality bounds (`maxFps` 1..120, `quality` 1..100, `scale` 0.1..1) are checked before use. Valid values are then clamped to the agent's capture limits.
   - The WS dispatch, input handler, and async launch/terminate/inventory work are wrapped so a malformed or failing message cannot become an unhandled rejection or process crash.
   - Rejections are rate-limited and log only a path/code (never raw payloads, tickets, or keys).
   - Tests: `tests/unit/agent-control-validation.test.ts` sends null/empty/out-of-range quality and event payloads, malformed JSON, and null launch/terminate objects through the private dispatcher and asserts no throw; the real smoke test additionally sends `quality: null` and `input.event: null` through the real gateway/agent and asserts the agent survives.

## Last verified local run (2026-12-02)

All runs below were on this Windows 11 host, loopback only, no service install, no firewall/UAC/AppLocker/licensing change.

| Check | Result |
|---|---|
| `pnpm test` (unit + integration + security) | **69 passed** in 14 files |
| `pnpm test:windows` (gate off) | 2 Job Object tests passed; smoke skipped |
| Mode A smoke, disposable `netplus_test` API + real source agent + wscript harness | **PASS**: 410×200 frame, 5305 B; 1 direct child + 1 grandchild; input sentinel; null payloads survived; all PIDs reaped; server fixture cleaned (host left maintenance in the disposable DB) |
| Mode B smoke, running dev API/agent (`DEMO-HOST`) + App_A Character Map | **PASS**: 474×381 frame, 43431 B; click + Tab changed the frame; PID 3824 reaped |
| Mode B re-run after DPAPI key migration, live dev API + visibly-started agent | **PASS**: 474×381 frame, 43431 B; post-input frame hash changed; root PID 16912 reaped |
| Mode B with agent started via `Start-Process -WindowStyle Hidden` | **FAIL (expected limitation)**: `no_visible_window`; restarting the same agent visibly passed. Do not use a hidden parent window for interactive desktop capture. |
| Job regression, pre-fix | **FAIL as expected**: 3 orphan PIDs survived natural root exit |
| Job regression, post-fix | **PASS**: no survivors |

Evidence files:

- `docs/evidence/windows-real-agent-smoke-harness.jpg` — first real frame from the Mode A harness session.
- `docs/evidence/windows-real-agent-smoke-charmap.jpg` — first real frame from the Mode B Character Map session.
- `.data/real-agent-smoke/<run>/result.json` plus `frame-first.jpg`/`frame-after-input.jpg` (gitignored; produced with `NETPLUS_REAL_SMOKE_KEEP=1`).

The live development admin password was not available during this run, so Mode A was executed against a disposable API/PostgreSQL instance created by `tests/helpers/server.ts` (real API code, real Postgres, real agent), not the dev database. That is a real run, not a mocked agent; the exact limitation is stated here rather than claiming the dev admin path was exercised.

## Residual limitations and explicit non-claims

- **App-only capture is not OS isolation.** The launched application is captured by window ownership and killed as a process tree, but it still runs in the interactive Windows session with normal user access to files, registry, network, clipboard APIs, and the desktop. A malicious or compromised application can escape the "application" framing. OS isolation remains `BLOCKED` (B-05).
- **Job assignment has a tiny race.** The process is assigned to the Job Object immediately after `CreateProcess`, not created suspended inside it. A launcher that spawns a descendant in that first instant could escape job membership. Explicit termination still runs `taskkill /T /F` while the root is alive; natural-exit cleanup relies on job membership. Fixing the race needs a suspended-create helper, which is not part of this change.
- **Job Objects are resource cleanup, not a sandbox.** `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` plus `TerminateJobObject` ensure the launched tree is reaped. They do not restrict filesystem, token, UI, or network access.
- **Interactive session only.** A Windows service/session worker, multi-user Windows sessions, and RDS licensing are not part of this test.
- **Windows Script Host may be blocked** by enterprise policy; use `charmap.exe` or another harmless GUI app in that case. Single-instance applications can still fail with `no_visible_window`.
- **Host row cleanup** is restricted by `sessions.host_id ON DELETE RESTRICT`; the test sets a leftover host to maintenance. Use a reusable disposable host for repeated runs or purge historical sessions before deleting the host.
- **Config key protection** is DPAPI user/machine scoped; re-enrollment is required after moving the config. AES fallback (non-Windows) relies on the adjacent `0600` key file; Windows ACL hardening is best effort.
- **Replay state is local** and can be reset by deleting `<config>.jti.json`. It does not coordinate multiple agent processes.
- **Gateway malformed-message handling is separate.** The agent now rejects malformed payloads, but the API gateway is being hardened independently; do not treat gateway validation as complete.
- **No CI integration.** The test is opt-in and requires an interactive Windows desktop; it is deliberately excluded from `pnpm test` by `vitest.config.ts` and run via `vitest.windows.config.ts`.
- **PowerShell/CIM is required** for parent/child process discovery; a policy that blocks `powershell.exe` makes the process-tree assertions fail even if the agent works.
- **Config format compatibility:** a config encrypted with the new DPAPI/AES envelope cannot be read by an older agent build. Rebuild/upgrade the agent; a legacy plaintext config is migrated in place on first load by the new build.
- **Test-host trust:** the test process holds the admin/user credentials and the one-time token in its own environment. Run it only on an authorized test host (loopback), and do not collect its process environment with third-party diagnostics. The spawned agent explicitly drops those variables before launching applications.
