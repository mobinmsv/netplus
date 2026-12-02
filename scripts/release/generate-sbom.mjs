#!/usr/bin/env node
/**
 * Generate a CycloneDX 1.5 SBOM from the actual production dependency tree.
 * This is intentionally small and transparent: it uses `pnpm licenses list`
 * (the installed tree), not a hand-maintained component list.
 *
 * It does not claim vulnerability status. Pair it with `pnpm audit`.
 */
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const output = resolve(root, "docs/SBOM.json");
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
      licenses: license && license !== "Unknown" ? [{ license: { id: license } }] : [],
      ...(entry.description ? { description: String(entry.description).slice(0, 500) } : {}),
      ...(entry.homepage ? { externalReferences: [{ type: "website", url: entry.homepage }] } : {}),
      properties: [{ name: "netplus:licenseSource", value: "pnpm licenses list --json --prod" }],
    });
  }
}
components.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

const lockPath = resolve(root, "pnpm-lock.yaml");
const lockHash = createHash("sha256").update(readFileSync(lockPath)).digest("hex");
// Deterministic serial/timestamp: the same lockfile and installed tree produce
// byte-identical SBOM output, so packaging from a clean tree does not dirty it.
const serial = `${lockHash.slice(0, 8)}-${lockHash.slice(8, 12)}-5${lockHash.slice(13, 16)}-a${lockHash.slice(17, 20)}-${lockHash.slice(20, 32)}`;
const sourceDateEpoch = process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) * 1000 : null;
const timestamp = Number.isFinite(sourceDateEpoch) && sourceDateEpoch > 0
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
writeFileSync(output, `${JSON.stringify(sbom, null, 2)}\n`, "utf8");
console.log(`wrote ${output}: ${components.length} components, lock ${lockHash.slice(0, 16)}…`);
