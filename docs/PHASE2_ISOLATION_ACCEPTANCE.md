# Phase 2 — isolation and local-account acceptance (2026-12-07)

Status: **lab evidence, not production parity.** Scope: `docs/PARITY_EXECUTION_PLAN_FA.md` §Phase 2 (T2.1–T2.4). This document records what was measured on the Windows 11 host and on the Windows Server 2022 Evaluation VM `NP-LAB-BASE`.

## Safety gates used before expensive tests

- Host before VM boot: **1.31 GB free** of 7.93 GB and **11.79 GB free** on `D:`; VM was Off. The preview server and WSL/guacd were stopped; free RAM rose to **3.23 GB**, then the VM was started with 2 GB dynamic (1.5–3 GB).
- VM baseline: `clean-os` checkpoint (2026-12-07 03:35) existed before any change. A second checkpoint was not needed because the guest changes were reverted with `Restore-VMSnapshot -Name clean-os`.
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

**Honest finding:** AppContainer alone is not a process-count boundary. The Job Object active-process limit is what blocks the child. The adapter applies it; the probe labels the mechanism. A junction to `C:\Windows` was readable because the AppContainer can read those system files directly; that is not an escape. `PostMessage` to the shell window and `OpenInputDesktop` were recorded as allowed and are not claimed as desktop isolation.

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
