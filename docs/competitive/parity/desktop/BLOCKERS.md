# Desktop mission blockers

| ID | Blocker | Impact | Needed to unblock |
|---|---|---|---|
| D-01 | No Windows Server RDS host or CALs | Cannot create/verify concurrent per-user isolated sessions | Licensed Windows Server + RDS role + CALs + a host with enough RAM |
| D-02 | Windows 11 Pro client OS | One active interactive session; no multi-user RDS | Server edition or one VM per user |
| D-03 | 8 GB host already paging (17.6 GB commit) | VM-per-user and heavy multi-session tests are not viable here | More RAM / a dedicated test host |
| D-04 | TSplus runtime never executed | Desktop architecture claims stay DOCUMENTED/INFERRED, not measured | Isolated licensed Windows Server lab VM |
| D-05 | Private desktop capture/input unsupported | Cannot build an invisible isolated desktop with CreateDesktop | Windows session (RDS) or SwitchDesktop (console hijack, rejected) |
| D-06 | Worker capture/input are proven over secure IPC, but the control-plane/browser streaming and input routing are not attached, and the SYSTEM service is not installed | The existing per-user agent still serves the browser; the worker is a tested engine behind the pipe | Route worker frames/input through the supervisor/API with authorization; add GetNamedPipeClientProcessId binding; install/verify the Session-0 service on an elevated/RDS lab |
| D-07 | No second session to test cross-session attacks | Security boundary tests stay PARTIAL | RDS host or a second machine/VM |
| D-08 | RDP target has no credential provider/real session | Browser RDP path remains scaffold-only | Real RDS target + credentials, or Guacamole/FreeRDP integration |
| D-09 | Host resource contention | Any performance/acceptance numbers are contaminated | Quiet host, close WSL/browsers |
| D-10 | No second interactive session/RDS host | Cross-session IPC/input/capture and multi-user isolation cannot be tested | Windows Server RDS + CALs or a second VM/account |
| D-11 | No SYSTEM service run | `WTSQueryUserToken`, LocalSystem state-dir/pipe path and service boundary unverified | Elevated service install on a lab host |
| D-12 | Same-user process access | The worker is accessible to the same user; not a security boundary | Separate user/session/VM; do not claim same-user isolation |
| D-13 | App-scoped input/frame authorization | Worker ops are capability-gated but not bound to a published app/portal user | API/supervisor authorization + app binding before browser exposure |

## Not blockers (do not use as excuses)

- Code signing, installer packaging and CI are project-level release items, not
  reasons to fake session isolation.
- The lack of a hardware encoder affects performance, not the desktop model.
| D-14 | No per-session Windows worker | RDS second session cannot be served independently | SYSTEM `WTSQueryUserToken` + per-session worker |
| D-15 | No licensed RDS lab | CAL capacity and two-user acceptance untested | Server + RDSH + RD Licensing + CALs |
| D-16 | No VM-per-user integration | VM lifecycle/provisioning untested | VM orchestration + per-VM agent |
| D-17 | No Kerberos/NTLM SPNEGO front end | Integrated Windows SSO not implemented | Domain + SPN + reverse proxy |
| D-18 | Session-0 service not installed/run as LocalSystem | WTSQueryUserToken/CreateProcessAsUser service path unverified | Elevated service install + recovery test |
| D-19 | No per-session worker | second RDS session cannot be served | P0/P1 per-session worker + broker routing |
| D-20 | No licensed RDS lab | two-user/CAL/cross-session acceptance untested | Server + RDSH + RD Licensing + CALs |
| D-21 | No VM-per-user lifecycle | VM isolation untested | VM orchestration + per-VM agent |
- **D-18 update (2026-12-11):** the supervisor/worker run is verified in the current user session; the LocalSystem service start and `WTSQueryUserToken` path remain BLOCKED because this terminal is not elevated. Admin handoff provided.
- **D-19 update (2026-12-11):** one real worker in one real session is verified; a per-session worker for a second RDS session remains BLOCKED_EXTERNAL.
- **D-18a (2026-12-11):** WinSW wrapper binary is not vendored (license only); vendor a pinned `WinSW.exe`, then install the supervisor service elevated and verify LocalSystem token/worker. Service install/start remain BLOCKED.
- **IPC v3 update (2026-12-11):** v3 handshake/nonces/directional MAC verified in unit + real Windows secure-ipc; v2 rejected. `GetNamedPipeClientProcessId` PID/creation/SID/Session binding remains NOT_IMPLEMENTED (pipe ACL + HMAC controls); LocalSystem service remains BLOCKED.
- **IPC v3 review (2026-12-11, E-032):** lab PASS; production FAIL. M-1 pipe-peer PID/SID binding via the guard preamble is NOT_IMPLEMENTED; L-1 worker pre-hello challenge, L-2 secret zeroization, L-3 secure-required, L-4 test proof, L-5 stale docs are open. Do not claim a production IPC boundary or SYSTEM service.
