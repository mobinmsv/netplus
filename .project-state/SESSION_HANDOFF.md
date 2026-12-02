# Session handoff

Date: 2026-12-02 (Asia/Tehran)

## What is definitely working

- API on `http://127.0.0.1:8080` (development, built dist served by a detached `cmd` process) with PostgreSQL `netplus`.
- Real Windows agent (development) enrolled as `DEMO-HOST`.
- User `user.a@netplus.local` sees only `App_A`; `user.b@netplus.local` sees `App_B`/`App_C`; `user.c@netplus.local` sees none.
- User A launched `App_A` (Character Map), received live frames in Chrome and injected mouse/keyboard input.
- Integration tests with a fake protocol agent prove the authorization/ticket/session path without claiming screen capture.
- Automated test suite: 69 passing (40 unit, 29 integration; 14 files) in the verified 20:28–20:33 run after the production dependency upgrade and scrypt/recovery hardening.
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
3. Clipboard read/write paths exist and agent messages are host-bound, but a full browser clipboard E2E is still pending.
4. A gated real-host process-tree test exists under `tests/windows/`; run it by ending a session and verifying the child process exited.
5. Host agent is not installed as a Windows service; it is a development process.
6. Playwright portal, Electron source and accessibility/axe/mobile E2Es now exist. Live-session/admin-route and screen-reader coverage still need work; one supplemental admin-route axe sweep is skipped. UI was otherwise validated manually through the browse tool.
7. SBOM (CycloneDX 1.5, 119 production components, lockfile SHA-256 embedded) and license inventory exist; `pnpm audit --prod` reports 0 advisories / 183 production deps at point-in-time, but there is no maintained CVE programme or independent pentest.
8. Root `package.json` is now ESM (`"type": "module"`); root scripts are `.mjs`/`.ts` and tests are ESM.

## Current final state (2026-12-02)

- 69 Vitest tests (40 unit, 29 integration; 14 files) pass in the verified 20:28–20:33 run after the dependency upgrade and scrypt/recovery hardening. Playwright: portal pass 19:36; accessibility/axe 5 passed + 1 skipped 19:40 (0 serious/critical); Electron source shell pass 20:06. The packaged `win-unpacked` Electron app passed the smoke and opened the server-setup window; the current EXEs were rebuilt at 20:10 and the final 17:10 bundle includes them.
- Real-host Mode B smoke post-DPAPI: PASS (474×381 frame, 43,431 B, post-input hash changed, root PID reaped); hidden-console agent launch limitation documented.
- Real Windows host evidence exists for app-only capture, mouse, keyboard, second user/app, revocation and idle timeout.
- Feature matrix: 127 tracked features — 20 VERIFIED, 27 TESTED, 33 IMPLEMENTED, 9 IN_PROGRESS, 33 BLOCKED, 4 DISCOVERED, 1 N/A; 37.0% verified/tested tracked scope. Not TSplus parity.
- Electron: sandboxed shell + unsigned NSIS/portable EXEs (`apps/electron-client/release`) rebuilt after the upgrade; the final 17:10 release bundle includes the current 20:10 EXEs. Signing/auto-update/admin/native parity and host-agent MSI/service remain incomplete.
- SBOM (119 production components) and license inventory exist; point-in-time `pnpm audit --prod` is clean (0/183), but a maintained CVE programme and independent pentest remain missing.
- Crypto/build hardening: scrypt N=32768/keylen 64, 80-bit recovery codes, API/agent source maps disabled, `.env` ACL restricted to Administrators + current user, agent key DPAPI-protected.
- Graphify code-only graph: 1,594 nodes / 4,197 edges / 93 communities (`docs/CODE_GRAPH.md`; navigation aid, not security evidence).
- VibeFarsi MCP is configured in OpenCode; components/provenance are vendored.
- Remaining blockers: OS isolation, RDP/WebRTC, printing/file transfer, full Electron parity/signed installers, federation, TSplus runtime/perf lab.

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
