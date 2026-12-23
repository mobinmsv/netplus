import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, "..");
for (const file of ["main.cjs", "preload.cjs", "renderer/app.js"]) {
  const result = spawnSync(process.execPath, ["--check", path.join(appRoot, file)], { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status || 1);
}
