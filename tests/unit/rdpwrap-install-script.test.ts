import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scriptsDir = resolve("installer/windows/scripts");
const installerScript = resolve(scriptsDir, "install-rdpwrap.ps1");

describe("RDP Wrapper host integration", () => {
  it("ships an installer script wired into host-agent configuration and launch", () => {
    const script = readFileSync(installerScript, "utf8");
    expect(script).toContain("rdpwrap.dll");
    expect(script).toContain("EnableConcurrentSessions");
    expect(script).toContain("AllowMultipleTSSessions");
    expect(script).toContain("Wait-WrapperModuleLoaded");
    expect(script).toContain("Add-MpPreference");
    expect(script).toContain("RDPWrap-with-Autoupdate-v1.4.zip");
    expect(script).toContain("System32\\termsrv.dll");
    expect(script).toContain("Get-TermServiceVersion");
    expect(script).toContain("Test-IniHasBuild");
    expect(script).toContain("TermServiceVersion");
    expect(readFileSync(resolve(scriptsDir, "configure-host-agent.ps1"), "utf8")).toContain("install-rdpwrap.ps1");
    expect(readFileSync(resolve(scriptsDir, "start-host-agent.ps1"), "utf8")).toContain("install-rdpwrap.ps1");
  });

  it("runs RDP Wrapper automatically during installer payload stage with before/after verification", () => {
    const payload = readFileSync(resolve("installer/windows/installer-app/scripts/install-payload.ps1"), "utf8");
    expect(payload).toContain("Invoke-RdpWrapperInstallCheck");
    expect(payload).toContain("install-rdpwrap.ps1");
    expect(payload).toContain("Testing RDP Wrapper state before install (-Status)");
    expect(payload).toContain("Installing RDP Wrapper Library automatically");
    expect(payload).toContain("Verifying RDP Wrapper state after install (-Status)");
    expect(payload).toContain("RDP Wrapper verification failed after installation");
    expect(payload).toContain("ProductType");
    expect(payload).toContain("rdpWrapper =");
  });

  it("parses cleanly under Windows PowerShell", () => {
    if (process.platform !== "win32") return;
    const quoted = installerScript.replace(/'/g, "''");
    const command =
      `$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${quoted}',[ref]$t,[ref]$e);` +
      "if($e -and $e.Count){$e|ForEach-Object{Write-Output $_.Message};exit 1}";
    expect(() =>
      execFileSync("powershell.exe", ["-NoProfile", "-Command", command], { stdio: "pipe" }),
    ).not.toThrow();
  });
});
