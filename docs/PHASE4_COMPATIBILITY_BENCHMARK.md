# Phase 4 — Windows Server/RDS compatibility and benchmarking

**Date:** 2026-12-07
**Scope:** legally available evaluation environments only; no purchases.
**Companion evidence:** `docs/WINDOWS_LAB_STATUS.md`, `docs/COMPATIBILITY_MATRIX.md`,
`docs/BENCHMARK_METHODOLOGY.md`, `docs/PERFORMANCE_REPORT.md`,
`research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md`.

## 1. Verdict

| Area | Status |
|---|---|
| Server editions/media inventory | **VERIFIED** (Server 2022 Eval ISO; index 2 installed) |
| OS + RDS role capability | **TESTED (evaluation grace, historical)** — two RDP sessions on 2026-12-07 03:44 |
| NetPlus agent on Windows Server | **NOT RUN** — VM Off; guest was ~1–1.5 GiB with little free memory, Node absent, API loopback-only |
| MSI install → reboot → upgrade → repair → uninstall | **PASS (clean lifecycle, green)** — all steps passed; JSON `ok=true`; unsigned |
| Concurrent NetPlus users | **BLOCKED_PRODUCT** — no per-user session worker (HOST-009) |
| Production RDS (CALs, broker, deployment) | **BLOCKED_EXTERNAL_COST** |
| VM-per-app isolation | **BLOCKED_RESOURCE/POLICY** — 8 GB host, nested disabled, snapshot reset forbidden |
| TSplus runtime comparison | **BLOCKED_POLICY** — bootstrappers downloaded/static verified earlier; not installed, activated or authorized in this pass |
| TSplus public-doc/static research | **COMPLETE** — cited delta report; no runtime claim |
| Input-to-display benchmark | **DESIGNED, NOT RUN** — honest software-display boundary; no comparative baseline |

No paid certificate, CAL, Windows Server licence, cloud VM or TSplus licence was
purchased or activated. No **deliberate** evaluation grace reset, extension or
bypass was used. One snapshot restore inadvertently removed the RDS grace key
once (disclosed in §4); do not repeat it.

## 2. Environment inventory (verified)

| Item | Value |
|---|---|
| Host | `MOBIN`, Windows 11 Pro 22000, i5-3360M (2C/4T), 7.93 GiB RAM, ~1.1–2.5 GB free |
| Disk | `D:` lab root, ~10.5–12 GB free; `C:` ~22.8 GB free |
| Hyper-V | Enabled; `vmms`/`vmcompute`/`hvhost` running; management token works; host feature/firewall changes need UAC |
| Media | Official Server 2022 Eval ISO, 5,044,094,976 B, SHA-256 `3E4FA6D8…25325`; 4 images |
| Editions on media | Standard/Datacenter, Core/Desktop Experience; **index 2 installed** |
| Other media | No Server 2025 ISO, no licensed Server media, no Windows 11 Enterprise Eval ISO |
| VM | `NP-LAB-BASE`, Gen2, 2 vCPU, dynamic 1.5/1.0/3.0 GB, ~1–1.5 GiB at the matrix run; **Off** after the clean shutdown |
| Guest | Server 2022 Standard Eval 20348, RDS-RD-Server installed, WinRM, workgroup, no Node |
| Users | `labuser1`/`labuser2` standard users in Remote Desktop Users; Administrator enabled |
| Network | Default Switch internal `172.27.32.1/20`; guest `172.27.40.44`; API loopback-only, no 8080 listener |
| Licensing | Server eval ~180 days remaining; RDS grace key absent on current boot (reset incident, §4); no CALs |

## 3. Reproducible compatibility matrix

### 3.1 Editions (legally available only)

| Edition | Availability | Status |
|---|---|---|
| Server 2022 Standard Eval, Desktop Experience (index 2) | Installed | **TESTED (OS/RDS); agent NOT RUN** |
| Server 2022 Datacenter Eval, Desktop Experience (index 4) | Same ISO, not installed | **BLOCKED_RESOURCE** — needs a second VM; D: below floor |
| Server 2022 Standard/Datacenter Core (index 1/3) | Same ISO | **NOT APPLICABLE** for GUI capture without extra work |
| Server 2025 Eval | Not downloaded | **BLOCKED_MEDIA** |
| Licensed Server 2019/2022/2025 | Absent | **BLOCKED_EXTERNAL_COST** |

### 3.2 Runtime scenarios

