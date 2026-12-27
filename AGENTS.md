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
- Phase 6 security: explicit pre-attach owner consent for session shadowing is implemented and tested (observer gets no frame before approval; deny/timeout closes); generic OIDC/LDAP is tested only against a mock IdP/fake directory; trusted browsers, read-only Defender/firewall posture and dependency/SBOM scans exist. Gate C is **NOT PASSED**: real Entra/AD, group sync/SCIM/offboarding, independent pentest, licensed load/soak and F-001 OS isolation remain BLOCKED/release-blocking; F-020 step-up is mitigated (2026-12-09). See `docs/execution/PHASE_6_REPORT_FA.md`, `docs/PHASE6_INTERNAL_SECURITY_REVIEW.md`, `docs/SESSION_SHADOWING_CONSENT.md`.
- Phase 7 release audit: **unsigned release candidate only, NO GA/tag.** The current RC bundle `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09` was built from clean commit `243f54e` (66 files, 353,156,484 bytes on disk, `sha256sum -c` 65/65 OK, SBOM 192 components, 0 advisories; all four Windows binaries `NotSigned`). Lab signing pipeline signed and RFC3161-timestamped a disposable EXE with an untrusted self-signed certificate; delivery EXE/MSI remain `NotSigned` and production signing is BLOCKED. Full suite/browser E2E/typecheck/build, short health load/soak, and encrypted DB backup/restore passed. Clean-VM install/upgrade/rollback, licensed RDS load/soak, real Entra/AD, independent pentest, TURN/WAN, drive/virtual printer and F-001 remain blockers; F-020 is mitigated by fresh step-up (2026-12-09). See `docs/RELEASE_AUDIT_2026-12-09.md`, `docs/execution/PHASE_7_REPORT_FA.md`, `docs/STABLE_RELEASE_CHECKLIST.md`.
- Automated tests: **933 passing + 3 skipped across 115 files, 0 failed** (`pnpm test`, 752.47 s on 2026-12-11, with the real ffmpeg H.264 test; this predates the 2026-12-23 Electron retirement, which removed `tests/unit/electron-updater.test.ts` (5 tests) and the gated `tests/e2e/electron.spec.ts`). Chrome Playwright E2E: **accessibility/WCAG 5 passed + 1 gated skip**, **desktop-shell 12/12** (9 existing + Win/Alt+Tab mapping, event-leak guard, drag) with native application chrome and keyboard-accessible native window actions, portal 1/1, mobile QR 3/3. The 2026-12-09 generic E2E run was 20 passed + 4 skipped (Electron 3 and WebAuthn 1 skipped; the Electron gated spec is now removed, set `E2E_ELECTRON=1` no longer applies). The 2026-12-07 desktop-shell drift is repaired.
- Current verified suite: 933 passed + 3 skipped on 2026-12-11 (plus `e2e:device-key` 1 passed); `pnpm audit --prod` (via `scripts/release/audit-prod.mjs`) reports 0 advisories across 260 production entries, and the OSV scan reports 0 advisories across 192 SBOM components (i18next upgraded to 26.3.4 on 2026-12-09); these are point-in-time results, not a maintained CVE guarantee (the supply-chain workflow runs them on push/PR/weekly). The Gate A backup drill (2026-12-08) passed with 1 user / 4 applications / 262 audit / 21 migrations on both sides; the Phase 7 drill (2026-12-09) passed with 3 users / 9 applications / 455 audit / 21 migrations on both sides.

