import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function percentile(values, p) {
  const numbers = values.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (numbers.length === 0) return null;
  const rank = Math.max(0, Math.min(100, Number(p))) / 100;
  const index = rank * (numbers.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return numbers[lower] + (numbers[upper] - numbers[lower]) * (index - lower);
}

export function summarizeRun(samples) {
  const valid = samples.filter((sample) =>
    Number.isFinite(Number(sample.latencyMs)) &&
    Number.isFinite(Number(sample.bytes)) &&
    Number.isFinite(Number(sample.seconds)),
  );
  if (valid.length === 0) return { count: 0, p50: null, p95: null, bandwidthKbps: 0 };
  const latency = valid.map((sample) => Number(sample.latencyMs));
  const bytes = valid.reduce((total, sample) => total + Number(sample.bytes), 0);
  const seconds = valid.reduce((total, sample) => total + Number(sample.seconds), 0);
  return {
    count: valid.length,
    p50: percentile(latency, 50),
    p95: percentile(latency, 95),
    bandwidthKbps: seconds > 0 ? (bytes * 8) / seconds / 1000 : 0,
  };
}

export function buildReport({ product, version, host, sourceSha256, runs }) {
  return {
    schemaVersion: 1,
    product,
    version,
    host,
    sourceSha256,
    runs: runs.map((run) => ({ name: run.name, ...summarizeRun(run.samples ?? []) })),
    claim: "Summary only; no superiority claim is made without a same-host reference run.",
  };
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--input") args.input = argv[++index];
    else if (argv[index] === "--out") args.out = argv[++index];
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input || !args.out) {
    console.error("usage: node scripts/bench/reference-compare.mjs --input samples.json --out report.json");
    process.exitCode = 2;
    return;
  }
  const inputPath = path.resolve(args.input);
  const raw = readFileSync(inputPath, "utf8");
  const input = JSON.parse(raw);
  if (!Array.isArray(input.runs)) {
    console.error("input: runs must be an array");
    process.exitCode = 2;
    return;
  }
  const report = {
    ...buildReport({
      product: input.product ?? "unknown",
      version: input.version ?? "unknown",
      host: input.host ?? "unknown",
      sourceSha256: createHash("sha256").update(raw).digest("hex"),
      runs: input.runs,
    }),
    generatedAt: new Date().toISOString(),
  };
  writeFileSync(path.resolve(args.out), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`wrote ${args.out} (${report.runs.length} runs, source ${report.sourceSha256.slice(0, 12)}…)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
