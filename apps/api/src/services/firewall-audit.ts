import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const POWERSHELL = process.env.SystemRoot ? join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "powershell.exe";

export interface FirewallProfileStatus {
  name: string;
  enabled: boolean;
  defaultInbound: string;
  defaultOutbound: string;
  allowInboundRules: boolean;
  allowLocalFirewallRules: boolean;
  logBlocked: boolean;
  logAllowed: boolean;
}

export interface FirewallRuleStatus {
  name: string;
  direction: string;
  action: string;
  enabled: boolean;
  profiles: string[];
  protocol: string;
  localPorts: string[];
  remoteAddresses: string[];
  primaryStatus: string;
  policySource: string;
  edgeTraversal: string;
}

export interface FirewallStatus {
  available: boolean;
  scope: "control-plane-host";
  store: "ActiveStore";
  checkedAt: string;
  expectedPort: number;
  managedRuleName: string;
  capabilities: {
    readStatus: true;
    enforce: false;
    schedule: false;
    alert: false;
  };
  profiles: FirewallProfileStatus[];
  netplusRules: FirewallRuleStatus[];
  drift: string[];
  error?: string;
  limitations: string[];
}

const CAPABILITIES = { readStatus: true, enforce: false, schedule: false, alert: false } as const;

const LIMITATIONS = [
  "Read-only effective firewall readback on the control-plane host. This service never opens, closes or edits a rule at runtime and does not enforce policy.",
  "Drift is on-demand only; there is no scheduler, history or alerting.",
  "Only rules whose display name starts with NetPlus are inspected; a foreign allow rule on the same port is not discovered.",
  "Domain GPO and local administrator edits can change effective policy after the read; installer/lab apply/rollback requires elevation and an explicit -Execute.",
];

const FIREWALL_SCRIPT = `
$ErrorActionPreference = 'Stop'
$profiles = @(Get-NetFirewallProfile -PolicyStore ActiveStore | ForEach-Object {
  [ordered]@{
    name = [string]$_.Name
    enabled = [bool]$_.Enabled
    defaultInbound = [string]$_.DefaultInboundAction
    defaultOutbound = [string]$_.DefaultOutboundAction
    allowInboundRules = [bool]$_.AllowInboundRules
    allowLocalFirewallRules = [bool]$_.AllowLocalFirewallRules
    logBlocked = [bool]$_.LogBlocked
    logAllowed = [bool]$_.LogAllowed
  }
})
$rules = @(Get-NetFirewallRule -PolicyStore ActiveStore -DisplayName 'NetPlus*' | ForEach-Object {
  $port = $_ | Get-NetFirewallPortFilter
  $address = $_ | Get-NetFirewallAddressFilter
  [ordered]@{
    name = [string]$_.DisplayName
    direction = [string]$_.Direction
    action = [string]$_.Action
    enabled = [bool]$_.Enabled
    profiles = @(([string]$_.Profile) -split ',\s*' | Where-Object { $_ })
    protocol = [string]$port.Protocol
    localPorts = @(([string]$port.LocalPort) -split ',\s*' | Where-Object { $_ })
    remoteAddresses = @(([string]$address.RemoteAddress) -split ',\s*' | Where-Object { $_ })
    primaryStatus = [string]$_.PrimaryStatus
    policySource = [string]$_.PolicyStoreSourceType
    edgeTraversal = [string]$_.EdgeTraversalPolicy
  }
})
[ordered]@{ profiles = $profiles; rules = $rules } | ConvertTo-Json -Compress -Depth 6
`;

function asBool(value: unknown): boolean {
  return value === true || value === "True" || value === "true";
}

function asStrings(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((part) => String(part).trim()).filter(Boolean);
  if (typeof value === "string" && value.trim()) return value.split(/,\s*/).map((part) => part.trim()).filter(Boolean);
  return [];
}

function coversPort(rule: FirewallRuleStatus, port: number): boolean {
  return rule.localPorts.some((value) => {
    const parts = value.split("-").map((part) => Number(part.trim()));
    if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      return port >= parts[0]! && port <= parts[1]!;
    }
    return Number(value) === port;
  });
}

