import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDefenderStatus } from "../../apps/api/src/services/endpoint-protection.js";
import { parseFirewallStatus } from "../../apps/api/src/services/firewall-audit.js";

const limitations = ["status only"];

describe("Defender status parsing", () => {
  it("maps real Defender fields and reports degraded without claiming EDR", () => {
    const status = parseDefenderStatus(
      JSON.stringify({
        amServiceEnabled: true,
        antivirusEnabled: true,
        antispywareEnabled: true,
        realTimeProtectionEnabled: true,
        behaviorMonitorEnabled: true,
        ioavProtectionEnabled: true,
        onAccessProtectionEnabled: true,
        tamperProtected: true,
        signatureVersion: "1.2.3",
        signatureAgeDays: 5,
        networkInspectionEnabled: true,
        controlledFolderAccess: 1,
        networkProtection: 2,
        asrIds: ["block-rule", "audit-rule", null],
        asrActions: ["1", "2", null],
        av: [{ displayName: "Windows Defender", productState: 397568 }],
        runningMode: "Normal",
      }),
      "2026-12-07T00:00:00.000Z",
    );
    expect(status.available).toBe(true);
    expect(status.state).toBe("degraded");
    expect(status.scope).toBe("control-plane-host");
    expect(status.capabilities).toEqual({ readStatus: true, detect: false, respond: false, ransomwareGuarantee: false });
    expect(status.defender?.realTimeProtectionEnabled).toBe(true);
    expect(status.defender?.tamperProtected).toBe(true);
    expect(status.defender?.controlledFolderAccess).toBe("enabled");
    expect(status.defender?.networkProtection).toBe("audit");
    expect(status.defender?.asrRules).toEqual([
      { id: "block-rule", action: "1" },
      { id: "audit-rule", action: "2" },
    ]);
    expect(status.defender?.exclusions).toBe("not_collected");
    expect(status.limitations.join(" ")).toMatch(/not an EDR integration/);
  });

  it("marks disabled real-time protection as at risk", () => {
    const status = parseDefenderStatus(
      JSON.stringify({ amServiceEnabled: true, antivirusEnabled: true, realTimeProtectionEnabled: false }),
    );
    expect(status.available).toBe(true);
    expect(status.state).toBe("at_risk");
  });

  it("fails closed on empty or partial output instead of all-false available", () => {
    const empty = parseDefenderStatus("{}");
    expect(empty.available).toBe(false);
    expect(empty.state).toBe("unknown");
    expect(empty.error).toBe("invalid_output");

    const partial = parseDefenderStatus(JSON.stringify({ amServiceEnabled: true }));
    expect(partial.available).toBe(false);
    expect(partial.error).toBe("invalid_output");

    const malformed = parseDefenderStatus("not json");
    expect(malformed.available).toBe(false);
    expect(malformed.error).toBe("invalid_output");
  });

  it("returns unknown (not protected) in passive mode or with another primary AV", () => {
    const passive = parseDefenderStatus(
      JSON.stringify({
        amServiceEnabled: true,
        antivirusEnabled: true,
        realTimeProtectionEnabled: true,
        behaviorMonitorEnabled: true,
        ioavProtectionEnabled: true,
        onAccessProtectionEnabled: true,
        tamperProtected: true,
        signatureAgeDays: 1,
        controlledFolderAccess: 1,
        networkProtection: 1,
        asrIds: ["x"],
        asrActions: ["1"],
        runningMode: "Passive",
      }),
    );
    expect(passive.state).toBe("unknown");

    const thirdParty = parseDefenderStatus(
      JSON.stringify({
        amServiceEnabled: true,
        antivirusEnabled: true,
        realTimeProtectionEnabled: true,
        behaviorMonitorEnabled: true,
        ioavProtectionEnabled: true,
        onAccessProtectionEnabled: true,
        tamperProtected: true,
        signatureAgeDays: 1,
        controlledFolderAccess: 1,
        networkProtection: 1,
        asrIds: ["x"],
        asrActions: ["1"],
        runningMode: "Normal",
        av: [{ displayName: "Vendor EDR", productState: 1 }],
      }),
    );
    expect(thirdParty.state).toBe("unknown");
  });

  it("marks a fully configured Defender as protected", () => {
    const status = parseDefenderStatus(
      JSON.stringify({
        amServiceEnabled: true,
        antivirusEnabled: true,
        antispywareEnabled: true,
        realTimeProtectionEnabled: true,
        behaviorMonitorEnabled: true,
        ioavProtectionEnabled: true,
        onAccessProtectionEnabled: true,
        tamperProtected: true,
        signatureAgeDays: 1,
        controlledFolderAccess: 1,
        networkProtection: 1,
        asrIds: ["x"],
        asrActions: ["1"],
        runningMode: "Normal",
      }),
    );
    expect(status.state).toBe("protected");
  });

  it("does not report protected for audit-only ASR or unknown tamper state", () => {
    const base = {
      amServiceEnabled: true,
      antivirusEnabled: true,
      realTimeProtectionEnabled: true,
      behaviorMonitorEnabled: true,
      ioavProtectionEnabled: true,
      onAccessProtectionEnabled: true,
      signatureAgeDays: 1,
      controlledFolderAccess: 1,
      networkProtection: 1,
      runningMode: "Normal",
    };
    const auditOnly = parseDefenderStatus(
      JSON.stringify({ ...base, tamperProtected: true, asrIds: ["x"], asrActions: ["2"] }),
    );
    expect(auditOnly.state).toBe("degraded");

    const unknownTamper = parseDefenderStatus(
      JSON.stringify({ ...base, tamperProtected: null, asrIds: ["x"], asrActions: ["1"] }),
    );
    expect(unknownTamper.state).toBe("degraded");
  });

  it("handles an empty ASR list without injecting null rules", () => {
    const status = parseDefenderStatus(
      JSON.stringify({ amServiceEnabled: true, realTimeProtectionEnabled: true, asrIds: [null], asrActions: [null] }),
    );
    expect(status.defender?.asrRules).toEqual([]);
  });
});

