# Windows lab status — verified capability and blockers

Captured: **2026-12-07** (Asia/Tehran). Scope: workstation `MOBIN`, Hyper-V VM
`NP-LAB-BASE`, and the official Windows Server 2022 Evaluation media.
Supersedes the 2026-12-05 status; git history retains that pass.

Related: `.project-state/BLOCKERS.md` (B-01, B-05, B-06), `docs/PHASE4_COMPATIBILITY_BENCHMARK.md`,
`docs/COMPATIBILITY_MATRIX.md`, `docs/LICENSING_REQUIREMENTS.md`,
`research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md`.

## 0. Current verdict

- The lab **exists and boots**: Windows Server 2022 Standard Evaluation (Desktop
  Experience), `RDS-RD-Server` installed, WinRM running, two local standard
  users, `clean-os` checkpoint present.
- The VM was used for the MSI lifecycle matrix and is now **cleanly Off**
  (not snapshot-restored). The green run passed all seven steps (`ok=true`).
  It is **not yet a NetPlus agent test bed**: a live agent/browser session needs
  a 2 GB guest and API reachability; the guest was ~1–1.5 GiB dynamic.
- **No RDS CALs, no production Windows Server licence, no connection broker.**
  Two concurrent RDP sessions were demonstrated in evaluation grace on
  2026-12-07 03:44. That is lab evidence only, never licensed multi-user parity.
- **Evaluation-integrity incident:** restoring `clean-os` after the 03:44 RDP
  evidence reverted the guest to a state before the first RDP logon, so the RDS
  `GracePeriod` key is absent. The next RDP logon would start a fresh 120-day
  RDS grace; do not do that. The 180-day Windows evaluation is date-based and was
  not extended by the restore; no separate restore log was retained. **Do not
  restore `clean-os` again.** See §4.
- Lawful media present: only the official **Server 2022 Evaluation** ISO.
  Server 2025 evaluation is not downloaded; licensed Server editions are absent.
- No activation bypass, `termsrv.dll` patch, session-limit bypass, CAL bypass,
  clock rollback or **deliberate** grace reset/extension is used or permitted.
  The single inadvertent snapshot restore above is disclosed, not hidden.

## 1. Host facts (verified)

| Item | Value |
|---|---|
| Host / OS | `MOBIN`; Windows 11 Pro `10.0.22000` build 22000, 64-bit |
| CPU | Intel Core i5-3360M, 2 cores / 4 logical |
| RAM | 7.93 GiB total; ~1.1–2.5 GB free during the 2026-12-07 pass |
| Disk | `D:` ~10.5–12 GB free (HDD lab root `D:\NetPlusLab`); `C:` ~22.8 GB free |
| Hyper-V | Feature enabled; `vmms`, `vmcompute`, `hvhost` running |
| Access | `MOBIN\khattesabz`; elevated=False; Hyper-V Administrators=True; host feature/firewall changes need UAC |
| Switches | `Default Switch` internal `172.27.32.1/20`; `WSL` internal; **no external switch** |
| Windows Sandbox | Disabled; not viable for a persistent lab |
| Code-signing certs | 0 trusted code-signing certificates; lab self-signed only |
| API listener | None on TCP 8080 during inspection; `.env` is `HOST=127.0.0.1` |

## 2. VM facts (verified)

