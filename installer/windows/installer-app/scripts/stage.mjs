import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, "..");
const repoRoot = path.resolve(appRoot, "..", "..", "..");

function arg(name, fallback = "") {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const workDir = path.resolve(arg("work-dir", path.join(repoRoot, ".data", "installer-build")));
const outputExe = path.resolve(arg("output", path.join(repoRoot, "installer", "windows", "NetPlus-Setup-x64.exe")));
const payloadSource = path.resolve(arg("payload-dir", path.join(workDir, "staging")));
const managerStage = path.join(repoRoot, "apps", "desktop-manager", "dist", "stage", "manager");

function mustExist(target, label) {
  if (!fs.existsSync(target)) throw new Error(`${label} not found: ${target}`);
}

mustExist(managerStage, "Staged NetPlus Manager runtime");
mustExist(payloadSource, "Installer payload staging directory");

const runtimeDir = path.join(workDir, "installer-runtime");
fs.rmSync(runtimeDir, { recursive: true, force: true });
fs.mkdirSync(workDir, { recursive: true });
fs.cpSync(managerStage, runtimeDir, { recursive: true });

const resourcesDir = path.join(runtimeDir, "resources");
const appDir = path.join(resourcesDir, "app");
const payloadDir = path.join(resourcesDir, "payload");
fs.rmSync(appDir, { recursive: true, force: true });
fs.rmSync(path.join(resourcesDir, "default_app.asar"), { force: true });
fs.mkdirSync(appDir, { recursive: true });

// Installer application layer.
for (const file of ["main.cjs", "preload.cjs"]) {
  fs.copyFileSync(path.join(appRoot, file), path.join(appDir, file));
}
fs.cpSync(path.join(appRoot, "renderer"), path.join(appDir, "renderer"), { recursive: true });
fs.mkdirSync(path.join(appDir, "scripts"), { recursive: true });
const embeddedScripts = {};
for (const file of ["install-payload.ps1", "uninstall-netplus.ps1"]) {
  const text = fs.readFileSync(path.join(appRoot, "scripts", file), "utf8");
  fs.writeFileSync(path.join(appDir, "scripts", file), text, { encoding: "utf8" });
  embeddedScripts[file] = text.replace(/^\uFEFF/, "");
}
fs.writeFileSync(
  path.join(appDir, "embedded-scripts.cjs"),
  "module.exports = " + JSON.stringify(embeddedScripts) + ";\n",
  { encoding: "utf8" },
);
fs.mkdirSync(path.join(appDir, "assets"), { recursive: true });
fs.copyFileSync(path.join(appRoot, "assets", "netplus-paper.ico"), path.join(appDir, "assets", "netplus-paper.ico"));
fs.writeFileSync(
  path.join(appDir, "package.json"),
  JSON.stringify(
    {
      name: "netplus-installer",
      productName: "NetPlus Setup",
      version: "0.1.0-beta.6",
      private: true,
      main: "main.cjs",
    },
    null,
    2,
  ),
);

// Rename the Electron binary. appDir's package.json is the installer app.
const managerRuntimeExe = path.join(runtimeDir, "NetPlusManager.exe");
const installerExe = path.join(runtimeDir, "NetPlusInstaller.exe");
if (fs.existsSync(managerRuntimeExe)) fs.renameSync(managerRuntimeExe, installerExe);
else if (fs.existsSync(path.join(runtimeDir, "electron.exe"))) fs.renameSync(path.join(runtimeDir, "electron.exe"), installerExe);
mustExist(installerExe, "Installer Electron executable");

// Move the staged payload into resources/payload (same volume -> fast rename).
fs.rmSync(payloadDir, { recursive: true, force: true });
try {
  fs.renameSync(payloadSource, payloadDir);
} catch {
  fs.cpSync(payloadSource, payloadDir, { recursive: true });
}
mustExist(path.join(payloadDir, "manager-app", "main.cjs"), "Manager app payload");
mustExist(path.join(payloadDir, "server"), "Server payload");

// Compress the Electron runtime + payload into one zip that the native
// bootstrapper embeds. bsdtar creates a standard zip much faster than
// Compress-Archive for the ~800 MB tree.
const zipPath = path.join(workDir, "setup-payload.zip");
fs.rmSync(zipPath, { force: true });
const tarExe = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
const zip = spawnSync(tarExe, ["-a", "-cf", zipPath, "-C", runtimeDir, "."], {
  stdio: "inherit",
  windowsHide: true,
});
if (zip.status !== 0) throw new Error(`Creating installer zip failed with exit code ${zip.status}`);
if (!fs.existsSync(zipPath) || fs.statSync(zipPath).size < 1_000_000) throw new Error("Installer zip is unexpectedly small");

// Build the tiny native bootstrapper with the in-box .NET Framework compiler.
// It requests elevation through its manifest, extracts the embedded zip and
// launches the Electron UI with no default Windows installer wizard.
const csc = path.join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
mustExist(csc, ".NET Framework C# compiler");
fs.mkdirSync(path.dirname(outputExe), { recursive: true });
fs.rmSync(outputExe, { force: true });
const icon = path.join(appRoot, "assets", "netplus-paper.ico");
const manifest = path.join(appRoot, "Bootstrapper.manifest");
const compile = spawnSync(
  csc,
  [
    "/nologo",
    "/target:winexe",
    "/optimize+",
    `/out:${outputExe}`,
    `/win32icon:${icon}`,
    `/win32manifest:${manifest}`,
    "/r:System.dll",
    "/r:System.Core.dll",
    "/r:System.IO.Compression.dll",
    "/r:System.IO.Compression.FileSystem.dll",
    `/resource:${zipPath},setup-payload.zip`,
    path.join(appRoot, "Bootstrapper.cs"),
  ],
  { stdio: "inherit", windowsHide: true },
);
if (compile.status !== 0) throw new Error(`Bootstrapper compilation failed with exit code ${compile.status}`);

const stat = fs.statSync(outputExe);
const summary = {
  file: path.basename(outputExe),
  sizeBytes: stat.size,
  runtimeDir,
  zipPath,
  payloadSource: path.join(payloadDir),
};
console.log("INSTALLER_BUILT " + JSON.stringify(summary));
