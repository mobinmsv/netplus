#!/usr/bin/env node
/**
 * Generate a CycloneDX 1.5 SBOM from the actual production dependency tree.
 * This is intentionally small and transparent: it uses `pnpm licenses list`
 * (the installed tree), not a hand-maintained component list.
 *
 * It does not claim vulnerability status. Pair it with `audit-prod.mjs` and
 * `osv-scan.mjs`.
 *
 * Flags:
 *   --output <path>  write the SBOM to another path (default docs/SBOM.json)
 *   --check          compare with the existing file instead of writing; exit 1
 *                    if the lockfile/components differ (timestamp is ignored)
 *   --summary        print component counts and license distributions as
 *                    Markdown, for refreshing the dependency/licence inventory
 */
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { diffSboms } from "./lib/sbom.mjs";

const root = resolve(import.meta.dirname, "../..");
const { values } = parseArgs({
  options: {
    output: { type: "string" },
    check: { type: "boolean", default: false },
    summary: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
  allowPositionals: false,
});

if (values.help) {
  console.log(`Usage: node scripts/release/generate-sbom.mjs [--output <path>] [--check] [--summary]

Without flags, regenerates docs/SBOM.json from the installed production tree.
--check compares the generated SBOM with the existing file and fails on drift.
--summary prints the license distributions used by the inventory documents.`);
  process.exit(0);
}

const output = values.output
  ? resolve(process.cwd(), values.output)
  : resolve(root, "docs/SBOM.json");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));

const raw = execSync("pnpm licenses list --json --prod", {
  cwd: root,
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
  shell: process.platform === "win32",
});
const byLicense = JSON.parse(raw);

const components = [];
const seen = new Set();
for (const [license, entries] of Object.entries(byLicense)) {
  for (const entry of entries) {
    const key = `${entry.name}@${entry.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const purlName = entry.name.startsWith("@")
      ? `%40${entry.name.slice(1).replace("/", "%2F")}`
      : entry.name.replace("/", "%2F");
    components.push({
      type: "library",
      "bom-ref": `pkg:npm/${purlName}@${entry.version}`,
      name: entry.name,
      version: entry.version,
      purl: `pkg:npm/${purlName}@${entry.version}`,
      licenses:
        license && license !== "Unknown" ? [{ license: { id: license } }] : [],
      ...(entry.description
        ? { description: String(entry.description).slice(0, 500) }
        : {}),
      ...(entry.homepage
        ? { externalReferences: [{ type: "website", url: entry.homepage }] }
        : {}),
      properties: [
        {
          name: "netplus:licenseSource",
          value: "pnpm licenses list --json --prod",
        },
      ],
    });
  }
}
components.sort(
  (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
);

const lockPath = resolve(root, "pnpm-lock.yaml");
// Hash canonical LF text so an autocrlf Windows checkout does not change the
// SBOM identity. The committed lockfile is LF; local generation is unchanged.
const lockText = readFileSync(lockPath, "utf8").replace(/\r\n/g, "\n");
const lockHash = createHash("sha256").update(lockText).digest("hex");
// Deterministic serial/timestamp: the same lockfile and installed tree produce
// byte-identical SBOM output, so packaging from a clean tree does not dirty it.
const serial = `${lockHash.slice(0, 8)}-${lockHash.slice(8, 12)}-5${lockHash.slice(13, 16)}-a${lockHash.slice(17, 20)}-${lockHash.slice(20, 32)}`;
const sourceDateEpoch = process.env.SOURCE_DATE_EPOCH
  ? Number(process.env.SOURCE_DATE_EPOCH) * 1000
  : null;
const timestamp =
  Number.isFinite(sourceDateEpoch) && sourceDateEpoch > 0
    ? new Date(sourceDateEpoch).toISOString()
    : new Date(statSync(lockPath).mtimeMs + 1000).toISOString();
const sbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.5",
  serialNumber: `urn:uuid:${serial}`,
  version: 1,
  metadata: {
    timestamp,
    tools: [{ vendor: "NetPlus", name: "generate-sbom.mjs", version: "0.1.0" }],
    component: {
      type: "application",
      name: "netplus",
      version: pkg.version,
      description: "NetPlus remote access control plane",
    },
    properties: [
      { name: "netplus:pnpmLockSha256", value: lockHash },
      { name: "netplus:scope", value: "production" },
    ],
  },
  components,
};

function printDiff(diff) {
  console.error(
    `SBOM drift detected: ${relative(process.cwd(), output) || output}`,
  );
  for (const mismatch of diff.metadataMismatch)
    console.error(`  metadata: ${mismatch}`);
  for (const item of diff.added)
    console.error(`  added: ${item.name}@${item.version}`);
  for (const item of diff.removed)
    console.error(`  removed: ${item.name}@${item.version}`);
  for (const item of diff.versionChanged) {
    console.error(
      `  version: ${item.name} ${item.baseVersions.join(", ")} -> ${item.headVersions.join(", ")}`,
    );
  }
  for (const item of diff.licenseChanged) {
    console.error(
      `  license: ${item.key} ${item.before.join(", ")} -> ${item.after.join(", ")}`,
    );
  }
}

function licenseRows(licenses) {
  return Object.entries(licenses)
    .map(([license, entries]) => ({ license, count: entries.length }))
    .sort((a, b) => b.count - a.count || a.license.localeCompare(b.license));
}

function renderLicenseTable(title, rows) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const lines = [
    `### ${title}`,
    "",
    `Entries: ${total}`,
    "",
    "| License | Packages |",
    "|---|---:|",
  ];
  for (const row of rows) lines.push(`| ${row.license} | ${row.count} |`);
  return lines.join("\n");
}

if (values.check) {
  if (!existsSync(output)) {
    console.error(
      `ERROR: cannot check ${output}: file does not exist. Run without --check to generate it.`,
    );
    process.exit(2);
  }
  let existing;
  try {
    existing = JSON.parse(readFileSync(output, "utf8"));
  } catch (error) {
    console.error(`ERROR: cannot parse ${output}: ${error.message}`);
    process.exit(2);
  }
  const diff = diffSboms(existing, sbom);
  if (diff.changed) {
    printDiff(diff);
    console.error(
      "RESULT: FAIL — the committed SBOM is stale. Run `node scripts/release/generate-sbom.mjs` and commit docs/SBOM.json.",
    );
    process.exit(1);
  }
  console.log(
    `RESULT: PASS — ${relative(process.cwd(), output) || output} matches the installed production tree (${components.length} components, lock ${lockHash.slice(0, 16)}…; timestamp ignored).`,
  );
} else {
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(sbom, null, 2)}\n`, "utf8");
  console.log(
    `wrote ${output}: ${components.length} components, lock ${lockHash.slice(0, 16)}…`,
  );
}

if (values.summary) {
  const allRaw = execSync("pnpm licenses list --json", {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === "win32",
    stdio: ["ignore", "pipe", "ignore"],
  });
  console.log("");
  console.log("### SBOM summary");
  console.log("");
  console.log(`- SBOM: \`${relative(process.cwd(), output) || output}\``);
  console.log(`- Components: ${components.length}`);
  console.log(`- Lockfile SHA-256: \`${lockHash}\``);
  console.log("");
  console.log(
    renderLicenseTable(
      "Production license distribution",
      licenseRows(byLicense),
    ),
  );
  console.log("");
  console.log(
    renderLicenseTable(
      "All installed license distribution (production + development)",
      licenseRows(JSON.parse(allRaw)),
    ),
  );
}