describe("Firewall effective readback drift", () => {
  const profile = (name: string, overrides: Record<string, unknown> = {}) => ({
    name,
    enabled: true,
    defaultInbound: "Block",
    defaultOutbound: "Allow",
    allowInboundRules: true,
    allowLocalFirewallRules: true,
    logBlocked: true,
    logAllowed: false,
    ...overrides,
  });
  const rule = (overrides: Record<string, unknown> = {}) => ({
    name: "NetPlus Managed (TCP 18020)",
    direction: "Inbound",
    action: "Allow",
    enabled: true,
    profiles: ["Domain", "Private"],
    protocol: "TCP",
    localPorts: ["18020"],
    remoteAddresses: ["LocalSubnet"],
    primaryStatus: "OK",
    policySource: "Local",
    edgeTraversal: "Block",
    ...overrides,
  });

  it("passes a single canonical least-privilege rule", () => {
    const status = parseFirewallStatus(
      JSON.stringify({ profiles: [profile("Domain"), profile("Private"), profile("Public")], rules: [rule()] }),
      18020,
      "2026-12-07T00:00:00.000Z",
      limitations,
    );
    expect(status.available).toBe(true);
    expect(status.store).toBe("ActiveStore");
    expect(status.drift).toEqual([]);
    expect(status.capabilities.enforce).toBe(false);
    expect(status.limitations).toEqual(limitations);
  });

  it("flags broad remote/profile, duplicates, missing canonical rule and latent rules", () => {
    const status = parseFirewallStatus(
      JSON.stringify({
        profiles: [profile("Domain"), profile("Public", { enabled: false })],
        rules: [
          rule({ name: "NetPlus Beta (TCP 18020)", profiles: ["Any"], remoteAddresses: ["LocalSubnet"] }),
          rule({ name: "NetPlus Server (TCP 18020)", remoteAddresses: ["Any"], primaryStatus: "Inactive" }),
        ],
      }),
      18020,
    );
    expect(status.drift).toContain("profile_disabled:Public");
    expect(status.drift).toContain("rule_profile_any_or_public:NetPlus Beta (TCP 18020)");
    expect(status.drift).toContain("rule_remote_any:NetPlus Server (TCP 18020)");
    expect(status.drift).toContain("rule_inactive_current_profile:NetPlus Server (TCP 18020)");
    expect(status.drift).toContain("managed_rule_missing");
    expect(status.drift).toContain("duplicate_allow_rules");
  });

  it("flags Any port/protocol, edge traversal, GPO and logging/default overrides", () => {
    const status = parseFirewallStatus(
      JSON.stringify({
        profiles: [
          profile("Domain", {
            defaultInbound: "Allow",
            allowInboundRules: false,
            allowLocalFirewallRules: false,
            logBlocked: false,
            logAllowed: false,
          }),
        ],
        rules: [
          rule({
            profiles: ["Public"],
            protocol: "Any",
            localPorts: ["Any"],
            remoteAddresses: ["0.0.0.0/0"],
            edgeTraversal: "Allow",
            policySource: "GroupPolicy",
          }),
        ],
      }),
      18020,
    );
    expect(status.drift).toContain("profile_default_inbound_allow:Domain");
    expect(status.drift).toContain("profile_allow_inbound_rules_false:Domain");
    expect(status.drift).toContain("profile_allow_local_firewall_rules_false:Domain");
    expect(status.drift).toContain("firewall_logging_disabled:Domain");
    expect(status.drift).toContain("rule_port_any:NetPlus Managed (TCP 18020)");
    expect(status.drift).toContain("rule_protocol_any:NetPlus Managed (TCP 18020)");
    expect(status.drift).toContain("rule_remote_any:NetPlus Managed (TCP 18020)");
    expect(status.drift).toContain("rule_profile_any_or_public:NetPlus Managed (TCP 18020)");
    expect(status.drift).toContain("rule_edge_traversal:NetPlus Managed (TCP 18020)");
    expect(status.drift).toContain("rule_gpo_managed:NetPlus Managed (TCP 18020)");
  });

  it("flags a host with no NetPlus rule but does not mutate anything", () => {
    const status = parseFirewallStatus(JSON.stringify({ profiles: [profile("Domain")], rules: [] }), 18020, undefined, limitations);
    expect(status.drift).toContain("no_inbound_allow_for_port");
    expect(status.drift).toContain("managed_rule_missing");
    expect(status.limitations).toEqual(limitations);
  });

  it("flags a wrong port and ignores non-inbound/allow rules for exposure", () => {
    const status = parseFirewallStatus(
      JSON.stringify({
        profiles: [profile("Domain")],
        rules: [rule({ localPorts: ["18021"] }), rule({ name: "NetPlus Block", action: "Block" })],
      }),
      18020,
    );
    expect(status.drift).toContain("rule_port_mismatch:NetPlus Managed (TCP 18020)");
    expect(status.drift).toContain("no_inbound_allow_for_port");
  });

  it("flags a public remote scope and empty profiles", () => {
    const status = parseFirewallStatus(
      JSON.stringify({
        profiles: [profile("Domain")],
        rules: [rule({ remoteAddresses: ["8.8.8.8"], profiles: [] })],
      }),
      18020,
    );
    expect(status.drift).toContain("rule_remote_not_private:NetPlus Managed (TCP 18020)");
    expect(status.drift).not.toContain("rule_remote_any:NetPlus Managed (TCP 18020)");
    expect(status.drift).toContain("rule_profile_any_or_public:NetPlus Managed (TCP 18020)");
  });

  it("accepts private CIDR remote scopes", () => {
    const status = parseFirewallStatus(
      JSON.stringify({
        profiles: [profile("Domain")],
        rules: [rule({ remoteAddresses: ["192.168.10.0/24"] })],
      }),
      18020,
    );
    expect(status.drift).toEqual([]);
  });

  it("flags a port range that contains the expected port as covering it", () => {
    const status = parseFirewallStatus(
      JSON.stringify({ profiles: [profile("Domain")], rules: [rule({ localPorts: ["18000-18030"] })] }),
      18020,
    );
    expect(status.drift).toEqual([]);
  });

  it("trims profile names and reports unavailable profiles", () => {
    const status = parseFirewallStatus(
      JSON.stringify({ profiles: [], rules: [rule({ profiles: ["Domain", " Private"] })] }),
      18020,
    );
    expect(status.profiles).toEqual([]);
    expect(status.drift).toContain("profiles_unavailable");
    expect(status.netplusRules[0]?.profiles).toEqual(["Domain", "Private"]);
  });
});

describe("read-only enforcement guard", () => {
  it("never contains a Defender or firewall mutation command", () => {
    const sources = [
      readFileSync("apps/api/src/services/endpoint-protection.ts", "utf8"),
      readFileSync("apps/api/src/services/firewall-audit.ts", "utf8"),
      readFileSync("apps/api/src/routes/admin-security-endpoint.ts", "utf8"),
    ].join("\n");
    for (const forbidden of [
      "Set-MpPreference",
      "Add-MpPreference",
      "Remove-MpPreference",
      "Set-NetFirewallRule",
      "Set-NetFirewallProfile",
      "New-NetFirewallRule",
      "Remove-NetFirewallRule",
      "Disable-NetFirewallRule",
      "netsh",
      "Stop-Service",
      "Start-Process",
      "Invoke-Expression",
    ]) {
      expect(sources).not.toContain(forbidden);
    }
    expect(sources).not.toMatch(/app\.(post|put|patch|delete)\(/);
  });
});
