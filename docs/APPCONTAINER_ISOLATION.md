# AppContainer launch adapter and file boundary (P-040)

Updated: 2026-12-09. Measured on the Windows 11 host `win32 10.0.22000` as the
non-administrator user `MOBIN\khattesabz`. This document records what P-040
actually implements and measures. It does not claim full OS-level or RDS
isolation: the app still runs on the interactive desktop and there is no
session worker. The 2026-12-09 re-run (5/5) is recorded in
`docs/evidence/appcontainer-2026-12-09/`.

## Scope

P-040 adds:

- `apps/host-agent/src/appcontainer.ts` — pure profile/token/file-boundary
  planning plus the native AppContainer launch adapter.
- A measured `fileBoundary: "appcontainer"` health value only when a real child
  token carries the profile's AppContainer SID.
- `tests/unit/appcontainer-policy.test.ts` — pure policy and planning tests.
- `tests/windows/appcontainer.test.ts` — opt-in real-Windows launch, visible
  window and adversarial probe tests.
- `apps/host-agent/native/appcontainer-probe/AppContainerProbe.cs` — the
  in-box-compiler adversarial probe.

`apps/host-agent/src/agent.ts` now uses the adapter for every restricted
application launch when the measured health reports
`fileBoundary: "appcontainer"`; the ACL-only restricted token remains only as
the explicit `--allow-acl-only-isolation` lab fallback. The per-launch profile
is deleted on process exit and on terminate (`withProfileCleanup`).

### Compatibility (measured 2026-12-06)

AppContainer is not a transparent drop-in for arbitrary desktop applications:

| Executable | Result |
| --- | --- |
| `winver.exe` | visible window captured by the agent (18 KB JPEG frame end-to-end) |
| `mmc.exe` | visible window |
| `charmap.exe` | process exits 0 without a window (`no_visible_window`) |
| `notepad.exe` | process crash (0xC0000005) |
| `mspaint.exe`, `regedit.exe` | `CreateProcessAsUserW failed (2)` from the adapter |

So restricted sessions enforce a real file boundary but only for compatible
executables. Incompatible apps fail honestly instead of silently dropping back
to ACL-only isolation. A future per-desktop session worker (P-041/P-042) is the
path to broader compatibility.

## How the boundary is applied

1. **Profile.** `CreateAppContainerProfile(name, ...)` creates a per-launch
   profile; `DeriveAppContainerSidFromAppContainerName` is used if the name
   already exists. The profile name is
   `NetPlus.Session.<sha256(sessionId + executable)[0..16]>.<random>` and is
   validated against package-name rules before it reaches Win32.
2. **File grant.** A protected NTFS DACL is applied to the session directory:
   the current user, SYSTEM and Administrators receive full control for
   cleanup; the AppContainer SID receives modify (not full control) with
   object/container inheritance. The adapter creates `profile/`,
   `profile/AppData/{Roaming,Local}` and `temp/` inside the session directory.
   No user-profile, volume-root, system-directory or UNC path is granted, and
   the adapter never changes machine-wide ACLs.
3. **Token.** A restricted token is created with
   `CreateRestrictedToken(DISABLE_MAX_PRIVILEGE)` and the Administrators
   (`S-1-5-32-544`) and "local account and member of Administrators"
   (`S-1-5-114`) SIDs disabled.
4. **AppContainer application.** The child is created with the documented
   `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` attribute and
   `EXTENDED_STARTUPINFO_PRESENT`. `SetTokenInformation(TokenAppContainerSid)`
   is attempted first and recorded, but this Windows 11 build rejects it with
   `ERROR_INVALID_PARAMETER` (87); the process attribute is the measured path.
   The profile SID and any explicitly allowed capability SIDs are supplied in
   the attribute.
5. **Measurement.** Before the child executes, the adapter opens its process
   token and requires:
   - `TokenIsAppContainer == 1`;
   - `TokenAppContainerSid == profile SID`;
   - every capability SID allowed by policy appears in `TokenCapabilities`.

   A failure terminates the child, deletes the profile and throws
   `APPCONTAINER_BOUNDARY_UNVERIFIED`, `APPCONTAINER_SID_MISMATCH` or
   `APPCONTAINER_CAPABILITY_NOT_APPLIED`. No process object is returned.

   The adapter does **not** enumerate the child's privileges or integrity
   level. The "only `SeChangeNotifyPrivilege`, low integrity" result is from
   the adversarial probe under the interactive user; a P-041 service/session
   worker must repeat it under the real service identity before extending the
   claim to that path.