| ID | Scenario | Procedure | Expected evidence | Status |
|---|---|---|---|---|
| C-01 | Agent launch/capture/input on Server console | Install the per-machine MSI **elevated as Administrator**; run a dev agent in the `labuser1` console session; publish `charmap.exe`; launch; click/key | agent log, session row, real JPEG, input sentinel | **NOT RUN** |
| C-02 | Reconnect/backoff/revocation | Restart API/agent; revoke session; replay ticket | reconnect log, session state, 401/404, audit | **NOT RUN** |
| C-03 | MSI lifecycle | install 0.1.0 → reboot → upgrade 0.1.1 → repair → uninstall | MSI exit codes, service state, ARP version, file/XML retention | **PASS (clean lifecycle, green)** — `ok=true` |
| C-04 | Resource/stability, one user | 30–60 min session; sample CPU/RAM/disk/FPS | CSV/JSON counters, process cleanup | **BLOCKED_RESOURCE** |
| C-05 | Standard-user permissions | AppLocker allow/deny; cross-profile read/write/delete; System32 write | Event 8004, denials, file effects | **PARTIAL (Phase 2)** |
| C-06 | Two RDP sessions in eval grace | Two users via RDP; `qwinsta`; licence state | session list | **TESTED (historical 03:44; do not re-run)** |
| C-07 | Two NetPlus portal users | independent launches/input per user | per-user worker logs, two sessions | **BLOCKED_PRODUCT** |
| C-08 | Production RDS | RD Session Host + Licensing + CALs + broker | licensed mode, CAL count, broker | **BLOCKED_EXTERNAL_COST** |
| C-09 | Nested/second VM | expose virtualization; boot second guest | nested boot, resource use | **BLOCKED_RESOURCE** |
| C-10 | VM-per-app isolation | clone VM, isolated network, containment | clone + network isolation evidence | **BLOCKED_RESOURCE/COST** |
| C-11 | Snapshot-reset isolation | reset after high-risk app | clean state | **BLOCKED_POLICY** — resets eval/RDS timers |
| C-12 | In-VM AppLocker/AppContainer | standard user + policy + escape probes | event/denial evidence | **PARTIAL (Phase 2)**; not VM isolation |

## 4. Evaluation integrity (non-negotiable)

1. Windows Server Evaluation is 180 days; do not rearm, reset or snapshot-extend.
2. RDS grace is one-time 120 days; production needs a Server licence and RDS CALs.
3. No `termsrv.dll` patch, session-limit bypass, CAL/activation bypass, clock
   rollback or `GracePeriod` deletion.
4. **`clean-os` must not be restored again.** It predates the first RDP logon;
   the post-Phase-2 restore reverted the guest to that state, so the RDS
   `GracePeriod` key is absent. The next RDP logon would start a fresh 120-day
   grace; do not do that. The 180-day Windows evaluation is date-based and was
   not extended by the restore. No separate restore log was retained. Clean in
   place or use a fresh licensed lab.
5. Do not open new RDP sessions solely to re-prove two-session capability; the
   03:44 evidence is historical lab evidence.
6. Do not run snapshot-reset malware/high-risk isolation tests on an eval VM.
7. CAL-dependent and production-RDS configurations remain
   **BLOCKED_EXTERNAL_COST**; never report them as tested.

## 5. MSI lifecycle matrix (2026-12-07)

Script: `scripts/windows/run-host-agent-msi-matrix.ps1` (committed, parameterized;
`-Clean` uninstalls a prior lab product, the default refuses a dirty VM).
Inputs: x64 0.1.0 SHA-256 `48474e79…43af3e`; x64 0.1.1
`ba885ec4…c5c9cd`. Steps: preflight clean state → install 0.1.0 → service/ARP/
signature/files check → write a generated service-XML sentinel → reboot → verify
survival → upgrade to 0.1.1 → verify exact version/XML/no x86 root → delete
`node.exe` and repair → uninstall → verify service/product-file removal and the
documented XML residue. Raw output:
`.data/windows-lab/evidence/phase4-msi-matrix-2026-12-07-green.json` (green,
`ok=true`; committed copy at `docs/evidence/phase4-msi-matrix-2026-12-07-green.json`),
the earlier clean run `...-clean.json` and the dirty-VM attempt `...2026-12-07.json`.

**Pass criteria:** install exit 0 with service, x64 root and node/dist present;
upgrade exit 0 with `DisplayVersion=0.1.1`; repair restores `node.exe`; uninstall
exit 0 with no service and no product files (only the generated
`service\NetPlusHostAgent.xml` may remain, as documented); JSON `ok=true` and
process exit 0.

**Clean run (2026-12-07):** the initial preflight found the 37-byte sentinel residue;
`-Clean` removed it and the run then passed every lifecycle step:

