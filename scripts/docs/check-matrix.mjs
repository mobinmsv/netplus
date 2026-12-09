import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STATUS_ORDER = ["VERIFIED", "TESTED", "IMPLEMENTED", "IN_PROGRESS", "BLOCKED", "DISCOVERED", "NOT_APPLICABLE"];

export const CURRENT_CHECKS = [
  { file: "docs/PROJECT_STATUS.md", anchor: /Current authoritative numbers[^\n]*/ },
  { file: "docs/PARITY_REPORT.md", anchor: /Current authoritative numbers[^\n]*/ },
  { file: "docs/TEST_REPORT.md", anchor: /Current authoritative numbers[^\n]*/ },
  { file: "docs/PARITY_AUDIT_2026-12-09.md", anchor: /- \d+ tracked rows:[\s\S]{0,260}?N\/A\./ },
  { file: ".project-state/CURRENT_PHASE.md", anchor: /^- Matrix:[^\n]*/m },
];

const TUPLE = /(\d+) VERIFIED \/ (\d+) TESTED \/ (\d+) IMPLEMENTED \/ (\d+) IN_PROGRESS \/ (\d+) BLOCKED \/ (\d+) DISCOVERED \/ (\d+) (?:N\/A|NOT_APPLICABLE)/;

export function summarizeFeatures(features) {
  const counts = Object.fromEntries(STATUS_ORDER.map((status) => [status, 0]));
  for (const feature of features) {
    const status = feature?.status === "N/A" ? "NOT_APPLICABLE" : feature?.status;
    if (status in counts) counts[status] += 1;
  }
  const total = features.length;
  const evidence = counts.VERIFIED + counts.TESTED;
  return {
    total,
    counts,
    evidence,
    evidencePercent: total === 0 ? "0.0" : ((evidence / total) * 100).toFixed(1),
  };
}

export function expectedTuple(summary) {
  return STATUS_ORDER.map((status) => `${summary.counts[status]} ${status === "NOT_APPLICABLE" ? "N/A" : status}`).join(" / ");
}

export function findMismatches(summary, docs, checks = CURRENT_CHECKS) {
  const errors = [];
  const expected = expectedTuple(summary);
  for (const check of checks) {
    const content = docs[check.file];
    if (typeof content !== "string") {
      errors.push(`${check.file}: missing current counts anchor (file not provided)`);
      continue;
    }
    const match = content.match(check.anchor);
    if (!match) {
      errors.push(`${check.file}: missing current counts anchor`);
      continue;
    }
    const block = match[0].replace(/\s+/g, " ");
    const tuple = block.match(TUPLE);
    if (!tuple) {
      errors.push(`${check.file}: missing counts tuple; expected ${expected}`);
      continue;
    }
    const issues = [];
    const found = tuple.slice(1, 8).map(Number);
    const wanted = STATUS_ORDER.map((status) => summary.counts[status]);
    if (found.some((value, index) => value !== wanted[index])) {
      issues.push(`counts: expected ${expected}; found ${tuple[0]}`);
    }
    const percent = block.match(/(\d+(?:\.\d+)?)%/);
    if (percent && percent[1] !== summary.evidencePercent) {
      issues.push(`percentage: expected ${summary.evidencePercent}%; found ${percent[1]}%`);
    }
    if (issues.length > 0) {
      errors.push(`${check.file}: stale; ${issues.join("; ")}`);
    }
  }
  return errors;
}

function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const matrix = JSON.parse(readFileSync(path.join(repoRoot, "docs", "FEATURE_MATRIX.json"), "utf8"));
  const summary = summarizeFeatures(matrix.features ?? []);
  const docs = Object.fromEntries(
    CURRENT_CHECKS.map(({ file }) => [file, readFileSync(path.join(repoRoot, file), "utf8")]),
  );
  const errors = findMismatches(summary, docs);
  if (errors.length > 0) {
    for (const error of errors) console.error(`matrix: ${error}`);
    process.exitCode = 1;
    return;
  }
  const counts = STATUS_ORDER.map((status) => summary.counts[status]).join("/");
  console.log(`matrix counts consistent (${summary.total} rows, ${counts}, ${summary.evidencePercent}% evidence)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
