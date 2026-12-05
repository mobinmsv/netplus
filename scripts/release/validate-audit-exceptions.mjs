#!/usr/bin/env node
/**
 * Validate the versioned supply-chain exception file.
 *
 * This is the first CI step: a malformed, ownerless or expired exception must
 * fail even when there are no current advisories. It makes no network calls.
 */
import { parseArgs } from "node:util";
import { existsSync } from "node:fs";
import {
  DEFAULT_EXCEPTIONS_PATH,
  parseIsoDate,
  readJsonFile,
  summarizeExceptions,
  todayIso,
  validateExceptionFile,
} from "./lib/supply-chain.mjs";

const { values } = parseArgs({
  options: {
    file: { type: "string", default: DEFAULT_EXCEPTIONS_PATH },
    today: { type: "string" },
    json: { type: "boolean", default: false },
  },
  allowPositionals: false,
});

const today = values.today ?? todayIso();
if (!parseIsoDate(today)) {
  console.error(
    `ERROR: --today must be a valid YYYY-MM-DD date, got "${today}"`,
  );
  process.exit(2);
}

if (!existsSync(values.file)) {
  console.error(`ERROR: exception file not found: ${values.file}`);
  process.exit(2);
}

let data;
try {
  data = readJsonFile(values.file);
} catch (error) {
  console.error(
    `ERROR: cannot read exception file ${values.file}: ${error.message}`,
  );
  process.exit(2);
}

const validation = validateExceptionFile(data, { today });
const summary = summarizeExceptions(validation, today);

if (values.json) {
  console.log(
    JSON.stringify(
      {
        file: values.file,
        today,
        schemaVersion: data?.schemaVersion ?? null,
        summary,
        errors: validation.errors,
        warnings: validation.warnings,
      },
      null,
      2,
    ),
  );
} else {
  console.log(`Exception file: ${values.file}`);
  console.log(`Date: ${today}`);
  console.log(`Schema version: ${data?.schemaVersion ?? "missing"}`);
  console.log(
    `Exceptions: ${summary.total} (${summary.active} active, ${summary.expired} expired); warnings: ${summary.warnings}`,
  );
  for (const warning of validation.warnings) console.warn(`WARN: ${warning}`);
  for (const error of validation.errors) console.error(`ERROR: ${error}`);
}

if (validation.errors.length > 0) {
  if (!values.json) {
    console.error(
      `RESULT: FAIL — ${validation.errors.length} exception-file error(s).`,
    );
  }
  process.exit(1);
}

if (!values.json) {
  console.log(
    "RESULT: PASS — exception file is valid and has no expired entries.",
  );
}
process.exit(0);
