# RDP-first foundation acceptance — 2026-12-21

Environment: Windows 11 host `MOBIN`, RDP listener `127.0.0.1:3389`, RDP Wrapper AppServer mode,
leaf certificate SHA-256
`26bb81b45a45ae0efb89b293888a18e05091a09b697fa7d6d4d453e6274b1d4`. A fresh disposable
PostgreSQL 16 instance (`127.0.0.1:55439`) was used because the machine's long-running system
cluster showed severe loopback stalls during this session. API `127.0.0.1:8089` built from this
tree with `RDP_GATEWAY_ENABLED=true`, no `RDP_ALLOWED_TARGETS` and no manual RDP targets; host
agent `WIN-LAB-RDP` started elevated (`--isolation off`) from the built `apps/host-agent`.
Passwords, tickets and administrative cookies are omitted from this evidence.

## Host report and automatic RemoteApp synchronization

`GET /api/v1/admin/hosts/:id/rdp-readiness`:

```json
{
  "hostId": "8669c6d7-ce42-4c90-a29d-98f2250f9b1b",
  "online": true,
  "address": "127.0.0.1",
  "port": 3389,
  "certificateSha256": "26bb81b45a45ae0efb89b293888a18e05091a09b697fa7d6d4d453e6274b1d4",
  "managementElevated": true,
  "remoteAppSyncOk": true,
  "remoteAppSyncedPaths": ["C:\\Windows\\System32\\charmap.exe", "C:\\Windows\\System32\\notepad.exe"],
  "remoteAppSyncError": null,
  "rdpError": null,
  "rdpReady": true,
  "remoteAppReady": true
}
```

Registry read-back for the automatically managed Notepad entry (no manual key creation):

```
HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Terminal Server\TSAppAllowList\Applications\NetPlus_fccba64e-ba8d-4199-a947-41d6d23d1e8d
    Name    REG_SZ    Notepad
    Path    REG_SZ    C:\Windows\System32\notepad.exe
    IconPath    REG_SZ    C:\Windows\System32\notepad.exe
    IconIndex    REG_DWORD    0x0
    CommandLineSetting    REG_DWORD    0x0
    ShowInTSWA    REG_DWORD    0x1
```

## Automatic Windows account and lifecycle

- Creating portal user `labuser` through `POST /api/v1/admin/users` created local account `labuser`
  on `WIN-LAB-RDP`: SID `S-1-5-21-1594837261-1229612363-3615011590-1015`, domain `MOBIN`, local,
  enabled, groups `Users` + `Remote Desktop Users`. The API/agent logs contained zero occurrences of
  the password.
- Windows `LogonUser` verification:
  - initial password → `LOGON_OK`;
  - `POST /api/v1/auth/change-password` → `windowsSync {"synced":1,"failed":[]}`, new password
    `LOGON_OK`, previous password `LOGON_FAIL 1326`;
  - admin `POST /api/v1/admin/users/:id/reset-password` → `windowsSync {"synced":1,"failed":[]}`,
    generated temporary password `LOGON_OK`, previous password `LOGON_FAIL 1326`;
  - `PATCH /api/v1/admin/users/:id {"status":"suspended"}` → `windowsSync {"synced":1,"failed":[]}`,
    host account `enabled:false`, `LOGON_FAIL 1331` (account disabled);
  - `PATCH ... {"status":"active"}` → `windowsSync {"synced":1,"failed":[]}`, host account
    `enabled:true`, `LOGON_OK`.

## Launch API and wallpaper

- RAIL launch (`Character Map`, then `Notepad`): `201`, `mode:"remoteapp"`, destination
  `127.0.0.1:3389`, `remoteApp.program` from the application row, `credentialHint`
  `{username:"labuser", domain:"MOBIN"}`, `wallpaperUrl` present, no password in response.
- Desktop launch: `201`, `mode:"desktop"`, destination `127.0.0.1:3389`, no `remoteApp`, no
  `wallpaperUrl`.
