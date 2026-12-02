# Windows real-host acceptance evidence

Date: 2026-12-02  
Host: Windows 11 Pro, Intel i5-3360M (2C/4T), 8 GB RAM, display 1600×900.  
Control plane: local API `http://127.0.0.1:8080` + PostgreSQL 16.  
Agent: Node 22 development agent, host `DEMO-HOST` (UUID `c2b54b65-fba4-45e4-b1ae-639f91f5b804`), config `.data/agent-demo.json`.

This is **manual/scripted evidence on a real Windows host**, not a CI test. Automated tests separate the control-plane scenario with a clearly labelled FakeAgent.

## Environment and safety

- The agent was run as an interactive development process. No Windows service, firewall rule, RDP port change or production security setting was modified.
- Test applications were harmless built-in Windows tools (Character Map; Notepad was also tested and exposed a single-instance limitation).
- Test accounts and passwords below are development-only; they are not shipped secrets and must never be used in production.
- No public network exposure was created.

## Fixture

- Admin: `admin@netplus.local` (development password changed from bootstrap).
- USER_A: `user.a@netplus.local` → App_A only.
- USER_B: `user.b@netplus.local` → App_B and App_C only.
- USER_C: `user.c@netplus.local` → no applications.
- App_A: `C:\Windows\System32\charmap.exe` (window capture).
- App_B: `C:\Windows\System32\charmap.exe` (set to Character Map after Notepad single-instance reuse; App_B initially used notepad.exe and failed with `no_visible_window`).
- App_C: `C:\Windows\System32\charmap.exe`.
- Fixture script: `scripts/dev/setup-demo.mjs`; local state `.data/demo-fixture.json` (ignored by Git).

## Checks and results

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Agent enrollment with one-time token | PASS: host registered, Authenticode-independent Ed25519 key generated local | agent log; `hosts` row |
| 2 | Agent WS signed handshake and reconnect | PASS: connected, disconnected on API restart, reconnected | agent log |
| 3 | USER_A application visibility | PASS: portal returned only App_A | API/browser snapshot |
| 4 | USER_A launch App_A | PASS: session `0ce2a9db…`, agent launched PID 12312 | `/portal/sessions`; screenshot |
| 5 | Real app-only capture in browser | PASS: live Character Map frames, ~13–17 FPS, 474×381 source | `docs/evidence/windows-session-character-map.jpg`; current subprotocol build screenshot `windows-session-subprotocol.jpg` |
| 6 | Mouse input | PASS: click on Advanced view coordinates toggled the real app control | `docs/evidence/windows-input-advanced-view.jpg` |
| 7 | Keyboard input | PASS: click in “Characters to copy”, send `z`; field became `Xz` | `docs/evidence/windows-input-keyboard.jpg` |
| 8 | USER_A cannot launch App_B | PASS: HTTP 403 `APPLICATION_ACCESS_DENIED` | real API test, audit row |
| 9 | USER_A cannot launch an arbitrary app ID | PASS: HTTP 404 | real API test |
| 10 | USER_A cannot launch full desktop | PASS: HTTP 403 (desktop app not assigned) | real API test |
| 11 | USER_A cannot read admin routes | PASS: HTTP 403 | real API test |
| 12 | USER_B sees App_B + App_C | PASS | real portal/API |
| 13 | USER_B launches App_B | PASS: session `a542de1c…`, separate live Character Map frames | `docs/evidence/windows-user-b-character-map.jpg` |
| 14 | USER_B cannot delete USER_A session | PASS: HTTP 404 | real API test |
| 15 | USER_C sees no apps and cannot launch | PASS: empty list; launch rejected 403 | real API test |
| 16 | Revoke App_B assignment while USER_B session is running | PASS: live session removed and agent process terminated; USER_B catalog changed to App_C only | real API check on 2026-12-02 |
| 17 | Session idle timeout | PASS: long-idle session ended by agent timeout after 900 s | session row `end_reason=idle_timeout` |
| 18 | Audit of denied launches | PASS: `session.launch_denied` rows recorded | admin audit API |
| 19 | Text clipboard bridge | IMPLEMENTED; E2E acceptance pending after latest agent restart | — |
| 20 | OS isolation acceptance (files/child processes/desktop escape) | **NOT PASSED / BLOCKED** | See B-05. App-only capture is not isolation. |
| 21 | Opt-in real-agent smoke after DPAPI key migration | PASS: real frame 474×381/43,431 B, click + Tab changed the frame, root PID 16912 reaped | `docs/WINDOWS_REAL_AGENT_TEST.md` |

## Important limitations observed

- **Single-instance applications:** launching Notepad when an instance already existed produced `no_visible_window` because the spawned process did not own a new visible window. No arbitrary-window fallback was added for security. Use deterministic per-process apps or a future application compatibility profile.
- **Child-process windows:** capture includes windows owned by the launched PID only. A helper process with its own window may not appear.
- **Performance:** balanced preset ~13–17 FPS on this older CPU; software JPEG capture/encode is the bottleneck. This is not a WebRTC result.
- **Isolation:** the real test app runs in the user's interactive Windows session. It does not prove restricted-token/AppLocker/filesystem isolation. Do not mark the isolation scenario complete.
- **Clipboard:** text only, policy-enforced; image/file clipboard is not implemented.

## Automated counterpart

`tests/integration/acceptance.test.ts` repeats the A/B/C authorization, signed-ticket, frame-forwarding and revocation contracts with a clearly labelled `FakeAgent` against the real API/PostgreSQL. That is a protocol test, not a substitute for the real-host capture evidence above.

## Opt-in automated real-agent smoke test (2026-12-02)

`tests/windows/real-agent-smoke.test.ts` makes the real-host path reproducible without pretending it is CI. It is gated by `NETPLUS_REAL_AGENT_TEST=1`, enrolls or reuses a real agent, launches a harmless app through the real API, asserts a real JPEG frame over the authenticated session WebSocket, sends one mouse click and one key event, terminates the session, and verifies through WMI that the launched process tree is gone. A local Mode A run against a disposable API/PostgreSQL instance plus the real source agent passed (410x200 frame, harness child + grandchild reaped, input sentinel written), and a Mode B run against the existing `DEMO-HOST` and App_A Character Map passed (474x381 frame, PID 3824 reaped). Exact commands, env vars, pass output and residual limitations are in `docs/WINDOWS_REAL_AGENT_TEST.md`.

This does **not** change check 20: OS-level isolation remains **NOT PASSED / BLOCKED**. App-only capture and Job Object process-tree cleanup are privacy/presentation and resource cleanup controls, not a Windows security boundary.

## Reproduction outline

```powershell
pnpm install
pnpm db:setup
pnpm --filter @netplus/api exec tsx src/index.ts
# Admin → Hosts → create enrollment token
pnpm --filter @netplus/host-agent start -- --server http://127.0.0.1:8080 --token <token> --name DEMO-HOST --config .data/agent-demo.json
node scripts/dev/setup-demo.mjs
# login as user.a/user.b/user.c, launch assigned app
```

The reproduction is for an authorized test host only. Never expose the development HTTP listener publicly.
