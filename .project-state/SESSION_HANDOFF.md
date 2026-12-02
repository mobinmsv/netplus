# Session handoff

Date: 2026-12-02 (Asia/Tehran)

## What is definitely working

- API on `http://127.0.0.1:8080` (development, built dist served by a detached `cmd` process) with PostgreSQL `netplus`.
- Real Windows agent (development) enrolled as `DEMO-HOST`.
- User `user.a@netplus.local` sees only `App_A`; `user.b@netplus.local` sees `App_B`/`App_C`; `user.c@netplus.local` sees none.
- User A launched `App_A` (Character Map), received live frames in Chrome and injected mouse/keyboard input.
- Integration tests with a fake protocol agent prove the authorization/ticket/session path without claiming screen capture.
- Automated test suite: 44 passing at last run (27 unit, 17 integration).
- Admin UI and portal work in Chrome at the served production build.

## Environment quirks

- API dev process may be running from an older `tsx` process after source edits. Restart it to pick up changes; the file static path is resolved relative to `apps/api/src/app.ts`.
- The API background shells in this session can fail with `EADDRINUSE` if an older listener is alive. Check port 8080 before starting a new one.
- `netplus_test` is destructive; integration tests drop the `public` schema.
- Agent config: `.data/agent-demo.json`; a second host enrollment with the same OS hostname conflicts by design (hostname uniqueness).
- Session WS token is now a `npv1.<token>` subprotocol (not URL query); same-origin/public-origin check; static asset wildcard fixed. Rebuild web and restart API after UI changes.
- Static-frame dedup sends a keyframe every 2s; a static screen can show ~1–2 FPS while active content changes faster.
- A Graphify code-only graph is available locally; see `docs/CODE_GRAPH.md` (gitignored output).
- The real demo `App_B` was initially notepad; single-instance Notepad caused `no_visible_window`. It was changed to `C:\Windows\System32\charmap.exe` for deterministic test evidence. Single-instance apps remain a documented compatibility limitation.

## Known defects/observations to address

1. Session header on narrow viewports needs a responsive pass; metrics/buttons can crowd.
2. `formatDate` now converts dates to Persian digits; re-verify all admin tables after a rebuild.
3. Clipboard read path was added but needs a real E2E test after agent restart.
4. Real process-tree cleanup should be tested by ending a session and verifying the child process exited.
5. Host agent is not installed as a Windows service; it is a development process.
6. `apps/web` does not yet have Playwright tests; UI was validated manually through the browse tool.
7. No SBOM/license scan yet.
8. Root `package.json` is now ESM (`"type": "module"`); root scripts are `.mjs`/`.ts` and tests are ESM.

## Current final state (2026-12-02)

- 44 Vitest tests + 1 Chrome Playwright portal E2E pass.
- Real Windows host evidence exists for app-only capture, mouse, keyboard, second user/app, revocation and idle timeout.
- Feature matrix: 37.0% verified/tested tracked scope; 35 BLOCKED. Not TSplus parity.
- Graphify code-only graph: 1,307 nodes / 3,542 edges / 73 communities (`docs/CODE_GRAPH.md`).
- VibeFarsi MCP is configured in OpenCode; components/provenance are vendored.
- Remaining blockers: OS isolation, RDP/WebRTC, printing/file transfer, Electron/installers, federation, TSplus runtime/perf lab.

## Exact resume commands

```powershell
cd D:\Desktop\Codes\Projects\netplus
git status --short
pnpm test
pnpm --filter @netplus/web build
# Start API (single listener):
pnpm --filter @netplus/api exec tsx src/index.ts
# Agent:
pnpm --filter @netplus/host-agent start -- --config D:/Desktop/Codes/Projects/netplus/.data/agent-demo.json
```

Then open `http://127.0.0.1:8080/login` and use the test fixture from `.data/demo-fixture.json` / credentials documented in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`.
