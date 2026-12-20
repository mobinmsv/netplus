import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cpus, freemem, totalmem } from "node:os";
import { join } from "node:path";
import {
  HostDiscoveryReportSchema,
  WINDOWS_DISCOVERY_MAX_SESSIONS,
  WINDOWS_DISCOVERY_MAX_USERS,
  evaluateRemoteSessionEligibility,
  type HostCapability,
  type HostDiscoveryReport,
  type WindowsAccountType,
  type WindowsSessionInfo,
  type WindowsSessionState,
  type WindowsUserAccount,
} from "@netplus/shared";
import { currentWindowsSessionId, enumerateWtsSessions } from "./wts-session.js";

/**
 * Read-only Windows account, session and host-capability discovery.
 *
 * Account identity comes from CIM (`Win32_UserAccount`, `Win32_LogonSession`,
 * `Win32_LoggedOnUser`) plus the WTS session table; OS/RDS/BIOS facts come from
 * the registry. NetAPI (NetUserEnum/LookupAccountName) and LSA were evaluated
 * but the koffi NetAPI level-marshalling on this host returned USER_INFO_1 for
 * level 2 (and entriesread=0 while the buffer held 7 accounts), so the shipped
 * path uses the supported CIM identities instead. See MULTI_USER_DISCOVERY.md.
 *
 * Security rules:
 * - No password/hash/credential material is read, stored or returned.
 * - The SID is the identity; usernames are labels only.
 * - "Remote session eligible" is UNKNOWN for an enabled human account unless a
 *   disabled/guest/computer/service fact proves otherwise. Group membership,
 *   the RDP user right and RDS CALs are not enumeration.
 */

const POWER_SHELL_QUERY = `
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$ErrorActionPreference = "Stop"
$includeUsers = __INCLUDE_USERS__
$out = [ordered]@{ users = @(); logons = @(); links = @(); computer = $null; errors = @() }
if ($includeUsers) {
  try {
    $out.users = @(Get-CimInstance Win32_UserAccount | Select-Object -First 501 | Select-Object Name,SID,Disabled,FullName,Domain,LocalAccount,AccountType)
  } catch { $out.errors += "USERS_QUERY_FAILED" }
  try {
    $out.logons = @(Get-CimInstance Win32_LogonSession | Select-Object @{n='LogonId';e={[string]$_.LogonId}},LogonType)
  } catch { $out.errors += "LOGONS_QUERY_FAILED" }
  try {
    $out.links = @(Get-CimInstance Win32_LoggedOnUser | ForEach-Object {
      $acct = Get-CimInstance -InputObject $_.Antecedent -ErrorAction SilentlyContinue
      [pscustomobject]@{ domain = $_.Antecedent.Domain; name = $_.Antecedent.Name; sid = if ($acct) { $acct.SID } else { $null }; logonId = [string]$_.Dependent.LogonId }
    })
  } catch { $out.errors += "LINKS_QUERY_FAILED" }
}
try {
  $c = Get-CimInstance Win32_ComputerSystem
  $out.computer = [pscustomobject]@{
    partOfDomain = [bool]$c.PartOfDomain; domain = $c.Domain;
    manufacturer = $c.Manufacturer; model = $c.Model; hypervisorPresent = [bool]$c.HypervisorPresent
  }
} catch { $out.errors += "COMPUTER_QUERY_FAILED" }
$out | ConvertTo-Json -Compress -Depth 4
`;

const WTS_STATE_MAP: Record<number, WindowsSessionState> = {
  0: "active",
  1: "connected",
  2: "connect_query",
  3: "shadow",
  4: "disconnected",
  5: "idle",
  6: "listen",
  7: "reset",
  8: "down",
  9: "init",
};

