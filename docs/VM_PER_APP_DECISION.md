# VM-per-app vs alternative isolation — scope decision (2026-12-09)

**Decision: DEFER VM-per-app (ENF-010). Do not implement a VM adapter now.**
This is a technical scope decision, not a claim that VM isolation is unnecessary.

## Threat model

High-risk published applications can attempt to read other users' files, access
the interactive desktop, spawn tools, reach the network, or exploit a shared
session. VM-per-app gives the strongest boundary because the app runs in a
separate OS instance; AppContainer/Job/WDAC are process/session controls on the
same OS and can be bypassed by kernel/app bugs, desktop access or policy gaps.

## Options

| Option | Boundary | Cost / complexity | Current evidence |
|---|---|---|---|
| AppContainer + Job + WDAC/AppLocker | Process/token/file/registry; Job caps children; policy distribution needed | Low/medium; compatible apps only | AppContainer 5/5, isolation 6/6; no WDAC, OpenInputDesktop open |
| Per-user session worker + RDS | Windows session/user boundary with licensed RDS | High; CALs, broker, worker | Worker only protocol; RDS agent not run |
| VM per app | Separate OS per app/user | Very high CPU/RAM/storage, image lifecycle, licensing, routing, console/stream integration | No adapter; host 8 GB, no nested virt, eval VM snapshot constraints |

## Why defer

- This host has ~8 GB RAM, limited disk and no nested virtualization; a
  disposable licensed Windows VM per app is not available.
- The eval VM cannot be snapshot-reset for high-risk tests without rewinding
  evaluation/RDS state; using it would violate the lab policy.
- A half-wired VM adapter would add attack surface and operational cost while
  the per-user worker/AppContainer foundation is still incomplete.
- The security priority order is: finish the per-user worker + WDAC/AppLocker +
  RDS boundary, then reassess VM isolation with a licensed, disposable host.

## Revisit criteria

1. Licensed Windows Server/RDS or disposable VM host with enough RAM/disk.
2. Per-user worker acceptance and WDAC/AppLocker production policy.
3. Streaming/console integration, image lifecycle and cleanup design.
4. Cost/performance benchmark versus RDS/appcontainer for the target apps.

Until then ENF-010 stays **BLOCKED/DEFERRED**; no VM-per-app security or
performance claim is made.
