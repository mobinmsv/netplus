import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scriptPath = resolve("installer/windows/scripts/install-server.ps1");

describe("server installer script", () => {
  it("opens the firewall rule before probing portal health", () => {
    const script = readFileSync(scriptPath, "utf8");
    const firewallRule = script.indexOf("New-NetFirewallRule");
    const portalProbe = script.indexOf("$portalHealth =");
    expect(firewallRule).toBeGreaterThan(-1);
    expect(portalProbe).toBeGreaterThan(-1);
    expect(firewallRule).toBeLessThan(portalProbe);
  });
});
