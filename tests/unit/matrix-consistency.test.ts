import { describe, expect, it } from "vitest";
import { findMismatches, summarizeFeatures } from "../../scripts/docs/check-matrix.mjs";

const features = [
  { status: "VERIFIED" },
  { status: "VERIFIED" },
  { status: "TESTED" },
  { status: "IN_PROGRESS" },
];
const summary = summarizeFeatures(features);
const checks = [
  { file: "docs/PROJECT_STATUS.md", anchor: /Current authoritative numbers[^\n]*/ },
];

describe("matrix consistency", () => {
  it("summarizes statuses and evidence percentage", () => {
    expect(summary.total).toBe(4);
    expect(summary.counts.VERIFIED).toBe(2);
    expect(summary.counts.IN_PROGRESS).toBe(1);
    expect(summary.evidence).toBe(3);
    expect(summary.evidencePercent).toBe("75.0");
  });

  it("accepts a current banner that matches the matrix", () => {
    const docs = {
      "docs/PROJECT_STATUS.md":
        "Current authoritative numbers: 4 matrix rows: 2 VERIFIED / 1 TESTED / 0 IMPLEMENTED / 1 IN_PROGRESS / 0 BLOCKED / 0 DISCOVERED / 0 N/A (75.0% evidence coverage)",
    };
    expect(findMismatches(summary, docs, checks)).toEqual([]);
  });

  it("reports a stale banner with file, expected and found values", () => {
    const docs = {
      "docs/PROJECT_STATUS.md":
        "Current authoritative numbers: 4 matrix rows: 1 VERIFIED / 1 TESTED / 0 IMPLEMENTED / 1 IN_PROGRESS / 0 BLOCKED / 0 DISCOVERED / 0 N/A (50.0%)",
    };
    const errors = findMismatches(summary, docs, checks);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("docs/PROJECT_STATUS.md");
    expect(errors[0]).toContain("2 VERIFIED");
    expect(errors[0]).toContain("1 VERIFIED");
  });

  it("fails when the anchored banner is missing", () => {
    const errors = findMismatches(summary, { "docs/PROJECT_STATUS.md": "no counts here" }, checks);
    expect(errors[0]).toContain("missing");
  });

  it("checks a multi-line tuple and percentage", () => {
    const multi = [
      {
        file: "docs/PARITY_AUDIT_2026-12-09.md",
        anchor: /- 129 tracked rows:[\s\S]{0,260}?N\/A\./,
      },
    ];
    const docs = {
      "docs/PARITY_AUDIT_2026-12-09.md":
        "- 129 tracked rows: 2 VERIFIED / 1 TESTED / 0 IMPLEMENTED / 1 IN_PROGRESS /\n  0 BLOCKED / 0 DISCOVERED / 0 N/A.\n- coverage: **3/4 = 75.0%**",
    };
    expect(findMismatches(summary, docs, multi)).toEqual([]);
  });
});
