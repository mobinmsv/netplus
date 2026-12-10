# Security findings

Date: 2026-12-10. Based on independent reviews (security-agent sessions on
2026-12-10) and the real Windows acceptance tests. Evidence: `E-017`, `E-018`,
`E-019`; tests under `tests/windows/` and `tests/unit/`.

Severity: **critical/high/medium/low**. Status: fixed / mitigated / open /
blocked.

## Fixed in this cycle

| ID | Finding | Severity | Fix | Status |
|---|---|---|---|---|
| F-01 | Coalesced `hello-ok` + secure/plain frame could break the parser or accept a plaintext frame after auth | High | one-frame plain parser; secure switch is applied before the next frame; protocol test | fixed |
| F-02 | `creationTime: "0"` disabled PID-reuse checks and could terminate an arbitrary process as SYSTEM | High | reject 0/null; nonzero creation required before supervision and before terminate; orphan regex `^[1-9]\d*$` | fixed |
| F-03 | Supervisor state directory could be pre-created by a standard user and drive a SYSTEM kill | High | SYSTEM-mode owner check + protected DACL; default under installer-hardened tree | fixed (service path still unverified) |
| F-04 | Public pipe ACL over-granted; remote same-user token could hold the pipe | Medium/High | deny Network/Anonymous; ReadWrite instead of FullControl; capability gate | mitigated (live remote test not possible) |
| F-05 | `NETPLUS_PIPE_GUARD` environment override could replace the ACL-enforcing guard | Medium | removed; guard path is fixed relative to the worker script | fixed |
| F-06 | Unused AF_UNIX endpoint accepted arbitrary paths | Low/Medium | branch removed; only the guarded named pipe is accepted | fixed |
| F-07 | Input/frame ops were always available to an authenticated supervisor | High if exposed | capability gate (`capabilities.capture/input`); supervisor flags default off; docs say full-desktop, not app-only | mitigated (not app-scoped) |
| F-08 | Key-derivation docs said `\0`, code had no NUL | Low | docs corrected; known-answer test added | fixed |
| F-09 | Inbound flood / status log flood could starve the SYSTEM supervisor | High for service | 1 s/500-message and buffer caps on the supervisor connection; status logs ≤2/s; worker pending cap/buffer cap | mitigated, not stress-tested |

## Open / blocked (service enablement)

| ID | Finding | Severity | Status |
|---|---|---|---|
| S-01 | Internal worker pipe still has the default libuv DACL; pre-auth connections are capped but not ACL-scoped | Medium | open; service blocker |
| S-02 | MAC does not bind direction: a frame sealed by one side can be reflected into the other parser | Medium | open; service blocker |
| S-03 | No `FILE_FLAG_FIRST_PIPE_INSTANCE`/first-instance guard for the public pipe; same-user squatting/DoS | Medium | open; service blocker |
| S-04 | Hello proof uses a per-spawn challenge, not a per-connection server nonce | Low/Medium | open; handshake replay residual |
| S-05 | No `GetNamedPipeClientProcessId`/server PID binding; same-user process with the secret can impersonate | Medium | open; same-user residual |
| S-06 | `frame` captures the full monitor and `input` is not app-scoped when enabled | High if browser-exposed | mitigated by capability default-off; API/browser authorization and app binding not implemented |
| S-07 | Windows security suites are opt-in, not CI; ACL report is produced by the guard, not an independent SMB/second-user attempt | Medium assurance | open |
| S-08 | Real cross-user/session denial, SYSTEM `WTSQueryUserToken`, service install, RDS multi-user | — | BLOCKED_EXTERNAL (no second account/RDS/VM) |

## Isolation findings (not vulnerabilities)

- **Private desktop is not a security boundary.** `CreateDesktop` stays in the
  same session/station, is not the input desktop, and could not be captured by
  GDI/WGC (E-014). **REJECTED** as isolation.
- **Two workers in one session are not multi-user isolation.** They share the
  session, token and desktop.
- **AppContainer is not full isolation.** The existing restricted-launch probe
  reduces filesystem/registry/network capability; it is not a per-user session
  or a complete sandbox and does not cover the worker.
- **Windows 11 Pro is not an RDS host.** One active interactive session; no
  concurrent multi-user sessions without Windows Server RDS/CALs or VMs.
- **The shared console desktop is not isolated.** Worker capture/input target
  the host console; this is the desktop mode, not an isolated user session.

## Verdict

- The **worker-level** controls are real and tested: user token, Medium
  integrity, no SYSTEM process/file/registry access, session-checked windows,
  kill-on-close job, capability-gated sensitive ops, ACL'd public pipe.
- **Same-user isolation is not provided** and is not claimed; the worker is a
  least-privilege execution location, not a boundary against the session user.
- **Per-user Windows session isolation, multi-user concurrency and the SYSTEM
  service boundary remain BLOCKED** on this host. Do not enable the supervisor
  as a LocalSystem service until S-01..S-07 and the SYSTEM/cross-user runs are
  closed.
- No claim of GA, enterprise identity or full isolation is made.
