#!/usr/bin/env node
/**
 * Production dependency audit gate.
 *
 * Runs `pnpm audit --prod --audit-level high --json` against the registry
 * advisory database, rejects unapproved high/critical findings and applies a
 * dated exception file. The terminal exit code is controlled here so that a
 * valid, unexpired exception can suppress an otherwise failing finding.
 *
 * Exit codes:
 *   0  no unapproved high/critical findings and the exception file is valid
 *   1  the exception file is invalid or has expired entries
 *   2  unapproved high/critical findings
 *   3  pnpm audit could not run or returned unparseable output (network/tooling)
 *
 * `--audit-json <path>` accepts a pre-captured
 * `pnpm audit --prod --audit-level high --json` document for offline tests; it
 * does not relax the threshold.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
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
    exceptions: { type: "string", default: DEFAULT_EXCEPTIONS_PATH },
    "audit-json": { type: "string" },
    "json-report": { type: "string" },
    today: { type: "string" },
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

function runPnpmAudit() {
  const args = ["audit", "--prod", "--audit-level", "high", "--json"];
  try {
    return execFileSync("pnpm", args, {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    // pnpm exits 1 when advisories exist; that is a normal, parseable result.
    if (
      typeof error.stdout === "string" &&
      error.stdout.trim().startsWith("{")
    ) {
      return error.stdout;
    }
    const detail = String(error.stderr || error.message || "")
      .trim()
      .slice(0, 800);
    throw new Error(
      `pnpm audit could not run (network/registry failure?): ${detail}`,
    );
  }
}

function advisoryIdsOf(advisory, key) {
  return unique([
    advisory.id ?? key,
    advisory.github_advisory_id,
    advisory.npm_advisory_id,
    ...(Array.isArray(advisory.cves) ? advisory.cves : []),
    ...(typeof advisory.url === "string" &&
    /GHSA-[a-z0-9-]+/i.test(advisory.url)
      ? [advisory.url.match(/GHSA-[a-z0-9-]+/i)[0]]
      : []),
  ]).map(String);
}

try {
  const source = values["audit-json"]
    ? {
        type: "file",
        path: resolve(values["audit-json"]),
        tool: "pnpm audit --prod --audit-level high --json",
      }
    : {
        type: "command",
        command: "pnpm audit --prod --audit-level high --json",
        tool: "pnpm audit --prod --audit-level high --json",
      };

  let raw;
  if (values["audit-json"]) {
    raw = readJsonFile(values["audit-json"]);
  } else {
    const text = runPnpmAudit();
    try {
      raw = JSON.parse(text);
    } catch (error) {
      throw new Error(`pnpm audit returned non-JSON output: ${error.message}`);
    }
  }

  if (
    !raw ||
    typeof raw !== "object" ||
    typeof raw.advisories !== "object" ||
    raw.advisories === null
  ) {
    const hint = raw?.error
      ? `: ${JSON.stringify(raw.error).slice(0, 500)}`
      : "";
    throw new Error(`unexpected pnpm audit JSON (missing advisories)${hint}`);
  }

  // Validate/load exceptions. An invalid file fails closed: no exception is applied.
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

  const findings = [];
  for (const [key, advisory] of Object.entries(raw.advisories)) {
    const severity = normalizeSeverity(advisory.severity);
    if (!HIGH_SEVERITIES.has(severity)) continue;

    const advisoryIds = advisoryIdsOf(advisory, key);
    const findingsList = Array.isArray(advisory.findings)
      ? advisory.findings
      : [];
    const finding = {
      source: "pnpm-audit",
      advisoryId: String(advisory.id ?? key),
      advisoryIds,
      package: String(advisory.module_name ?? "unknown"),
      severity,
      title: String(advisory.title ?? ""),
      url: String(advisory.url ?? ""),
      vulnerableVersions: String(advisory.vulnerable_versions ?? ""),
      patchedVersions: String(advisory.patched_versions ?? ""),
      recommendation: String(advisory.recommendation ?? ""),
      installedVersions: unique(findingsList.map((item) => item.version)).map(
        String,
      ),
      paths: unique(
        findingsList.flatMap((item) =>
          Array.isArray(item.paths) ? item.paths : [],
        ),
      ).map(String),
    };
    findings.push(finding);
  }

  findings.sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "critical" ? -1 : 1) ||
      a.package.localeCompare(b.package) ||
      a.advisoryId.localeCompare(b.advisoryId),
  );

  const approved = [];
  const unapproved = [];
  for (const finding of findings) {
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

  const metadata = raw.metadata ?? {};
  const counts = {
    high: findings.filter((finding) => finding.severity === "high").length,
    critical: findings.filter((finding) => finding.severity === "critical")
      .length,
    approved: approved.length,
    unapproved: unapproved.length,
  };
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source,
    threshold: ["high", "critical"],
    today,
    metadata,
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

  console.log("Production dependency audit");
  console.log(
    `  Source: ${source.type === "command" ? source.command : source.path}`,
  );
  console.log(
    `  Dependencies: ${metadata.dependencies ?? "?"} (prod) | advisory counts: ${JSON.stringify(
      metadata.vulnerabilities ?? {},
    )}`,
  );
  console.log(
    `  Exception file: ${values.exceptions} (${exceptionSummary.active} active, ${exceptionSummary.expired} expired)`,
  );
  console.log(
    `  High/critical findings: ${findings.length} (approved ${approved.length}, unapproved ${unapproved.length})`,
  );

  for (const warning of validation.warnings) console.warn(`WARN: ${warning}`);
  for (const error of validation.errors)
    console.error(`ERROR: exception file: ${error}`);

  for (const finding of unapproved) {
    console.error(
      `UNAPPROVED [${finding.severity}] ${finding.package} ${finding.installedVersions.join(", ")} — ${finding.title}`,
    );
    if (finding.advisoryIds.length > 0)
      console.error(`  ids: ${finding.advisoryIds.join(", ")}`);
    if (finding.url) console.error(`  url: ${finding.url}`);
    if (finding.patchedVersions)
      console.error(`  patched: ${finding.patchedVersions}`);
    if (finding.paths.length > 0)
      console.error(`  paths: ${finding.paths.slice(0, 5).join(" | ")}`);
  }

  if (!exceptionsValid) {
    console.error(
      `RESULT: FAIL — exception file is invalid (${validation.errors.length} error(s)); no exception was applied.`,
    );
    process.exit(1);
  }
  if (unapproved.length > 0) {
    console.error(
      `RESULT: FAIL — ${unapproved.length} unapproved high/critical production advisory(ies).`,
    );
    process.exit(2);
  }
  console.log(
    "RESULT: PASS — no unapproved high/critical production advisories.",
  );
  process.exit(0);
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  console.error("RESULT: FAIL — the production audit could not be completed.");
  process.exit(3);
}