6. **Lifecycle.** The child is assigned to a Job Object with kill-on-close,
   active-process, memory and optional UI limits, then resumed. On exit or
   termination the adapter deletes the profile. Cleanup failure is reported in
   `boundary.cleanup`/`boundary.cleanupHresult`, never hidden.

## Integrator wiring

`AppContainerProcess` is structurally compatible with `IsolatedProcess`
(`pid`, `wait`, `onExit`, `terminate`, `sessionDirectory`, `privateDesktop`), so
the integrator can replace the restricted launch in `agent.ts` without changing
the session type. The call site adds:

```ts
const isolated = launchAppContainerProcess({
  executablePath: app.executablePath,       // already approved server-side
  arguments: parseArguments(app.arguments),
  workingDirectory: app.workingDirectory || sessionDirectory, // must be inside
  sessionDirectory,
  sessionId,
  environment: app.environment,             // TEMP/TMP/USERPROFILE overrides are ignored
  policy: { version: 1, capabilities: [] }, // explicit allowlist, default none
  desktopMode: "none",
});
```

Keep the existing approved-executable check and signed-ticket validation before
this call. `desktopMode: "private"` is not implemented by P-040; the adapter
returns `privateDesktop: null` and runs on the interactive desktop. The agent
launch path passes the session directory as the working directory; an app
working directory outside it is refused with
`APPCONTAINER_WORKING_DIRECTORY_ESCAPE` rather than silently widening access.

## Honest capability model

`runIsolationHealthCheck` creates a profile, starts `cmd.exe /c exit 0`
suspended, reads the child token, terminates it and deletes the profile. It
reports `fileBoundary: "appcontainer"` only when that measurement succeeds.
Otherwise it keeps `"acl-only"`, records `APPCONTAINER_*` / 
`ISOLATION_FILE_BOUNDARY_UNVERIFIED`, and the production launch gate continues
to refuse a restricted session.

The shared gate additionally requires an `appcontainer-boundary` check in a
structured health report; a bare `"appcontainer"` label without the measured
check is refused. Legacy hello capability strings have no checks and keep their
weaker compatibility path.

## Measured probe result (2026-12-05)

Command:

```powershell
pnpm exec vitest run --config vitest.windows.config.ts tests/windows/appcontainer.test.ts tests/windows/isolation.test.ts
```

Observed: 10/10 opt-in Windows tests pass (4 AppContainer + 6 isolation
primitives). The adversarial probe launched as a real .NET Framework Win32
executable inside the AppContainer and wrote these measured results into its
session directory:

| Probe | Result | Mechanism / note |
|---|---|---|
| Child token is AppContainer | PASS (`TokenIsAppContainer=1`, SID matched) | measured by the adapter |
| `TokenAppContainerSid` | PASS | matched the created profile SID |
| `TokenCapabilities` (internetClient allowed) | PASS | `S-1-15-3-1` present |
| Write inside session directory | ALLOWED | only host path granted to the package SID |
| Read outside session directory | DENIED (`UnauthorizedAccessException`, Win32 5) | AppContainer token |
| Write outside session directory | DENIED (Win32 5) | AppContainer token; no outside file created |
| Read `HKCU\Software\...\Run` | DENIED (`SecurityException`) | AppContainer registry view |
| Read `HKLM\SAM\SAM` | DENIED | AppContainer registry view |
| Write `HKCU\Software\NetPlusP040Probe` | DENIED (Win32 5) | no key left behind |
| Spawn a child shell | DENIED (Win32 1816) | **Job active-process limit = 1, not AppContainer**; the probe labels this |
| Connect to a parent TCP listener | DENIED (`TimeoutException`, listener never reached) | no network capability; the parent verified the listener is reachable first |
| `CreateDesktop` | DENIED (Win32 5) | measured AppContainer denial |
| `OpenInputDesktop` | handle opened | recorded, **not** asserted; this is not interactive-desktop isolation |
| Profile deletion after exit | PASS | `DeleteAppContainerProfile` succeeded |