- Wallpaper endpoint, before the profile existed: `200 image/jpeg` 1,602,752 bytes (default
  `img0.jpg` fallback), `cache-control: private, max-age=300`. After first logon:
  `200 image/jpeg` 178,175 bytes (user `TranscodedWallpaper`), ETag
  `"7b8fa30b1d7d1097597d233e2ad759f996de33439e0616efe0f8c169e7ffe771"`, conditional request with
  that ETag → `304`. Foreign user → `404`; desktop launch wallpaper request → `404
  WALLPAPER_UNAVAILABLE`.

## Browser acceptance (real Chrome, headless, against API `:8089`)

- RAIL Notepad over host wallpaper: connected as `labuser`, real Notepad window rendered with the
  Windows 11 wallpaper visible around it; canvas pixel samples at the corners `[0,0,0,0]`
  (transparent) and inside the Notepad window `[249,249,249,255]` (opaque). Screenshots:
  `09-rail-wallpaper-notepad.png`, `10-rail-wallpaper-typed.png` (text typed through the canvas).
- Toolbar: minimize → window title showed `(کمینه)` (`11-rail-wallpaper-minimized.png`); restore →
  normal window (`12-rail-wallpaper-restored.png`); maximize → window covered the canvas
  (`13-rail-wallpaper-maximized.png`); relaunch added more RAIL windows
  (`14-rail-wallpaper-relaunched.png`). `بستن` on a modified Notepad document raised the real
  Windows "save changes" prompt (app-level prompt, not bypassed).
- Desktop RDP mode: full RDP desktop rendered opaque with no wallpaper layer
  (`15-desktop-rdp-mode.png`; fresh Windows profile showed Windows' first-logon privacy screen).
- Admin UI: Users page (`16-admin-users-windows-sync.png`) showed `WIN-LAB-RDP: labuser` with
  `همگام` and Windows password version; Hosts page (`17-admin-hosts-rdp-readiness.png`) showed
  `RDP: آماده 127.0.0.1:3389`, `عامل: Elevated`, `RemoteApp: همگام (۲)` and certificate prefix;
  Portal page (`18-portal-rdp-tiles.png`).

## Automated verification

- Mocked Playwright (`E2E_BASE_URL=http://127.0.0.1:4173`):
  `tests/e2e/rdp-ironrdp-page.spec.ts` + `tests/e2e/portal-multi-session.spec.ts` → **8 passed**;
  full default mocked run `pnpm exec playwright test` → **9 passed, 36 skipped** (retired legacy
  specs skipped explicitly; gated specs skipped without env).
- Focused suites (all pass after the two harness fixes below):
  `tests/unit/rdp-foundation-contracts.test.ts` (3), `tests/unit/host-management.test.ts` (4),
  `tests/unit/host-rdp.test.ts` (4), `tests/unit/windows-provisioning.test.ts` (1),
  `tests/integration/windows-provisioning.test.ts` (6), `tests/integration/rdp-launch.test.ts` (4),
  `tests/transport/rdp-cleanpath-auth.test.ts` (5), `tests/transport/rdp-route.test.ts` (4),
  `tests/integration/updates.test.ts` + `tests/integration/multi-monitor.test.ts` (22).
- Full repository suite (`pnpm test`, disposable PostgreSQL):
  - Run 1: **984 passed + 3 skipped**, 2 failed: `updates.test.ts` used a generated email local
    part longer than the new Windows-username limit (20 chars), and the legacy test-launch shim
    accepted a string `monitorId` instead of returning the old 400 `BAD_REQUEST`. Both were test
    harness issues, fixed; the focused rerun of those two files passed 22/22.
  - Run 2: **981 passed + 3 skipped**, 5 failed in 3 unrelated network suites
    (`smtp-sink.test.ts`, `smtp-transport.test.ts`, `supervisor-bridge.test.ts`) with loopback
    timeouts (`connect ETIMEDOUT 127.0.0.1`, `SMTP response timeout`, `bridge_unavailable`). The same
    tests passed in run 1; concurrent raw TCP loopback checks and psql/fetch calls also timed out
    from `127.0.0.1`, confirming host loopback degradation rather than product regressions.
  - Not claimed: a fully green single full-suite run; rerun on a host without the loopback fault.
- Workspace typecheck (`pnpm -r typecheck`) passed for API, host agent and web.