const LOGON_TYPE_NAMES: Record<number, string> = {
  0: "unknown",
  2: "interactive",
  3: "network",
  4: "batch",
  5: "service",
  7: "unlock",
  8: "network-cleartext",
  9: "new-credentials",
  10: "remote-interactive",
  11: "cached-interactive",
  12: "cached-remote-interactive",
  13: "cached-unlock",
};

export function mapWtsState(state: number): WindowsSessionState {
  return WTS_STATE_MAP[state] ?? "unknown";
}

const UF_ACCOUNTDISABLE = 0x0002;
const UF_WORKSTATION_TRUST_ACCOUNT = 0x1000;
const UF_SERVER_TRUST_ACCOUNT = 0x2000;
const UF_INTERDOMAIN_TRUST_ACCOUNT = 0x0800;

/** Classifies an account from its source, SID and Win32 account flags. */
export function classifyAccountType(input: {
  source: "local" | "domain" | "session";
  sid: string | null;
  flags: number | null;
}): WindowsAccountType {
  const sid = input.sid?.toUpperCase() ?? "";
  if (sid === "S-1-5-18" || sid === "S-1-5-19" || sid === "S-1-5-20") return "service";
  if (sid.startsWith("S-1-5-32-")) return "builtin";
  if (input.flags !== null) {
    if ((input.flags & (UF_WORKSTATION_TRUST_ACCOUNT | UF_SERVER_TRUST_ACCOUNT)) !== 0) return "computer";
    if ((input.flags & UF_INTERDOMAIN_TRUST_ACCOUNT) !== 0) return "trust";
  }
  if (input.source === "local") return "local";
  if (input.source === "domain") return "domain";
  return "unknown";
}

export interface RawWindowsAccount {
  name: string;
  fullName: string | null;
  domain: string | null;
  sid: string | null;
  source: "local" | "domain";
  flags: number | null;
  /** Explicit tri-state; null means Disabled was unreadable. */
  enabled?: boolean | null;
  logonTypes?: string[];
}

export interface RawWindowsSession {
  id: number;
  state: number;
  station: string | null;
  username: string | null;
  domain: string | null;
  userSid: string | null;
  clientName: string | null;
  remote: boolean | null;
  current: boolean;
}

/**
 * Pure assembly of the report from collected facts. Exported so duplicate,
 * disabled, SID, guest and truncation rules are unit-tested without Windows.
 */