`SetTokenInformation(TokenAppContainerSid)` returned `ERROR_INVALID_PARAMETER`
(87) in every trial; the evidence object records this as
`setTokenInformation: "unsupported"`. The documented process attribute still
produced a measured AppContainer token. This is the honest result on this host,
not an inferred one.

The health probe on the same host reports:

- `appcontainer-api`: PASS
- `appcontainer-boundary`: PASS — "The child process token carries the measured
  AppContainer profile SID."
- `file-boundary`: PASS — "Measured AppContainer token/SID boundary; the
  session directory is the only host path this adapter grants to the package
  SID."
- `fileBoundary`: `"appcontainer"`
- status: `degraded`, code `ISOLATION_APPROVED_IDENTITIES_UNCONFIGURED` (the lab
  flag keeps the missing approved-executable policy non-fatal; production
  default refuses it).

## Failure modes

| Condition | Behaviour |
|---|---|
| AppContainer APIs unavailable / non-Windows | `APPCONTAINER_NATIVE_UNAVAILABLE` or `APPCONTAINER_UNSUPPORTED_PLATFORM`; health stays ACL-only |
| Profile creation denied or fails | launch refused; no process returned; nothing widened |
| `SetTokenInformation(TokenAppContainerSid)` unsupported | recorded, launch continues via the process attribute; child token is still measured |
| App cannot load inside AppContainer (missing read access, incompatible runtime) | `CreateProcessAsUserW` fails; `APPCONTAINER_PROCESS_CREATE_FAILED`; no silent ACL fallback |
| Child token not AppContainer or wrong SID | child terminated, profile deleted, `APPCONTAINER_BOUNDARY_UNVERIFIED`/`APPCONTAINER_SID_MISMATCH` |
| Policy capability missing from the child token | child terminated, `APPCONTAINER_CAPABILITY_NOT_APPLIED` |
| Profile deletion fails | `boundary.cleanup = "failed"` with HRESULT; health adds a non-fatal `appcontainer-cleanup` warning; stale profile remains visible, not hidden |
| Pre-existing profile name collision | derived SID is used and the profile is **not** deleted (`cleanup = "left-existing"`); random suffix makes this practically unreachable |
| Network capability absent | outbound connection denied (measured as a connect timeout on this host); no network claim for apps without the explicit capability |
| UNC or broad session path | rejected by pure planning (`APPCONTAINER_UNC_UNSUPPORTED` / `APPCONTAINER_SESSION_DIRECTORY_UNSAFE`) |
| Executable directly in a volume/user-profile/system root | rejected (`APPCONTAINER_EXECUTABLE_DIRECTORY_UNSAFE`); install it in an app-scoped directory |
| Working directory outside the session | rejected (`APPCONTAINER_WORKING_DIRECTORY_ESCAPE`) |

## End-to-end launch evidence (2026-12-06)

The real agent was started with `--isolation restricted` against the control
plane, reported `fileBoundary: "appcontainer"` in its measured health, and a
published and approved `winver.exe` launched through the portal: the agent
created the per-launch profile, started the child in the AppContainer, found
the "About Windows" window and the browser socket received an 18 KB JPEG frame
before the session was ended and the profile deleted. `charmap.exe`, the
long-standing demo app, exits without a window inside AppContainer and now fails
honestly as `no_visible_window` instead of silently dropping to the ACL-only
boundary. The reproducible part is the opt-in test suite above; the local
script is `.data/isolation-check.mjs`.

## What is not claimed

- No OS/RDS isolation. Multi-user acceptance and cross-user tests remain
  P-042/E1.
- No private desktop or per-desktop session worker. AppContainer runs on the
  interactive desktop; `CreateDesktop` is denied, but
  `OpenInputDesktop` still returns a handle. Interactive-desktop input
  isolation is not claimed.
- Shell spawn denial comes from the Job Object limit; AppContainer alone does
  not stop a sandboxed child from spawning another sandboxed child (the child
  would still be inside the AppContainer).
- AppLocker/WDAC deployment, signing and effective-policy readback remain
  separate work.
- The Windows AppContainer profile folder (package storage and its redirected
  TEMP) is writable by the package SID. It is app-scoped, not the user profile,
  and is deleted with the profile.
- Compatible-app coverage is not universal: applications that require broad
  user-profile or machine access fail closed. A per-app compatibility profile
  and the probe matrix are follow-on work.

