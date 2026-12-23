# Phase 2 — isolation and local-account acceptance (2026-12-07)

Status: **lab evidence, not production parity.** Scope: `docs/PARITY_EXECUTION_PLAN_FA.md` §Phase 2 (T2.1–T2.4). This document records what was measured on the Windows 11 host and on the Windows Server 2022 Evaluation VM `NP-LAB-BASE`.

> **Evaluation-integrity note (2026-12-07, post-pass):** the `Restore-VMSnapshot clean-os` used to revert this pass ran after the first RDP logon and removed the RDS `GracePeriod` key, resetting the 120-day RDS grace once. The measurements below remain valid, but **do not restore `clean-os` again** and do not open new RDP sessions to re-prove them. See `docs/WINDOWS_LAB_STATUS.md` §4.

## Safety gates used before expensive tests

- Host before VM boot: **1.31 GB free** of 7.93 GB and **11.79 GB free** on `D:`; VM was Off. The preview server and WSL/guacd were stopped; free RAM rose to **3.23 GB**, then the VM was started with 2 GB dynamic (1.5–3 GB).
- VM baseline: `clean-os` checkpoint (2026-12-07 03:35) existed before any change. A second checkpoint was not needed because the guest changes were reverted with `Restore-VMSnapshot -Name clean-os`. **That restore reset the RDS grace once; see the note above and do not repeat it.**
- AppLocker and local-security-policy changes were made **only inside the evaluation VM**, never on the host, never via an unapproved host-wide GPO.
- No activation, termsrv, CAL, firewall or security-protection bypass was used. AppLocker enforcement was reverted and the VM was restored to `clean-os` and left Off.
- Tests never store lab passwords in repository files or transcripts; the host reads the git-ignored credential file and passes values only in memory.

## T2.1 — AppContainer isolation and adversarial boundary

Implementation under test: `apps/host-agent/src/appcontainer.ts` (measured token, per-launch profile, DACL file boundary, Job Object), probe `apps/host-agent/native/appcontainer-probe/AppContainerProbe.cs`, tests `tests/windows/appcontainer.test.ts`.

Command:

```powershell
pnpm exec vitest run --config vitest.windows.config.ts tests/windows/appcontainer.test.ts
```

Result: **5/5 passed** (2026-12-07). Measured inside a real AppContainer token:

| Check | Measured result |
|---|---|
| Token is AppContainer and SID matches the created profile | PASS |
| Allowed capability `internetClient` appears in the child token | PASS |
| Only `SeChangeNotifyPrivilege` present; no debug/Tcb/create-token/impersonate/backup/restore/load-driver/assign-primary/take-ownership privileges | PASS |
| Integrity level `S-1-16-4096` (low) | PASS |
| Read/write outside the granted session directory | DENIED |
| HKCU Run / HKLM SAM / HKCU write | DENIED |
| Open the parent process with `PROCESS_VM_READ` | DENIED (Win32 5) |
| Connect to a parent-created named pipe | DENIED |
| Open SCM / `AppIDSvc` | DENIED (Win32 5) |
| Open the clipboard | DENIED (Win32 5) |
| Read through a junction to a parent ACL-protected secret | DENIED |
| Create a desktop | DENIED (Win32 5) |
| Loopback network connection without a capability | DENIED (listener never reached) |
| Child process with Job `activeProcessLimit=1` | DENIED |
| Child process with Job `activeProcessLimit=2` | **ALLOWED (`exit=0`)** |

**Honest finding:** AppContainer alone is not a process-count boundary. The Job Object active-process limit is what blocks the child. The adapter applies it; the probe labels the mechanism. The production default is **4** concurrent processes, so an authorized app can still spawn up to three children inside the same sandbox token; those children inherit the AppContainer file/network boundary but process creation is not allowlisted. AppLocker deployment is the intended child-executable control and is **lab-only** today. A junction to `C:\Windows` was readable because the AppContainer can read those system files directly; that is not an escape. `PostMessage` to the shell window was initially allowed; after adding `JOB_OBJECT_UILIMIT_HANDLES` it returns `false` (`ERROR_INVALID_WINDOW_HANDLE`). `OpenInputDesktop` still returns a handle; it is recorded and not claimed as desktop isolation.

