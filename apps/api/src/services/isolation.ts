import {
  evaluateApplicationKindForIsolation,
  evaluateHostIsolationLaunch,
  healthFromHelloCapabilities,
  parseIsolationHealth,
  requirementForMode,
  type IsolationDecision,
  type IsolationHealth,
  type IsolationMode,
  type IsolationRequirement,
} from "@netplus/shared";
import { serviceUnavailable } from "../lib/errors.js";

/**
 * Control-plane isolation gate.
 *
 * The host agent measures isolation health and reports it in hello:
 *   capabilities.reportedIsolation = { ...IsolationHealth }
 *
 * Older agents only report capability strings; those are parsed as a weaker
 * fallback. If a production policy requires isolation and the host has not
 * reported anything, the launch is refused instead of assuming it is safe.
 */

export interface HostIsolationPolicy {
  mode: IsolationMode;
  required: boolean;
  requireFileBoundary: boolean;
}

export interface HostCapabilities {
  reportedIsolation?: unknown;
  reported?: unknown;
  [key: string]: unknown;
}

function reportedCapabilityStrings(capabilities: HostCapabilities): string[] {
  const reported = capabilities.reported;
  if (Array.isArray(reported)) return reported.filter((value): value is string => typeof value === "string");
  return [];
}

/**
 * Reads the most trustworthy isolation report available for a host.
 * Structured health wins over legacy capability strings.
 */
export function readHostIsolationHealth(capabilities: HostCapabilities | null | undefined): IsolationHealth | null {
  if (!capabilities) return null;
  const structured = parseIsolationHealth(capabilities.reportedIsolation);
  if (structured) return structured;
  return healthFromHelloCapabilities(reportedCapabilityStrings(capabilities));
}

export function requirementFromPolicy(policy: HostIsolationPolicy): IsolationRequirement {
  if (!policy.required) return { mode: "off", requireFileBoundary: false, requirePrivateDesktop: false };
  return requirementForMode(policy.mode, { requireFileBoundary: policy.requireFileBoundary });
}

/**
 * Full launch decision for a host and application kind. Pure, so the security
 * policy is unit testable without a database or a live Windows host.
 */
export function evaluateHostLaunchIsolation(args: {
  capabilities: HostCapabilities | null | undefined;
  policy: HostIsolationPolicy;
  appKind: "application" | "desktop";
}): IsolationDecision {
  if (!args.policy.required) {
    return {
      allowed: true,
      code: "ISOLATION_NOT_REQUIRED",
      message: "Isolation enforcement is disabled in this control-plane configuration.",
      degraded: true,
    };
  }
  const requirement = requirementFromPolicy(args.policy);
  const kind = evaluateApplicationKindForIsolation(requirement, args.appKind);
  if (!kind.allowed) return kind;
  const health = readHostIsolationHealth(args.capabilities);
  return evaluateHostIsolationLaunch(health, requirement);
}

export function assertHostLaunchIsolation(args: {
  capabilities: HostCapabilities | null | undefined;
  policy: HostIsolationPolicy;
  appKind: "application" | "desktop";
}): void {
  const decision = evaluateHostLaunchIsolation(args);
  if (!decision.allowed) {
    throw serviceUnavailable(
      `اجرای این برنامه رد شد: جداسازی امن میزبان معتبر نیست (${decision.code})`,
      decision.code,
    );
  }
}

/** Admin/diagnostic projection; never claims more than the agent measured. */
export function hostIsolationSummary(capabilities: HostCapabilities | null | undefined): {
  reported: boolean;
  health: IsolationHealth | null;
} {
  const health = readHostIsolationHealth(capabilities);
  return { reported: Boolean(health), health };
}