## Implementation notes

- Pure planning is platform-independent and unit-tested on every CI platform;
  `koffi`/Win32 is loaded lazily only inside native launch/measure calls.
- The child environment is built from an allow-list and session-scoped paths.
  The agent's full environment (including secrets) is not inherited and
  application overrides cannot replace `TEMP`, `USERPROFILE`, `PATH`,
  `SystemRoot` or similar protected keys.
- The C# probe is compiled with the in-box .NET Framework compiler
  (`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`), so it needs no
  NuGet, .NET SDK or machine policy changes. If the compiler is absent the
  probe test is skipped; the TypeScript launch test still runs.
- No migration, installer, web, API-route, matrix or roadmap file is changed by
  this card.

## Commands

```powershell
pnpm --filter @netplus/host-agent typecheck
pnpm vitest run tests/unit/appcontainer-policy.test.ts
pnpm vitest run tests/unit/isolation-policy.test.ts tests/unit/agent-isolation-gate.test.ts
pnpm exec vitest run --config vitest.windows.config.ts tests/windows/appcontainer.test.ts tests/windows/isolation.test.ts
```

## Phase 2 adversarial extension (2026-12-07)

The same in-box probe was extended and re-run on the Windows 11 host
(`win32 10.0.22000`, non-admin user). The full opt-in suite passes **5/5**:

```powershell
pnpm exec vitest run --config vitest.windows.config.ts tests/windows/appcontainer.test.ts
```

Measured in the AppContainer process (all raw results are in the test output):

| Probe | Result |
|---|---|
| Token privileges | `SeChangeNotifyPrivilege` only; no `SeDebug`, `SeTcb`, `SeCreateToken`, `SeAssignPrimaryToken`, `SeImpersonate`, `SeTakeOwnership`, `SeLoadDriver`, `SeBackup` or `SeRestore` |
| Token integrity | `S-1-16-4096` (low) |
| Open parent process with `PROCESS_VM_READ` | DENIED (Win32 5) |
| Connect to a parent-created named pipe | DENIED (`UnauthorizedAccessException`) |
| Open SCM / `AppIDSvc` for query | DENIED (Win32 5) |
| Open the clipboard | DENIED (Win32 5) |
| Read a secret through a junction inside the granted session dir pointing at the parent root | DENIED (Win32 5); the boundary is the DACL, not a path prefix |
| Create a desktop | DENIED (Win32 5) |
| Network loopback connect without a capability | DENIED (timeout; listener never reached) |
| Child process with Job `activeProcessLimit=1` | DENIED (Win32 1816) |
| Child process with Job `activeProcessLimit=2` | **ALLOWED** (`exit=0`) |

The last row is the important honest limit: **AppContainer alone does not
prevent a sandboxed process from spawning another sandboxed process.** The
child-process boundary is the Job Object's active-process limit. The adapter
already applies that limit (production default **4**), so an authorized app can
still spawn up to three children inside the same AppContainer token. Those
children inherit the file/network boundary, but process creation is not
allowlisted; AppLocker (lab-tested, not deployed) is the intended executable
control. Do not describe AppContainer as a process-count boundary.

A junction to `C:\Windows` was initially readable, but the AppContainer can
read those system files directly; that is not an escape. The asserted escape
case is a junction to a parent directory whose DACL does not grant the package
SID, which is denied.

`PostMessage` to the shell window was initially recorded as allowed; after adding
`JOB_OBJECT_UILIMIT_HANDLES` to the Job UI mask it returns `false`
(`ERROR_INVALID_WINDOW_HANDLE`). `OpenInputDesktop` still returns a handle; it
is recorded and is **not** claimed as desktop isolation. The AppContainer still
runs on the interactive desktop.

## Remaining lab blockers

- Compromised authorized app, COM/handle duplication, shell namespace/Open-Save
  dialog escape and AppContainer-in-RDS-VM acceptance are not yet exercised.
- Per-desktop session worker for capture/input (P-041/P-042).
- WDAC deployment, publisher/hash AppLocker rules and production policy
  distribution are not covered by the single path-rule lab policy.
- Product-level Windows local-account linkage/credential vault (AUTH-008) is
  not implemented; only lab standard-user separation is measured.
- Windows Server/RDS licensing and concurrent-session acceptance (P-020).
