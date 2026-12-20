import { describe, expect, it } from "vitest";
import {
  buildDiscoveryReport,
  classifyAccountType,
  computeHostCapability,
  mapWtsState,
  type HostFacts,
  type RawWindowsAccount,
  type RawWindowsSession,
} from "../../apps/host-agent/src/windows-discovery.js";

function facts(overrides: Partial<HostFacts> = {}): HostFacts {
  return {
    productName: "Windows 11 Pro",
    edition: "Professional",
    version: "23H2",
    build: "22631",
    ubr: 1,
    productType: "client",
    installationType: "Client",
    terminalServicesPresent: true,
    sessionHostRole: "not_installed",
    licensingMode: "unknown",
    licensingConfigured: null,
    terminalServicesEnabled: true,
    sessionCounts: {
      total: 2,
      active: 1,
      connected: 0,
      disconnected: 0,
      listening: 1,
      other: 0,
      currentSessionId: 1,
    },
    localUsers: true,
    domainUsers: false,
    domainJoined: false,
    domainName: "WORKGROUP",
    vmManufacturer: "Hewlett-Packard",
    vmProduct: "HP EliteBook",
    hypervisorPresent: true,
    hyperVStart: 3,
    warnings: [],
    ...overrides,
  };
}

function account(overrides: Partial<RawWindowsAccount> = {}): RawWindowsAccount {
  return {
    name: "alice",
    fullName: "Alice Example",
    domain: "LAB",
    sid: "S-1-5-21-1-2-3-1001",
    source: "local",
    flags: 0,
    ...overrides,
  };
}

function session(overrides: Partial<RawWindowsSession> = {}): RawWindowsSession {
  return {
    id: 1,
    state: 0,
    station: "Console",
    username: "alice",
    domain: "LAB",
    userSid: "S-1-5-21-1-2-3-1001",
    clientName: null,
    remote: false,
    current: true,
    ...overrides,
  };
}

describe("windows discovery normalization", () => {
  it("maps every WTS state and keeps unknown values unknown", () => {
    expect(mapWtsState(0)).toBe("active");
    expect(mapWtsState(4)).toBe("disconnected");
    expect(mapWtsState(6)).toBe("listen");
    expect(mapWtsState(99)).toBe("unknown");
  });

  it("classifies accounts by SID and trust flags", () => {
    expect(classifyAccountType({ source: "session", sid: "S-1-5-18", flags: null })).toBe("service");
    expect(classifyAccountType({ source: "domain", sid: "S-1-5-32-544", flags: null })).toBe("builtin");
    expect(classifyAccountType({ source: "domain", sid: "S-1-5-21-1-2-3", flags: 0x1000 })).toBe("computer");
    expect(classifyAccountType({ source: "domain", sid: "S-1-5-21-1-2-3", flags: 0x0800 })).toBe("trust");
    expect(classifyAccountType({ source: "local", sid: "S-1-5-21-1-2-3", flags: 0x200 })).toBe("local");
    expect(classifyAccountType({ source: "domain", sid: "S-1-5-21-1-2-3", flags: 0x200 })).toBe("domain");
    expect(classifyAccountType({ source: "session", sid: null, flags: null })).toBe("unknown");
  });
});

