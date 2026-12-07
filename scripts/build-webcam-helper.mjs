#!/usr/bin/env node
/**
 * Builds the NetPlus webcam preview helper (DirectShow/AVICap32).
 *
 * Preview only: the host camera frames are streamed to the browser; this is
 * not a virtual camera and applications cannot see the stream. On non-Windows
 * hosts or without the in-box compiler it exits 0 and the agent reports the
 * capability as unavailable.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "..");
const source = path.join(root, "apps", "host-agent", "native", "webcam", "NetPlusWebcamCapture.cs");
const outputDirs = [
  path.join(root, "apps", "host-agent", "native", "bin"),
  path.join(root, "apps", "host-agent", "dist", "native"),
];

if (process.platform !== "win32") {
  console.log("[webcam] not Windows; skipping webcam helper build");
  process.exit(0);
}
if (!existsSync(source)) {
  console.error(`[webcam] helper source is missing: ${source}`);
  process.exit(1);
}

const frameworkRoot = process.env.WINDIR ?? "C:\\Windows";
const candidates = [
  path.join(frameworkRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
  path.join(frameworkRoot, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
];
const csc = candidates.find((candidate) => existsSync(candidate));
if (!csc) {
  console.warn("[webcam] in-box C# compiler not found; webcam preview unavailable");
  process.exit(0);
}

mkdirSync(outputDirs[0], { recursive: true });
mkdirSync(outputDirs[1], { recursive: true });
const primaryOutput = path.join(outputDirs[0], "NetPlusWebcamCapture.exe");
const result = spawnSync(csc, [
  "/nologo",
  "/optimize+",
  "/target:exe",
  "/r:System.dll",
  "/r:System.Drawing.dll",
  "/r:System.Windows.Forms.dll",
  `/out:${primaryOutput}`,
  source,
], { encoding: "utf8", windowsHide: true });
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.status !== 0 || !existsSync(primaryOutput)) {
  console.error(`[webcam] helper compilation failed (exit ${result.status ?? "unknown"})`);
  process.exit(1);
}
copyFileSync(primaryOutput, path.join(outputDirs[1], "NetPlusWebcamCapture.exe"));
console.log(`[webcam] built ${path.relative(root, primaryOutput)} (${readFileSync(primaryOutput).length} bytes)`);