export function buildDiscoveryReport(input: {
  capability: HostCapability;
  accounts: RawWindowsAccount[];
  sessions: RawWindowsSession[];
  includeUsers: boolean;
}): HostDiscoveryReport {
  const warnings = [...input.capability.warnings];
  const accounts = new Map<string, WindowsUserAccount>();

  const keyFor = (sid: string | null, domain: string | null, name: string): string =>
    sid ? `sid:${sid.toUpperCase()}` : `name:${(domain ?? "").toUpperCase()}\\${name.toUpperCase()}`;

  for (const raw of input.accounts) {
    if (!raw.name || raw.name.length > 256) {
      warnings.push("MALFORMED_ACCOUNT_RECORD");
      continue;
    }
    const key = keyFor(raw.sid, raw.domain, raw.name);
    const existing = accounts.get(key);
    const guest = Boolean(raw.sid?.endsWith("-501")) || raw.name.toLowerCase() === "guest";
    const service = Boolean(raw.sid && /^S-1-5-(18|19|20)$/i.test(raw.sid));
    const accountType = classifyAccountType({ source: raw.source, sid: raw.sid, flags: raw.flags });
    if (existing) {
      if (!existing.sources.includes(raw.source)) existing.sources.push(raw.source);
      if (existing.displayName === null && raw.fullName) existing.displayName = raw.fullName.slice(0, 256);
      if (existing.domain === null && raw.domain) existing.domain = raw.domain;
      for (const logonType of raw.logonTypes ?? []) {
        if (!existing.logonTypes.includes(logonType) && existing.logonTypes.length < 16) existing.logonTypes.push(logonType);
      }
      continue;
    }
    const enabled = raw.enabled !== undefined ? raw.enabled : raw.flags === null ? null : (raw.flags & UF_ACCOUNTDISABLE) === 0;
    const eligibility = evaluateRemoteSessionEligibility({
      enabled,
      guest,
      service,
      accountType,
      independentSessionSupport: input.capability.independentSessionSupport,
    });
    accounts.set(key, {
      sid: raw.sid,
      username: raw.name,
      displayName: raw.fullName && raw.fullName.length > 0 ? raw.fullName.slice(0, 256) : null,
      domain: raw.domain,
      accountType,
      enabled,
      guest,
      service,
      sessionIds: [],
      sessionStates: [],
      logonTypes: [...new Set(raw.logonTypes ?? [])].slice(0, 16),
      remoteSessionEligible: eligibility.eligible,
      remoteSessionReason: eligibility.reason,
      sources: [raw.source],
    });
  }

  const nameIndex = new Map<string, string>();
  for (const [key, account] of accounts) {
    nameIndex.set(`name:${(account.domain ?? "").toUpperCase()}|${account.username.toUpperCase()}`, key);
  }

  const sessions: WindowsSessionInfo[] = [];
  for (const raw of [...input.sessions].sort((a, b) => a.id - b.id).slice(0, WINDOWS_DISCOVERY_MAX_SESSIONS)) {
    const state = mapWtsState(raw.state);
    sessions.push({
      id: raw.id,
      state,
      stationName: raw.station,
      username: raw.username,
      domain: raw.domain,
      userSid: raw.userSid,
      logonType: null,
      clientName: raw.clientName,
      clientAddress: null,
      current: raw.current,
      remote: raw.remote,
    });
    if (!raw.username) continue;
    const nameKey = `name:${(raw.domain ?? "").toUpperCase()}|${raw.username.toUpperCase()}`;
    const key = raw.userSid ? keyFor(raw.userSid, raw.domain, raw.username) : nameIndex.get(nameKey) ?? nameKey;
    let account = accounts.get(key);
    if (!account) {
      // A live logon that account enumeration did not return (deleted account,
      // filtered domain query). Keep the SID identity and unknown enabled state.
      const guest = Boolean(raw.userSid?.endsWith("-501")) || raw.username.toLowerCase() === "guest";
      const service = Boolean(raw.userSid && /^S-1-5-(18|19|20)$/i.test(raw.userSid));
      const accountType = classifyAccountType({ source: "session", sid: raw.userSid, flags: null });
      const eligibility = evaluateRemoteSessionEligibility({
        enabled: null,
        guest,
        service,
        accountType,
        independentSessionSupport: input.capability.independentSessionSupport,
      });
      account = {
        sid: raw.userSid,
        username: raw.username,
        displayName: null,
        domain: raw.domain,
        accountType,
        enabled: null,
        guest,
        service,
        sessionIds: [],
        sessionStates: [],
        logonTypes: [],
        remoteSessionEligible: eligibility.eligible,
        remoteSessionReason: eligibility.reason,
        sources: ["session"],
      };
      accounts.set(key, account);
    }
    if (!account.sessionIds.includes(raw.id) && account.sessionIds.length < 64) account.sessionIds.push(raw.id);
    if (!account.sessionStates.includes(state) && account.sessionStates.length < 64) account.sessionStates.push(state);
  }

  return HostDiscoveryReportSchema.parse({
    version: 1,
    capability: { ...input.capability, warnings: [...new Set(warnings)].slice(0, 20) },
    users: input.includeUsers
      ? [...accounts.values()]
          .sort((a, b) =>
            `${a.domain ?? ""}\\${a.username}`.localeCompare(`${b.domain ?? ""}\\${b.username}`, undefined, {
              sensitivity: "base",
            }),
          )
          .slice(0, WINDOWS_DISCOVERY_MAX_USERS)
      : [],
    sessions,
    usersTruncated: input.includeUsers && accounts.size > WINDOWS_DISCOVERY_MAX_USERS,
    sessionsTruncated: input.sessions.length > WINDOWS_DISCOVERY_MAX_SESSIONS,
  });
}

