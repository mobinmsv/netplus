import { describe, expect, it } from "vitest";
import {
  checkHostResources,
  decideProvisioning,
  transitionLifecycle,
  type HostResourceInfo,
} from "../../apps/api/src/services/session-lifecycle.js";
import type { HostCapability } from "@netplus/shared";

function capability(overrides: Partial<HostCapability> = {}): HostCapability {
  return {
    collectedAt: new Date().toISOString(),
    os: { productName: "Windows 11 Pro", edition: "Professional", version: "23H2", build: "22631", ubr: 1, productType: "client", installationType: "Client" },
    rds: { terminalServicesPresent: true, sessionHostRole: "not_installed", licensingMode: "unknown", licensingConfigured: null, installedCalCount: null, gracePeriodDays: null, terminalServicesEnabled: true },
    sessions: { total: 1, active: 1, connected: 0, disconnected: 0, listening: 0, other: 0, currentSessionId: 1 },
    accountDiscovery: true, localUsers: true, domainUsers: false, activeSessions: true, disconnectedSessions: false,
    independentSessionSupport: "no", concurrentSessionCapacity: 1, applicationPublishingSupport: true, fullDesktopSupport: true,
    domainJoined: false, domainName: "WORKGROUP",
    virtualization: { hostIsVm: false, hypervisorPresent: true, hyperVFeature: "enabled" },
    warnings: [],
    ...overrides,
  };
}

describe("session lifecycle state machine", () => {
  it("accepts the normal allocation path", () => {
    expect(transitionLifecycle(null, "start")).toBe("starting");
    expect(transitionLifecycle("starting", "authenticate")).toBe("authenticating");
    expect(transitionLifecycle("authenticating", "ready")).toBe("ready");
    expect(transitionLifecycle("ready", "connect")).toBe("connected");
    expect(transitionLifecycle("connected", "disconnect")).toBe("disconnected");
    expect(transitionLifecycle("disconnected", "reconnect")).toBe("reconnecting");
    expect(transitionLifecycle("reconnecting", "connect")).toBe("connected");
    expect(transitionLifecycle("connected", "stop")).toBe("stopping");
    expect(transitionLifecycle("stopping", "terminate")).toBe("terminated");
  });

  it("rejects invalid transitions and keeps terminal states final", () => {
    expect(transitionLifecycle("allocating", "connect")).toBeNull();
    expect(transitionLifecycle("terminated", "start")).toBeNull();
    expect(transitionLifecycle("failed", "ready")).toBeNull();
  });
});

describe("session provisioning decisions", () => {
  it("attaches an existing active session", () => {
    const decision = decideProvisioning({
      requested: "existing",
      capability: capability(),
      workerAvailable: false,
      sessionsForSid: [{ id: "s1", status: "running" }],
    });
    expect(decision).toEqual({ action: "attach", reason: "EXISTING_SESSION", sessionId: "s1" });
  });

  it("reconnects a disconnected session", () => {
    const decision = decideProvisioning({
      requested: "reconnect",
      capability: capability(),
      workerAvailable: false,
      sessionsForSid: [{ id: "s2", status: "disconnected" }],
    });
    expect(decision).toEqual({ action: "reconnect", reason: "DISCONNECTED_SESSION", sessionId: "s2" });
  });

  it("never invents a new independent Windows session on a client OS", () => {
    const decision = decideProvisioning({ requested: "new", capability: capability(), workerAvailable: false, sessionsForSid: [] });
    expect(decision).toEqual({ action: "unsupported", reason: "CLIENT_SINGLE_SESSION" });
  });

  it("requires the RDS Session Host role and a per-user worker for a new server session", () => {
    const limited = capability({ independentSessionSupport: "limited", concurrentSessionCapacity: 2 });
    expect(decideProvisioning({ requested: "new", capability: limited, workerAvailable: true, sessionsForSid: [] }).reason).toBe("RDS_SESSION_HOST_REQUIRED");
    const rds = capability({ independentSessionSupport: "yes", concurrentSessionCapacity: "unknown" });
    expect(decideProvisioning({ requested: "new", capability: rds, workerAvailable: false, sessionsForSid: [] }).reason).toBe("WORKER_UNAVAILABLE");
    expect(decideProvisioning({ requested: "new", capability: rds, workerAvailable: true, sessionsForSid: [] })).toEqual({
      action: "create",
      reason: "NEW_SESSION_ALLOWED",
    });
  });

  it("reports VM provisioning as unavailable", () => {
    expect(decideProvisioning({ requested: "vm", capability: capability(), workerAvailable: true, sessionsForSid: [] }).reason).toBe("VM_PROVISIONING_UNAVAILABLE");
  });
});

describe("host resource gate", () => {
  it("refuses a host below the CPU/memory floor", () => {
    const resources: HostResourceInfo = { collectedAt: new Date().toISOString(), cpuCount: 2, freeMemMb: 512, totalMemMb: 8192 };
    expect(checkHostResources(resources)).toEqual({ ok: false, code: "HOST_RESOURCES_EXHAUSTED" });
    expect(checkHostResources({ ...resources, cpuCount: 1, freeMemMb: 4096 })).toEqual({ ok: false, code: "HOST_RESOURCES_EXHAUSTED" });
    expect(checkHostResources({ ...resources, freeMemMb: 2048 })).toEqual({ ok: true });
  });

  it("does not treat missing measurements as capacity", () => {
    expect(checkHostResources(undefined)).toEqual({ ok: false, code: "RESOURCE_DATA_UNKNOWN" });
  });
});
