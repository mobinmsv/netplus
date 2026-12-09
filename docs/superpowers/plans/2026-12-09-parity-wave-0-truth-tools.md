# Wave 0 — Truth and Measurement Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the parity matrix the single machine-checked source of counts, and add the measurement core that any later NetPlus-vs-TSplus claim must use.

**Architecture:** Two small Node ESM tools under `scripts/`: one reads `docs/FEATURE_MATRIX.json` and fails when a current status banner disagrees with it; one computes percentile/bandwidth summaries from raw benchmark samples and writes a versioned JSON report. Both are pure functions with unit tests; CLI wrappers are thin.

**Tech Stack:** Node 22 ESM, Vitest, existing `pnpm` scripts.

**Spec:** `docs/superpowers/plans/2026-12-09-tsplus-parity-superiority.md` (Wave 0, cards W0.2/W0.3), `docs/FEATURE_MATRIX.json`.

## Global Constraints

- No network access in tests.
- No numeric superiority claim is produced by these tools; they only compute and verify.
- Node built-ins only; no new dependency.
- Exit code 1 on any mismatch; the message must name the file, the expected tuple and the found tuple.
- Historical documents are not edited by this plan.

## Review Focus

1. A historical tuple inside the same file must not be mistaken for the current one: each check anchors to a named line/field.
2. A missing anchor is a failure, not a skip.
3. Percentile math must handle empty and single-sample inputs without `NaN`.
4. Report JSON must carry the input file hash so a later claim can be traced to the exact samples.
5. The matrix checker must fail when a current banner is manually edited to a wrong count.

---

### Task 1: Matrix consistency checker

**Files:**
- Create: `scripts/docs/check-matrix.mjs`
- Create: `tests/unit/matrix-consistency.test.ts`
- Modify: `package.json` (add `verify:matrix`)

**Interfaces:**
- `summarizeFeatures(features: Array<{status: string}>): { total: number; counts: Record<string, number>; evidence: number; evidencePercent: string }`
- `findMismatches(summary, docs: Record<string, string>): string[]` — `docs` maps repo-relative path to file content.
- CLI `node scripts/docs/check-matrix.mjs` reads `docs/FEATURE_MATRIX.json` and the anchored files from disk.

- [ ] **Step 1: Write the failing test**

`tests/unit/matrix-consistency.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { findMismatches, summarizeFeatures } from "../../scripts/docs/check-matrix.mjs";

const features = [
  { status: "VERIFIED" }, { status: "VERIFIED" },
  { status: "TESTED" }, { status: "IN_PROGRESS" },
];
const summary = summarizeFeatures(features);

describe("matrix consistency", () => {
  it("summarizes statuses and evidence percentage", () => {
    expect(summary.total).toBe(4);
    expect(summary.counts.VERIFIED).toBe(2);
    expect(summary.evidence).toBe(3);
    expect(summary.evidencePercent).toBe("75.0");
  });

  it("accepts a current banner that matches the matrix", () => {
    const docs = {
      "docs/PROJECT_STATUS.md": "Current authoritative numbers: 4 matrix rows: 2 VERIFIED / 1 TESTED / 0 IMPLEMENTED / 1 IN_PROGRESS / 0 BLOCKED / 0 DISCOVERED / 0 N/A (75.0% evidence coverage)",
    };
    expect(findMismatches(summary, docs)).toEqual([]);
  });

  it("reports a stale banner with file, expected and found values", () => {
    const docs = {
      "docs/PROJECT_STATUS.md": "Current authoritative numbers: 4 matrix rows: 1 VERIFIED / 1 TESTED / 0 IMPLEMENTED / 1 IN_PROGRESS / 0 BLOCKED / 0 DISCOVERED / 0 N/A (50.0%)",
    };
    const errors = findMismatches(summary, docs);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("docs/PROJECT_STATUS.md");
    expect(errors[0]).toContain("2 VERIFIED");
    expect(errors[0]).toContain("1 VERIFIED");
  });

  it("fails when the anchored banner is missing", () => {
    expect(findMismatches(summary, { "docs/PROJECT_STATUS.md": "no counts here" })[0]).toContain("missing");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/matrix-consistency.test.ts`
Expected: FAIL — cannot resolve `scripts/docs/check-matrix.mjs`.

- [ ] **Step 3: Implement the checker**

`scripts/docs/check-matrix.mjs` exports `summarizeFeatures` and `findMismatches`. Keep the anchor table in one place:

