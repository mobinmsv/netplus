#!/usr/bin/env node
/**
 * OSV vulnerability scan for the production SBOM.
 *
 * Uses the free, public OSV API (https://osv.dev, no account, no token):
 *   1. POST /v1/querybatch for every npm component in docs/SBOM.json
 *   2. GET  /v1/vulns/{id} for the unique advisories to obtain severity/aliases
 *
 * The querybatch response intentionally contains only ids, so details are
 * fetched separately. No data beyond package name/version leaves the machine.
 *
 * Exit codes:
 *   0  no unapproved high/critical findings and the exception file is valid
 *   1  the exception file is invalid or has expired entries
 *   2  unapproved high/critical findings (or unknown severity with --fail-on-unknown)
 *   3  the scan could not complete (network/API/parse failure)
 *
 * --offline skips the scan and says so explicitly; it is not a pass and is only
 * for local runs without network. CI must not use it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  DEFAULT_EXCEPTIONS_PATH,
  HIGH_SEVERITIES,
  ROOT,
  findActiveException,
  normalizeSeverity,
  parseIsoDate,
  readJsonFile,
  summarizeExceptions,
  todayIso,
  unique,
  validateExceptionFile,
} from "./lib/supply-chain.mjs";

const { values } = parseArgs({
  options: {
    sbom: { type: "string" },
    exceptions: { type: "string", default: DEFAULT_EXCEPTIONS_PATH },
    "json-report": { type: "string" },
    today: { type: "string" },
    offline: { type: "boolean", default: false },
    "fail-on-unknown": { type: "boolean", default: false },
    api: { type: "string", default: "https://api.osv.dev" },
    batch: { type: "string", default: "100" },
  },
  allowPositionals: false,
});

const today = values.today ?? todayIso();
if (!parseIsoDate(today)) {
  console.error(
    `ERROR: --today must be a valid YYYY-MM-DD date, got "${today}"`,
  );
  process.exit(3);
}

const sbomPath = values.sbom
  ? resolve(process.cwd(), values.sbom)
  : resolve(ROOT, "docs/SBOM.json");
const apiBase = values.api.replace(/\/+$/, "");
const batchSize = Math.max(
  1,
  Math.min(100, Number.parseInt(values.batch, 10) || 100),
);

if (!existsSync(sbomPath)) {
  console.error(
    `ERROR: SBOM not found: ${sbomPath}. Run scripts/release/generate-sbom.mjs first.`,
  );
  process.exit(3);
}
let sbom;
try {
  sbom = readJsonFile(sbomPath);
} catch (error) {
  console.error(`ERROR: cannot parse SBOM ${sbomPath}: ${error.message}`);
  process.exit(3);
}
const lockSha256 =
  (sbom.metadata?.properties ?? []).find(
    (property) => property?.name === "netplus:pnpmLockSha256",
  )?.value ?? null;

const componentsByKey = new Map();
for (const component of sbom.components ?? []) {
  if (component?.type !== "library" || !component.name || !component.version)
    continue;
  if (!String(component.purl ?? "").startsWith("pkg:npm/")) continue;
  const key = `${component.name}@${component.version}`;
  if (!componentsByKey.has(key)) {
    componentsByKey.set(key, {
      name: String(component.name),
      version: String(component.version),
    });
  }
}
const components = [...componentsByKey.values()];

if (values.offline) {
  console.log(
    `OSV scan skipped (--offline): ${components.length} components were NOT checked.`,
  );
  console.log(
    "RESULT: SKIPPED — this is not a security pass; run without --offline before release.",
  );
  process.exit(0);
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function requestJson(url, { method = "GET", body } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        method,
        headers: {
          accept: "application/json",
          "user-agent": "netplus-supply-chain/0.1",
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok)
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < 3) await sleep(500 * attempt);
    }
  }
  throw new Error(
    `${url} failed after 3 attempts: ${lastError?.message ?? "unknown error"}`,
  );
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return results;
}

function severityFromScore(score) {
  const numeric = Number(score);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  if (numeric >= 9) return "critical";
  if (numeric >= 7) return "high";
  if (numeric >= 4) return "moderate";
  return "low";
}

function severityOf(vuln) {
  if (String(vuln.id ?? "").startsWith("MAL-")) return "critical";
  const databaseSeverity = vuln.database_specific?.severity;
  if (databaseSeverity !== undefined) {
    const normalized = normalizeSeverity(databaseSeverity);
    if (normalized !== "unknown") return normalized;
  }
  const ecosystemSeverity = vuln.ecosystem_specific?.severity;
  if (ecosystemSeverity !== undefined) {
    const fromScore = severityFromScore(ecosystemSeverity);
    if (fromScore) return fromScore;
    const normalized = normalizeSeverity(ecosystemSeverity);
    if (normalized !== "unknown") return normalized;
  }
  for (const entry of Array.isArray(vuln.severity) ? vuln.severity : []) {
    const fromScore = severityFromScore(entry?.score);
    if (fromScore) return fromScore;
  }
  return "unknown";
}

// Load/validate exceptions before doing network work.
let validation;
try {
  validation = validateExceptionFile(readJsonFile(values.exceptions), {
    today,
  });
} catch (error) {
  console.error(
    `ERROR: cannot read exception file ${values.exceptions}: ${error.message}`,
  );
  process.exit(1);
}
const exceptionSummary = summarizeExceptions(validation, today);
const exceptionsValid = validation.errors.length === 0;

try {
  if (components.length === 0)
    throw new Error("SBOM has no npm production components");

  console.log(`OSV scan via ${apiBase} (free public API, no credentials)`);
  console.log(
    `  SBOM: ${sbomPath} (${components.length} unique npm components${lockSha256 ? `, lock ${lockSha256.slice(0, 16)}…` : ""})`,
  );

  const componentVulnIds = new Map();
  let batchRequests = 0;
  for (let offset = 0; offset < components.length; offset += batchSize) {
    const chunk = components.slice(offset, offset + batchSize);
    const response = await requestJson(`${apiBase}/v1/querybatch`, {
      method: "POST",
      body: {
        queries: chunk.map((component) => ({
          package: { ecosystem: "npm", name: component.name },
          version: component.version,
        })),
      },
    });
    batchRequests += 1;
    if (
      !Array.isArray(response.results) ||
      response.results.length !== chunk.length
    ) {
      throw new Error(
        `unexpected OSV querybatch response (expected ${chunk.length} results)`,
      );
    }

    for (let index = 0; index < chunk.length; index += 1) {
      const component = chunk[index];
      const key = `${component.name}@${component.version}`;
      const result = response.results[index] ?? {};
      if (result.next_page_token) {
        // Rare pagination: finish this package individually, keeping page one.
        const vulns = [...(Array.isArray(result.vulns) ? result.vulns : [])];
        let pageToken = result.next_page_token;
        let guard = 0;
        while (pageToken) {
          if (guard >= 50)
            throw new Error(`OSV pagination did not terminate for ${key}`);
          const page = await requestJson(`${apiBase}/v1/query`, {
            method: "POST",
            body: {
              package: { ecosystem: "npm", name: component.name },
              version: component.version,
              page_token: pageToken,
            },
          });
          vulns.push(...(Array.isArray(page.vulns) ? page.vulns : []));
          pageToken = page.next_page_token;
          guard += 1;
        }
        componentVulnIds.set(key, unique(vulns.map((vuln) => vuln.id)));
      } else {
        componentVulnIds.set(
          key,
          unique((result.vulns ?? []).map((vuln) => vuln.id)),
        );
      }
    }
  }

  const uniqueVulnIds = unique([...componentVulnIds.values()].flat());
  console.log(
    `  Queried ${components.length} components in ${batchRequests} batch request(s); ${uniqueVulnIds.length} unique advisory id(s).`,
  );

  const details = new Map();
  await mapLimit(uniqueVulnIds, 6, async (id) => {
    const vuln = await requestJson(
      `${apiBase}/v1/vulns/${encodeURIComponent(id)}`,
    );
    if (vuln.withdrawn) return;
    details.set(id, vuln);
  });

  const findings = [];
  for (const [key, ids] of componentVulnIds) {
    const component = componentsByKey.get(key);
    for (const id of ids) {
      const vuln = details.get(id);
      if (!vuln) continue;
      const severity = severityOf(vuln);
      findings.push({
        source: "osv",
        package: component.name,
        version: component.version,
        advisoryId: vuln.id,
        advisoryIds: unique([
          vuln.id,
          ...(Array.isArray(vuln.aliases) ? vuln.aliases : []),
        ]).map(String),
        severity,
        summary: String(vuln.summary ?? vuln.details?.slice(0, 200) ?? ""),
        url: `https://osv.dev/vulnerability/${vuln.id}`,
        published: vuln.published ?? null,
        modified: vuln.modified ?? null,
      });
    }
  }

  const severityRank = {
    critical: 0,
    high: 1,
    moderate: 2,
    low: 3,
    info: 4,
    none: 5,
    unknown: 6,
  };
  findings.sort(
    (a, b) =>
      (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9) ||
      a.package.localeCompare(b.package) ||
      a.advisoryId.localeCompare(b.advisoryId),
  );

  const approved = [];
  const unapproved = [];
  for (const finding of findings) {
    if (!HIGH_SEVERITIES.has(finding.severity)) continue;
    const exception = exceptionsValid
      ? findActiveException(validation.exceptions, {
          packageName: finding.package,
          advisoryIds: finding.advisoryIds,
          today,
        })
      : null;
    if (exception) {
      approved.push({
        ...finding,
        exception: {
          owner: exception.owner,
          reason: exception.reason,
          expires: exception.expires,
          ticket: exception.ticket ?? null,
        },
      });
    } else {
      unapproved.push(finding);
    }
  }
  const unknown = findings.filter((finding) => finding.severity === "unknown");

  const counts = {
    critical: findings.filter((finding) => finding.severity === "critical")
      .length,
    high: findings.filter((finding) => finding.severity === "high").length,
    moderate: findings.filter((finding) => finding.severity === "moderate")
      .length,
    low: findings.filter((finding) => finding.severity === "low").length,
    unknown: unknown.length,
    approved: approved.length,
    unapproved: unapproved.length,
  };
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: { type: "osv-api", api: apiBase, sbom: sbomPath, lockSha256 },
    threshold: ["high", "critical"],
    failOnUnknown: values["fail-on-unknown"],
    today,
    components: components.length,
    uniqueAdvisories: details.size,
    exceptions: {
      file: resolve(values.exceptions),
      ...exceptionSummary,
      errors: validation.errors,
      warnings: validation.warnings,
    },
    counts,
    findings,
    approved,
    unapproved,
  };

  if (values["json-report"]) {
    const reportPath = resolve(values["json-report"]);
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  console.log(
    `  Severity: critical ${counts.critical}, high ${counts.high}, moderate ${counts.moderate}, low ${counts.low}, unknown ${counts.unknown}`,
  );
  console.log(
    `  Exception file: ${values.exceptions} (${exceptionSummary.active} active, ${exceptionSummary.expired} expired)`,
  );
  console.log(
    `  High/critical: ${counts.high + counts.critical} (approved ${approved.length}, unapproved ${unapproved.length})`,
  );

  for (const warning of validation.warnings) console.warn(`WARN: ${warning}`);
  for (const error of validation.errors)
    console.error(`ERROR: exception file: ${error}`);
  for (const finding of unapproved) {
    console.error(
      `UNAPPROVED [${finding.severity}] ${finding.package}@${finding.version} — ${finding.advisoryId}`,
    );
    if (finding.summary) console.error(`  ${finding.summary}`);
    console.error(`  ${finding.url}`);
  }
  if (unknown.length > 0) {
    for (const finding of unknown.slice(0, 20)) {
      console.warn(
        `WARN: unknown severity ${finding.package}@${finding.version} — ${finding.advisoryId}`,
      );
    }
    if (unknown.length > 20)
      console.warn(
        `WARN: ... and ${unknown.length - 20} more unknown-severity advisory(ies); see the JSON report.`,
      );
  }

  if (!exceptionsValid) {
    console.error(
      `RESULT: FAIL — exception file is invalid (${validation.errors.length} error(s)); no exception was applied.`,
    );
    process.exit(1);
  }
  if (unapproved.length > 0) {
    console.error(
      `RESULT: FAIL — ${unapproved.length} unapproved high/critical OSV advisory(ies).`,
    );
    process.exit(2);
  }
  if (values["fail-on-unknown"] && unknown.length > 0) {
    console.error(
      `RESULT: FAIL — ${unknown.length} advisory(ies) have no machine-readable severity (--fail-on-unknown).`,
    );
    process.exit(2);
  }
  console.log(
    "RESULT: PASS — no unapproved high/critical OSV advisories for the production SBOM.",
  );
  process.exit(0);
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  console.error("RESULT: FAIL — the OSV scan could not be completed.");
  process.exit(3);
}