The **production adapter** measures `TokenIsAppContainer`, the profile SID and the required capability SIDs before resuming the child. It does **not** independently enumerate the privilege set or integrity level; the "only `SeChangeNotifyPrivilege`, low integrity" result is from the adversarial probe running as the interactive user. A future P-041 service/session worker must repeat that measurement under the real service identity before the claim is extended to the service path.

## T2.2 — AppLocker enforcement and rollback in the VM

Scripts: `scripts/lab/phase2-applocker.ps1`, `scripts/lab/phase2-applocker-postreboot.ps1`.

Executed as Administrator through PowerShell Direct on `NP-LAB-BASE` (Server 2022 Evaluation). The policy allowed `C:\Windows\*`, `C:\Program Files\*`, `C:\Program Files (x86)\*` and `C:\NetPlusLab\phase2\applocker\allowed\*`; the test copy of `whoami.exe` in `...\denied\` had no matching rule. Tests ran as the standard user `labuser1`, not the exempt built-in Administrator.

| Check | Result |
|---|---|
| `AppIDSvc` | Running |
| Effective policy contains the allowed lab rule | PASS |
| Effective policy `EnforcementMode` | `Enabled` |
| Allowed copy as `labuser1` | ran, `exit=0`, identity `WIN-VQDUKBI26SM\labuser1` |
| Denied copy as `labuser1` | blocked, task result `1260`, output “This program is blocked by group policy” |
| AppLocker event | Event ID **8004** for `...\DENIED\WHOAMI.EXE` |
| `Set-AppLockerPolicy` rollback to the previous (empty) policy | applied |
| Same denied binary immediately after rollback | still blocked; `AppIDSvc` restart alone did not clear the filter cache |
| After reboot with the empty effective policy | denied binary **runs** (`exit=0`, `labuser1`); `POST_REBOOT_ROLLBACK_PASS` |

**Honest finding:** in-place AppLocker rollback requires a reboot before the filter cache is cleared on this build. The host-level `clean-os` checkpoint is the authoritative rollback. AppLocker also does not govern the built-in Administrator session; tests must run as a standard user to be meaningful.

Evidence (git-ignored): `.data/windows-lab/evidence/phase2-applocker-2026-12-07.json`, `phase2-applocker-policy-2026-12-07.xml`, `phase2-applocker-postreboot-2026-12-07.json`.

## T2.3 / T2.4 — local-account separation and cross-user access on the RDS VM

Script: `scripts/lab/phase2-local-account.ps1`. Two existing standard users (`labuser1`, `labuser2`) were used; the script granted only the **batch logon right** needed for non-interactive scheduled-task execution, then verified:

| Check | Result |
|---|---|
| `labuser1` / `labuser2` in Administrators | false / false |
| Both tokens at medium integrity (`S-1-16-8192`), not high | true |
| Administrators group absent from both tokens | true |
| Dangerous privileges absent from both tokens | true |
| `labuser2` reads `labuser1`'s profile secret | denied (“Access is denied”, exit 1) |
| `labuser2` writes into `labuser1`'s profile | file not created |
| `labuser2` deletes `labuser1`'s secret | secret still exists |
| `labuser1` writes to `C:\Windows` | file not created |
| Result | **LOCAL_ACCOUNT_PASS** |

Exit codes from Windows commands were not reliable for write/delete denials (they returned 0 while the effect was denied), so the acceptance is based on the **filesystem effect** (file exists / does not exist), not on the process exit code alone.

**Honest scope:** this is OS-level local-account separation on the RDS VM, not NetPlus portal-to-Windows identity linkage. AUTH-008 remains `DISCOVERED`: there is no product credential vault, admin UI, launch-as-user wiring or offboarding flow.

Evidence (git-ignored): `.data/windows-lab/evidence/phase2-local-account-2026-12-07.json` and `phase2-local-account-files/`.

## Independent review hardening (post-`da0765d`)

Two independent read-only reviews (security and code) found no Critical issue in the product paths. The following were acted on:

- Lab scripts now keep `secedit` INF/DB, previous-policy and policy XML under `%ProgramData%\NetPlusPhase2Admin` with SYSTEM/Administrators-only ACLs; the policy XML attributes are escaped.
- The AppLocker script now hashes the allowed/denied binaries, requires task result **1260**, requires a current-run 8004 event for the denied path, restores the previous policy in a `finally`, and records `rollbackRequiresReboot` separately. It grants the test user's batch-logon right itself.
- The local-account script removes stale artifacts first, requires the secret to exist with the expected content, and cleans up; its policy INF/DB are admin-only.
- The AppContainer test now asserts the exact privilege set, clipboard denial, outside-read Win32 5, parent-side junction/service controls, a time-bounded TCP control, and identical UI restrictions in the Job-limit comparison.
- Handoff: redeem now also requires `org_id`; both responses are `Cache-Control: no-store`; generating a new QR revokes the previous unused token; production mint refuses a non-HTTPS `PUBLIC_ORIGIN`; the private-mode storage failure is shown explicitly instead of a false login redirect.
- Electron: tray handlers no longer pass the event object to `openPortal`, `will-redirect` is origin-checked, and cold-start `netplus://` argv is honored (new E2E, 3/3 passed).

