# AGENTS.md — NetPlus (نت پلاس)

This file is the operating manual for any agent or engineer continuing this repository. Read it before changing code.

## Mission

Build an independently implemented, enterprise-grade browser remote-access and application-delivery platform comparable to the inventoried capabilities of TSplus Remote Access v19.50 and TSplus Advanced Security 7.5, with strict server-side application authorization, real Windows execution/capture, and honest reporting of everything that is not finished.

**Working name:** RemoteAccess Enterprise · **Product:** NetPlus / نت پلاس · **Version:** 0.1.0 (pre-release)

## Read order for a new session

1. `AGENTS.md` (this file)
2. `.project-state/CURRENT_PHASE.md`
3. `.project-state/NEXT_ACTION.md`
4. `.project-state/TASK_QUEUE.json`
5. `.project-state/BLOCKERS.md`
6. Relevant `specs/` and `docs/`
7. `git status` and `git log --oneline -10`

Resume from the first executable task, not from the beginning of the project.

## Agent environment and context protocol (2026-12-05)

- Read `.project-state/MEMORY/INDEX.md` with the state files; it separates architecture, decisions, conventions, known issues, progress and pending work.
- Use Graphify first when `graphify-out/graph.json` exists: `graphify query "..." --budget 1200`. Fall back to targeted `git grep`/`grep` and small file ranges; do not dump whole directories.
- Skills are on demand. Do not preload the catalog. The OpenCode Desktop skill set is vendored into this repo at `skills/opencode/<name>/SKILL.md` and indexed in `skills/README.md` (Freebuff does not auto-discover skill folders: read the index, then the one `SKILL.md` the phase needs). Superpowers owns brainstorming/planning/debugging/TDD/review/verification phases; ECC supplies retrieval, standards and orchestration; UI/UX Pro Max is for interface work.
- Delegate independent work only. One editor per file set; read-only agents may run in parallel. Use worktrees on `D:` for conflicting changes and verify the integrated result in the parent.
- Update the relevant `MEMORY/` file and `.project-state` after meaningful work. Never store secrets.
- Global rules: `~/.config/opencode/AGENTS.md`; protocol: `docs/MULTI_AGENT_PROTOCOL.md`.

## Parity program entry point (2026-12-05)

The consolidated TSplus/RDP gap backlog with acceptance gates and wave order lives in
`prompts/MASTER_PARITY_PROMPT.md`. Treat it as the execution directive for new work;
`docs/PARITY_ROADMAP.md` remains the per-row state source and
`.project-state/PARITY_PROGRAM.md` the board.

## Current verified status (updated 2026-12-09)

Working end-to-end on this Windows 11 host with a real Windows agent:

