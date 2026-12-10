import type { HostCapability } from "@netplus/shared";

/**
 * Concurrent-session lifecycle and provisioning decisions.
 *
 * This module is pure: the API tests the state machine and the Windows/RDS
 * decisions without pretending an unavailable host can create sessions. Real
 * concurrent Windows sessions require RDS or VM-per-user; on a client OS the
 * only possible session is the existing shared console.
 */

export const SESSION_LIFECYCLE_STATES = [
  "allocating",
  "starting",
  "authenticating",
  "ready",
  "connected",
  "disconnected",
  "reconnecting",
  "recovering",
  "stopping",
  "terminated",
  "failed",
] as const;
export type SessionLifecycleState = (typeof SESSION_LIFECYCLE_STATES)[number];

export const SESSION_LIFECYCLE_EVENTS = [
  "start",
  "authenticate",
  "ready",
  "connect",
  "detach",
  "disconnect",
  "reconnect",
  "recover",
  "stop",
  "terminate",
  "fail",
] as const;
export type SessionLifecycleEvent = (typeof SESSION_LIFECYCLE_EVENTS)[number];

const TRANSITIONS: Record<SessionLifecycleState, Partial<Record<SessionLifecycleEvent, SessionLifecycleState>>> = {
  allocating: { start: "starting", fail: "failed" },
  starting: { authenticate: "authenticating", ready: "ready", fail: "failed" },
  authenticating: { ready: "ready", fail: "failed" },
  ready: { connect: "connected", stop: "stopping", fail: "failed" },
  connected: {
    detach: "ready",
    disconnect: "disconnected",
    reconnect: "reconnecting",
    stop: "stopping",
    fail: "failed",
  },
  disconnected: {
    reconnect: "reconnecting",
    recover: "recovering",
    stop: "stopping",
    terminate: "terminated",
    fail: "failed",
  },
  reconnecting: { connect: "connected", recover: "recovering", terminate: "terminated", fail: "failed" },
  recovering: { ready: "ready", disconnect: "disconnected", terminate: "terminated", fail: "failed" },
  stopping: { terminate: "terminated", fail: "failed" },
  terminated: {},
  failed: {},
};

export function transitionLifecycle(
  current: SessionLifecycleState | null,
  event: SessionLifecycleEvent,
): SessionLifecycleState | null {
  const from = current ?? "allocating";
  return TRANSITIONS[from][event] ?? null;
}

export type ProvisioningMode = "existing" | "reconnect" | "new" | "vm";
export type ProvisioningAction = "attach" | "reconnect" | "create" | "unsupported";

export interface ProvisioningInput {
  requested: ProvisioningMode;
  capability: HostCapability | null;
  /** The agent reports it can serve a per-session independent desktop. */
  workerAvailable: boolean;
  /** This SID's sessions on the selected host. */
  sessionsForSid: { id: string; status: string }[];
}

export interface ProvisioningDecision {
  action: ProvisioningAction;
  reason: string;
  sessionId?: string;
}

export function decideProvisioning(input: ProvisioningInput): ProvisioningDecision {
  const active = input.sessionsForSid.find((session) =>
    ["requested", "launching", "running", "ready", "connected", "reconnecting"].includes(session.status),
  );
  if (active) return { action: "attach", reason: "EXISTING_SESSION", sessionId: active.id };

  const disconnected = input.sessionsForSid.find((session) => session.status === "disconnected");
  if (input.requested === "reconnect") {
    return disconnected
      ? { action: "reconnect", reason: "DISCONNECTED_SESSION", sessionId: disconnected.id }
      : { action: "unsupported", reason: "NO_DISCONNECTED_SESSION" };
  }
  if (input.requested === "existing") return { action: "unsupported", reason: "NO_EXISTING_SESSION" };

  if (input.requested === "vm") return { action: "unsupported", reason: "VM_PROVISIONING_UNAVAILABLE" };
  if (!input.capability) return { action: "unsupported", reason: "HOST_CAPABILITY_UNKNOWN" };
  if (input.capability.independentSessionSupport === "no") {
    return { action: "unsupported", reason: "CLIENT_SINGLE_SESSION" };
  }
  if (input.capability.independentSessionSupport === "limited") {
    return { action: "unsupported", reason: "RDS_SESSION_HOST_REQUIRED" };
  }
  if (input.capability.independentSessionSupport === "unknown") {
    return { action: "unsupported", reason: "HOST_CAPABILITY_UNKNOWN" };
  }
  if (!input.workerAvailable) return { action: "unsupported", reason: "WORKER_UNAVAILABLE" };
  return { action: "create", reason: "NEW_SESSION_ALLOWED" };
}

export interface HostResourceInfo {
  collectedAt: string;
  cpuCount: number;
  freeMemMb: number;
  totalMemMb: number;
}

/** Conservative floor before starting another interactive worker on a host. */
export const MIN_FREE_MEM_MB = 1024;
export const MIN_CPU_COUNT = 2;

export function checkHostResources(resources: HostResourceInfo | null | undefined): {
  ok: boolean;
  code?: "HOST_RESOURCES_EXHAUSTED" | "RESOURCE_DATA_UNKNOWN";
} {
  if (!resources) return { ok: false, code: "RESOURCE_DATA_UNKNOWN" };
  if (resources.cpuCount < MIN_CPU_COUNT || resources.freeMemMb < MIN_FREE_MEM_MB) {
    return { ok: false, code: "HOST_RESOURCES_EXHAUSTED" };
  }
  return { ok: true };
}
