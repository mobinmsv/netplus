/**
 * Shared helpers for the NetPlus supply-chain checks.
 *
 * No third-party dependencies: this module must run from a clean checkout with
 * Node 22 alone. It is used by the exception validator, the production audit
 * gate and the OSV scan.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "../../..");
export const DEFAULT_EXCEPTIONS_PATH = resolve(
  ROOT,
  "scripts/release/audit-exceptions.json",
);
export const HIGH_SEVERITIES = new Set(["high", "critical"]);
export const ADVISORY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
export const PACKAGE_NAME_PATTERN = /^(@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EXCEPTION_KEYS = new Set([
  "package",
  "advisoryIds",
  "owner",
  "reason",
  "approvedOn",
  "expires",
  "ticket",
  "versions",
  "notes",
]);

export function readJsonFile(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function unique(values) {
  return [
    ...new Set(
      values.filter(
        (value) => value !== undefined && value !== null && value !== "",
      ),
    ),
  ];
}

export function normalizeSeverity(value) {
  const severity = String(value ?? "")
    .trim()
    .toLowerCase();
  if (severity === "medium") return "moderate";
  if (
    ["critical", "high", "moderate", "low", "info", "none", "unknown"].includes(
      severity,
    )
  ) {
    return severity;
  }
  return severity === "" ? "unknown" : severity;
}

export function normalizeAdvisoryId(value) {
  return String(value ?? "")
    .trim()
    .toUpperCase();
}

export function parseIsoDate(value) {
  if (typeof value !== "string" || !ISO_DATE_PATTERN.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  if (date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

export function todayIso(now = new Date()) {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  )
    .toISOString()
    .slice(0, 10);
}

function daysBetween(fromIso, toIso) {
  const from = parseIsoDate(fromIso);
  const to = parseIsoDate(toIso);
  if (!from || !to) return null;
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

export function isExpired(exception, today = todayIso()) {
  const expires = parseIsoDate(exception?.expires);
  if (!expires) return true;
  return exception.expires < today;
}

/**
 * Validate a versioned exception file. The file is deliberately strict:
 * an exception without an owner, a real reason and a future expiry is invalid.
 */
export function validateExceptionFile(data, { today = todayIso() } = {}) {
  const errors = [];
  const warnings = [];
  const exceptions = [];

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    errors.push("root must be a JSON object");
    return { errors, warnings, exceptions };
  }
  if (data.schemaVersion !== 1) {
    errors.push("schemaVersion must be 1");
  }
  for (const key of Object.keys(data)) {
    if (!["schemaVersion", "policy", "exceptions"].includes(key)) {
      warnings.push(`unknown top-level key "${key}"`);
    }
  }
  if (!Array.isArray(data.exceptions)) {
    errors.push("exceptions must be an array");
    return { errors, warnings, exceptions };
  }

  const seen = new Map();
  data.exceptions.forEach((exception, index) => {
    const at = `exceptions[${index}]`;
    if (
      !exception ||
      typeof exception !== "object" ||
      Array.isArray(exception)
    ) {
      errors.push(`${at} must be an object`);
      return;
    }
    for (const key of Object.keys(exception)) {
      if (!EXCEPTION_KEYS.has(key))
        warnings.push(`${at} has unknown key "${key}"`);
    }

    const pkg = exception.package;
    if (typeof pkg !== "string" || !PACKAGE_NAME_PATTERN.test(pkg)) {
      errors.push(`${at}.package must be a valid npm package name`);
    }

    if (
      !Array.isArray(exception.advisoryIds) ||
      exception.advisoryIds.length === 0
    ) {
      errors.push(`${at}.advisoryIds must be a non-empty array`);
    } else {
      exception.advisoryIds.forEach((id, idIndex) => {
        if (typeof id !== "string" || !ADVISORY_ID_PATTERN.test(id)) {
          errors.push(
            `${at}.advisoryIds[${idIndex}] must be a CVE/GHSA/advisory id`,
          );
        }
      });
    }

    if (
      typeof exception.owner !== "string" ||
      exception.owner.trim().length < 2
    ) {
      errors.push(`${at}.owner is required`);
    }
    if (
      typeof exception.reason !== "string" ||
      exception.reason.trim().length < 10
    ) {
      errors.push(`${at}.reason must be at least 10 characters`);
    }

    const approvedOn = parseIsoDate(exception.approvedOn);
    if (!approvedOn) {
      errors.push(`${at}.approvedOn must be a YYYY-MM-DD date`);
    } else if (exception.approvedOn > today) {
      errors.push(`${at}.approvedOn must not be in the future (${today})`);
    }

    const expires = parseIsoDate(exception.expires);
    if (!expires) {
      errors.push(`${at}.expires must be a YYYY-MM-DD date`);
    } else {
      if (approvedOn && exception.expires < exception.approvedOn) {
        errors.push(`${at}.expires must not be before approvedOn`);
      }
      if (exception.expires < today) {
        errors.push(
          `${at}.expires is in the past (${exception.expires}); renew or remove it`,
        );
      } else {
        const daysLeft = daysBetween(today, exception.expires);
        if (daysLeft !== null && daysLeft <= 14) {
          warnings.push(
            `${at} expires in ${daysLeft} day(s) on ${exception.expires}`,
          );
        }
      }
    }

    if (
      "ticket" in exception &&
      (typeof exception.ticket !== "string" || exception.ticket.trim() === "")
    ) {
      errors.push(`${at}.ticket must be a non-empty string when present`);
    }
    if (
      "versions" in exception &&
      (typeof exception.versions !== "string" ||
        exception.versions.trim() === "")
    ) {
      errors.push(`${at}.versions must be a non-empty string when present`);
    }
    if ("notes" in exception && typeof exception.notes !== "string") {
      errors.push(`${at}.notes must be a string when present`);
    }

    if (typeof pkg === "string" && Array.isArray(exception.advisoryIds)) {
      for (const id of exception.advisoryIds) {
        if (typeof id !== "string") continue;
        const key = `${pkg.toLowerCase()}\u0000${normalizeAdvisoryId(id)}`;
        if (seen.has(key)) {
          errors.push(
            `${at} duplicates exceptions[${seen.get(key)}] for ${pkg} ${id}`,
          );
        } else {
          seen.set(key, index);
        }
      }
    }

    exceptions.push({ ...exception, _index: index });
  });

  return { errors, warnings, exceptions };
}

/**
 * Return the first unexpired exception covering this package and advisory.
 * Expired exceptions never suppress a finding.
 */
export function findActiveException(
  exceptions,
  { packageName, advisoryIds, today = todayIso() },
) {
  if (!packageName || !Array.isArray(advisoryIds) || advisoryIds.length === 0)
    return null;
  const wanted = new Set(advisoryIds.map(normalizeAdvisoryId));
  return (
    exceptions.find((exception) => {
      if (!exception || isExpired(exception, today)) return false;
      if (
        String(exception.package).toLowerCase() !==
        String(packageName).toLowerCase()
      )
        return false;
      return exception.advisoryIds.some((id) =>
        wanted.has(normalizeAdvisoryId(id)),
      );
    }) ?? null
  );
}

export function summarizeExceptions(validation, today = todayIso()) {
  const active = validation.exceptions.filter(
    (exception) => !isExpired(exception, today),
  );
  return {
    total: validation.exceptions.length,
    active: active.length,
    expired: validation.exceptions.length - active.length,
    errors: validation.errors.length,
    warnings: validation.warnings.length,
  };
}

export { daysBetween };