describe("host capability", () => {
  it("does not claim multi-user on a client OS", () => {
    const capability = computeHostCapability(facts());
    expect(capability.independentSessionSupport).toBe("no");
    expect(capability.concurrentSessionCapacity).toBe(1);
    expect(capability.warnings).toContain("CLIENT_OS_SINGLE_INTERACTIVE_SESSION");
    expect(capability.applicationPublishingSupport).toBe(true);
    expect(capability.fullDesktopSupport).toBe(true);
  });

  it("reports the client OS as multi-session only when a TermService wrapper is installed", () => {
    const wrapped = computeHostCapability(
      facts({ terminalServicesServiceDll: "C:\\Program Files\\RDP Wrapper\\rdpwrap.dll" }),
    );
    expect(wrapped.independentSessionSupport).toBe("yes");
    expect(wrapped.concurrentSessionCapacity).toBe(2);
    expect(wrapped.warnings).toContain("CLIENT_OS_TERMINAL_SERVICES_WRAPPER");
    expect(wrapped.warnings).not.toContain("CLIENT_OS_SINGLE_INTERACTIVE_SESSION");
    // A normal termsrv.dll path must not be mistaken for a wrapper.
    const normal = computeHostCapability(
      facts({ terminalServicesServiceDll: "C:\\Windows\\System32\\termsrv.dll" }),
    );
    expect(normal.independentSessionSupport).toBe("no");
    expect(normal.concurrentSessionCapacity).toBe(1);
  });

  it("does not guess RDS capacity from accounts when CALs are unreadable", () => {
    const capability = computeHostCapability(
      facts({ productType: "server", sessionHostRole: "installed", licensingMode: "per-user", licensingConfigured: true }),
    );
    expect(capability.independentSessionSupport).toBe("yes");
    expect(capability.concurrentSessionCapacity).toBe("unknown");
    expect(capability.rds.installedCalCount).toBeNull();
  });

  it("labels a server without the RDS role as limited administrative sessions", () => {
    const capability = computeHostCapability(facts({ productType: "server", sessionHostRole: "not_installed" }));
    expect(capability.independentSessionSupport).toBe("limited");
    expect(capability.concurrentSessionCapacity).toBe(2);
    expect(capability.warnings).toContain("RDS_SESSION_HOST_NOT_INSTALLED");
  });

  it("returns unknown instead of guessing when the OS product type is unknown", () => {
    const capability = computeHostCapability(facts({ productType: "unknown" }));
    expect(capability.independentSessionSupport).toBe("unknown");
    expect(capability.concurrentSessionCapacity).toBe("unknown");
  });

  it("detects a VM by BIOS signature but not by the host Hyper-V feature", () => {
    expect(computeHostCapability(facts({ vmManufacturer: "VMware, Inc.", vmProduct: "VMware7,1" })).virtualization.hostIsVm).toBe(true);
    const physical = computeHostCapability(facts());
    expect(physical.virtualization.hostIsVm).toBe(false);
    expect(physical.virtualization.hypervisorPresent).toBe(true);
    expect(physical.virtualization.hyperVFeature).toBe("enabled");
  });
});

