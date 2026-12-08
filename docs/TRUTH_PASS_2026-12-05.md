# Wave 0 — Truth pass (2026-12-05)

**Scope:** recompute the feature matrix from its source, reconcile it with
`docs/GAP_ANALYSIS_2026-12-05.md`, `docs/PARITY_ROADMAP.md` and
`.project-state/PARITY_PROGRAM.md`, and record every discrepancy. No product code was
changed in this pass. This document is evidence coverage accounting, **not** a claim of
runtime parity with TSplus.

## 1. Base state at start

- Branch `main`, worktree changes: `AGENTS.md` modified, `prompts/` and `skills/`
  untracked. No source change was reverted or committed by this pass.
- `docs/FEATURE_MATRIX.json` `generatedAt`: `2026-12-04T15:18:21+03:30`.
- Committed summary: 128 rows — 20 VERIFIED, 33 TESTED, 32 IMPLEMENTED, 12 IN_PROGRESS,
  2 DISCOVERED, 28 BLOCKED, 1 NOT_APPLICABLE; `verifiedOrTestedPercent` 41.4.
- `docs/FEATURE_MATRIX.md` (committed) disagreed with that same JSON: it stated
  **51 verified-or-tested (39.8 %)**.

## 2. Why the artifacts disagreed

`scripts/docs/generate_matrix.py` is the single source for the JSON, the Markdown and
`REQUIREMENTS_TRACEABILITY.csv`. The committed JSON/MD had drifted from the generator in
both directions, so neither artifact could be quoted:

| Row | Committed JSON | Generator (before fix) | Reality checked in this pass | Action |
|---|---|---|---|---|
| SEC-002 IP allow/deny | BLOCKED | TESTED | unit 27 + integration 6 + E2E + audit | generator kept TESTED |
| SEC-003 geo policies | BLOCKED | TESTED | same suites + 8 GeoIP unit tests | generator kept TESTED |
| OPS-007 alerts | TESTED | DISCOVERED | unit 18 + integration 10 + SMTP sink | generator corrected to TESTED |
| HOST-011 heartbeat | TESTED | IMPLEMENTED | integration heartbeat-threshold test | generator corrected to TESTED |
| HOST-007 clipboard | TESTED | IMPLEMENTED | integration host-binding test (1 passed) | generator corrected to TESTED |
| TR-008 multi-monitor | IMPLEMENTED | BLOCKED | no monitor-selection code; primary monitor only | generator kept BLOCKED (honest downgrade) |

## 3. Evidence run in this pass

| Command | Result |
|---|---|
| `npx vitest run tests/unit/network-policy.test.ts tests/unit/notifications.test.ts tests/unit/geoip-download.test.ts` | 3 files, **53 passed** |
| `npx vitest run tests/integration/network-access.test.ts tests/integration/notifications.test.ts` | 2 files, **16 passed** (real Postgres `netplus_test`) |
| `npx vitest run tests/integration/host-binding.test.ts` | 1 file, **1 passed** |

## 4. Recomputed matrix after regeneration

`py scripts/docs/generate_matrix.py` (now including the two generator corrections):

- `generatedAt`: `2026-12-06T03:23` (final regeneration after SEC-004 landed)
- 128 rows — **20 VERIFIED, 36 TESTED, 30 IMPLEMENTED, 12 IN_PROGRESS, 2 DISCOVERED,
  27 BLOCKED, 1 NOT_APPLICABLE**
- verified-or-tested: **56 (43.8 %)** of tracked scope; open rows **41** (27 BLOCKED,
  12 IN_PROGRESS, 2 DISCOVERED)
- Row movements versus the committed JSON: `SEC-002` BLOCKED → TESTED,
  `SEC-003` BLOCKED → TESTED, `SEC-004` IMPLEMENTED → TESTED (this session's card),
  `TR-008` IMPLEMENTED → BLOCKED. `HOST-007` stays TESTED on verified evidence;
  `OPS-007` and `HOST-011` were already TESTED in the committed JSON and are now
  TESTED in the generator as well.

## 5. Recorded discrepancies

| ID | Discrepancy | Status |
|---|---|---|
| W0-01 | `FEATURE_MATRIX.md` claimed 51 (39.8 %) while its own JSON said 53 (41.4 %) | **Resolved** by regeneration — both now 56 (43.8 %) |
| W0-02 | `PARITY_ROADMAP.md` and `PARITY_PROGRAM.md` say **43** open rows (28 BLOCKED + 12 IN_PROGRESS + 3 DISCOVERED); recomputed is **41** (27 + 12 + 2) | **Open** — roadmap overcounts SEC-002, SEC-003 and OPS-007, all delivered and now TESTED |
| W0-03 | Committed JSON lagged the generator for SEC-002/003, OPS-007, HOST-011, HOST-007, TR-008 | **Resolved** — generator aligned to verified evidence and regenerated |
| W0-04 | `GAP_ANALYSIS` states "35 unit + 6 integration" for SEC-002; the unit suite is 27 tests | **Open (documentation drift)** — numbers below are now measured |
| W0-05 | `GAP_ANALYSIS` states "21 unit + 11 integration" for OPS-007; measured 18 unit + 10 integration | **Open (documentation drift)** |
| W0-06 | Roadmap lists `SEC-002`/`SEC-003` as BLOCKED work despite merged code and passing tests | **Open** — cards P-002 should be closed in the board, not re-planned |
| W0-07 | `GAP_ANALYSIS` says the installer SHA-256 is `4eb86ff7…` (137,661,031 B) while `NEXT_ACTION.md` records `75bf7e50…` (137,661,420 B) for the latest build | **Open** — two builds; neither was re-verified here |

## 6. Honest limits

- No TSplus runtime behaviour was observed; `REF-004` remains BLOCKED (no booted lab VM).
- `TR-003` HTML5 RDP stays BLOCKED: route/client scaffold exists, but no real guacd, RDS
  host, credential resolver, pixels or input.
- `ENF-004`/`ENF-006` stay BLOCKED: AppContainer adapter and DACL measurement exist, but
  cross-user/RDS adversarial acceptance does not.
- These counts are **evidence coverage**; they are not a parity percentage.
