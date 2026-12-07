#!/usr/bin/env node
/**
 * Builds the NetPlus Print-to-PDF helper.
 *
 * Uses the in-box .NET Framework C# compiler. The helper composes a document
 * and prints it through the real Windows spooler to "Microsoft Print to PDF";
 * it does not capture an arbitrary application's print dialog. On non-Windows
 * hosts or without the in-box compiler it exits 0 and the agent reports the
 * capability as unavailable.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "..");
const source = path.join(root, "apps", "host-agent", "native", "print", "NetPlusPrintToPdf.cs");
const outputDirs = [
  path.join(root, "apps", "host-agent", "native", "bin"),
  path.join(root, "apps", "host-agent", "dist", "native"),
];

if (process.platform !== "win32") {
  console.log("[print] not Windows; skipping native print helper build");
  process.exit(0);
}
if (!existsSync(source)) {
  console.error(`[print] helper source is missing: ${source}`);
  process.exit(1);
}

const frameworkRoot = process.env.WINDIR ?? "C:\\Windows";
const candidates = [
  path.join(frameworkRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
  path.join(frameworkRoot, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
];
const csc = candidates.find((candidate) => existsSync(candidate));
if (!csc) {
  console.warn("[print] in-box C# compiler not found; print-to-PDF helper unavailable");
  process.exit(0);
}

mkdirSync(outputDirs[0], { recursive: true });
mkdirSync(outputDirs[1], { recursive: true });
const primaryOutput = path.join(outputDirs[0], "NetPlusPrintToPdf.exe");
const result = spawnSync(csc, [
  "/nologo",
  "/optimize+",
  "/target:exe",
  "/r:System.dll",
  "/r:System.Drawing.dll",
  `/out:${primaryOutput}`,
  source,
], { encoding: "utf8", windowsHide: true });
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.status !== 0 || !existsSync(primaryOutput)) {
  console.error(`[print] helper compilation failed (exit ${result.status ?? "unknown"})`);
  process.exit(1);
}
copyFileSync(primaryOutput, path.join(outputDirs[1], "NetPlusPrintToPdf.exe"));
console.log(`[print] built ${path.relative(root, primaryOutput)} (${readFileSync(primaryOutput).length} bytes)`);