- Recording/Manager/unified installer slice (2026-12-23): capture canvas cleared black before each frame + server WebM EBML duration finalize/Range streaming; MFA setup QR from otpauth URI; migration 030 shared Windows desktop assigned user (`applications.desktop_user_id`) with fail-closed account checks and host+SID active conflict guard (`WINDOWS_DESKTOP_IN_USE`), RAIL unchanged; memory-only auto-login credential cache (own portal password or once-per-tab assigned desktop Windows password, no persistence); Electron NetPlus Manager (`apps/desktop-manager`, services/settings/super-admin/host-agent, sandboxed preload, elevated allowlisted helper, bootstrap list/reset super-admin); launcher scheduled task now runs `C:\Program Files\NetPlus\manager\NetPlusManager.exe --autostart` (interactive/highest) with legacy WinForms launcher removed; unified `installer/windows/NetPlus-Setup-x64.exe` (386,243,813 B sha256 `46b0db04…`, unsigned, single `server`/`hostagent` component installer replacing Beta/Server/MSI) with working-tree staging and legacy Session-0 agent cleanup. Verified: typecheck all workspaces; unit 18 (webm 5, credentials 3, capture 1, host-folders 9); integration 19 (rdp-launch 8, desktop-assignment 2, host-folders 9); Playwright mocked 16 (mfa 1, auto-login 2, rdp 9, wasm 1, shared-files 3); Manager Electron Playwright smoke; live deploy (`index-DNqBH8aY.js`, API `1f610ecf…`, host online/picker 200, helper service restart + admin-list, scheduled task result 0). Not verified: clean/legacy VM unified install/upgrade/uninstall, real RDP recording/shared desktop/auto-login/RAIL visuals, real UAC settings-apply/admin-reset clicks, full suite/E2E, signing, RDS/CAL, TURN/WAN, pentest; `tempadmin` remains for user checks. Evidence: `docs/evidence/recording-desktop-manager-2026-12-23.md`.
- RDP Wrapper auto-install + organization-host pairing (2026-12-25): custom installer full/host-agent modes auto-check/install/verify RDP Wrapper (`-Status` before/after; fixed registry ACL/idempotency); admin/managers pairing (hosts.enroll) always organization scope, admins see only organization action, own personal host can convert on re-pair; live MOBIN org, API/web/scripts hot-patched, services repaired. Final `NetPlus-Setup-x64.exe` 362,648,064 B sha256 `3c7b085e7364d64b5df055b24722eb4a07bf20f94d0a40c4ce790ec6fdffdc35` version 0.1.0-beta.5 NotSigned; RDP Wrapper live before/after verified; unit 3 + integration 7 pass; typecheck pass. Evidence: `docs/evidence/recording-desktop-manager-2026-12-23.md`.
- RDP language indicator + image-only fullscreen (2026-12-28): `RdpSessionPage.tsx` now shows an `English`/`فارسی` badge toggled once per `Alt+Shift` chord and starts the remote session with the matching RDP `keyboard_layout` (`0x409`/`0x429`; layout detected from browser when available, else `en`); removed the local typed-character/localStorage guess. Added fullscreen for desktop and RAIL with all chrome (header, notices, print outputs, RAIL toolbar, badge) hidden and only the remote image shown; Esc/disconnect exits, ResizeObserver refits the canvas, CSS `:fullscreen` fallback hides non-stage children. Verified typecheck, unit 4 (`tests/unit/input-language.test.ts`), web build, local Playwright against the real remote host (RAIL + desktop), and real remote Windows 10 Edge RAIL (initial `a` typed as Latin with badge English; after `Alt+Shift` badge فارسی and `a` typed as `ش`; fullscreen image-only, Esc restored). Hot-patched installed remote web `dist` with backups (`index-DL9GnTBm.js` sha256 `1c5171b0…`, `index-BGiJDiLt.css`, chunk `ironrdp-master-BCcDfDhm.js`); installer not rebuilt. Limits: two-state client-side tracking (no `LanguageImeInfo` push), stale `netplustest` sessions still need manual logoff between launches, full suite/E2E not rerun. Evidence: `docs/evidence/rdp-language-fullscreen-2026-12-28.md`.
- Windows 10 RDP Wrapper status fix (2026-12-27): `install-rdpwrap.ps1` checks `termsrv.dll` build prefix in addition to OS `CurrentBuild` (fixing Windows 10 19045 false negative where termsrv is 19041.x); prints termsrv version. Verified AST, live Win11 `-Status`, simulated Win10 INI match, unit 6, typecheck. Final `NetPlus-Setup-x64.exe` 362,654,720 B sha256 `6cd7cdcb5aa0af3f4b9e8796946fece50dc93e205b098b2fcc281530da9ba6cd` version `0.1.0-beta.7` NotSigned; GitHub release `v0.1.0-beta.7`. Evidence: `docs/evidence/recording-desktop-manager-2026-12-23.md`.
- Installer missing-script fix (2026-12-27): staged `embedded-scripts.cjs` now carries both PowerShell scripts; installer materializes them under `%LOCALAPPDATA%\NetPlus\installer\scripts` (does not depend on loose extracted `.ps1` files), temp cleanup checks for a running installer, version `0.1.0-beta.6`. Verified typecheck, unit 6 (including missing-scripts harness), bootstrapper extraction and Electron UI launch. Final `NetPlus-Setup-x64.exe` 362,654,720 B sha256 `3163f6a803877e35f84a3974d87466fda9fe18955c9d2acb3228694604605789` NotSigned; GitHub release `v0.1.0-beta.6`. Evidence: `docs/evidence/recording-desktop-manager-2026-12-23.md`.
- Email removal + custom Electron installer (2026-12-23): removed email fields and SMTP/email notifications from API/web/Manager/installer/bootstrap; username-only login/bootstrap (migration 031 strips notification email settings and makes legacy `users.email` optional, legacy internal columns unexposed); OIDC username claim with no email auto-link, LDAP no email attribute, webhook-only notifications. Replaced Inno with frameless Electron HTML Paper wizard + browse buttons for install/data/cert/key paths + elevated `install-payload.ps1` + native C# bootstrapper (Windows tar extraction). Final `installer/windows/NetPlus-Setup-x64.exe` 362,648,064 B sha256 `3c7b085e7364d64b5df055b24722eb4a07bf20f94d0a40c4ce790ec6fdffdc35` NotSigned. Verified typecheck/builds, unit 64, targeted integration 57, installer UI Playwright smoke, host-only install+uninstall smoke, bootstrapper extraction/launch; clean-VM/full suite/live deploy not rerun. Evidence: `docs/evidence/recording-desktop-manager-2026-12-23.md`.
- RDP feature slice (2026-12-23): browser WebM chunk recording + admin `<video>`/Range playback (legacy frames converted to WebM in browser); policy-gated RDP audio output, NetPlus PDF print-job bytes download, host-speaker microphone fallback side-channel, chat in `session_events`, WebRTC `/ws/call` signaling; redesigned `/files` and `/admin/shared-files` with host folder picker route (`host.folders.request/result`) and read-only "NetPlus Shared" virtual RDP drive; upload-based branding/icon controls; IronRDP WASM rebuilt for transparent RAIL backgrounds; launcher autostart migrated to logon Scheduled Task `NetPlusHostAgent` (`Highest`, `Interactive`). Verified: typecheck, unit 14, integration 17 (`rdp-launch` 8 incl. recording/chat/call signaling, `host-folders` 9), builds, mocked Playwright 12 (`rdp-ironrdp-page` 9, `shared-files` 2, `rdp-wasm-smoke` 1), live hot-patch (API `4fbff196…`, web `index-1KxCXaWv.js`, agent `d16a3dbf…`, launcher `d79df299…`), health 200, live picker against real agent (200 with entries), scheduled task started agent and host online. Not verified live: moved-window RAIL visuals, in-session recording/audio/print/mic/drive, real call media/TURN, branding save; installers not rebuilt; full suite/E2E, clean-VM, signing, RDS/CAL, pentest, F-001 and `tempadmin` cleanup remain open. Evidence: `docs/evidence/rdp-features-2026-12-23.md`.