| Step | Result |
|---|---|
| install 0.1.0 | exit 0; service exists/Stopped/Manual; x64 root; `node.exe` and `dist/index.js` present; no Program Files (x86) root; MSI `NotSigned` |
| reboot survival | service present, `dist/index.js` present, sentinel XML present |
| upgrade 0.1.1 | exit 0; service Manual; `DisplayVersion=0.1.1`; sentinel XML intact; no x86 root |
| repair 0.1.1 | exit 0; deleted `node.exe` restored; service present |
| uninstall 0.1.1 | exit 0; service removed; no product-file residue; `ProgramData` and Start Menu absent; only the documented generated `service\NetPlusHostAgent.xml` remains (37 B + its directory) |

The earlier clean run's `ok=false` was **only** because the initial dirty preflight
was scored as a failure before `-Clean` ran. The script's preflight scoring was
corrected; the green confirmation run (`phase4-msi-matrix-2026-12-07-green.json`,
`ok=true`) is the primary acceptance evidence.

**Final state:** the VM was cleanly shut down (no snapshot restore); no NetPlus
service/ARP entry/process remains, only the documented 37-byte
`service\NetPlusHostAgent.xml` residue. The RDS `GracePeriod` key is absent and
the Windows Server Eval licence remaining was ~258,743 minutes (not extended).
Evidence: `docs/evidence/phase4-final-state-2026-12-07.json`.

**Dirty-VM finding (first attempt):** install-010 exited **1603**. The log says
"A newer version of NetPlus Host Agent is already installed" at
`LaunchConditions` — an earlier partial run had left a newer build on the VM.
That is a test-environment contamination, not a clean-install result. The clean
run starts from a verified no-product state and is the evidence to cite.

## 6. Benchmark methodology (honest boundary)

**Metric:** input-to-**software-display** latency: browser capture-phase input
event → the first canvas `drawImage` containing the changed probe pixels.
Includes browser handling, WS, gateway, agent input delivery, app repaint,
capture tick, JPEG encode, transport, decode and draw.

**Excluded:** physical device/driver→browser queue, OS compositor scanout,
photons, WAN/jitter/loss, GPU decode, RDP/TSplus comparison. This is not
input-to-photon and not a user-experience claim.

**Planned harness (design only, not implemented):** disposable `_test` database
and seeded API with static SPA; real host agent; in-box C# WinForms probe with a
toggling high-contrast marker and QPC receipt/paint log; Playwright Chrome with
an injected init script wrapping WebSocket, `createImageBitmap` and
`drawImage`. Warmup 20 trials, then 3×60 s runs, nearest-rank P50/P95/P99, raw
JSON with absolute timestamps and component splits. It must refuse non-`_test`
databases, record `captureSource` and free RAM, invalidate mixed captures, use a
same-host clock (or measure the offset), use trusted Playwright input rather
than synthetic `dispatchEvent`, record input cadence, and report P99 as
descriptive unless n≥300.

**Not measurable here:** photon latency, compositor vsync, physical input path,
WAN, multi-user load, exact WGC helper capture timestamp (the helper does not
send `FrameArrived`), RDP/TSplus baseline, “low latency vs RDP/TSplus”.

**Existing local data:** `docs/benchmarks/websocket-local*.json` measure WS frame
delivery/FPS on loopback, not input-to-display. No new benchmark numbers were
produced in this pass.

## 7. TSplus lawful research summary

The cited delta is `research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md`.
Key findings:

- TSplus requires the Microsoft RDS roles to be **absent**; it is not an RDS
  deployment and its multi-session mechanism is proprietary (documented
  `/updatekernel`; exact mechanism not publicly specified).
- Vendor “no CALs” marketing is not a legal conclusion; Microsoft requires RDS
  CALs for RDS and Server CALs for server access. Do not repeat it as fact.
- The TSplus installer bootstrappers were downloaded and statically verified
  earlier; they were **not installed, activated or authorized in this pass**.
- Farm/gateway is proprietary (API 19955, weighted load, sticky sessions), not
  RD Connection Broker; no live migration documented.
- Secure Sessions is UI-only by vendor admission; Permissions edits ACLs; there
  is no documented OS sandbox.
- Client-side application command line is enabled by default; logon tickets carry
  `WinPassword` in the URL.
- Runtime behaviour, printing/audio/clipboard quality, isolation and performance
  remain unverified. No TSplus installer was executed or activated.

## 8. Reproduction commands

