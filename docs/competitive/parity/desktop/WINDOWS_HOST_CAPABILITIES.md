# Windows host capabilities

Date: 2026-12-10. Evidence: `E-021-multi-user-discovery-2026-12-10.log`.
The capability is a **report of measured facts**, not a license or an
authorization decision. Unreadable facts are `null`/`"unknown"`, never guessed.

## Contract

`HostCapability` (`packages/shared/src/discovery.ts`) exposes exactly the fields
the Session Broker needs:

| Field | Meaning | Source |
|---|---|---|
| `accountDiscovery` | local or domain account enumeration succeeded | CIM `Win32_UserAccount` |
| `localUsers` | local SAM accounts were returned | CIM |
| `domainUsers` | a domain is joined AND domain accounts were returned | CIM + `Win32_ComputerSystem` |
| `activeSessions` / `disconnectedSessions` | real WTS states exist (session 0 excluded from the user-session disconnected count) | WTS |
| `independentSessionSupport` | `yes` / `no` / `limited` / `unknown` for independent interactive sessions | OS product type + RDS role |
| `concurrentSessionCapacity` | a number or `"unknown"`; CAL-dependent capacity is never guessed | OS/RDS facts |
| `applicationPublishingSupport` | the agent can publish window-captured apps | agent capability |
| `fullDesktopSupport` | the agent can capture the full shared console desktop | agent capability |
| `sessions` | total/active/connected/disconnected/listening/other/current | WTS |
| `os` | productName, edition, version, build, UBR, productType, installationType | registry `CurrentVersion` + `ProductOptions` |
| `rds` | Terminal Services present/enabled, Session Host role, licensing mode/configured, CAL count/grace (null when unreadable) | registry `Terminal Server`, `RCM` |
| `domainJoined` / `domainName` | measured domain/workgroup state | CIM `Win32_ComputerSystem` |
| `virtualization` | hostIsVm (BIOS signature), hypervisorPresent, Hyper-V service state | registry BIOS + CIM + `vmcompute` |
| `warnings` | bounded machine-readable reasons | collector |

## Capacity rules (deliberately conservative)

| Host | `independentSessionSupport` | `concurrentSessionCapacity` | Why |
|---|---|---|---|
| Windows client (10/11 Pro/Home/Enterprise) | `no` | `1` | One active interactive console session. Disconnected sessions do not add concurrent capacity, and RDS Session Host is not a client capability. **Never call this multi-user.** |
| Windows Server without the RDS Session Host role | `limited` | `2` | Two administrative RDP sessions; not RDS multi-user and no CALs. |
| Windows Server with RDS Session Host | `yes` | `"unknown"` | The real capacity is determined by installed RDS CALs and licensing configuration. CAL count/grace is not readable through this path, so it stays `UNKNOWN`. |
| OS product type unknown | `unknown` | `"unknown"` | Fail honest, do not infer. |

`applicationPublishingSupport` and `fullDesktopSupport` describe the capture
capability of the agent, **not** isolation or per-user entitlement.

## What is never inferred

- Capacity from the number of Windows accounts or sessions.
- Multi-user from `HypervisorPresent=true` (Hyper-V can be enabled on a
  single-session client; this host reports `true` on a physical HP laptop).
- RDS CAL capacity from a licensing mode registry value.
- Full desktop support as a security boundary.
- Domain membership from a username's domain-looking string.

## Real host result (2026-12-10)

```json
{"productType":"client","build":"22000","users":7,"sessions":3,
 "active":1,"disconnected":0,"localUsers":true,"domainUsers":false,
 "independentSessionSupport":"no","capacity":1,
 "warnings":["CLIENT_OS_SINGLE_INTERACTIVE_SESSION"]}
```

Details:

- OS: Windows 11 Pro build 22000.2538 (the legacy registry `ProductName` says
  "Windows 10 Pro"; edition `Professional`, installation type `Client`).
- RDS: Terminal Services present and enabled; Session Host role
  `not_installed`; licensing mode `unknown`; licensing configured `false`
  (modern `RCM\Licensing Core\LicensingMode=1`, which is not per-user/device);
  CAL count/grace `null` and RDS capacity UNKNOWN.
- Sessions: 3 total; 1 active console; 0 disconnected user sessions; 1
  `rdp-tcp` listener; the services session 0 is counted under "other".
- Domain: WORKGROUP (`domainJoined=false`), so domain discovery is `false` and
  no domain accounts are claimed.
- Virtualization: BIOS reports HP EliteBook → `hostIsVm=false`;
  HypervisorPresent=true and the `vmcompute` service is enabled → Hyper-V is
  present on the host, which does **not** make it multi-user.
- Application publishing / full desktop: `true` (shared console).
- Capacity verdict: **one interactive session; not multi-user.**

## API

- `GET /api/v1/admin/hosts/:id/capability` — cached summary (`hosts.read`).
- `POST /api/v1/admin/hosts/:id/capability/refresh` — live refresh
  (`hosts.discover`, CSRF, 6/min, audited).
- `POST /api/v1/admin/hosts/:id/users/discover` — live users + sessions + the
  same capability (`hosts.discover`, CSRF, 6/min, audited counts only).
- The signed agent hello carries the last capability summary after a discovery
  (`capabilities.hostCapability`), so a reconnecting control plane has a
  summary before the next live refresh.

## Limits

- `installedCalCount`, `gracePeriodDays` and licensing-server data are not read;
  RDS capacity remains `UNKNOWN` by design.
- `TSAppCompat` is a legacy RDS Session Host signal; an unusual or partially
  installed RDS deployment may report `unknown`. Server/RDS rows are
  IMPLEMENTED_UNVERIFIED until run on a real RDS host.
- On a domain controller or a Server Core host the same rules apply, but this
  lab only measured Windows 11 Pro.
- Registry `ProductName` is a legacy label; use edition/build.
- Multi-user/RDS acceptance remains BLOCKED_EXTERNAL (no Windows Server RDS
  host, no CALs, no second active session).