- PostgreSQL-backed control plane, migrations, seed.
- Password login, scrypt, lockout/rate limiting, TOTP MFA + recovery codes, encrypted MFA secrets.
- HttpOnly session cookies, CSRF double-submit, immediate session revocation.
- RBAC permissions, users/groups/roles, deny-by-default application access, explicit deny precedence, effective-access preview.
- Application publishing, assignments, schedules, per-assignment policy tightening, instance limits, audit.
- Ed25519 host enrollment, signed agent WebSocket handshake, key pinning, signed short-lived launch tickets.
- Session broker, least-loaded host selection, revocation of active sessions, timeout sweeper.
- Browser portal (Persian-first RTL, English LTR, Lapis/light themes, VibeFarsi components, PWA shell).
- Admin center: overview, users, groups, apps, hosts, sessions, audit, security, reports, settings, monitoring.
- H.264/WebCodecs over the authenticated session WebSocket (secure context + operator-installed ffmpeg), with JPEG fallback, codec metrics and an H.264/JPEG status badge; see `docs/H264_TRANSPORT.md`. The demo exposes HTTPS on `:8443` for WebCodecs; plain HTTP stays JPEG.
- Windows host agent: process launch in a Job Object, app-only window capture with a real Windows Graphics Capture helper (when built) and an honest composited-screen/window fallback, desktop capture path, JPEG frames over authenticated WebSocket, mouse/keyboard input, text clipboard bridge, inventory scan, reconnect.
- Real browser-to-Windows session verified: live Character Map window, 13–17 FPS on this CPU, mouse and keyboard delivered. Evidence in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`.
- Phase 5 media slices: browser audio input/output device selection, host audio loopback and a real microphone monitor are verified over HTTPS (microphone requires a secure context; HTTP audio uses a ScriptProcessor fallback); coturn REST short-lived credential generation and a TURN deployment architecture exist, but no real TURN/TLS/WAN run; branding/custom-domain (`PUBLIC_ORIGIN`)/role editor are integration-tested. Webcam hardware is absent on 2026-12-09; app-level virtual devices, drive redirection, a virtual printer driver and physical multi-display remain BLOCKED. See `docs/HOST_MEDIA.md`, `docs/TURN_DEPLOYMENT.md`, `docs/PHASE5_MEDIA_DEVICES.md`.
- Phase 6 security: explicit pre-attach owner consent for session shadowing is implemented and tested (observer gets no frame before approval; deny/timeout closes); generic OIDC/LDAP is tested only against a mock IdP/fake directory; trusted browsers, read-only Defender/firewall posture and dependency/SBOM scans exist. Gate C is **NOT PASSED**: real Entra/AD, group sync/SCIM/offboarding, independent pentest, multi-user load/soak and F-001 OS isolation remain BLOCKED/release-blocking; F-020 step-up is mitigated (2026-12-09). See `docs/execution/PHASE_6_REPORT_FA.md`, `docs/PHASE6_INTERNAL_SECURITY_REVIEW.md`, `docs/SESSION_SHADOWING_CONSENT.md`.
- Phase 7 release audit: **unsigned release candidate only, NO GA/tag.** The current RC bundle `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09` was built from clean commit `243f54e` (66 files, 353,156,484 bytes on disk, `sha256sum -c` 65/65 OK, SBOM 192 components, 0 advisories; all four Windows binaries `NotSigned`). Lab signing pipeline signed and RFC3161-timestamped a disposable EXE with an untrusted self-signed certificate; delivery EXE/MSI remain `NotSigned` and production signing is BLOCKED. Full suite/browser E2E/typecheck/build, short health load/soak, and encrypted DB backup/restore passed. Clean-VM install/upgrade/rollback, multi-user load/soak, real Entra/AD, independent pentest, TURN/WAN, drive/virtual printer and F-001 remain blockers; F-020 is mitigated by fresh step-up (2026-12-09). See `docs/RELEASE_AUDIT_2026-12-09.md`, `docs/execution/PHASE_7_REPORT_FA.md`, `docs/STABLE_RELEASE_CHECKLIST.md`.
- Automated tests: **933 passing + 3 skipped across 115 files, 0 failed** (`pnpm test`, 752.47 s on 2026-12-11, with the real ffmpeg H.264 test). Chrome Playwright E2E: **accessibility/WCAG 5 passed + 1 gated skip**, **desktop-shell 12/12** (9 existing + Win/Alt+Tab mapping, event-leak guard, drag) with native application chrome and keyboard-accessible native window actions, portal 1/1, mobile QR 3/3. The 2026-12-09 generic E2E run was 20 passed + 4 skipped (Electron 3 and WebAuthn 1 skipped; set `E2E_ELECTRON=1` to run Electron); Electron source 3/3 was last run on 2026-12-07. The 2026-12-07 desktop-shell drift is repaired. The Electron NSIS/portable installers are built but unsigned; real host acceptance remains manual/scripted, not CI.
- **Multi-session authorization notice (user-supplied, 2026-12-20):** `mw-license.md` in the repo root claims a "MICROSOFT WINDOWS — MULTI-SESSION ACCESS AUTHORIZATION" (ref `MS-WIN-RDP-2026-120`, effective 2026-12-20, Windows 10/11, names RDP Wrapper Library). Status **UNVERIFIED** (operator asserts it is official, 2026-12-20; updated Markdown sha256 `e50f29b0…` and a 2-page PDF sha256 `fe03d5cc…` re-checked — PDF was printed from `mw-license.docx` via Microsoft Print to PDF, has no digital signature or images, and cites typed references/`Stephen Well`/`Microsoft Technical Licensing Office` that are not verifiable Microsoft records): it is a third-party Authorization Notice with no Microsoft signature, agreement/CAL ID or licensing-program record, and contradictory wording on additional Windows/RDS rights; it is not accepted as a Microsoft license or licensing evidence until confirmed through a verifiable Microsoft licensing channel. See `docs/LICENSING_REQUIREMENTS.md`.
- Current verified suite: 933 passed + 3 skipped on 2026-12-11 (plus `e2e:device-key` 1 passed); `pnpm audit --prod` (via `scripts/release/audit-prod.mjs`) reports 0 advisories across 260 production entries, and the OSV scan reports 0 advisories across 192 SBOM components (i18next upgraded to 26.3.4 on 2026-12-09); these are point-in-time results, not a maintained CVE guarantee (the supply-chain workflow runs them on push/PR/weekly). The Gate A backup drill (2026-12-08) passed with 1 user / 4 applications / 262 audit / 21 migrations on both sides; the Phase 7 drill (2026-12-09) passed with 3 users / 9 applications / 455 audit / 21 migrations on both sides.

**Do not infer from a UI screen that a feature is real.** RDP, WAN/TURN WebRTC, OS-level isolation, drive redirection, arbitrary application print dialogs, app-level audio/microphone/webcam redirection, WebAuthn, SAML and vendor-specific OIDC claim mapping, full Electron-client parity, host-agent installers and signed updates are not complete. The Phase 5 LAN WebRTC bridge, host webcam/audio preview, local print-to-PDF and server-side shared folders are lab-verified slices with the limits in `docs/PHASE5_MEDIA_DEVICES.md`. Window sessions use a real Windows Graphics Capture helper when it is built, and (since 2026-12-10) full desktop sessions use Windows Graphics Capture monitor capture with a GDI monitor fallback; an **opt-in** DXGI Desktop Duplication 128×128 tile-atlas partial path exists but is not the default and is **not accepted for correctness** (stale regions observed), WGC/DXGI are not OS isolation, and protected/DRM surfaces may fail; the WGC helper now bulk-copies mapped staging memory before hashing/converting (2026-12-10, E-013), lifting the loaded-host motion bench from ~1.3 to 6.36 fps; see `docs/WGC_CAPTURE.md` and `docs/DXGI_DUPLICATION.md`. Generic OIDC SSO (Authorization Code + PKCE) is implemented and tested against a local mock IdP (`docs/OIDC_SSO.md`) but not against a commercial IdP. LDAP/AD simple-bind sign-in (admin config, TLS policy, escaped search, explicit group-to-role mapping, JIT provisioning, local MFA/lockout refusal) is implemented and tested against an injected fake directory client (`docs/LDAP_AD.md`), not against a real AD/Entra domain; Kerberos/WIA and nested groups are not implemented. Server-mediated session file transfer (chunked resumable upload, cancel, capped inert preview, policy enforcement, one-time tokens, agent path confinement and an optional fail-closed external malware/DLP scan hook) is implemented as a tested vertical slice, but it is not drive redirection and ships no built-in antivirus engine; see `docs/FILE_TRANSFER.md`. The Electron shell and its unsigned Windows installers are a partial deliverable, not parity. The host-agent MSI service lifecycle (install, enrollment, connection, stop/start, uninstall) was accepted on one Windows 11 host on 2026-12-07, but the artifact still installs 32-bit from a payload older than its source, and the Session-0 service cannot capture or drive an interactive desktop. The Windows desktop app streams the host's **shared interactive console** (real Explorer/taskbar/Start/apps/input, verified end to end); it is not an isolated per-user session. A private desktop created with `CreateDesktop` stays in the same Windows session, is not the input desktop, and could not be captured (GDI black, WGC `target window is not valid`) on 2026-12-10 (E-014); per-user isolated desktops remain **BLOCKED_EXTERNAL**. A Session-0 session supervisor (WTS discovery, token spawn, mutual-HMAC worker pipe, heartbeat/crash-restart, job orphan control, singleton, 5-min circuit breaker, state-dir ACL) and a real session worker (identity/station/desktop, 64-window enumeration, process snapshot, clipboard availability, bounded capture probe) are implemented and tested in the current user session; secure IPC v2 adds a native pipe guard with an explicit SYSTEM+session-user ACL, mutual HMAC hello, ordered/MAC frames, request correlation/cancel and rate/size limits; the worker now performs real WGC monitor capture and real keyboard/mouse/window operations in its own session over that channel (capture 400x225/6.4 KB, window min/max/restore/move/resize, Alt+Tab; session-guarded; frame/input are capability-gated, supervisor entry defaults both off); browser/control-plane streaming and browser input routing are not attached, the SYSTEM/Session-0 service path and live cross-session denial are unverified (single interactive session), and native pipe client PID binding is pending. Isolation acceptance (E-019): the worker token is Medium/non-elevated/non-AppContainer with Administrators deny-only and no SeDebug, winlogon terminate and SAM/HKLM\SECURITY reads are denied, the public pipe ACL is checked with exact masks (SYSTEM/user ReadWrite, Network/Anonymous deny), and crash/job cleanup is tested; same-user isolation is rejected, private desktop is rejected, and per-user session/multi-user isolation remains BLOCKED. Windows user/session discovery (E-021) ships as a read-only CIM+WTS+registry inventory with host-capability reporting: 7 local accounts/3 sessions measured on this WORKGROUP host, client OS capacity=1/independentSessionSupport=no, `hosts.discover` permission, org-scoped/CSRF/rate-limited/audited endpoints; domain enumeration is IMPLEMENTED_UNVERIFIED and real multi-user capacity remains BLOCKED_EXTERNAL. See E-021 and docs/competitive/parity/desktop/MULTI_USER_*.md. Multi-user session broker (E-022): SID-bound ownership, capability-gated allocation (one shared-console session per client host; a second RDS session is refused until the agent advertises a per-session worker), create/attach/detach/disconnect/reconnect/logoff/recovery APIs, Windows LogonUser credential validation with no stored credentials, migration 025 and 11 unit + 6 integration tests; real two-user execution and Kerberos/NTLM SSO remain BLOCKED/NOT_IMPLEMENTED. Desktop interaction acceptance (E-020): full desktop render/Explorer/multiple windows/Alt+Tab verified on the real host; the Start menu did not open from injected Win/taskbar input (BLOCKED_HOST), published-app window state/reconnect is verified, and real-host clipboard/desktop-reconnect remain unverified under concurrent host use. See `docs/competitive/parity/desktop/` and `docs/KNOWN_LIMITATIONS.md`.

## Repository map

```
apps/api                 Fastify control plane (modular monolith), PostgreSQL, WS gateway
apps/web                 React/Vite portal + admin center, PWA, RTL/LTR
apps/host-agent          Node/TS Windows agent: capture, input, launch, inventory
apps/electron-client     Sandboxed Electron shell + unsigned NSIS/portable packaging
packages/shared          Types, Zod schemas, permissions, access policy, WS protocol
packages/ui              Vendored VibeFarsi components + design tokens (real registry sources)
apps/host-agent/migrations? no — migrations live in apps/api/migrations
tests/unit               Pure policy/crypto/broker/frame tests
tests/integration        Real Postgres + HTTP + WebSocket protocol tests
tests/windows            Opt-in real-Windows tests (gated; not CI)
specs/                   Spec Kit feature specs
docs/                    Architecture, security, operations, traceability, status
research/                TSplus evidence, reference metadata, analysis reports
.project-state/          Persistent execution state
```

## Commands

```powershell
pnpm install
# PostgreSQL must exist. Create databases once:
createdb -U postgres netplus
createdb -U postgres netplus_test
copy .env.example .env   # then change SESSION_SECRET and set a bootstrap password
pnpm db:setup
pnpm dev                 # API :8080 + Vite :5173
pnpm test                # unit + integration (uses netplus_test, destructive reset)
pnpm typecheck
pnpm build
```

Host agent (development):

```powershell
pnpm --filter @netplus/host-agent start -- --server http://127.0.0.1:8080 --token <one-time-token> --name HOST-01 --config .data/agent.json
```

Create the token in Admin → Hosts. The agent stores its Ed25519 private key locally; the server stores only the public key. Never expose plain HTTP to a non-local network without `--allow-http` and a private, authorized network.

Integration tests intentionally **drop the public schema** in `netplus_test`. They refuse to run unless the database name ends in `_test`.

## Security invariants (non-negotiable)

1. Deny by default. No assignment = no launch. Explicit deny beats any allow.
2. Every application launch is authorized server-side using the requesting user, target app/host, schedule and policy. Hiding UI is never enforcement.
3. Launch tickets are Ed25519-signed, short-lived, bound to host/session/app/user, and replay-checked by the agent.
4. The host agent never accepts an arbitrary executable path from the browser or an unauthenticated request.
5. Application-only capture only captures windows belonging to the launched process. It is a privacy/presentation control, **not** an OS isolation boundary.
6. Cookie sessions are HttpOnly + SameSite=Lax; state changes require CSRF header/cookie; bearer/agent authentication is separate.
7. Secrets (passwords, TOTP, host private keys) must never be logged, returned in API responses, committed, or stored in plaintext. MFA secrets are AES-256-GCM encrypted at rest.
8. Every sensitive mutation and every denied launch is audited.
9. Do not add fake production data, mock session paths, fake statistics, or placeholder routes. Tests may use clearly isolated fakes (e.g. `tests/helpers/fake-agent.ts`).

## Design system

VibeFarsi is the mandatory UI system. Components under `packages/ui/src` were fetched from the official MCP (`https://vibefarsi.ir/mcp`) and are owned by this project; provenance is in `docs/UI_COMPONENT_INVENTORY.md`. Theme tokens live in `packages/ui/src/styles/theme.css`. Use logical CSS (`ms`, `me`, `ps`, `pe`), Persian-first copy, Persian digits for display, and never mirror remote desktop pixels.

