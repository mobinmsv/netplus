# Reference lab — NetPlus vs TSplus measurement

**Status:** runbook ready, execution **BLOCKED** on host RAM (2026-12-09).

This lab exists for one purpose: produce a lawful, repeatable, same-host
comparison between NetPlus and a TSplus trial. It is not a reverse-engineering
target and it never touches production data.

## Rules

- Use only a publicly available trial installer and its documented evaluation
  terms. No crack, keygen, licence patch or redistribution.
- The VM is isolated: host-only or NAT, no inbound access, no shared clipboard
  with the host unless the test requires it.
- Snapshot before and after every run. Restore the clean snapshot after each
  comparison so both products meet the same OS state.
- Record the installer SHA-256 and the installed version; an unrecorded run is
  not evidence.
- Do not claim superiority from one run. The harness requires three runs of the
  same scenario.

## Host requirement and current blocker

| Item | Required | Current host (2026-12-09) |
|---|---|---|
| RAM | 16 GB recommended; 12 GB minimum for host + one VM + browser | **7.9 GB total, 0.8 GB free** |
| vCPU | 4 | 2 vCPU assigned to `NP-LAB-BASE` |
| Disk | 40 GB free | ~20 GB free |
| Hyper-V | Running | `vmms` running; `NP-LAB-BASE` is Off |

Running the NetPlus stack, a browser and a Windows Server VM simultaneously on
this host is not realistic. A second VM or more RAM is required before W0.1 can
produce evidence.

## Runbook

1. Confirm the trial terms and record the installer path/hash.
2. Restore or create a clean Windows Server 2022 Evaluation checkpoint.
3. Install TSplus Remote Access trial with default options; record the exact
   version and the components selected.
4. Reboot, take snapshot `tsplus-clean`, and disconnect the VM from the internet.
5. Record the evidence file from the template in
   `docs/evidence/reference-lab/README.md`.
6. Start the same test application used for NetPlus (Character Map plus one
   heavier Win32 app), the same display size and the same browser build.
7. Run the measurement three times per product, alternating order, and save the
   raw samples as JSON.
8. Feed each sample file to
   `pnpm bench:reference --input <samples.json> --out <report.json>`.
9. Compare the reports only when both products were measured on the same host,
   VM state, app and display size.
10. Shut down, restore `tsplus-clean`, and record any deviation.

## What the harness measures

- Input-to-display latency in milliseconds (P50 and P95).
- Frame rate and bytes per second.
- Session establishment time.
- Host and browser CPU where available.

The harness writes a JSON report with the SHA-256 of the input samples. A number
without that hash is not citable in a release claim.

## Stop conditions

- Trial terms do not permit the intended use.
- The VM cannot be isolated.
- The host cannot run both stacks under the same conditions.
- A run requires production data or a customer system.