// ---------------------------------------------------------------------------
// Registry facts
// ---------------------------------------------------------------------------

interface RegValue {
  type: string;
  data: string;
}

function windowsDirectory(): string {
  const raw = (process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows").replace(/\\+$/, "");
  return /^[A-Za-z]:\\Windows$/i.test(raw) ? raw : "C:\\Windows";
}

function regValue(key: string, value: string): RegValue | null {
  try {
    const output = execFileSync(join(windowsDirectory(), "System32", "reg.exe"), ["query", key, "/v", value], {
      encoding: "utf8",
      timeout: 5_000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    for (const line of output.split(/\r?\n/)) {
      const match = line.match(/^\s{2,}(.+?)\s{2,}(REG_[A-Z_]+)\s{2,}(.*)$/);
      if (match && match[1]!.trim().toLowerCase() === value.toLowerCase()) {
        return { type: match[2]!, data: match[3]!.trim() };
      }
    }
  } catch {
    /* missing key or access denied */
  }
  return null;
}

function regString(key: string, value: string): string | null {
  return regValue(key, value)?.data ?? null;
}

function regDword(key: string, value: string): number | null {
  const raw = regValue(key, value);
  if (!raw) return null;
  if (/^0x[0-9a-f]+$/i.test(raw.data)) return Number.parseInt(raw.data, 16);
  const parsed = Number.parseInt(raw.data, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

// ---------------------------------------------------------------------------
// CIM collector
// ---------------------------------------------------------------------------

interface CimUser {
  Name?: string;
  SID?: string;
  Disabled?: boolean;
  FullName?: string;
  Domain?: string;
  LocalAccount?: boolean;
  AccountType?: number;
}

interface CimLogon {
  LogonId?: string | number;
  LogonType?: number;
}

interface CimLink {
  domain?: string;
  name?: string;
  sid?: string;
  logonId?: string;
}

interface CimComputer {
  partOfDomain?: boolean;
  domain?: string | null;
  manufacturer?: string | null;
  model?: string | null;
  hypervisorPresent?: boolean;
}

interface CimFacts {
  users: CimUser[];
  logons: CimLogon[];
  links: CimLink[];
  computer: CimComputer | null;
  errors: string[];
}

function powershellPath(): string {
  const candidate = join(windowsDirectory(), "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return existsSync(candidate) ? candidate : "powershell.exe";
}

function collectCimFacts(includeUsers: boolean): CimFacts {
  const output = execFileSync(
    powershellPath(),
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", POWER_SHELL_QUERY.replace("__INCLUDE_USERS__", includeUsers ? "$true" : "$false")],
    { encoding: "utf8", timeout: 20_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
  ).trim();
  const parsed = JSON.parse(output.replace(/^\uFEFF/, "")) as Partial<CimFacts>;
  return {
    users: Array.isArray(parsed.users) ? parsed.users : [],
    logons: Array.isArray(parsed.logons) ? parsed.logons : [],
    links: Array.isArray(parsed.links) ? parsed.links : [],
    computer: parsed.computer ?? null,
    errors: Array.isArray(parsed.errors) ? parsed.errors.map(String).slice(0, 10) : [],
  };
}

/**
 * Win32_UserAccount.AccountType -> USER_INFO flags for the shared classifier:
 * 256 temp duplicate, 512 normal, 2048 interdomain trust, 4096 workstation
 * trust, 8192 server trust.
 */
function flagsFromAccountType(accountType: number | undefined, disabled: boolean): number {
  let flags = 0;
  if (disabled) flags |= UF_ACCOUNTDISABLE;
  if (accountType === 2048) flags |= UF_INTERDOMAIN_TRUST_ACCOUNT;
  if (accountType === 4096) flags |= UF_WORKSTATION_TRUST_ACCOUNT;
  if (accountType === 8192) flags |= UF_SERVER_TRUST_ACCOUNT;
  return flags;
}

// ---------------------------------------------------------------------------
// Capability computation
// ---------------------------------------------------------------------------

export interface HostFacts {
  productName: string | null;
  edition: string | null;
  version: string | null;
  build: string | null;
  ubr: number | null;
  productType: "client" | "server" | "domain_controller" | "unknown";
  installationType: string | null;
  terminalServicesPresent: boolean;
  sessionHostRole: "installed" | "not_installed" | "unknown";
  licensingMode: "per-user" | "per-device" | "unknown";
  licensingConfigured: boolean | null;
  terminalServicesEnabled: boolean | null;
  /** Real TermService ServiceDll value when readable (e.g. rdpwrap.dll). */
  terminalServicesServiceDll?: string | null;
  sessionCounts: {
    total: number;
    active: number;
    connected: number;
    disconnected: number;
    listening: number;
    other: number;
    currentSessionId: number | null;
  };
  localUsers: boolean;
  domainUsers: boolean;
  sessionsCollected: boolean;
  domainJoined: boolean | null;
  domainName: string | null;
  vmManufacturer: string | null;
  vmProduct: string | null;
  hypervisorPresent: boolean | null;
  hyperVStart: number | null;
  warnings: string[];
}

const VM_SIGNATURE = /(vmware|virtualbox|hyper-v|qemu|xen|parallels|innotek|bochs|virtual machine)/i;

export function computeHostCapability(facts: HostFacts): HostCapability {
  let independentSessionSupport: HostCapability["independentSessionSupport"];
  let concurrentSessionCapacity: number | "unknown";
  const warnings = [...facts.warnings];

  if (facts.productType === "client") {
    // A terminal-services wrapper (for example rdpwrap.dll) replaces the
    // ServiceDll and removes the client single-session gate. Report only what
    // the OS actually reports; the shared-console limit is not guessed.
    const wrapped = /(^|[\\/])rdpwrap\.dll$/i.test((facts.terminalServicesServiceDll ?? "").trim());
    if (wrapped) {
      independentSessionSupport = "yes";
      concurrentSessionCapacity = 2;
      warnings.push("CLIENT_OS_TERMINAL_SERVICES_WRAPPER");
    } else {
      independentSessionSupport = "no";
      concurrentSessionCapacity = 1;
      warnings.push("CLIENT_OS_SINGLE_INTERACTIVE_SESSION");
    }
  } else if (facts.productType === "server" || facts.productType === "domain_controller") {
    if (facts.sessionHostRole === "installed") {
      // RDS CALs decide the real capacity and are not readable here; never
      // infer capacity from the number of Windows accounts.
      independentSessionSupport = "yes";
      concurrentSessionCapacity = "unknown";
      if (facts.licensingConfigured !== true) warnings.push("RDS_LICENSING_NOT_CONFIGURED");
    } else if (facts.sessionHostRole === "not_installed") {
      independentSessionSupport = "limited";
      concurrentSessionCapacity = 2; // administrative sessions, not multi-user
      warnings.push("RDS_SESSION_HOST_NOT_INSTALLED");
    } else {
      independentSessionSupport = "unknown";
      concurrentSessionCapacity = "unknown";
      warnings.push("RDS_ROLE_UNKNOWN");
    }
  } else {
    independentSessionSupport = "unknown";
    concurrentSessionCapacity = "unknown";
    warnings.push("OS_PRODUCT_TYPE_UNKNOWN");
  }

  const vmSignature = `${facts.vmManufacturer ?? ""} ${facts.vmProduct ?? ""}`;
  const hostIsVm = VM_SIGNATURE.test(vmSignature)
    ? true
    : facts.vmManufacturer || facts.vmProduct
      ? false
      : null;
  const hyperVFeature = facts.hyperVStart === null ? "unknown" : facts.hyperVStart === 4 ? "disabled" : "enabled";

  return {
    collectedAt: new Date().toISOString(),
    os: {
      productName: facts.productName,
      edition: facts.edition,
      version: facts.version,
      build: facts.build,
      ubr: facts.ubr,
      productType: facts.productType,
      installationType: facts.installationType,
    },
    rds: {
      terminalServicesPresent: facts.terminalServicesPresent,
      sessionHostRole:
        facts.productType === "client" && facts.sessionHostRole === "unknown"
          ? "not_installed"
          : facts.sessionHostRole,
      licensingMode: facts.licensingMode,
      licensingConfigured: facts.licensingConfigured,
      installedCalCount: null,
      gracePeriodDays: null,
      terminalServicesEnabled: facts.terminalServicesEnabled,
    },
    sessions: facts.sessionCounts,
    accountDiscovery: facts.localUsers || facts.domainUsers,
    localUsers: facts.localUsers,
    domainUsers: facts.domainUsers,
    activeSessions: facts.sessionsCollected ? facts.sessionCounts.active > 0 : null,
    disconnectedSessions: facts.sessionsCollected ? facts.sessionCounts.disconnected > 0 : null,
    independentSessionSupport,
    concurrentSessionCapacity,
    applicationPublishingSupport: facts.sessionCounts.currentSessionId !== 0,
    fullDesktopSupport: facts.sessionCounts.currentSessionId !== 0,
    domainJoined: facts.domainJoined,
    domainName: facts.domainName,
    virtualization: { hostIsVm, hypervisorPresent: facts.hypervisorPresent, hyperVFeature },
    warnings: [...new Set(warnings)].slice(0, 20),
  };
}

// ---------------------------------------------------------------------------
// Collector
// ---------------------------------------------------------------------------

const CURRENT_VERSION_KEY = "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion";
const TERMINAL_SERVER_KEY = "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server";
const TERMSERVICE_PARAMETERS_KEY = "HKLM\\SYSTEM\\CurrentControlSet\\Services\\TermService\\Parameters";
const RCM_KEY = "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\RCM";
const RCM_LICENSING_KEY = "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\RCM\\Licensing Core";
const PRODUCT_OPTIONS_KEY = "HKLM\\SYSTEM\\CurrentControlSet\\Control\\ProductOptions";
const BIOS_KEY = "HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS";
const HYPERV_SERVICE_KEY = "HKLM\\SYSTEM\\CurrentControlSet\\Services\\vmcompute";

function productTypeFromRegistry(): HostFacts["productType"] {
  const value = regString(PRODUCT_OPTIONS_KEY, "ProductType");
  if (value === "WinNT") return "client";
  if (value === "ServerNT") return "server";
  if (value === "LanmanNT") return "domain_controller";
  return "unknown";
}

export function collectWindowsDiscovery(options: { includeUsers: boolean }): HostDiscoveryReport {
  if (process.platform !== "win32") throw new Error("WINDOWS_DISCOVERY_UNSUPPORTED_PLATFORM");
  const warnings: string[] = [];
  let cim: CimFacts;
  try {
    cim = collectCimFacts(options.includeUsers);
  } catch {
    throw new Error("WINDOWS_DISCOVERY_CIM_FAILED");
  }
  warnings.push(...cim.errors);
  const usersQueryOk = !cim.errors.includes("USERS_QUERY_FAILED");
  const logonsQueryOk = !cim.errors.includes("LOGONS_QUERY_FAILED");

  const logonTypeByLogonId = new Map<string, number>();
  if (logonsQueryOk) {
    for (const logon of cim.logons) {
      const id = String(logon.LogonId ?? "");
      if (id) logonTypeByLogonId.set(id, Number(logon.LogonType ?? 0));
    }
  }
  const logonTypesBySid = new Map<string, Set<string>>();
  const logonTypesByName = new Map<string, Set<string>>();
  for (const link of cim.links) {
    const sid = String(link.sid ?? "").toUpperCase();
    const logonId = String(link.logonId ?? "");
    const type = logonId ? logonTypeByLogonId.get(logonId) : undefined;
    if (type === undefined) continue;
    const name = LOGON_TYPE_NAMES[type];
    if (!name) continue;
    if (sid) {
      const set = logonTypesBySid.get(sid) ?? new Set<string>();
      set.add(name);
      logonTypesBySid.set(sid, set);
    }
    // Antecedent.SID is empty on some hosts; join by domain|name as well.
    if (link.name) {
      const nameKey = `name:${String(link.domain ?? "").toUpperCase()}|${String(link.name).toUpperCase()}`;
      const set = logonTypesByName.get(nameKey) ?? new Set<string>();
      set.add(name);
      logonTypesByName.set(nameKey, set);
    }
  }
  const accounts: RawWindowsAccount[] = [];
  let localCount = 0;
  let domainCount = 0;
  const samByKey = new Map<string, { sid: string | null; name: string; domain: string | null }>();
  const samByName = new Map<string, string | null>();
  for (const user of cim.users) {
    const name = String(user.Name ?? "");
    if (!name) continue;
    const sid = String(user.SID ?? "") || null;
    const domainName = String(user.Domain ?? "") || null;
    const local = user.LocalAccount === true;
    if (local) localCount++;
    else domainCount++;
    const key = sid ? `sid:${sid.toUpperCase()}` : `name:${(domainName ?? "").toUpperCase()}|${name.toUpperCase()}`;
    samByKey.set(key, { sid, name, domain: domainName });
    samByName.set(`name:${(domainName ?? "").toUpperCase()}|${name.toUpperCase()}`, sid);
    accounts.push({
      name,
      fullName: String(user.FullName ?? "") || null,
      domain: domainName,
      sid,
      source: local ? "local" : "domain",
      flags: flagsFromAccountType(Number(user.AccountType ?? 512), user.Disabled === true),
      enabled: typeof user.Disabled === "boolean" ? !user.Disabled : null,
      logonTypes: [
        ...(sid ? [...(logonTypesBySid.get(sid.toUpperCase()) ?? [])] : []),
        ...(logonTypesByName.get(`name:${(domainName ?? "").toUpperCase()}|${name.toUpperCase()}`) ?? []),
      ],
    });
  }
  const domainJoined = cim.computer ? cim.computer.partOfDomain === true : null;
  const domainName = String(cim.computer?.domain ?? "") || null;

  const rawSessions: RawWindowsSession[] = [];
  let sessionsCollected = false;
  let sessionCounts: HostFacts["sessionCounts"] = {
    total: 0,
    active: 0,
    connected: 0,
    disconnected: 0,
    listening: 0,
    other: 0,
    currentSessionId: null,
  };
  try {
    const currentId = currentWindowsSessionId();
    const sessions = enumerateWtsSessions();
    let active = 0;
    let connected = 0;
    let disconnected = 0;
    let listening = 0;
    let other = 0;
    for (const session of sessions) {
      const state = mapWtsState(session.state);
      // Session 0 is the service session, not a user session; count it under
      // "other" so "disconnected sessions" means real user sessions.
      if (session.windowsSessionId === 0) other++;
      else if (state === "active") active++;
      else if (state === "connected") connected++;
      else if (state === "disconnected") disconnected++;
      else if (state === "listen") listening++;
      else other++;
      let userSid: string | null = null;
      if (session.username) {
        const key = `name:${(session.domain ?? "").toUpperCase()}|${session.username.toUpperCase()}`;
        userSid = samByName.get(key) ?? null;
        if (!userSid) {
          // Fall back to a SID seen in a logon link for the same domain\name.
          const link = cim.links.find(
            (entry) =>
              String(entry.name ?? "").toUpperCase() === session.username.toUpperCase() &&
              String(entry.domain ?? "").toUpperCase() === (session.domain ?? "").toUpperCase(),
          );
          userSid = link?.sid ? String(link.sid) : null;
        }
      }
      rawSessions.push({
        id: session.windowsSessionId,
        state: session.state,
        station: session.station || null,
        username: session.username || null,
        domain: session.domain || null,
        userSid,
        clientName: session.clientName ?? null,
        remote: session.remote ?? null,
        current: session.windowsSessionId === currentId,
      });
    }
    sessionsCollected = true;
    sessionCounts = {
      total: sessions.length,
      active,
      connected,
      disconnected,
      listening,
      other,
      currentSessionId: currentId,
    };
  } catch {
    warnings.push("WTS_ENUM_FAILED");
  }

  const tsAppCompat = regDword(TERMINAL_SERVER_KEY, "TSAppCompat");
  const licensingModeValue =
    regDword(RCM_LICENSING_KEY, "LicensingMode") ?? regDword(RCM_KEY, "Licensing Mode");
  const licensingMode = licensingModeValue === 2 ? "per-device" : licensingModeValue === 4 ? "per-user" : "unknown";
  const deny = regDword(TERMINAL_SERVER_KEY, "fDenyTSConnections");

  if (tsAppCompat === 1) warnings.push("RDS_CAL_STATE_UNVERIFIED");
  const facts: HostFacts = {
    productName: regString(CURRENT_VERSION_KEY, "ProductName"),
    edition: regString(CURRENT_VERSION_KEY, "EditionID"),
    version: regString(CURRENT_VERSION_KEY, "DisplayVersion") ?? regString(CURRENT_VERSION_KEY, "CurrentVersion"),
    build: regString(CURRENT_VERSION_KEY, "CurrentBuild"),
    ubr: regDword(CURRENT_VERSION_KEY, "UBR"),
    productType: productTypeFromRegistry(),
    installationType: regString(CURRENT_VERSION_KEY, "InstallationType"),
    terminalServicesPresent: deny !== null,
    sessionHostRole: tsAppCompat === null ? "unknown" : tsAppCompat === 1 ? "installed" : "not_installed",
    licensingMode,
    licensingConfigured:
      licensingModeValue === null ? null : licensingModeValue === 2 || licensingModeValue === 4,
    terminalServicesEnabled: deny === null ? null : deny === 0,
    terminalServicesServiceDll: regString(TERMSERVICE_PARAMETERS_KEY, "ServiceDll"),
    sessionCounts,
    sessionsCollected,
    localUsers: usersQueryOk && localCount > 0,
    domainUsers: domainJoined === true && usersQueryOk && domainCount > 0,
    domainJoined,
    domainName,
    vmManufacturer: regString(BIOS_KEY, "SystemManufacturer") ?? (String(cim.computer?.manufacturer ?? "") || null),
    vmProduct: regString(BIOS_KEY, "SystemProductName") ?? (String(cim.computer?.model ?? "") || null),
    hypervisorPresent: typeof cim.computer?.hypervisorPresent === "boolean" ? cim.computer.hypervisorPresent : null,
    hyperVStart: regDword(HYPERV_SERVICE_KEY, "Start"),
    warnings,
  };

  const report = buildDiscoveryReport({
    capability: computeHostCapability(facts),
    accounts,
    sessions: rawSessions,
    includeUsers: options.includeUsers,
  });
  return {
    ...report,
    resources: options.includeUsers
      ? {
          collectedAt: new Date().toISOString(),
          cpuCount: cpus().length,
          freeMemMb: Math.round(freemem() / (1024 * 1024)),
          totalMemMb: Math.round(totalmem() / (1024 * 1024)),
        }
      : report.resources ?? null,
  };
}
