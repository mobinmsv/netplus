# Recording fixes, MFA QR, desktop assignment, Electron Manager and single installer — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking. User explicitly requested direct execution without further questions (native execution).

**Goal:** Fix RDP recording artifacts and seekable duration, add TOTP QR, bind Windows desktops to a chosen Windows account with single-prompt auto-login, replace the host agent launcher with one Electron NetPlus Manager (services/settings/super-admin/host-agent), and ship one unified installer.

**Architecture:** Server-side EBML duration sealing for recorded WebM plus browser canvas reset/finalize; client `qrcode` for MFA; nullable `applications.desktop_user_id` resolved in `createRdpLaunch` with SID conflict guard; module-memory browser credential cache; one Electron app (`apps/desktop-manager`) with sandboxed preload and elevated allowlisted PowerShell helper; one Inno Setup exe (`NetPlus-Setup-x64.exe`) replacing Beta/Server/Host-Agent MSI.

**Tech Stack:** TypeScript/Fastify/PostgreSQL/Zod, React/Vite portal, Vitest, Playwright, Electron (no renderer framework), PowerShell 5.1, Inno Setup 7, WiX removed from release path.

**Spec:** `docs/superpowers/specs/2026-12-23-recording-mfa-desktop-manager-installer-design.md`

## Global Constraints

- Never store/log/return passwords or secrets; auto-login cache is module memory only (no Web Storage/IndexedDB/cookie/server persistence).
- Keep server-side deny-by-default authorization, CSRF on all mutations, audit on sensitive actions, and personal-host owner-only isolation.
- Maintain VibeFarsi RTL/Persian-first UI and existing design tokens/accessible controls.
- Electron: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, CSP, narrow preload IPC, no arbitrary shell, no remote content.
- Keep `installer/windows` single-exe build unsigned and honest; no fake completion claims.
- Update `.project-state/NEXT_ACTION.md`, `MEMORY/PROGRESS.md`, `MEMORY/PENDING.md`, `MEMORY/KNOWN_ISSUES.md`, `AGENTS.md`, evidence doc after verification.

## Review Focus

1. Recording finalize accepts only the launch owner's session with CSRF/policy and handles non-Chrome/truncated WebM without corrupting bytes (fail safe -> keep chunk fallback).
2. Auto-login must clear memory cache on logout/401/password change/auth-user change and clear a rejected Windows credential so the form returns; no secret appears in logs/DOM.
3. Shared desktop must not silently fall back to requester when assigned user deleted/suspended/unsynced; active conflict includes disconnected sessions and avoids races with an advisory lock.
4. Electron manager validates all IPC/service/settings inputs; elevated helper never passes password in argv/log; blocked navigation/new windows.
5. Unified installer preserves `C:\ProgramData\NetPlus` on upgrade while removing old Host Agent MSI/WinSW Session-0 service and shortcuts.

---

### Task 1: Recording ghosting and finite WebM duration

**Files:**
- Create: `apps/api/src/lib/webm-duration.ts`, `tests/unit/webm-duration.test.ts`, `tests/fixtures/media/*.webm` (real Chrome MediaRecorder fixture)
- Modify: `apps/api/src/services/recording.ts`, `apps/api/src/routes/rdp.ts`, `apps/api/src/routes/admin-sessions.ts`, `apps/web/src/lib/api.ts`, `apps/web/src/pages/RdpSessionPage.tsx`, `apps/web/src/pages/admin/AdminSessionsPage.tsx`, `tests/integration/rdp-launch.test.ts`

**Interfaces:**
- `patchWebmDuration(bytes: Uint8Array, durationMs: number): Uint8Array`
- `finalizeRecordingVideo(config, sessionId, durationMs): Promise<{ url: string; bytes: number; chunks: number; durationMs: number; contentType: "video/webm"; finalized: true }>`
- `POST /api/v1/portal/rdp/launches/:id/recording-finalize` body `{ durationMs: number }`
- `listRecordingVideo` result adds `finalized: boolean; durationMs?: number`

- [ ] Add real Chrome MediaRecorder fixture; write failing EBML duration test; implement EBML VINT/Info Duration patch; verify.
- [ ] Add finalize service/route with same cookie+CSRF+session+policy checks as chunks; sealed file preferred; Range serves sealed file; fallback chunks unchanged; reset sealed file on new chunk.
- [ ] Browser: fill capture canvas `#000` before each `drawImage`; track recording duration; invoke finalize on stop; update admin video to use finalized info/download.
- [ ] Tests: integration upload chunks -> finalize -> duration finite patch fixture -> Range 206; existing recording test updated; typecheck; browser check `<video>.duration` finite in Playwright.