**Do not infer from a UI screen that a feature is real.** RDP, WAN/TURN WebRTC, OS-level isolation, drive redirection, arbitrary application print dialogs, app-level audio/microphone/webcam redirection, WebAuthn, SAML and vendor-specific OIDC claim mapping, host-agent installers and signed updates are not complete. The Electron desktop client was retired on 2026-12-23 (`apps/electron-client`, its tests, installers and release-pipeline entries removed); the browser portal/PWA is the sole client path. The Phase 5 LAN WebRTC bridge, host webcam/audio preview, local print-to-PDF and server-side shared folders are lab-verified slices with the limits in `docs/PHASE5_MEDIA_DEVICES.md`. Window sessions use a real Windows Graphics Capture helper when it is built, and (since 2026-12-10) full desktop sessions use Windows Graphics Capture monitor capture with a GDI monitor fallback; an **opt-in** DXGI Desktop Duplication 128×128 tile-atlas partial path exists but is not the default and is **not accepted for correctness** (stale regions observed), WGC/DXGI are not OS isolation, and protected/DRM surfaces may fail; the WGC helper now bulk-copies mapped staging memory before hashing/converting (2026-12-10, E-013), lifting the loaded-host motion bench from ~1.3 to 6.36 fps; see `docs/WGC_CAPTURE.md` and `docs/DXGI_DUPLICATION.md`. Generic OIDC SSO (Authorization Code + PKCE) is implemented and tested against a local mock IdP (`docs/OIDC_SSO.md`) but not against a commercial IdP. LDAP/AD simple-bind sign-in (admin config, TLS policy, escaped search, explicit group-to-role mapping, JIT provisioning, local MFA/lockout refusal) is implemented and tested against an injected fake directory client (`docs/LDAP_AD.md`), not against a real AD/Entra domain; Kerberos/WIA and nested groups are not implemented. Server-mediated session file transfer (chunked resumable upload, cancel, capped inert preview, policy enforcement, one-time tokens, agent path confinement and an optional fail-closed external malware/DLP scan hook) is implemented as a tested vertical slice, but it is not drive redirection and ships no built-in antivirus engine; see `docs/FILE_TRANSFER.md`. The host-agent MSI service lifecycle (install, enrollment, connection, stop/start, uninstall) was accepted on one Windows 11 host on 2026-12-07, but the artifact still installs 32-bit from a payload older than its source, and the Session-0 service cannot capture or drive an interactive desktop. The Windows desktop app streams the host's **shared interactive console** (real Explorer/taskbar/Start/apps/input, verified end to end); it is not an isolated per-user session. A private desktop created with `CreateDesktop` stays in the same Windows session, is not the input desktop, and could not be captured (GDI black, WGC `target window is not valid`) on 2026-12-10 (E-014); per-user isolated desktops remain **BLOCKED_EXTERNAL** on Windows Server RDS + CALs or VMs. A Session-0 session supervisor (WTS discovery, token spawn, mutual-HMAC worker pipe, heartbeat/crash-restart, job orphan control, singleton, 5-min circuit breaker, state-dir ACL) and a real session worker (identity/station/desktop, 64-window enumeration, process snapshot, clipboard availability, bounded capture probe) are implemented and tested in the current user session; secure IPC v2 adds a native pipe guard with an explicit SYSTEM+session-user ACL, mutual HMAC hello, ordered/MAC frames, request correlation/cancel and rate/size limits; the worker now performs real WGC monitor capture and real keyboard/mouse/window operations in its own session over that channel (capture 400x225/6.4 KB, window min/max/restore/move/resize, Alt+Tab; session-guarded; frame/input are capability-gated, supervisor entry defaults both off); browser/control-plane streaming and browser input routing are not attached, the SYSTEM/Session-0 service path and live cross-session denial are unverified (single interactive session), and native pipe client PID binding is pending. Isolation acceptance (E-019): the worker token is Medium/non-elevated/non-AppContainer with Administrators deny-only and no SeDebug, winlogon terminate and SAM/HKLM\SECURITY reads are denied, the public pipe ACL is checked with exact masks (SYSTEM/user ReadWrite, Network/Anonymous deny), and crash/job cleanup is tested; same-user isolation is rejected, private desktop is rejected, and per-user session/multi-user isolation is BLOCKED on RDS/VM. Windows user/session discovery (E-021) ships as a read-only CIM+WTS+registry inventory with host-capability reporting: 7 local accounts/3 sessions measured on this WORKGROUP host, client OS capacity=1/independentSessionSupport=no, `hosts.discover` permission, org-scoped/CSRF/rate-limited/audited endpoints; domain enumeration is IMPLEMENTED_UNVERIFIED and real multi-user/RDS CAL capacity remains BLOCKED_EXTERNAL. See E-021 and docs/competitive/parity/desktop/MULTI_USER_*.md. Multi-user session broker (E-022): SID-bound ownership, capability-gated allocation (one shared-console session per client host; a second RDS session is refused until the agent advertises a per-session worker), create/attach/detach/disconnect/reconnect/logoff/recovery APIs, Windows LogonUser credential validation with no stored credentials, migration 025 and 11 unit + 6 integration tests; real two-user/RDS execution and Kerberos/NTLM SSO remain BLOCKED/NOT_IMPLEMENTED. Desktop interaction acceptance (E-020): full desktop render/Explorer/multiple windows/Alt+Tab verified on the real host; the Start menu did not open from injected Win/taskbar input (BLOCKED_HOST), published-app window state/reconnect is verified, and real-host clipboard/desktop-reconnect remain unverified under concurrent host use. See `docs/competitive/parity/desktop/` and `docs/KNOWN_LIMITATIONS.md`.

