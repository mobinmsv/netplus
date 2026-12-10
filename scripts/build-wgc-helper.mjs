#!/usr/bin/env node
/**
 * Builds the NetPlus Windows Graphics Capture helper.
 *
 * The helper is compiled with the in-box .NET Framework C# compiler so the
 * agent does not need the .NET SDK, NuGet or a Visual Studio toolchain on a
 * Windows host. It is a GUI-subsystem executable (/target:winexe) and shows no
 * window; see apps/host-agent/native/wgc/NetPlusWgcCapture.cs.
 *
 * On non-Windows hosts, or when the in-box compiler is absent, this script
 * prints a warning and exits 0. The agent then reports `helper_missing` and uses
 * the documented composited-screen/window fallback instead of claiming WGC.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "..");
const sources = [
  path.join(root, "apps", "host-agent", "native", "wgc", "NetPlusWgcCapture.cs"),
  path.join(root, "apps", "host-agent", "native", "wgc", "NetPlusWgcDxgi.cs"),
  path.join(root, "apps", "host-agent", "native", "wgc", "NetPlusWgcDxgiTiles.cs"),
];
const outputDirs = [
  path.join(root, "apps", "host-agent", "native", "bin"),
  path.join(root, "apps", "host-agent", "dist", "native"),
];

if (process.platform !== "win32") {
  console.log("[wgc] not Windows; skipping native capture helper build");
  process.exit(0);
}
if (sources.some((source) => !existsSync(source))) {
  console.error(`[wgc] helper source is missing: ${sources.filter((source) => !existsSync(source)).join(", ")}`);
  process.exit(1);
}

const frameworkRoot = process.env.WINDIR ?? "C:\\Windows";
const candidates = [
  path.join(frameworkRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
  path.join(frameworkRoot, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
];
const csc = candidates.find((candidate) => existsSync(candidate));
if (!csc) {
  console.warn("[wgc] in-box C# compiler not found; WGC helper will be unavailable and the agent will fall back honestly");
  process.exit(0);
}

mkdirSync(outputDirs[0], { recursive: true });
mkdirSync(outputDirs[1], { recursive: true });
const primaryOutput = path.join(outputDirs[0], "NetPlusWgcCapture.exe");
const result = spawnSync(csc, [
  "/nologo",
  "/optimize+",
  "/unsafe",
  "/target:winexe",
  `/out:${primaryOutput}`,
  ...sources,
], { encoding: "utf8", windowsHide: true });
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.status !== 0 || !existsSync(primaryOutput)) {
  console.error(`[wgc] helper compilation failed (exit ${result.status ?? "unknown"})`);
  process.exit(1);
}
copyFileSync(primaryOutput, path.join(outputDirs[1], "NetPlusWgcCapture.exe"));
const bytes = readFileSync(primaryOutput).length;
console.log(`[wgc] built ${path.relative(root, primaryOutput)} (${bytes} bytes)`);