### Task 2: MFA setup QR code

**Files:**
- Modify: `apps/web/src/pages/ProfilePage.tsx`, i18n strings if needed
- Create: `tests/e2e/mfa-qr.spec.ts` (mocked profile)

**Interfaces:**
- Use `QRCode.toDataURL(mfaSetup.otpauthUri)` (existing dependency); state `qrDataUrl`/`qrError`; render `<img data-testid="mfa-qr" alt="بارکد QR برای اسکن در برنامهی احراز هویت">` with instructions + manual secret/URI fallback.

- [ ] Add QR effect/render; keep secret/copy/URI and confirmation input.
- [ ] Mocked Playwright test asserts QR data URL renders (naturalWidth>0), secret and URI visible, invalid URI shows fallback message.

### Task 3: Desktop assigned Windows account and transient auto-login

**Files:**
- Create: `apps/api/migrations/030_desktop_assignments.sql`, `apps/web/src/lib/session-credentials.ts`, `tests/unit/session-credentials.test.ts`, `tests/integration/desktop-assignment.test.ts`
- Modify: `packages/shared/src/schemas.ts`, `packages/shared/src/rdp.ts`, `apps/api/src/services/authorization.ts`, `apps/api/src/routes/admin-applications.ts`, `apps/api/src/services/rdp-launch.ts`, `apps/web/src/lib/types.ts`, `apps/web/src/lib/auth.tsx`, `apps/web/src/pages/LoginPage.tsx` (only if needed), `apps/web/src/pages/RdpSessionPage.tsx`, `apps/web/src/pages/admin/ApplicationEditorPage.tsx`, `tests/e2e/*`, existing fixtures.

**Interfaces:**
- Migration: `applications.desktop_user_id uuid NULL REFERENCES users(id) ON DELETE RESTRICT`; `rdp_launches.windows_user_id uuid NULL REFERENCES users(id) ON DELETE RESTRICT` (record run-as user).
- `RdpLaunchResponse.credentialHint`: `{ username, domain, isOwnAccount: boolean }`.
- `session-credentials.ts`: `rememberPortalPassword(userId, password)`, `recallPortalPassword(userId)`, `rememberWindowsPassword(key, password)`, `recallWindowsPassword(key)`, `forgetWindowsPassword(key)`, `clearSessionCredentials()`; memory-only with expiry (e.g. 30 min) and no Web Storage.

- [ ] Migration + schemas + API validation (`desktopUserId` uuid null; reject for application; verify same org/active).
- [ ] Launch: resolve assigned user account; fail closed `DESKTOP_ASSIGNED_USER_UNAVAILABLE`/`WINDOWS_DESKTOP_ACCOUNT_NOT_SYNCED`; advisory lock host+SID; conflict check across requested/launching/running/disconnected -> 409 `WINDOWS_DESKTOP_IN_USE`; store windows_user_id/windows_sid/metadata; RAIL unchanged; credentialHint.isOwnAccount.
- [ ] App editor: desktop-only assigned user Combobox; list/display; load org users; types.
- [ ] AuthProvider remember portal password after password/directory login; clear on logout/401; clear on password change.
- [ ] RdpSessionPage auto-connect using cached own-account password or cached assigned Windows password (key `domain\\username` lower); auto indicator + manual fallback; on auth failure clear cached key and show form; manual submit caches password; credential form copy for assigned account.
- [ ] Tests: unit session-credentials (no storage); integration desktop launch assigned account / RAIL unchanged / conflict 409 / inactive assigned fail; Playwright auto-login full flow + reload fallback + shared desktop first prompt then cached.

### Task 4: Electron NetPlus Manager and helper

**Files:**
- Create: `apps/desktop-manager/package.json`, `apps/desktop-manager/main.cjs`, `apps/desktop-manager/preload.cjs`, `apps/desktop-manager/renderer/{index.html,styles.css,app.js,icon.svg}`, `apps/desktop-manager/scripts/stage.mjs`, `installer/windows/scripts/manager-helper.ps1`, `tests/unit/desktop-manager-helper.test.ts` (or parser/allowlist tests), e2e/unit for renderer if practical.
- Modify: `package.json`/`pnpm-workspace.yaml` (electron devDependency if needed), `installer/windows/src/bootstrap.ts` (commands `--list-super-admins`, `--reset-super-admin ... --clear-mfa --clear-passkeys`), `installer/windows/scripts/install-server.ps1` if bootstrap install path needed.
- Electron app product name `NetPlus Manager`; package build copies electron dist + `resources/app` (no asar) to `apps/desktop-manager/dist/stage/manager`; main handles `--autostart`/`--stop` headless modes.