## UX simplification and personal hosts (2026-12-21)

- Researched admin/remote-access UX patterns (`docs/UX_RESEARCH_2026-12-21.md`) and documented the
  redesign (`docs/superpowers/specs/2026-12-21-personal-hosts-ux-redesign-design.md`,
  `docs/PERSONAL_HOSTS_AND_UX_REDESIGN.md`; evidence `docs/evidence/ux-redesign-2026-12-21.md`).
- Migration 029 adds `hosts.owner_user_id`. Any active portal account can approve one-click
  pairing (`/pair/:id`) as its own computer (fresh step-up, CSRF, audited); admins with
  `hosts.enroll` can approve organization hosts (inline on `/admin/hosts` or on `/pair/:id`).
  Legacy token/pairing admin APIs remain for automation. Hostname hijacking / cross-owner
  re-pairing is rejected.
- Host connect (`hello`) now automatically reconciles RDP state, Windows accounts and an
  application inventory scan; manual scan is a recovery action only. Personal hosts are only
  usable by their owner; login + personal-only reauth sync provision the owner's Windows account
  there; launches prefer the owner's ready personal host.
- Portal adds `/computers` («رایانه‌های من»); hosts/applications/sessions/users/audit lists use
  server search + pagination; Windows accounts/groups/roles have search; `Combobox` (accessible
  searchable picker) is used in the application editor; `AppIcon` falls back to recognizable app
  glyphs. Admin sidebar removes pairing and Windows-accounts destinations from primary nav.
