import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildReport,
  percentile,
  summarizeRun,
} from "../../scripts/bench/reference-compare.mjs";

describe("reference benchmark core", () => {
  it("computes percentiles with linear interpolation and handles empty input", () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([10], 95)).toBe(10);
    expect(percentile([100, 200], 50)).toBe(150);
    expect(percentile([1, 2, 3, 4, 5], 95)).toBeCloseTo(4.8, 5);
  });

  it("summarizes latency and bandwidth for a run", () => {
    const summary = summarizeRun([
      { latencyMs: 100, bytes: 1000, seconds: 1 },
      { latencyMs: 200, bytes: 3000, seconds: 2 },
    ]);
    expect(summary.count).toBe(2);
    expect(summary.p50).toBe(150);
    expect(summary.p95).toBeCloseTo(195, 5);
    expect(summary.bandwidthKbps).toBeCloseTo(10.667, 2);
  });

  it("returns a stable empty summary", () => {
    expect(summarizeRun([])).toEqual({ count: 0, p50: null, p95: null, bandwidthKbps: 0 });
  });

  it("builds a traceable report with the source hash and every run", () => {
    const report = buildReport({
      product: "NetPlus",
      version: "0.1.0",
      host: "NP-LAB-BASE",
      sourceSha256: "a".repeat(64),
      runs: [
        { name: "app-session", samples: [{ latencyMs: 120, bytes: 800, seconds: 1 }] },
        { name: "rdp-session", samples: [{ latencyMs: 90, bytes: 900, seconds: 1 }] },
      ],
    });
    expect(report.schemaVersion).toBe(1);
    expect(report.sourceSha256).toBe("a".repeat(64));
    expect(report.runs.map((run) => run.name)).toEqual(["app-session", "rdp-session"]);
    expect(report.runs[0].p50).toBe(120);
    expect(report.claim).toContain("no superiority claim");
  });

  it("runs the CLI and writes the report next to the samples", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "np-bench-"));
    const input = path.join(dir, "samples.json");
    const output = path.join(dir, "report.json");
    writeFileSync(input, JSON.stringify({
      product: "NetPlus",
      version: "0.1.0",
      host: "NP-LAB-BASE",
      runs: [{ name: "smoke", samples: [{ latencyMs: 100, bytes: 1000, seconds: 1 }] }],
    }));
    execFileSync(process.execPath, ["scripts/bench/reference-compare.mjs", "--input", input, "--out", output], {
      cwd: path.resolve(__dirname, "..", ".."),
    });
    const report = JSON.parse(readFileSync(output, "utf8"));
    expect(report.sourceSha256).toHaveLength(64);
    expect(report.runs[0].p95).toBe(100);
  });
});