```js
export const CURRENT_CHECKS = [
  { file: "docs/PROJECT_STATUS.md", anchor: /Current authoritative numbers[^\n]*/ },
  { file: "docs/PARITY_REPORT.md", anchor: /Current authoritative numbers[^\n]*/ },
  { file: "docs/TEST_REPORT.md", anchor: /Current authoritative numbers[^\n]*/ },
  { file: "docs/PARITY_AUDIT_2026-12-09.md", anchor: /- 129 tracked rows:[^\n]*/ },
  { file: ".project-state/CURRENT_PHASE.md", anchor: /^- Matrix:[^\n]*/m },
];
```

The first anchor line in `docs/PARITY_AUDIT_2026-12-09.md` wraps after `IN_PROGRESS /`; read the next line too when the first line ends with `/`. Simpler: allow the anchor regex to match the two-line block by joining lines 10–11; or change the check to search the first 40 lines for a tuple and require exactly one current tuple. Decide: use a per-file `window` (array of lines) and find the first line containing `VERIFIED /`; if that line ends with `/`, append the next line. This keeps it anchored to the current section.

`findMismatches` extracts the first tuple matching:

```
/(\d+) VERIFIED \/ (\d+) TESTED \/ (\d+) IMPLEMENTED \/ (\d+) IN_PROGRESS \/ (\d+) BLOCKED \/ (\d+) DISCOVERED \/ (\d+) (?:N\/A|NOT_APPLICABLE)/
```

from the anchored line (or joined pair). Compare to `summary.counts`. Also require the percentage in the same anchored text to equal `${summary.evidencePercent}%`.

CLI: read files, call `findMismatches`, print each error, exit 1; otherwise print `matrix counts consistent (129 rows, 52.7% evidence)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/unit/matrix-consistency.test.ts`
Expected: 4 passed.

- [ ] **Step 5: Wire the command and run it**

Add to root `package.json` scripts: `"verify:matrix": "node scripts/docs/check-matrix.mjs"`.
Run: `pnpm verify:matrix`
Expected: exit 0 and the current counts.

- [ ] **Step 6: Commit**

```bash
git add scripts/docs/check-matrix.mjs tests/unit/matrix-consistency.test.ts package.json
git commit -m "test(docs): machine-check parity matrix counts"
```

---

### Task 2: Benchmark summary core

**Files:**
- Create: `scripts/bench/reference-compare.mjs`
- Create: `tests/unit/reference-benchmark.test.ts`
- Modify: `package.json` (add `bench:reference`)

**Interfaces:**
- `percentile(values: number[], p: number): number | null`
- `summarizeRun(samples: Array<{ latencyMs: number; bytes: number; seconds: number }>): { p50: number; p95: number; bandwidthKbps: number; count: number }`
- `buildReport(input: { product: string; version: string; host: string; runs: Array<{ name: string; samples: ... }>; sourceSha256: string }): object`
- CLI `node scripts/bench/reference-compare.mjs --input samples.json --out report.json`

- [ ] **Step 1: Write the failing test** covering p50/p95, empty input, single sample, bandwidth math, and report schema fields.
- [ ] **Step 2: Run it and watch it fail.**
- [ ] **Step 3: Implement the pure functions and CLI.** No adapters that pretend to drive TSplus; the input file is the adapter boundary.
- [ ] **Step 4: Run it and watch it pass.**
- [ ] **Step 5: Run the CLI on a tiny fixture** written to the OS temp directory; verify report JSON has `sourceSha256` and both runs.
- [ ] **Step 6: Commit.**

---

### Task 3: Reference-lab runbook (blocked execution, executable documentation)

**Files:**
- Create: `docs/REFERENCE_LAB.md`

- [ ] **Step 1: Write the runbook** with: host requirements (RAM/disk), isolated VM, TSplus trial install, snapshot, network isolation, recording of version/hash/licence, shutdown/restore, and the rule that trial use is evaluation-only.
- [ ] **Step 2: Add an evidence template** `docs/evidence/reference-lab/README.md` with fields and the exact commands to fill them.
- [ ] **Step 3: Commit.**
- [ ] **Step 4: Record the current blocker** in `.project-state/BLOCKERS.md`: host has 7.9 GB RAM / one VM at a time; second VM needs more RAM.

---

## Self-Review

- Spec coverage: W0.2 and W0.3 covered; W0.1 is documentation only because the second VM is blocked; W0.4/W0.5 are owner/remote decisions and stay in the master plan.
- No fabricated TSplus numbers; the harness only summarizes samples.
- Task 1 anchors prevent historical tuples from being checked by accident.
- No new dependencies.
