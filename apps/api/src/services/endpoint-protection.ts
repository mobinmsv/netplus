import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const POWERSHELL = process.env.SystemRoot ? join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "powershell.exe";

/**
 * Read-only endpoint-protection status from the control-plane host.
 *
 * This is NOT an EDR integration, NOT a detection/response capability and NOT a
 * ransomware guarantee. It reads only the built-in Windows Defender state that
 * is visible to the API service. Exclusions are deliberately not collected.
 */
export type EndpointProtectionState = "protected" | "degraded" | "at_risk" | "unknown";

export interface EndpointProtectionStatus {
  available: boolean;
  source: "windows-defender" | "unsupported";
  scope: "control-plane-host";
  state: EndpointProtectionState;
  checkedAt: string;
  error?: string;
  capabilities: {
    readStatus: true;
    detect: false;
    respond: false;
    ransomwareGuarantee: false;
  };
  defender?: {
    amServiceEnabled: boolean | null;
    antivirusEnabled: boolean | null;
    antispywareEnabled: boolean | null;
    realTimeProtectionEnabled: boolean | null;
    behaviorMonitorEnabled: boolean | null;
    ioavProtectionEnabled: boolean | null;
    onAccessProtectionEnabled: boolean | null;
    tamperProtected: boolean | null;
    signatureVersion: string;
    signatureAgeDays: number | null;
    networkInspectionEnabled: boolean | null;
    controlledFolderAccess: "enabled" | "disabled" | "audit" | "unknown";
    networkProtection: "enabled" | "disabled" | "audit" | "unknown";
    asrRules: { id: string; action: string }[];
    exclusions: "not_collected";
    runningMode: string;
    thirdPartyAv: { displayName: string; productState: number | null }[];
  };
  limitations: string[];
}

export interface EndpointProtectionProvider {
  readonly id: string;
  readonly kind: "defender-readback" | "none";
  readonly capabilities: EndpointProtectionStatus["capabilities"];
  readStatus(): Promise<EndpointProtectionStatus>;
}

const CAPABILITIES = {
  readStatus: true,
  detect: false,
  respond: false,
  ransomwareGuarantee: false,
} as const;

const LIMITATIONS = [
  "Read-only Defender status reported by the control-plane host; this is not an EDR integration, detection/response capability or ransomware guarantee.",
  "Defender exclusions are not collected; other policy details may require elevation.",
  "No vendor EDR adapter is configured; do not use this status to authorize access.",
];

const DEFENDER_SCRIPT = `
$ErrorActionPreference = 'Stop'
$s = Get-MpComputerStatus | Select-Object AMServiceEnabled, AntivirusEnabled, AntispywareEnabled, RealTimeProtectionEnabled, BehaviorMonitorEnabled, IoavProtectionEnabled, OnAccessProtectionEnabled, IsTamperProtected, AntivirusSignatureVersion, AntivirusSignatureAge, NISEnabled, AMRunningMode
$p = Get-MpPreference | Select-Object EnableControlledFolderAccess, EnableNetworkProtection, AttackSurfaceReductionRules_Ids, AttackSurfaceReductionRules_Actions
$av = @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct -ErrorAction SilentlyContinue | Select-Object displayName, productState)
[ordered]@{
  amServiceEnabled = $s.AMServiceEnabled
  antivirusEnabled = $s.AntivirusEnabled
  antispywareEnabled = $s.AntispywareEnabled
  realTimeProtectionEnabled = $s.RealTimeProtectionEnabled
  behaviorMonitorEnabled = $s.BehaviorMonitorEnabled
  ioavProtectionEnabled = $s.IoavProtectionEnabled
  onAccessProtectionEnabled = $s.OnAccessProtectionEnabled
  tamperProtected = $s.IsTamperProtected
  signatureVersion = [string]$s.AntivirusSignatureVersion
  signatureAgeDays = if ($null -eq $s.AntivirusSignatureAge) { $null } else { [int]$s.AntivirusSignatureAge }
  networkInspectionEnabled = $s.NISEnabled
  controlledFolderAccess = [int]$p.EnableControlledFolderAccess
  networkProtection = [int]$p.EnableNetworkProtection
  asrIds = @($p.AttackSurfaceReductionRules_Ids)
  asrActions = @($p.AttackSurfaceReductionRules_Actions)
  av = $av
  runningMode = [string]$s.AMRunningMode
} | ConvertTo-Json -Compress -Depth 5
`;

function cfa(value: unknown): "enabled" | "disabled" | "audit" | "unknown" {
  if (value === 0) return "disabled";
  if (value === 1) return "enabled";
  if (value === 2) return "audit";
  return "unknown";
}

function boolOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export function parseDefenderStatus(stdout: string, checkedAt = new Date().toISOString()): EndpointProtectionStatus {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(stdout.replace(/^\uFEFF/, "").trim()) as Record<string, unknown>;
  } catch {
    return { ...failed("invalid_output"), checkedAt };
  }
  // A partial object must not become an all-false "available" status.
  if (typeof raw.amServiceEnabled !== "boolean" || typeof raw.realTimeProtectionEnabled !== "boolean") {
    return { ...failed("invalid_output"), checkedAt };
  }
  const ids = Array.isArray(raw.asrIds) ? raw.asrIds.map(String).filter((id) => id && id !== "null") : [];
  const actions = Array.isArray(raw.asrActions) ? raw.asrActions.map(String).filter((action) => action && action !== "null") : [];
  const asrRules = ids.map((id, index) => ({ id, action: actions[index] ?? "unknown" })).slice(0, 100);
  const thirdPartyAv = Array.isArray(raw.av)
    ? raw.av.map((entry) => {
        const value = entry as Record<string, unknown>;
        return {
          displayName: String(value.displayName ?? "unknown"),
          productState: typeof value.productState === "number" ? value.productState : null,
        };
      })
    : [];
  const defender = {
    amServiceEnabled: boolOrNull(raw.amServiceEnabled),
    antivirusEnabled: boolOrNull(raw.antivirusEnabled),
    antispywareEnabled: boolOrNull(raw.antispywareEnabled),
    realTimeProtectionEnabled: boolOrNull(raw.realTimeProtectionEnabled),
    behaviorMonitorEnabled: boolOrNull(raw.behaviorMonitorEnabled),
    ioavProtectionEnabled: boolOrNull(raw.ioavProtectionEnabled),
    onAccessProtectionEnabled: boolOrNull(raw.onAccessProtectionEnabled),
    tamperProtected: boolOrNull(raw.tamperProtected),
    signatureVersion: String(raw.signatureVersion ?? "unknown"),
    signatureAgeDays: typeof raw.signatureAgeDays === "number" ? raw.signatureAgeDays : null,
    networkInspectionEnabled: boolOrNull(raw.networkInspectionEnabled),
    controlledFolderAccess: cfa(raw.controlledFolderAccess),
    networkProtection: cfa(raw.networkProtection),
    asrRules,
    exclusions: "not_collected" as const,
    runningMode: String(raw.runningMode ?? "unknown"),
    thirdPartyAv,
  };
  return {
    available: true,
    source: "windows-defender",
    scope: "control-plane-host",
    state: defenderState(defender),
    checkedAt,
    capabilities: CAPABILITIES,
    defender,
    limitations: LIMITATIONS,
  };
}

function failed(error: string): EndpointProtectionStatus {
  return {
    available: false,
    source: "windows-defender",
    scope: "control-plane-host",
    state: "unknown",
    checkedAt: new Date().toISOString(),
    error,
    capabilities: CAPABILITIES,
    limitations: LIMITATIONS,
  };
}

function defenderState(defender: NonNullable<EndpointProtectionStatus["defender"]>): EndpointProtectionState {
  const core = [
    defender.amServiceEnabled,
    defender.antivirusEnabled,
    defender.realTimeProtectionEnabled,
    defender.behaviorMonitorEnabled,
    defender.ioavProtectionEnabled,
    defender.onAccessProtectionEnabled,
  ];
  if (core.some((value) => value === false)) return "at_risk";
  if (core.some((value) => value === null)) return "unknown";
  // Passive mode or a third-party primary AV makes the Defender view ambiguous.
  if (defender.runningMode !== "Normal" && defender.runningMode !== "0") return "unknown";
  if (defender.thirdPartyAv.some((product) => !/defender/i.test(product.displayName))) return "unknown";
  const hasBlockingAsr = defender.asrRules.some((rule) => rule.action === "1" || /block/i.test(rule.action));
  if (
    defender.tamperProtected !== true ||
    defender.signatureAgeDays === null ||
    defender.signatureAgeDays > 7 ||
    defender.controlledFolderAccess !== "enabled" ||
    defender.networkProtection !== "enabled" ||
    !hasBlockingAsr
  ) {
    return "degraded";
  }
  return "protected";
}

export class WindowsDefenderProvider implements EndpointProtectionProvider {
  readonly id = "windows-defender";
  readonly kind = "defender-readback" as const;
  readonly capabilities = CAPABILITIES;
  private cache: { at: number; status: EndpointProtectionStatus } | null = null;
  private inFlight: Promise<EndpointProtectionStatus> | null = null;

  async readStatus(): Promise<EndpointProtectionStatus> {
    // The admin page may poll; a short cache avoids spawning PowerShell on
    // every request, and the in-flight promise dedupes a concurrent stampede.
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

  private async readUncached(): Promise<EndpointProtectionStatus> {
    if (process.platform !== "win32") {
      return {
        ...failed("windows_only"),
        source: "unsupported",
      };
    }
    try {
      const { stdout } = await execFileAsync(
        POWERSHELL,
        ["-NoProfile", "-NonInteractive", "-NoLogo", "-Command", DEFENDER_SCRIPT],
        { timeout: 20_000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      );
      return parseDefenderStatus(stdout);
    } catch {
      return failed("defender_status_failed");
    }
  }
}

export class NullEndpointProtectionProvider implements EndpointProtectionProvider {
  readonly id = "none";
  readonly kind = "none" as const;
  readonly capabilities = CAPABILITIES;
  async readStatus(): Promise<EndpointProtectionStatus> {
    return {
      ...failed("no_endpoint_provider"),
      source: "unsupported",
    };
  }
}

export const endpointProtectionProvider: EndpointProtectionProvider = new WindowsDefenderProvider();