**Re-run limitation:** the VM could not be started for a repeat of the hardened lab scripts because the host had only ~1.47 GB free and the 2 GB (or even 1.2 GB) startup failed with `0x8007000E` while the user's browser/agent applications were running. The earlier AppLocker/local-account evidence remains the measured run; the hardened scripts are syntax-checked but not re-executed. Also note the stored post-reboot JSON (`02:48:59Z`) predates the final main run (`02:50:19Z`); it proves the same policy cycle's post-reboot behavior, not the final run's. A rerun on a free host is required to make those two artifacts strictly ordered. This does not change the observed enforcement/denial result; it is an evidence-ordering limitation.

## Service permissions (static review only)

- `installer/windows/scripts/configure-host-agent.ps1` restricts the WinSW service XML to `SYSTEM` and `Administrators` full control (line 98), and the service runs as LocalSystem via WinSW.
- The `C:\ProgramData\NetPlusHostAgent` config/log directory is not given an explicit ACL by the installer; it inherits the ProgramData ACL. The LocalSystem service reads `agent.json` from that directory, so a user-writable inherited ACE would be a privilege-escalation path. This was **not** runtime-audited because the service was uninstalled after the earlier lifecycle acceptance; it is a required follow-up, not a passed check.
- No SCM DACL customization was applied. The effective service DACL was **not measured** because no service was installed at test time; verify on a clean install with `sc.exe sdshow NetPlusHostAgent` and `icacls` before claiming hardening.

## Matrix impact

| Row | Status after this pass | Reason |
|---|---|---|
| ENF-005 AppLocker/WDAC | **TESTED (lab)** | Real path-rule enforcement + block event + rollback; single lab policy, no WDAC or production distribution |
| ENF-004 OS/desktop isolation | IN_PROGRESS | Stronger AppContainer evidence; no private desktop/shell/OS isolation, no per-desktop worker |
| ENF-006 NTFS/Open-Save | IN_PROGRESS | File boundary and junction denial measured; Open/Save dialog and cross-user inside one session not fully accepted |
| AUTH-008 Windows local accounts | DISCOVERED | Lab standard-user separation only; no product linkage |
| ENF-009 / REF-016 | BLOCKED | Still evaluation grace, no CALs; unchanged |

## What remains for a production claim

1. Per-user session worker (P-041) so the restricted app does not share the interactive desktop; only then can ENF-004 approach OS isolation.
2. Product local-account vault + admin UI + launch-as-user + offboarding (AUTH-008).
3. WDAC/publisher AppLocker rules, policy distribution and a clean-VM deployment test.
4. Adversarial acceptance inside the RDS VM with two real users and the NetPlus agent, including Open/Save dialogs, COM/handle duplication and a compromised authorized app.
5. Service ACL/config-directory audit for the LocalSystem host-agent service.
