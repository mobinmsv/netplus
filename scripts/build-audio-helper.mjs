#!/usr/bin/env node
/**
 * Builds the NetPlus audio helper (WASAPI loopback/mic/render).
 *
 * Uses the in-box .NET Framework C# compiler and the vendored MIT-licensed
 * NAudio 2.2.1 assemblies under apps/host-agent/native/audio/lib. NAudio is
 * copied next to the helper so the agent can spawn it without a NuGet/SDK
 * toolchain on the host. Preview/monitor only: no virtual audio driver.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "..");
const nativeRoot = path.join(root, "apps", "host-agent", "native", "audio");
const source = path.join(nativeRoot, "NetPlusAudioClient.cs");
const libDir = path.join(nativeRoot, "lib");
const outputDirs = [
  path.join(root, "apps", "host-agent", "native", "bin"),
  path.join(root, "apps", "host-agent", "dist", "native"),
];

if (process.platform !== "win32") {
  console.log("[audio] not Windows; skipping audio helper build");
  process.exit(0);
}
if (!existsSync(source)) {
  console.error(`[audio] helper source is missing: ${source}`);
  process.exit(1);
}
const frameworkRoot = process.env.WINDIR ?? "C:\\Windows";
const candidates = [
  path.join(frameworkRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
  path.join(frameworkRoot, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
];
const csc = candidates.find((candidate) => existsSync(candidate));
if (!csc) {
  console.warn("[audio] in-box C# compiler not found; audio helper unavailable");
  process.exit(0);
}
const netstandard = path.join(frameworkRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "netstandard.dll");
for (const name of ["NAudio.dll", "NAudio.Core.dll", "NAudio.Wasapi.dll", "NAudio.WinMM.dll"]) {
  if (!existsSync(path.join(libDir, name))) {
    console.error(`[audio] missing vendored dependency: ${path.join(libDir, name)}`);
    process.exit(1);
  }
}

mkdirSync(outputDirs[0], { recursive: true });
mkdirSync(outputDirs[1], { recursive: true });
const primaryOutput = path.join(outputDirs[0], "NetPlusAudioClient.exe");
const args = [
  "/nologo",
  "/optimize+",
  "/target:exe",
  "/r:System.dll",
  "/r:System.Core.dll",
  `/r:${netstandard}`,
  ...["NAudio.dll", "NAudio.Core.dll", "NAudio.Wasapi.dll", "NAudio.WinMM.dll"].map((name) => `/r:${path.join(libDir, name)}`),
  `/out:${primaryOutput}`,
  source,
];
const result = spawnSync(csc, args, { encoding: "utf8", windowsHide: true });
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.status !== 0 || !existsSync(primaryOutput)) {
  console.error(`[audio] helper compilation failed (exit ${result.status ?? "unknown"})`);
  process.exit(1);
}
for (const dir of outputDirs) {
  copyFileSync(primaryOutput, path.join(dir, "NetPlusAudioClient.exe"));
  for (const file of readdirSync(libDir)) {
    if (file.endsWith(".dll") || file.endsWith(".txt")) copyFileSync(path.join(libDir, file), path.join(dir, file));
  }
}
console.log(`[audio] built ${path.relative(root, primaryOutput)} (${readFileSync(primaryOutput).length} bytes)`);
