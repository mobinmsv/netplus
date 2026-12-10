#!/usr/bin/env node
/** Cross-shell host-agent build: run tsup, then compile the WGC helper. */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "..");
const hostAgent = path.join(root, "apps", "host-agent");
const tsup = path.join(hostAgent, "node_modules", "tsup", "dist", "cli-default.js");

const build = spawnSync(process.execPath, [tsup], { cwd: hostAgent, stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

const native = spawnSync(process.execPath, [path.join(scriptDir, "build-wgc-helper.mjs")], {
  cwd: root,
  stdio: "inherit",
});
if (native.status !== 0) process.exit(native.status ?? 1);
const guard = spawnSync(process.execPath, [path.join(scriptDir, "build-pipe-guard.mjs")], {
  cwd: root,
  stdio: "inherit",
});
process.exit(guard.status ?? 1);