function isBroadAddress(value: string): boolean {
  return /^(any|\*|0\.0\.0\.0\/0|::\/0)$/i.test(value.trim());
}

function isPrivateAddress(value: string): boolean {
  const address = value.trim().toLowerCase();
  if (!address || address === "localsubnet") return true;
  if (address === "::1" || address.startsWith("fc") || address.startsWith("fd") || address.startsWith("fe80:")) return true;
  const [ip] = address.split("/");
  const octets = (ip ?? "").split(".").map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  if (octets[0] === 10 || octets[0] === 127 || (octets[0] === 169 && octets[1] === 254)) return true;
  if (octets[0] === 172 && octets[1]! >= 16 && octets[1]! <= 31) return true;
  if (octets[0] === 192 && octets[1] === 168) return true;
  if (octets[0] === 100 && octets[1]! >= 64 && octets[1]! <= 127) return true;
  return false;
}

export function parseFirewallStatus(
  stdout: string,
  expectedPort: number,
  checkedAt = new Date().toISOString(),
  limitations: string[] = LIMITATIONS,
): FirewallStatus {
  const raw = JSON.parse(stdout.replace(/^\uFEFF/, "").trim()) as { profiles?: unknown[]; rules?: unknown[] };
  const profiles = (raw.profiles ?? []).slice(0, 10).map((entry) => {
    const value = entry as Record<string, unknown>;
    return {
      name: String(value.name ?? "unknown"),
      enabled: asBool(value.enabled),
      defaultInbound: String(value.defaultInbound ?? "unknown"),
      defaultOutbound: String(value.defaultOutbound ?? "unknown"),
      allowInboundRules: asBool(value.allowInboundRules),
      allowLocalFirewallRules: asBool(value.allowLocalFirewallRules),
      logBlocked: asBool(value.logBlocked),
      logAllowed: asBool(value.logAllowed),
    };
  });
  const netplusRules = (raw.rules ?? []).slice(0, 200).map((entry) => {
    const value = entry as Record<string, unknown>;
    return {
      name: String(value.name ?? "unknown"),
      direction: String(value.direction ?? "unknown"),
      action: String(value.action ?? "unknown"),
      enabled: asBool(value.enabled),
      profiles: asStrings(value.profiles),
      protocol: String(value.protocol ?? "unknown"),
      localPorts: asStrings(value.localPorts),
      remoteAddresses: asStrings(value.remoteAddresses),
      primaryStatus: String(value.primaryStatus ?? "unknown"),
      policySource: String(value.policySource ?? "unknown"),
      edgeTraversal: String(value.edgeTraversal ?? "unknown"),
    };
  });
  const managedRuleName = `NetPlus Managed (TCP ${expectedPort})`;
  const drift: string[] = [];
  if (profiles.length === 0) drift.push("profiles_unavailable");
  for (const profile of profiles) {
    if (!profile.enabled) drift.push(`profile_disabled:${profile.name}`);
    if (!profile.allowInboundRules) drift.push(`profile_allow_inbound_rules_false:${profile.name}`);
    if (!profile.allowLocalFirewallRules) drift.push(`profile_allow_local_firewall_rules_false:${profile.name}`);
    if (profile.defaultInbound.toLowerCase() === "allow") drift.push(`profile_default_inbound_allow:${profile.name}`);
    if (profile.defaultInbound.toLowerCase() === "notconfigured") drift.push(`profile_default_inbound_unknown:${profile.name}`);
    if (!profile.logBlocked && !profile.logAllowed) drift.push(`firewall_logging_disabled:${profile.name}`);
  }

  const inboundAllows = netplusRules.filter((rule) => {
    if (!rule.enabled) {
      drift.push(`rule_disabled:${rule.name}`);
      return false;
    }
    if (rule.direction.toLowerCase() !== "inbound" || rule.action.toLowerCase() !== "allow") return false;
    const protocol = rule.protocol.toLowerCase();
    if (protocol !== "tcp" && protocol !== "any" && protocol !== "6" && protocol !== "") return false;
    if (rule.localPorts.some((value) => /^(any|\*)$/i.test(value))) return true;
    if (coversPort(rule, expectedPort)) return true;
    drift.push(`rule_port_mismatch:${rule.name}`);
    return false;
  });

  if (inboundAllows.length === 0) drift.push("no_inbound_allow_for_port");
  if (!inboundAllows.some((rule) => rule.name === managedRuleName)) drift.push("managed_rule_missing");
  if (inboundAllows.length > 1) drift.push("duplicate_allow_rules");

  for (const rule of inboundAllows) {
    const broadRemote = rule.remoteAddresses.some(isBroadAddress) || rule.remoteAddresses.length === 0;
    if (broadRemote) drift.push(`rule_remote_any:${rule.name}`);
    else if (!rule.remoteAddresses.every(isPrivateAddress)) drift.push(`rule_remote_not_private:${rule.name}`);
    if (rule.profiles.length === 0 || rule.profiles.some((profile) => /any|public/i.test(profile))) drift.push(`rule_profile_any_or_public:${rule.name}`);
    if (/^(any|\*)$/i.test(rule.protocol)) drift.push(`rule_protocol_any:${rule.name}`);
    if (rule.localPorts.some((value) => /^(any|\*)$/i.test(value))) drift.push(`rule_port_any:${rule.name}`);
    if (rule.edgeTraversal.toLowerCase() === "allow") drift.push(`rule_edge_traversal:${rule.name}`);
    if (rule.primaryStatus.toLowerCase() === "inactive") drift.push(`rule_inactive_current_profile:${rule.name}`);
    if (rule.policySource.toLowerCase() === "grouppolicy") drift.push(`rule_gpo_managed:${rule.name}`);
  }

  return {
    available: true,
    scope: "control-plane-host",
    store: "ActiveStore",
    checkedAt,
    expectedPort,
    managedRuleName,
    capabilities: CAPABILITIES,
    profiles,
    netplusRules,
    drift,
    limitations,
  };
}