**Interfaces:**
- Preload exposes `window.netplusManager`: `getState()`, `serviceAction(name, action)`, `listSuperAdmins()`, `resetSuperAdmin(input)`, `getServerSettings()`, `applyServerSettings(input)`, `agentStatus()`, `agentPair({serverUrl,name})`, `agentStart()`, `agentStop()`, `setAutostart(enabled)`, `openLogs()`, `onState(cb)`.
- Helper CLI: `manager-helper.ps1 -Action status|service|settings-get|settings-apply|admin-list|admin-reset|agent-autostart|agent-stop -PayloadFile <json> -ResultFile <json>` with allowlists, elevation via Electron main `Start-Process -Verb RunAs -Wait`; password payload via restricted temp file deleted after.
- Bootstrap reset: full reset transaction (password hash, active, unlock, session_epoch+1 + revoke sessions, delete TOTP/recovery/passkeys/trusted devices/challenges, audit `super_admin.reset`).

- [ ] Add Electron app package/renderer/main/preload; polish Persian RTL UI with tabs Services / Server Settings / Super Admin / Host Agent; status polling; logs panel; pairing flow; confirm dialogs; accessible controls.
- [ ] Implement helper + bootstrap commands; test bootstrap helper list/reset integration; test helper allowlist/settings validation (PowerShell parser + unit where possible).
- [ ] Implement agent control parity (config/DPAPI paths, start/stop/pair, autostart task creation `NetPlusManager.exe --autostart`, legacy HKCU Run/Startup removal).
- [ ] Install electron dependency, stage manager, test main process smoke (`electron --version`/headless check) and renderer via Playwright/static if feasible.

### Task 5: Single Inno Setup installer + legacy cleanup

**Files:**
- Create: `installer/windows/NetPlus-Setup.iss`
- Modify: `installer/windows/build-installers.ps1`, `installer/windows/scripts/install-server.ps1`, `uninstall-server.ps1`, `tests/unit/install-server-script.test.ts`, docs/README/manifests; remove/replace old `NetPlus-Beta.iss`, `NetPlus-Server.iss`, `NetPlus-HostAgent.wxs` references/artifacts.

**Interfaces:**
- One output `installer/windows/NetPlus-Setup-x64.exe` with components `server` and `hostagent` (both default), Manager installed with either; `[Run]` runs server setup only when server component selected; host-agent only skips server setup; shortcuts.
- Legacy cleanup: detect old Host Agent MSI dir/service (`NetPlusHostAgent` WinSW), stop/remove service/shortcuts, preserve `%LOCALAPPDATA%\NetPlus\agent`; preserve `C:\ProgramData\NetPlus`; update old Scheduled Task action to Manager path.

- [ ] Write unified Inno script + component selection + manager/agent shortcuts + uninstall tasks.
- [ ] Update build-installers.ps1 to build/stage API/web/host-agent/Manager once, emit only single exe (+checksums/manifest), remove old artifact build branches; update script tests/parser.
- [ ] Build single installer; verify file exists, SHA256, PowerShell parser; keep signing honest (unsigned).

### Task 6: Verification, live deploy and docs

- [ ] `pnpm -r typecheck`; unit/integration tests on disposable PG cluster (fresh cluster; avoid hanging foreground postgres); Playwright mocked tests against rebuilt frontend.
- [ ] Build API/web/host-agent/Manager; package Manager; build unified installer.
- [ ] Hot-patch live host (backup first): API/web/agent/Manager/scripts; update scheduled task to Manager path, register `NetPlusHostAgent` task; restart agent; verify online + health + live picker/folder + settings API via Manager helper; verify no legacy Run/shortcut/service conflict.
- [ ] Update evidence doc `docs/evidence/recording-desktop-manager-2026-12-23.md`, project-state and AGENTS.md; state untested items honestly (clean VM, signing, real RDP move-window/print/mic/audio, installer upgrade on VM, real Electron GUI on VM).
