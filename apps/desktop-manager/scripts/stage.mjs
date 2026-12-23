import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, "..");
const electronPath = require("electron");
if (typeof electronPath !== "string" || !fs.existsSync(electronPath)) {
  throw new Error("Electron binary is not installed");
}
const distRoot = path.dirname(electronPath);
const stageRoot = path.join(appRoot, "dist", "stage", "manager");
fs.rmSync(stageRoot, { recursive: true, force: true });
fs.mkdirSync(stageRoot, { recursive: true });
fs.cpSync(distRoot, stageRoot, { recursive: true });
const defaultApp = path.join(stageRoot, "resources", "default_app.asar");
if (fs.existsSync(defaultApp)) fs.rmSync(defaultApp, { force: true });
const srcExe = path.join(stageRoot, "electron.exe");
const dstExe = path.join(stageRoot, "NetPlusManager.exe");
if (fs.existsSync(srcExe)) fs.renameSync(srcExe, dstExe);
const appDir = path.join(stageRoot, "resources", "app");
fs.mkdirSync(appDir, { recursive: true });
for (const file of ["main.cjs", "preload.cjs"]) {
  fs.copyFileSync(path.join(appRoot, file), path.join(appDir, file));
}
fs.cpSync(path.join(appRoot, "renderer"), path.join(appDir, "renderer"), { recursive: true });
fs.writeFileSync(
  path.join(appDir, "package.json"),
  JSON.stringify(
    {
      name: "netplus-manager",
      productName: "NetPlus Manager",
      version: "0.1.0",
      private: true,
      main: "main.cjs",
    },
    null,
    2,
  ),
);
console.log(`Staged NetPlus Manager at ${dstExe}`);