If VibeFarsi MCP is reachable, fetch components with the official tools (`get_design_rules`, `get_theme`, `search_registry`, `get_component`, `scaffold_page`) before inventing UI. Do not add shadcn as the primary system.

## Spec Kit

Spec Kit 1.4.7 was initialized with the real OpenCode integration (`specify init . --here --integration opencode`), producing `.specify/`, `.opencode/commands/speckit.*`. The constitution and specs under `specs/` are the requirement source of truth. Do not merely fabricate look-alike artifacts; run the actual workflow scripts when generating new features.

## Definition of done

A feature is done only with: real implementation, server-side enforcement where relevant, acceptance criteria, evidence (test log/report/screenshot/real host), documentation, known-limitation disclosure, and updated traceability (`docs/FEATURE_MATRIX.json`, `docs/FEATURE_MATRIX.md`, `docs/REQUIREMENTS_TRACEABILITY.csv`). If blocked, keep it visible as `BLOCKED`/`IN_PROGRESS`, never `COMPLETE`.

## Code navigation (Graphify)

A local Graphify code graph is available. It is AST-only (no docs sent to an LLM) and is gitignored because it is machine-specific:

```powershell
graphify extract . --code-only --out .
graphify cluster-only . --no-viz --no-label
graphify query "Where is session authorization enforced?" --budget 2200
graphify god-nodes --top 12
```

Current snapshot: 2,341 nodes / 6,078 edges / 123 communities. See `docs/CODE_GRAPH.md`. The graph is a navigation aid, not security evidence.

## Persistent state

Update `.project-state/` after every meaningful task. Record the exact next executable action and any new blocker. Do not rewrite completed modules without cause.
