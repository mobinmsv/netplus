#!/usr/bin/env node
/** Reproducible provenance check for the build-only FreeRDP binaries. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const binaries = readdirSync(here).filter((name) => name.endsWith(".exe"));

for (const name of binaries.sort()) {
  const file = join(here, name);
  const bytes = readFileSync(file);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  console.log(`${name}\t${statSync(file).size} bytes\tsha256=${sha256}`);
}

const client = join(here, "sdl-freerdp.exe");
const result = spawnSync(client, ["-version"], { encoding: "utf8" });
const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
const match = /This is FreeRDP version (\S+)/.exec(output);
if (!match) {
  console.error("could not read FreeRDP version");
  process.exit(1);
}
console.log(`sdl-freerdp.exe -version => ${match[1]}`);