```powershell
# Lawful lab inventory / preflight (read-only)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 `
  -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso `
  -MinimumFreeDiskGB 8 -MinimumFreeMemoryGB 2.5

# MSI lifecycle matrix (VM must be Running; writes evidence JSON)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\run-host-agent-msi-matrix.ps1 `
  -Clean -EvidencePath .data\windows-lab\evidence\phase4-msi-matrix-YYYYMMDD.json

# Future agent-on-Server run (requires ≥2 GB guest, API reachable, Node):
# use vmconnect.exe for the console session, not RDP, to avoid a new RDS grace.
```

## 9. Blockers

| ID | Class | Fact | Unblocks when |
|---|---|---|---|
| P4-RAM | BLOCKED_RESOURCE | Host ~2.5 GB free after the VM shutdown; the guest needs 2 GB and was ~1–1.5 GiB during the matrix | Raise guest to 2 GB with host ≥2.5 GB free (3.5 preferred), one test at a time |
| P4-DISK | BLOCKED_RESOURCE | `D:` ~10.5–12 GB free; second VM/clone below floor | Free/move ≥15–20 GB |
| P4-NET | BLOCKED_NETWORK | API loopback-only; no 8080 listener; firewall needs elevation | Bind to lab switch + restricted rule, or run control plane in guest |
| P4-AGENT | NOT RUN | No NetPlus agent/reconnect/service-capture evidence on Server | C-01/C-02/C-04 complete |
| P4-CAL | BLOCKED_EXTERNAL_COST | No Server licence, RDS CALs, broker or AD deployment | Purchase/licence external resources |
| P4-WORKER | BLOCKED_PRODUCT | No per-user session worker; Session-0 service cannot capture | HOST-009 worker implemented/tested |
| P4-VMISO | BLOCKED_RESOURCE/POLICY | Nested disabled, 8 GB host, snapshot reset forbidden on eval | Larger licensed lab |
| P4-MEDIA | BLOCKED_MEDIA | No Server 2025 eval media | Official download (not this pass) |
| P4-TSPLUS | BLOCKED_POLICY | Bootstrappers downloaded/static verified earlier; not installed, activated or authorized in this pass; runtime comparison unavailable | Written authorization + isolated licensed lab |
| P4-PERF | BLOCKED_RUNTIME | No instrumented RDP/TSplus baseline; harness not implemented | Harness run + comparable baselines |

## 10. Explicit non-claims

- Windows Server OS/RDS capability is not NetPlus agent compatibility.
- Two RDP sessions in evaluation grace are not licensed RDS parity.
- The MSI lifecycle matrix is not service capture or multi-user acceptance.
- No TSplus runtime, performance, isolation, printing/audio/clipboard or farm
  behaviour was observed.
- No photon/WAN/multi-user benchmark or RDP/TSplus comparison was produced.
- No VM-per-app isolation exists; AppLocker/AppContainer in one VM is not a VM
  boundary.
- No production RDS/CAL configuration exists.

## 11. Independent review and corrections (2026-12-07)

A read-only reviewer audited the Phase 4 claims and methodology. Critical
findings and resolutions:

- The MSI matrix was described as "RUN" before the evidence JSON existed. Now it
  is reported as partial/clean lifecycle with the exact step results and a green
  confirmation requirement.
- "No grace reset" contradicted the disclosed snapshot incident. The wording now
  says no **deliberate** reset; the `clean-os` restore left the RDS
  `GracePeriod` key absent and the next RDP logon would start a fresh grace.
- The matrix evidence and script were git-ignored/hardcoded. The two-session
  transcript is committed under `docs/evidence/`, and the parameterized script
  is `scripts/windows/run-host-agent-msi-matrix.ps1` with a clean preflight,
  strict assertions, documented-residue uninstall check and non-zero exit.
- The TSplus plan still suggested using `NP-LAB-BASE`/`clean-os`. It now says use
  a fresh disposable VM with RDS absent.
- "NetPlus is an RDS + CAL architecture" was an overclaim; it is now the
  intended licensed multi-user path, not the shipping WebSocket agent path.
- The informal 13–17 FPS observation is labeled as not a benchmark; the 2 s
  dedup cadence claim, duplicate raw file and missing input-to-display statement
  were corrected.
- `ENF-010` moved DISCOVERED → BLOCKED (RAM/disk/nested/policy); `COMP-004`
  stays IN_PROGRESS only for the lab environment/installer work, with agent
  compatibility explicitly NOT TESTED.

Remaining unverified: agent-on-Server capture/input/reconnect, service capture,
multi-user NetPlus, production RDS/CALs, TSplus runtime, VM isolation, and any
photon/WAN/multi-user benchmark or RDP/TSplus comparison.
