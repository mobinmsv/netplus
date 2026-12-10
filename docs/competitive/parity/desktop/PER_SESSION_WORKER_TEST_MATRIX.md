# Per-session work

## 2026-12-11 update (MULTI-USER 09)

| Test | Result |
|---|---|
| WTS discovery (`--print-sessions`) | VERIFIED on this host (session 1 active) |
| Worker launched in the actual user session 1 | VERIFIED (`current-token`, correct SID) |
| Worker identity station/desktop | VERIFIED (`WinSta0\Default`) |
| Authenticated IPC ready | VERIFIED (`worker_ready`) |
| Bounded capture metadata in worker | VERIFIED (400x225, 12234 B) |
| Clean teardown after supervisor kill | VERIFIED (no stray worker) |
| LocalSystem service / WTSQueryUserToken | BLOCKED (non-elevated; admin script provided) |
| Second independent session | BLOCKED_EXTERNAL (no RDS/VM) |
| WinSW service package built | TEMPLATE/SCRIPTS only (no WinSW.exe in repo) |
| Service install/start/recovery | BLOCKED (non-elevated, wrapper missing) |
| LocalSystem / WTSQueryUserToken | BLOCKED |
