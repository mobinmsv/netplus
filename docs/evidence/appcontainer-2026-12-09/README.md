# AppContainer real-host evidence — 2026-12-09

**Command:** `pnpm exec vitest run --config vitest.windows.config.ts tests/windows/appcontainer.test.ts`

**Result:** 5 passed / 5, exit 0 (~11 s).

**Host:** Windows 11 Pro build 22000, this development host. The test creates
temporary AppContainer profiles under `%LOCALAPPDATA%\Packages`, launches only
in-box executables or the compiled probe, and deletes the profiles. It does not
install a service, change machine policy, elevate or reboot.

## What the probe measured

The adversarial probe runs inside the AppContainer and writes a JSON result:

| Probe | Observed |
|---|---|
| Child token | `TokenIsAppContainer=1`; AppContainer SID equals the created profile SID |
| Inside session directory | write allowed |
| Outside session directory | read denied (`win32=5`), write denied; no file created |
| HKCU / HKLM SAM | read and write denied (`SecurityException` / `win32=5`) |
| Network (no capability) | loopback connect denied; parent listener saw no extra connection |
| Child process | denied with Job `activeProcessLimit=1` (`win32=1816`); allowed with limit 2, so the Job is the measured child limit, not AppContainer alone |
| New desktop | `CreateDesktop` denied (`win32=5`) |
| Shell window message | `PostMessage` refused via Job UI limits (`sent=False`) |
| Parent process / named pipe / service manager / clipboard | all denied (`win32=5`) |
| Junction escape | read through a junction to the parent root denied |
| Privileges | only `SeChangeNotifyPrivilege`; no debug/token/impersonation/backup privileges |
| Integrity | low integrity (`S-1-16-4096`) |
| Window capture | a real `winver.exe` window inside the container is discoverable by `waitForWindow` |

Raw log: `test.log` (SHA-256 `ba5f53a58b1a0958275752eda12f0cc6b36976bb5b0afb514cd35450c63536ee`).

## What this does not prove

- No private desktop: the probe opens the input desktop (`OpenInputDesktop`)
  and the app still runs in the interactive user session. Desktop creation is
  denied, but interactive desktop input/screen isolation is not claimed.
- No per-user session worker or Windows service; `HOST-009` remains BLOCKED.
- No multi-user/RDS or VM isolation; `ENF-009/ENF-010` remain BLOCKED.
- App compatibility is per app; `winver` worked, `notepad`/`charmap` did not
  expose a window in this probe.
- This is not an independent penetration test.
