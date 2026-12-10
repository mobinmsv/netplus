#!/usr/bin/env node
/**
 * Builds NetPlusPipeGuard.exe with the in-box .NET Framework compiler.
 *
 * Node/libuv cannot set a named-pipe DACL, so this helper creates the public
 * worker pipe with an explicit SYSTEM + session-user ACL and proxies bytes to
 * the worker's private internal pipe. It is compiled on Windows only; on other
 * hosts the build is skipped and the agent reports the helper as missing.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "..");
const source = path.join(root, "apps", "host-agent", "native", "pipe-guard", "NetPlusPipeGuard.cs");
const outputDirs = [
  path.join(root, "apps", "host-agent", "native", "bin"),
  path.join(root, "apps", "host-agent", "dist", "native"),
];

if (process.platform !== "win32") {
  console.log("[pipe-guard] not Windows; skipping native pipe guard build");
  process.exit(0);
}
if (!existsSync(source)) {
  console.error(`[pipe-guard] source missing: ${source}`);
  process.exit(1);
}

const windowsDir = process.env.WINDIR ?? "C:\\Windows";
const cscCandidates = [
  path.join(windowsDir, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
  path.join(windowsDir, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
];
const csc = cscCandidates.find((candidate) => existsSync(candidate));
if (!csc) {
  console.warn("[pipe-guard] in-box C# compiler not found; worker pipe ACL guard will be unavailable");
  process.exit(0);
}

mkdirSync(outputDirs[0], { recursive: true });
mkdirSync(outputDirs[1], { recursive: true });
const output = path.join(outputDirs[0], "NetPlusPipeGuard.exe");
const result = spawnSync(
  csc,
  ["/nologo", "/optimize+", "/target:winexe", "/r:System.Core.dll", `/out:${output}`, source],
  { encoding: "utf8", windowsHide: true },
);
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.status !== 0 || !existsSync(output)) {
  console.error(`[pipe-guard] compilation failed (exit ${result.status ?? "unknown"})`);
  process.exit(1);
}
copyFileSync(output, path.join(outputDirs[1], "NetPlusPipeGuard.exe"));
console.log(`[pipe-guard] built ${path.relative(root, output)} (${readFileSync(output).length} bytes)`);
