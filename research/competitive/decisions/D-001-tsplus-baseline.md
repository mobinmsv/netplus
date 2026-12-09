# DECISION D-001 — TSplus baseline: blocked on host capacity, not acquisition

**Date:** 2026-12-09
**State:** `BLOCKED_EXTERNAL_DEPENDENCY`

## Finding

- `research/reference-products/Setup-TSplus.exe` is already present, SHA-256
  `b731212f…47bc7`, Authenticode `Valid` (signer `CN=TSplus SAS`). Acquisition
  is not the blocker.
- Host: 7.93 GB RAM, ~1 GB free; Intel i5-3360M, **2 physical cores / 4
  threads**; D: ~18.9 GB free. `NP-LAB-BASE` is off, 2 vCPU, 1–1.5 GB.
- A citable same-host comparison is not possible on this hardware. The CPU is
  the harder blocker than RAM; 2 vCPU on 2 physical cores is already full
  oversubscription.

## Decision

1. Keep the TSplus column empty. Do not fabricate any comparison.
2. Prepare a sequential, clean-snapshot, in-guest harness for a 16 GB /
   4-physical-core host; record the current host as `BLOCKED`.
3. Keep `docs/REFERENCE_LAB.md` as the runbook and
   `docs/competitive/TSPLUS_BENCHMARK_MATRIX.md` as the empty-to-fill matrix.
4. Minimum citable config: 16 GB / 4 physical cores / 40 GB free; guest 4 GB
   fixed, 2–4 vCPU, 1280×800, loopback-only.
5. The TSplus trial terms must be accepted by a human in the guest; all runs
   must stay within the trial window.

## Rejected alternatives

- Simultaneous NetPlus + TSplus on this host: does not fit (~8.3 GB working set)
  and doubles scheduling noise.
- Host browser + guest server: noisier and still over budget.
- Reporting a research-only/marketing comparison: forbidden by the mission.

## Evidence

- Subagent report: host budget, snapshot design, workload contract, stop
  conditions (2026-12-09).
- `docs/REFERENCE_LAB.md`, `docs/competitive/TSPLUS_BENCHMARK_MATRIX.md`.
