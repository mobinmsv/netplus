# Security test results

Date: 2026-12-10. Host: Windows 11 Pro 22000, one active interactive session
(1), Medium integrity, no elevation. Evidence: `E-019-windows-isolation-2026-12-10.log`.

Real Windows commands:

```
pnpm --filter @netplus/host-agent build
NETPLUS_WINDOWS_SECURITY=1 pnpm exec vitest run --config vitest.windows.config.ts tests/windows/security-acceptance.test.ts
NETPLUS_WINDOWS_SUPERVISOR=1 NETPLUS_WINDOWS_WORKER=1 NETPLUS_WINDOWS_IPC=1 NETPLUS_WINDOWS_CAPTURE_INPUT=1 \
  pnpm exec vitest run --config vitest.windows.config.ts tests/windows/{session-supervisor,worker-diagnostics,secure-ipc,worker-capture-input}.test.ts
```

## Required security tests

| # | Test | Result | Evidence |
|---|---|---|---|
| 1 | Unauthorized worker access (wrong HMAC proof) | **PASS** — socket closed; worker alive | security acceptance, secure IPC |
| 2 | Cross-session IPC | **BLOCKED_EXTERNAL** — one interactive session; no second account/RDS host | activeSessions=[1]; pipe SDDL |
| 3 | Input leakage across sessions | **BLOCKED_EXTERNAL** — `SendInput` targets the worker's session; no second session to leak to; foreign window handles rejected | security/input tests |
| 4 | Capture leakage across sessions | **BLOCKED_EXTERNAL** — capture is the worker's shared console session; no second session | capture test; E-018 |
| 5 | Clipboard leakage | **TESTED_LOCALLY** — worker reads only format availability/sequence, never contents; same-session clipboard is shared | security probe |
| 6 | Unauthorized process access | **PASS** — `winlogon` terminate denied; own process allowed | security probe |
| 7 | Privilege escalation attempts | **PASS within scope** — token Medium, not elevated, no admin group enabled, no SeDebug; SAM/HKLM\SECURITY denied | security probe |
| 8 | Session ownership mismatch | **PASS** — wrong session/SID/pipe contexts rejected; supervisor verifies token/session/SID | worker diagnostics, supervisor |
| 9 | Worker impersonation | **PASS** — wrong proof/wrong SID rejected; same-user residual documented | secure IPC, security acceptance |
| 10 | Service boundary | **BLOCKED** — no SYSTEM service run; supervisor is a user process on this host | E-015/E-017 |
| 11 | Crash and reconnect security | **PASS** — worker kill/restart; new per-spawn secret; forced supervisor kill leaves no worker | supervisor tests |
| 12 | Same-user process access | **PASS (expected residual)** — same user can access its own process; not a cross-user boundary | security probe |

## Real evidence from the security acceptance

```
EVIDENCE_SECURITY {"windowSession":1,"activeSessions":[1],"station":"WinSta0",
 "desktop":"Default","integrityRid":8192,"adminGroup":"absent",
 "appContainer":false,"groups":17,"privileges":5,"debugPrivilege":false,
 "systemProcessTerminate":false,"samReadable":false,"hklmSecurity":false,
 "hkcuEnvironment":true,"jobActiveProcesses":3}

EVIDENCE_PIPE_ACL D:P(D;;0x1f019f;;;NU)(D;;0x1f019f;;;AN)
 (A;;0x12019b;;;SY)(A;;0x12019b;;;S-1-5-21-...-1001)
```

- `NU`/`AN` deny Network and Anonymous; `SY` + the session user have ReadWrite.
- The worker's token is Medium, not elevated, not AppContainer; admin group
  absent/deny-only; no SeDebug.
- `winlogon` terminate is denied; SAM and `HKLM\SECURITY` are denied; user temp
  and HKCU are allowed.
- Job active processes 3 at the probe (worker + guard + one child); after
  terminate the guard is gone and the test process is alive.

## Test coverage limits

- The Windows suites are **opt-in** and excluded from `pnpm test`; a release
  gate must run them in CI on a Windows host.
- Cross-user/cross-session denial is not empirically tested (no second
  account/RDS host). The ACL SDDL is evidence, not a live attempt.
- The security probe is read-only; it does not attempt destructive privilege
  escalation.
- AppContainer is a separate launch probe, not the worker; it is not full
  isolation.
- The private desktop and multi-worker-in-one-session paths are **REJECTED**
  as isolation (E-014; same session).
- The service/SYSTEM path and `WTSQueryUserToken` are unverified.