- PowerShell onboarding was removed from the web UI and replaced by the guided installer +
  browser pairing dialog. Installer sources compile a native WinForms launcher
  (`installer/windows/launcher/NetPlusHostAgentLauncher.cs`) and Start Menu/uninstall entries
  point at it. The `0.1.0-beta.2` Beta Setup and Host Agent MSI were rebuilt (unsigned), and
  the Beta was clean-upgraded and installed globally on the lab host: previous app payloads,
  stale services/shortcuts and the older separate Server install were removed while
  `C:\ProgramData\NetPlus` was preserved and migrated (9 → 29 migrations; users 1, applications
  13, hosts 1, sessions 37, audit 1564 unchanged; active `SESSION_SECRET` preserved;
  pre-upgrade `pg_dump` backup kept; `install-result.json` `ok`). Services point to
  `C:\Program Files\NetPlus`; LAN HTTP `:8080` verified on `MOBIN`/`192.168.1.14`; the old
  manual `:8080` demo process was stopped. Evidence: `docs/evidence/install-upgrade-2026-12-21.md`.
  GUI/clean-VM acceptance and signing remain open; Server Setup was not rebuilt.
- **Electron desktop client retired (2026-12-23):** `apps/electron-client`, the
  Electron NSIS/portable packaging, the Electron E2E/updater tests, Docker build
  reference, installer/release script copy rules and the matrix row (REF-017 now
  NOT_APPLICABLE) were removed. The browser portal/PWA is the sole client path;
  no native desktop shell is planned or claimed.
- **Design/UX review + monitoring fix (2026-12-23):** calm, legible workspace
  direction (VibeFarsi tokens preserved): readable 13/15/17px scale, 4px spacing grid,
  icon-brand glyph, redesigned sign-in with password visibility toggle, portal
  quick-start guide and clearer app/session cards, personal-computers onboarding,
  icon stat cards, skeleton loading, friendly error/empty panels, plain-language
  monitoring capability labels, profile MFA dialog. Fixed monitoring page always
  erroring (`/api/v1/health` 404 and LAN `/metrics` 403): added health API alias and
  authenticated `GET /api/v1/admin/monitoring/metrics` gated by `users.read` while
  keeping public `/metrics` loopback/token-protected. Evidence:
  `docs/DESIGN_REVIEW_2026-12-23.md`; 16 mocked Playwright tests pass; real-server
  axe E2E 6 passed + 1 skipped with 0 serious/critical across 17 routes; targeted
  monitoring integration 2/2, retry of 3 timed-out integration files 9/9. Full
  single all-green suite and clean-VM/signing remain open.
- Per-host app presence: the host agent only registers/reports RemoteApp entries whose
  executable exists on that host, so launches only select hosts where the app is installed
  (`REMOTEAPP_NOT_READY` otherwise). RDP launch responses include `hostName`; the credential
  page shows the fixed Windows account and host and collects only the Windows password.
- Verified: `pnpm -r typecheck`; `pnpm --filter @netplus/web build`; 8 targeted unit/integration
  files (28 passed) then 4 targeted files (16 passed, including per-host RemoteApp presence and
  `hostName`); 13 mocked Playwright tests against the installed frontend; 17-route axe sweep on
  a disposable real API with 0 serious/critical WCAG 2.2 A/AA violations. Full unit/integration
  suite and clean-VM acceptance not re-run.

## Repository map

```
apps/api                 Fastify control plane (modular monolith), PostgreSQL, WS gateway
apps/web                 React/Vite portal + admin center, PWA, RTL/LTR
apps/host-agent          Node/TS Windows agent: capture, input, launch, inventory
apps/electron-client     REMOVED 2026-12-23 (desktop client retired; portal/PWA is the sole client)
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
10. You can patch Windows licensing/session limits or bypass OS security.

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
