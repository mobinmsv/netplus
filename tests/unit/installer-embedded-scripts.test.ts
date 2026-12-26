import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const stageSource = readFileSync(resolve("installer/windows/installer-app/scripts/stage.mjs"), "utf8");
const mainSource = readFileSync(resolve("installer/windows/installer-app/main.cjs"), "utf8");

describe("custom installer embedded scripts", () => {
  it("embeds both PowerShell scripts in a JS bundle at stage time", () => {
    expect(stageSource).toContain("embedded-scripts.cjs");
    expect(stageSource).toContain("install-payload.ps1");
    expect(stageSource).toContain("uninstall-netplus.ps1");
  });

  it("materializes both scripts from the embedded bundle under LocalAppData", () => {
    expect(mainSource).toContain('path.join(process.resourcesPath, "app", "embedded-scripts.cjs")');
    expect(mainSource).toContain('path.join(localRoot(), "installer", "scripts")');
    expect(mainSource).toContain('writeEmbeddedScript("uninstall-netplus.ps1")');
    expect(mainSource).toContain('writeEmbeddedScript("install-payload.ps1")');
  });

  it("skips temp cleanup while another installer process is running", () => {
    expect(mainSource).toContain('tasklist.exe /FI "IMAGENAME eq NetPlusInstaller.exe"');
    expect(mainSource).toContain("if errorlevel 1 rmdir /s /q");
  });
});
