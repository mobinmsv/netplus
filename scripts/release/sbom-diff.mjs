#!/usr/bin/env node
/**
 * Compare two CycloneDX SBOMs and emit a reviewed diff artifact.
 *
 * Typical CI use:
 *   node scripts/release/generate-sbom.mjs --output artifacts/SBOM.generated.json
 *   node scripts/release/sbom-diff.mjs \
 *     --base docs/SBOM.json --head artifacts/SBOM.generated.json \
 *     --json-out artifacts/sbom-diff.json --markdown-out artifacts/sbom-diff.md \
 *     --fail-on-diff
 *
 * Exit codes: 0 no difference (or --fail-on-diff not set), 1 drift with
 * --fail-on-diff, 2 unreadable/invalid input.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { diffSboms, renderDiffMarkdown } from "./lib/sbom.mjs";

const { values } = parseArgs({
  options: {
    base: { type: "string" },
    head: { type: "string" },
    "json-out": { type: "string" },
    "markdown-out": { type: "string" },
    "fail-on-diff": { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
  allowPositionals: false,
});

if (values.help || !values.base || !values.head) {
  console.log(
    `Usage: node scripts/release/sbom-diff.mjs --base <sbom.json> --head <sbom.json> [--json-out <path>] [--markdown-out <path>] [--fail-on-diff]`,
  );
  process.exit(values.help ? 0 : 2);
}

function readSbom(path) {
  const absolute = resolve(process.cwd(), path);
  if (!existsSync(absolute)) {
    console.error(`ERROR: SBOM not found: ${absolute}`);
    process.exit(2);
  }
  try {
    return { path: absolute, sbom: JSON.parse(readFileSync(absolute, "utf8")) };
  } catch (error) {
    console.error(`ERROR: cannot parse ${absolute}: ${error.message}`);
    process.exit(2);
  }
}

const base = readSbom(values.base);
const head = readSbom(values.head);
const diff = diffSboms(base.sbom, head.sbom);
const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  base: {
    path: base.path,
    components: diff.counts.baseComponents,
    lockSha256: diff.baseLockSha256,
  },
  head: {
    path: head.path,
    components: diff.counts.headComponents,
    lockSha256: diff.headLockSha256,
  },
  counts: diff.counts,
  lockChanged: diff.lockChanged,
  metadataMismatch: diff.metadataMismatch,
  changed: diff.changed,
  added: diff.added,
  removed: diff.removed,
  versionChanged: diff.versionChanged,
  licenseChanged: diff.licenseChanged,
};

if (values["json-out"]) {
  const target = resolve(process.cwd(), values["json-out"]);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`wrote ${target}`);
}
if (values["markdown-out"]) {
  const target = resolve(process.cwd(), values["markdown-out"]);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(
    target,
    renderDiffMarkdown(diff, { baseLabel: base.path, headLabel: head.path }),
    "utf8",
  );
  console.log(`wrote ${target}`);
}

console.log(
  `SBOM diff: ${diff.counts.baseComponents} -> ${diff.counts.headComponents} components; lock ${
    diff.lockChanged ? "changed" : "unchanged"
  }; added ${diff.counts.added}, removed ${diff.counts.removed}, version ${diff.counts.versionChanged}, license ${diff.counts.licenseChanged}`,
);

if (diff.changed && values["fail-on-diff"]) {
  console.error(
    "RESULT: FAIL — SBOM drift requires regenerating docs/SBOM.json with scripts/release/generate-sbom.mjs.",
  );
  process.exit(1);
}
console.log(
  diff.changed
    ? "RESULT: DRIFT DETECTED (not failing; --fail-on-diff not set)."
    : "RESULT: PASS — no SBOM differences.",
);
process.exit(0);
