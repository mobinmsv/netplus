import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, resolve } from "node:path";

/**
 * Static evidence audit for docs/FEATURE_MATRIX.json.
 *
 * Checks that referenced local paths exist and that test file names mentioned
 * without a directory can be found under tests/. It does NOT run the tests or
 * prove that a test asserts the row; that still needs independent review.
 */
const matrix = JSON.parse(readFileSync("docs/FEATURE_MATRIX.json", "utf8"));
const rows = matrix.features ?? [];
const explicitPath = /(?:docs|tests|apps|packages|scripts|installer|research)\/[A-Za-z0-9_./*<>{}-]+/g;
const testName = /[A-Za-z0-9_.-]+\.test\.ts/g;
const testIndex = new Set();
for (const directory of ["tests"]) {
  if (!existsSync(directory)) continue;
  for (const file of readdirSync(directory, { recursive: true })) {
    if (String(file).endsWith(".test.ts")) testIndex.add(basename(String(file)));
  }
}

function fields(row) {
  return ["evidence", "unitTest", "integrationTest", "e2eTest", "securityTest"].map((key) =>
    String(row[key] ?? ""),
  );
}

function localPaths(row) {
  return fields(row)
    .flatMap((text) => text.match(explicitPath) ?? [])
    .map((path) => path.replace(/[),.;]+$/, ""))
    .filter((path) => !path.includes("*") && !path.includes("<") && !path.includes("{"))
    .filter((path, index, all) => all.indexOf(path) === index);
}

function mentionedTests(row) {
  return fields(row)
    .flatMap((text) => text.match(testName) ?? [])
    .filter((name, index, all) => all.indexOf(name) === index);
}

const missing = [];
for (const row of rows) {
  const absent = localPaths(row).filter((path) => !existsSync(resolve(path)));
  const unknownTests = mentionedTests(row).filter((name) => !testIndex.has(name));
  if (absent.length || unknownTests.length) {
    missing.push({ id: row.id, status: row.status, absentPaths: absent, unknownTests });
  }
}

const claimRows = rows.filter((row) => row.status === "VERIFIED" || row.status === "TESTED");
const unlinkedClaims = claimRows.filter((row) => {
  const paths = localPaths(row);
  const tests = mentionedTests(row);
  const existingPaths = paths.filter((path) => existsSync(resolve(path)));
  const existingTests = tests.filter((name) => testIndex.has(name));
  return existingPaths.length === 0 && existingTests.length === 0;
});

const report = {
  generatedAt: new Date().toISOString(),
  totalRows: rows.length,
  claimRows: claimRows.length,
  rowsWithBrokenReferences: missing.length,
  unlinkedClaimRows: unlinkedClaims.map((row) => ({ id: row.id, status: row.status })),
  missing,
  note: "Static existence only; unlinked claims rely on prose/manual evidence and need independent review. Exit 1 is reserved for broken explicit paths.",
};
console.log(JSON.stringify(report, null, 2));
if (missing.some((entry) => entry.absentPaths.length)) process.exitCode = 1;