export class WindowsFirewallProvider {
  readonly id = "windows-firewall";
  private cache: { at: number; status: FirewallStatus } | null = null;
  private inFlight: Promise<FirewallStatus> | null = null;

  async readStatus(): Promise<FirewallStatus> {
    // Get-NetFirewallRule scans every local rule; cache briefly so opening the
    // Security page or a health probe does not repeat the scan. Dedupe a burst
    // of concurrent misses so it cannot spawn one PowerShell per request.
    if (this.cache && Date.now() - this.cache.at < 20_000) return this.cache.status;
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.readUncached()
      .then((status) => {
        this.cache = { at: Date.now(), status };
        return status;
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }

  private async readUncached(): Promise<FirewallStatus> {
    const checkedAt = new Date().toISOString();
    // Public listener port, not the internal API port. Deployments behind a
    // proxy set NETPLUS_FIREWALL_PORT; otherwise use PORT (default 8080).
    const configured = Number(process.env.NETPLUS_FIREWALL_PORT ?? process.env.PORT ?? "8080");
    const expectedPort = Number.isInteger(configured) && configured > 0 && configured <= 65535 ? configured : 8080;
    const managedRuleName = `NetPlus Managed (TCP ${expectedPort})`;
    if (process.platform !== "win32") {
      return {
        available: false,
        scope: "control-plane-host",
        store: "ActiveStore",
        checkedAt,
        expectedPort,
        managedRuleName,
        capabilities: CAPABILITIES,
        profiles: [],
        netplusRules: [],
        drift: ["unsupported_platform"],
        error: "windows_only",
        limitations: LIMITATIONS,
      };
    }
    try {
      const { stdout } = await execFileAsync(
        POWERSHELL,
        ["-NoProfile", "-NonInteractive", "-NoLogo", "-Command", FIREWALL_SCRIPT],
        { timeout: 30_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      );
      return parseFirewallStatus(stdout, expectedPort, checkedAt);
    } catch {
      return {
        available: false,
        scope: "control-plane-host",
        store: "ActiveStore",
        checkedAt,
        expectedPort,
        managedRuleName,
        capabilities: CAPABILITIES,
        profiles: [],
        netplusRules: [],
        drift: ["read_failed"],
        error: "firewall_status_failed",
        limitations: LIMITATIONS,
      };
    }
  }
}

export const firewallProvider = new WindowsFirewallProvider();