| Item | Value |
|---|---|
| VM | `NP-LAB-BASE`, generation 2, 2 vCPU, dynamic memory |
| Current memory | Startup **1.5 GB**, min **1.0 GB**, max **3.0 GB**; assigned **1 GiB** |
| `clean-os` memory | Startup/min/max **3/2/3 GB** (the checkpoint's own config) |
| State | **Off** after the 2026-12-07 MSI matrix (clean shutdown; no snapshot restore) |
| Checkpoints | `pre-first-boot-2026-12-05`, `clean-os` (2026-12-07 03:35) |
| Disk chain | base `NP-LAB-BASE.vhdx` ~9.2 GB + two AVHDX (~1.6 GB, ~1.1 GB growing) |
| ISO | `SERVER_EVAL_x64FRE_en-us.iso` attached at SCSI 0/1 |
| Guest IP | `172.27.40.44` (Default Switch) |
| Boot history | 2026-12-07 08:08 start failed `0x8007000E` (1.5 GB); 09:14 start succeeded at 1.5 GB after RAM freed; guest reset 09:23 under low guest memory and rebooted |

## 3. Guest facts (verified via PowerShell Direct before the 09:23 reset)

| Item | Value |
|---|---|
| OS | Windows Server 2022 Standard Evaluation, `10.0.20348` build 20348 |
| RDS | `RDS-RD-Server` installed; `TermService` running; **no** RDS Connection Broker |
| Licence | `ServerStandardEval`, `LicenseStatus=1`, evaluation grace remaining ~180 days |
| RDS grace | RCM `GracePeriod` key **absent** on the current boot (see §4) |
| Sessions | `services` + `console`; no active RDP session at inspection |
| Users | `labuser1`, `labuser2` standard users in Remote Desktop Users; Administrator enabled |
| Runtime | .NET Framework 4.8 and in-box `csc.exe` present; **Node.js not installed** |
| Domain | Workgroup `WIN-VQDUKBI26SM`; no AD |
| Guest memory | 1,023 MB total / ~139 MB free at 1 GiB assigned — not test-ready |

## 4. Evaluation and legal constraints (non-negotiable)

1. Windows Server Evaluation is **180 days**, evaluation/test/demo only, activate
   online within 10 days, convert to retail at the end. Do not extend it.
2. RDS grace is a **one-time 120-day** allowance. Production use requires a
   Windows Server licence and RDS CALs per user/device.
3. **Never rearm, reset, reinstall-to-reset or snapshot-reset** the Windows or
   RDS evaluation; no clock rollback; no `GracePeriod` deletion; no
   `termsrv.dll` patch; no KMS/AVMA/CAL bypass.
4. **`clean-os` must not be restored again.** It was created at 03:35, before the
   first RDP logon at 03:44. The 03:44 evidence had `graceKeyPresent=True`; the
   current boot has it absent, consistent with the post-Phase-2 restore reverting
   the guest to the checkpoint. The key's absence means the next RDP logon would
   start a fresh 120-day grace. The 180-day Windows evaluation is date-based and
   was not extended; no separate restore log was retained. Clean the lab in place
   or use a fresh licensed environment.
5. Do **not** open new RDP sessions just to re-prove two-session capability on
   this VM; that would start a new grace. The 03:44 evidence stands as
   historical lab evidence.
6. Do not use this eval VM for snapshot-reset malware/high-risk isolation
   testing. That needs a licensed disposable VM or fresh host (external cost).
7. More than two concurrent sessions, RD Licensing, a connection broker and a
   production deployment are **BLOCKED_EXTERNAL_COST**.
8. The ~1–1.5 GiB dynamic guest is unstable under load (it reset at 09:23). Do not treat a
   crash under memory pressure as a product result.

## 5. Compatibility matrix — what is legal and affordable now

| ID | Test | Status | Evidence / blocker |
|---|---|---|---|
| T4.0 | Media/edition inventory and hash check | **VERIFIED** | Server 2022 Eval ISO 5,044,094,976 B, SHA-256 `3E4FA6D8…25325`; WIM 4 images, index 2 installed |
| T4.1-A | NetPlus agent on Server console, launch/capture/input | **NOT RUN** | Guest ~1–1.5 GiB dynamic with too little free memory at inspection; Node absent; API loopback-only; host RAM low |
| T4.1-B | Agent reconnect/backoff/revocation | **NOT RUN** | Depends on T4.1-A |
| T4.1-C | MSI install → reboot → upgrade → repair → uninstall | **PASS (clean lifecycle, green)** | Install 0.1.0 exit 0, reboot survival, upgrade 0.1.1 (version 0.1.1), repair, uninstall all passed; JSON `ok=true`; only the documented generated XML remains. Dirty-VM 1603 was a pre-existing newer build |
| T4.1-D | 30–60 min one-user resource/stability | **BLOCKED_RESOURCE** | Guest needs ≥2 GB; host needs ≥2.5 GB free |
| T4.1-E | Standard-user permissions/AppLocker/cross-profile | **PARTIAL (tested Phase 2)** | Event 8004 denial; profile separation; not product launch-as-user |
| T4.2-A | Two concurrent RDP sessions in eval grace | **TESTED (historical 03:44)** | `rdp-tcp#0 labuser1`, `rdp-tcp#1 labuser2`; do not re-run (§4) |
| T4.2-B | Two NetPlus portal users with independent sessions | **BLOCKED_PRODUCT** | No per-user session worker (HOST-009); no CALs |
| T4.2-C | Production RDS with CALs/broker/deployment | **BLOCKED_EXTERNAL_COST** | Windows Server licence + RDS CALs + AD/broker |
| T4.6-A | Nested Hyper-V / second VM | **BLOCKED_RESOURCE** | Nested disabled; 8 GB host; ~10.5 GB free disk |
| T4.6-B | VM-per-app clone with isolated network | **BLOCKED_RESOURCE/COST** | 2–3 GB per VM, ≥15 GB disk, licensed disposable VM |
| T4.6-C | Snapshot reset after high-risk app | **BLOCKED_POLICY** | Resets eval/RDS timers; forbidden |
| T4.6-D | In-VM AppLocker/AppContainer/standard user | **PARTIAL (Phase 2)** | Not VM isolation; ENF-010 BLOCKED |
| T4.3 | TSplus runtime comparison | **BLOCKED_POLICY** | Bootstrappers downloaded/static verified; not installed/activated/authorized in this pass |
| T4.4 | NetPlus input→software-display benchmark | **DESIGNED, NOT RUN** | Honest harness design in `docs/PHASE4_COMPATIBILITY_BENCHMARK.md`; comparative baseline blocked |
| T4.5 | Server 2025 / Datacenter / licensed editions | **BLOCKED_MEDIA/COST** | No 2025 media; Datacenter image available but no second VM capacity |

## 6. Reproduction / runbook

Read-only preflight (safe at any time):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 `
  -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso `
  -MinimumFreeDiskGB 8 -MinimumFreeMemoryGB 2.5
```

- Start only if the VM is Off and host free RAM is ≥2.5 GB (3.5 preferred).
  Current start config is 1.5 GB; raise to 2 GB only while Off:
  `Stop-VM NP-LAB-BASE; Set-VMMemory NP-LAB-BASE -StartupBytes 2GB -MinimumBytes 1.5GB -MaximumBytes 3GB; Start-VM NP-LAB-BASE`.
- Use the **VMConnect console** for agent tests, not RDP, to avoid starting a new
  RDS grace.
- The API is loopback-only. Either run the control plane inside the guest or bind
  it to the Default Switch address with an elevated firewall rule restricted to
  `172.27.32.0/20`. Never expose 8080 to Wi-Fi/public.
- Cleanup: stop the VM cleanly. **Do not restore `clean-os`.** Record the dirty
  state and clean in place.
- Exit the lab by shutting the VM down, not by snapshot rollback.

## 7. Evidence paths

- `.data/windows-lab/evidence/rds-ready-2026-12-07.txt` — RDS/WinRM/ready state.
- `.data/windows-lab/evidence/rds-two-sessions-2026-12-07.txt` — historical two-session `qwinsta`.
- `docs/evidence/rds-two-sessions-2026-12-07.txt` — committed copy (no secrets).
- `scripts/windows/run-host-agent-msi-matrix.ps1` — committed, parameterized MSI matrix.
- `.data/windows-lab/evidence/phase4-msi-matrix-2026-12-07-clean.json` — clean lifecycle run (all steps pass; `ok=false` only from the old preflight scoring).
- `.data/windows-lab/evidence/phase4-msi-matrix-2026-12-07-green.json` — green confirmation (`ok=true`); committed copy at `docs/evidence/phase4-msi-matrix-2026-12-07-green.json`.
- `.data/windows-lab/evidence/phase4-final-state.json` — VM Off, no service/ARP, only XML residue, grace key absent, OS eval not extended; committed copy at `docs/evidence/phase4-final-state-2026-12-07.json`.
- `.data/windows-lab/evidence/phase4-msi-matrix-2026-12-07.json` — dirty-VM attempt (1603 due to pre-existing newer build).

## 8. Explicit non-claims

- NetPlus agent compatibility on Windows Server is **not tested**. The OS/RDS
  environment existing is not agent evidence.
- The MSI lifecycle matrix is not a service capture acceptance and does not prove
  multi-user application isolation.
- Two RDP sessions in evaluation grace are not licensed RDS parity.
- No TSplus runtime behaviour, performance, printing/audio/clipboard or farm
  behaviour was observed.
- No VM-per-app isolation exists; AppContainer/AppLocker in one VM is not a VM
  boundary.
- No production RDS configuration exists; CAL-dependent work is external cost.
- The `clean-os` restore left the RDS grace key absent; the next RDP logon
  would start a fresh grace. This is disclosed, not hidden, and must not be
  repeated.
