# Multi-user limitations

Date: 2026-12-10. This document is the honest boundary of MULTI-USER 01. The
feature delivers **discovery and capability reporting**; it does not deliver
multi-user execution.

## Not delivered

| Item | Status | Reason |
|---|---|---|
| Concurrent independent user sessions on this host | **BLOCKED_EXTERNAL** | Windows 11 Pro is a client OS with one active interactive session. No RDS Session Host, no CALs, no second host/VM in this lab. |
| Real multi-user acceptance (two users, two browsers, cross-session denial) | **BLOCKED_EXTERNAL** | Requires Windows Server + RDS Session Host + RD Licensing + CALs, or one VM per user. |
| Real domain/AD user enumeration | **IMPLEMENTED_UNVERIFIED** | The host is WORKGROUP. The CIM domain query path exists but has not run against a domain controller, forest or Entra/AD. |
| Domain user group/Remote Desktop user-right evaluation | **NOT_IMPLEMENTED** | Enumeration does not prove the "Allow log on through Remote Desktop Services" right, group membership or RDS CAL entitlement. `remoteSessionEligible` is `unknown` for an enabled human account except the single-session host rule. |
| Per-account caller filtering | **NOT_IMPLEMENTED** | `hosts.discover` is an endpoint permission; all authorized callers see the same account list. Object-specific account ACLs are not implemented. |
| Service-account enumeration | **NOT_IMPLEMENTED** | SYSTEM/LocalService/NetworkService are not interactive SAM users; they are classified only if a logon/session record exposes their SID. |
| Logon type per WTS session | **NOT_IMPLEMENTED** | CIM logon links attach logon types to accounts; a reliable LSA logon-session → WTS session mapping was not proven on this host. |
| RDS CAL capacity | **UNKNOWN by design** | Installed CAL count/grace is not read through this path. The capability reports `UNKNOWN`, never a guess. |
| Async discovery collector | **NOT_IMPLEMENTED** | The agent runs the CIM/PowerShell collector synchronously; a live discovery can briefly stall capture/input. |
| Native NetAPI/LSA enumeration collector | **NOT_SHIPPED** | koffi's `NetUserEnum` marshalling returned USER_INFO_1-shaped data for level 2 and `entriesread=0` while the buffer held 7 accounts; a C# P/Invoke also observed `entriesread=0`. The read-only collector therefore uses CIM. |
| Windows local account management | **IMPLEMENTED (lab)** | `users.write` UI/API + agent NetAPI (`NetUserAdd`/`NetUserDel`/`NetUserSetInfo`/`NetUserGetLocalGroups`) with an elevation precheck. Unelevated agents return `BLOCKED_PRIVILEGE` before any mutation. Group writes are limited to Remote Desktop Users (`S-1-5-32-555`); Administrators is never offered. Not domain/AD account management and not an RDS/CAL bypass. See `docs/MULTI_USER_MANUAL_LAB_GUIDE_FA.md`. |
| Real elevated account lifecycle on this host | **BLOCKED_PRIVILEGE (measured)** | The lab agent is non-elevated: list and protection checks pass; create/delete/disable correctly refuse with `BLOCKED_PRIVILEGE`. The elevated create/verify/delete path is covered by an opt-in Windows test and still needs a disposable elevated lab run. |

## Security and privacy boundaries

- No password, NT hash, LSA secret, token or credential material is read,
  stored or returned. `Win32_UserAccount`/`Win32_LogonSession` expose metadata
  only.
- Account enumeration is not authentication or authorization. A discovered
  account cannot sign in to NetPlus or launch an application without a NetPlus
  user, assignment, policy and signed ticket.
- Audit records store counts/flags only; the account list is not written to the
  audit payload.
- Live discovery runs the same user as the agent (non-elevated on this host).
  Hardened hosts that deny CIM/WMI will report a failure or `UNKNOWN`; the
  collector does not fall back to unverified guesses.
- The PowerShell CIM script is constant; no user/agent-supplied string is
  interpolated into the script or the registry path. `SystemRoot` is validated.

## Measured host facts (this lab)

- Windows 11 Pro build 22000.2538, WORKGROUP, one active console session.
- 7 local accounts discovered by SID; the current user owns session 1; Administrator/DefaultAccount disabled,
  Guest disabled+guest; the current user enabled.
- 3 WTS sessions: console active, `rdp-tcp` listener, services session 0
  (excluded from user-session counts). No disconnected user session.
- Capability: `independentSessionSupport=no`, `concurrentSessionCapacity=1`,
  application publishing/full desktop supported on the shared console.
- No domain users; `domainUsers=false` is the measured result, not a failure.

## What would change the verdict

1. A Windows Server 2022/2025 host with the RDS Session Host role, RD
   Licensing, and real per-user/per-device CALs, or one VM per user.
2. Two real users with two independent sessions and two browsers, plus
   cross-session IPC/input/capture/process denial tests.
3. A real AD domain (or Entra) with group-to-role mapping, disabled/offboarded
   accounts, duplicate names across OUs/domains, and SCIM/group sync.
4. An independent security review of the multi-user lab; this document is not
   that acceptance.

Until then, do not claim multi-user, RDS parity, domain discovery parity or
per-user isolation. The discovery feature is a tested, read-only inventory and
a conservative capability report.