describe("discovery report assembly", () => {
  it("merges the same SID from local and domain enumeration", () => {
    const report = buildDiscoveryReport({
      capability: computeHostCapability(facts({ domainJoined: true, domainUsers: true })),
      accounts: [
        account({ source: "local", fullName: null }),
        account({ source: "domain", fullName: "Alice Example" }),
      ],
      sessions: [],
      includeUsers: true,
    });
    expect(report.users).toHaveLength(1);
    expect(report.users[0]!.sources.sort()).toEqual(["domain", "local"]);
    expect(report.users[0]!.displayName).toBe("Alice Example");
  });

  it("keeps identical usernames from different domains separate by SID", () => {
    const report = buildDiscoveryReport({
      capability: computeHostCapability(facts({ domainJoined: true, domainUsers: true })),
      accounts: [
        account({ sid: "S-1-5-21-1-1-1-1001", domain: "ONE" }),
        account({ sid: "S-1-5-21-2-2-2-1001", domain: "TWO" }),
      ],
      sessions: [],
      includeUsers: true,
    });
    expect(report.users).toHaveLength(2);
    expect(new Set(report.users.map((user) => user.sid)).size).toBe(2);
    expect(report.users.map((user) => user.domain).sort()).toEqual(["ONE", "TWO"]);
  });

  it("marks a disabled account not usable and a guest not usable", () => {
    const report = buildDiscoveryReport({
      capability: computeHostCapability(facts()),
      accounts: [
        account({ name: "disabled", sid: "S-1-5-21-1-2-3-1002", flags: 0x2 }),
        account({ name: "Guest", sid: "S-1-5-21-1-2-3-501", flags: 0 }),
      ],
      sessions: [],
      includeUsers: true,
    });
    const disabled = report.users.find((user) => user.username === "disabled")!;
    expect(disabled.enabled).toBe(false);
    expect(disabled.remoteSessionEligible).toBe("no");
    expect(disabled.remoteSessionReason).toBe("ACCOUNT_DISABLED");
    const guest = report.users.find((user) => user.username === "Guest")!;
    expect(guest.guest).toBe(true);
    expect(guest.remoteSessionEligible).toBe("no");
    expect(guest.remoteSessionReason).toBe("GUEST_ACCOUNT");
  });

  it("keeps an enabled local account on a single-session host at unknown eligibility", () => {
    const report = buildDiscoveryReport({
      capability: computeHostCapability(facts()),
      accounts: [account()],
      sessions: [],
      includeUsers: true,
    });
    expect(report.users[0]!.remoteSessionEligible).toBe("unknown");
    expect(report.users[0]!.remoteSessionReason).toBe("HOST_SINGLE_SESSION");
  });

  it("adds a session-only account whose SAM record is missing, without inventing enabled state", () => {
    const report = buildDiscoveryReport({
      capability: computeHostCapability(facts()),
      accounts: [],
      sessions: [session({ username: "ghost", userSid: "S-1-5-21-9-9-9-1001" })],
      includeUsers: true,
    });
    const ghost = report.users.find((user) => user.username === "ghost")!;
    expect(ghost.sid).toBe("S-1-5-21-9-9-9-1001");
    expect(ghost.enabled).toBeNull();
    expect(ghost.accountType).toBe("unknown");
    expect(ghost.sources).toEqual(["session"]);
    expect(ghost.sessionIds).toEqual([1]);
    expect(ghost.remoteSessionEligible).toBe("unknown");
  });

  it("rejects malformed records and records a bounded warning", () => {
    const report = buildDiscoveryReport({
      capability: computeHostCapability(facts()),
      accounts: [account({ name: "" }), account({ name: "x".repeat(300) }), account({ name: "ok" })],
      sessions: [],
      includeUsers: true,
    });
    expect(report.users.map((user) => user.username)).toEqual(["ok"]);
    expect(report.capability.warnings).toContain("MALFORMED_ACCOUNT_RECORD");
  });

  it("caps users and sessions and marks truncation", () => {
    const manyAccounts = Array.from({ length: 501 }, (_, index) =>
      account({ name: `user${index}`, sid: `S-1-5-21-1-2-3-${2000 + index}` }),
    );
    const manySessions = Array.from({ length: 201 }, (_, index) =>
      session({ id: index + 1, username: null, userSid: null, current: false }),
    );
    const report = buildDiscoveryReport({
      capability: computeHostCapability(facts()),
      accounts: manyAccounts,
      sessions: manySessions,
      includeUsers: true,
    });
    expect(report.users).toHaveLength(500);
    expect(report.usersTruncated).toBe(true);
    expect(report.sessions).toHaveLength(200);
    expect(report.sessionsTruncated).toBe(true);
  });

  it("returns no user list when users were not requested", () => {
    const report = buildDiscoveryReport({
      capability: computeHostCapability(facts()),
      accounts: [account()],
      sessions: [session()],
      includeUsers: false,
    });
    expect(report.users).toEqual([]);
    expect(report.sessions).toHaveLength(1);
  });

  it("never carries password or hash fields", () => {
    const report = buildDiscoveryReport({
      capability: computeHostCapability(facts()),
      accounts: [account()],
      sessions: [session()],
      includeUsers: true,
    });
    const serialized = JSON.stringify(report).toLowerCase();
    expect(serialized).not.toContain("password");
    expect(serialized).not.toContain("ntlm");
    expect(serialized).not.toContain("hash");
  });
});
