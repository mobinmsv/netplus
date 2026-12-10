# Multi-user lab acceptance plan

Date: 2026-12-10. No licensing bypass. Two concurrent independent sessions are
required for any multi-user PASS; FakeAgent or two workers in one session are
never accepted as multi-user evidence.

## A. Windows 11 Pro (current lab)

| Item | Requirement |
|---|---|
| Edition | Windows 11 Pro, one active interactive session |
| Roles | none (RDS Session Host not available on client) |
| Licensing | n/a |
| Auth | local/domain LogonUser; no stored credentials |
| Network | localhost/TLS reverse proxy |
| Worker | one worker in the console session; no per-session worker |
| Capture/Input | full console WGC + SendInput; shared desktop |
| Scenarios | discovery, capability, broker ownership, duplicate, reconnect, single-session capture/input |
| Expected | client capacity 1/no; second user refused; **two-user PASS impossible** |

## B. Windows Server + licensed RDS

| Item | Requirement |
|---|---|
| Edition | Windows Server 2022/2025 (Datacenter/Standard) |
| Roles | RDS Session Host + RD Licensing (+ broker optional) |
| Licensing | valid RDS CALs (per-user or per-device); eval grace is not production |
| Auth | domain Kerberos/NTLM or LogonUser; NetPlus SID link |
| Network | TLS, two clients, DC reachable |
| Worker | per-session worker (SYSTEM `WTSQueryUserToken` + session token) |
| Capture/Input | per-session WGC/input in each worker; no shared console |
| Scenarios | two users, two sessions, cross-session denial, worker crash isolation, CAL capacity |
| Expected | independent sessions only after the per-session worker exists; CAL capacity UNKNOWN until read |

## C. VM-per-user

| Item | Requirement |
|---|---|
| Edition | one Windows VM per user (licensed) |
| Roles | none (VM isolation) |
| Licensing | Windows/VDI entitlement per VM |
| Auth | NetPlus user ↔ VM mapping |
| Network | per-VM reachable agent |
| Worker | one agent/worker per VM |
| Capture/Input | per-VM desktop |
| Scenarios | two VMs, independent lifecycle, crash isolation, no cross-VM access |
| Expected | VM lifecycle integration is **NOT_IMPLEMENTED**; no VM provisioning claim |

## Acceptance gates

1. `qwinsta` shows two active sessions with distinct users (B/C).
2. Two workers map 1:1 to session id + SID; no second worker per session.
3. Cross-session pipe/input/capture/process/file/clipboard denial passes.
4. Disconnect/logoff/crash of A leaves B connected.
5. Reconnect A restores only A.
6. Licensed capacity is respected; no termsrv/RDP Wrapper/CAL bypass.
