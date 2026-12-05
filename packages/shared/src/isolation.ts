/**
 * Isolation policy and health decisions shared by the control plane and the
 * Windows host agent.
 *
 * This module is deliberately free of native imports so it can be unit tested
 * on every platform and reused by the API. The host agent supplies measured
 * health data; the API decides whether a host may receive a launch.
 */

export const ISOLATION_MODES = ["off", "restricted", "restricted-desktop"] as const;
export type IsolationMode = (typeof ISOLATION_MODES)[number];

/** The only file-boundary value backed by a measured AppContainer token. */
export const APPCONTAINER_FILE_BOUNDARY: IsolationFileBoundary = "appcontainer";

export type IsolationHealthStatus = "healthy" | "degraded" | "unhealthy" | "disabled";
export type IsolationPrivateDesktop = "enforced" | "not-used" | "unavailable";
export type IsolationFileBoundary = "appcontainer" | "acl-only" | "none" | "unknown";
export type IsolationPolicyState = "generated" | "validated" | "not-configured" | "invalid";

export interface IsolationCheck {
  id: string;
  ok: boolean;
  /** Stable machine-readable code when the check failed. */
  code?: string;
  /** Short, non-secret diagnostic. Never contains credentials or paths with user data. */
  detail?: string;
}

/**
 * Measured isolation health reported by a host agent. Versioned because the
 * shape crosses the control-plane boundary and will grow.
 */
export interface IsolationHealth {
  version: 1;
  mode: IsolationMode;
  status: IsolationHealthStatus;
  /** Primary failure/decision code. Null when the host is healthy. */
  code: string | null;
  checks: IsolationCheck[];
  platform: string;
  privateDesktop: IsolationPrivateDesktop;
  fileBoundary: IsolationFileBoundary;
  appLockerPolicy: IsolationPolicyState;
  wdacPolicy: IsolationPolicyState;
  generatedAt: string;
}

export interface IsolationRequirement {
  mode: IsolationMode;
  /** Production restricted sessions require a real per-session file boundary. */
  requireFileBoundary: boolean;
  /** The strict profile additionally requires a private desktop. */
  requirePrivateDesktop: boolean;
}

export interface IsolationDecision {
  allowed: boolean;
  code: string;
  message: string;
  /** True when the decision allows a documented weaker mode. */
  degraded: boolean;
}

export const ISOLATION_CODES = {
  ok: "ISOLATION_OK",
  disabled: "ISOLATION_DISABLED",
  required: "ISOLATION_REQUIRED",
  unhealthy: "ISOLATION_UNHEALTHY",
  hostUnreported: "ISOLATION_HOST_UNREPORTED",
  profileMismatch: "ISOLATION_PROFILE_MISMATCH",
  fileBoundaryUnverified: "ISOLATION_FILE_BOUNDARY_UNVERIFIED",
  privateDesktopUnavailable: "ISOLATION_PRIVATE_DESKTOP_UNAVAILABLE",
  desktopSessionUnsupported: "ISOLATION_DESKTOP_SESSION_UNSUPPORTED",
  executableNotApproved: "ISOLATION_EXECUTABLE_NOT_APPROVED",
  inputProcessUnknown: "INPUT_PROCESS_UNKNOWN",
  inputTargetNotOwned: "INPUT_TARGET_NOT_OWNED",
  inputNotFocused: "INPUT_NOT_FOCUSED",
} as const;

const MODE_SET = new Set<string>(ISOLATION_MODES);
const STATUS_SET = new Set<string>(["healthy", "degraded", "unhealthy", "disabled"]);
const PRIVATE_DESKTOP_SET = new Set<string>(["enforced", "not-used", "unavailable"]);
const FILE_BOUNDARY_SET = new Set<string>(["appcontainer", "acl-only", "none", "unknown"]);
const POLICY_STATE_SET = new Set<string>(["generated", "validated", "not-configured", "invalid"]);

export function isIsolationMode(value: unknown): value is IsolationMode {
  return typeof value === "string" && MODE_SET.has(value);
}

/** Validates untrusted profile/config input without coercing it silently. */
export function parseIsolationMode(value: unknown, fallback: IsolationMode = "restricted"): IsolationMode {
  return isIsolationMode(value) ? value : fallback;
}

/** Requirements implied by a profile. Production policy can tighten these. */
export function requirementForMode(mode: IsolationMode, options: { requireFileBoundary?: boolean } = {}): IsolationRequirement {
  if (mode === "off") return { mode, requireFileBoundary: false, requirePrivateDesktop: false };
  return {
    mode,
    // Default fail-closed: restricted production sessions need a verified
    // per-session boundary, not just an ACL that the same user can bypass.
    requireFileBoundary: options.requireFileBoundary ?? true,
    requirePrivateDesktop: mode === "restricted-desktop",
  };
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Parses a persisted/hello health object defensively. */
export function parseIsolationHealth(value: unknown): IsolationHealth | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1) return null;
  if (!isIsolationMode(raw.mode)) return null;
  if (typeof raw.status !== "string" || !STATUS_SET.has(raw.status)) return null;
  if (typeof raw.platform !== "string") return null;
  if (typeof raw.privateDesktop !== "string" || !PRIVATE_DESKTOP_SET.has(raw.privateDesktop)) return null;
  if (typeof raw.fileBoundary !== "string" || !FILE_BOUNDARY_SET.has(raw.fileBoundary)) return null;
  if (typeof raw.appLockerPolicy !== "string" || !POLICY_STATE_SET.has(raw.appLockerPolicy)) return null;
  if (typeof raw.wdacPolicy !== "string" || !POLICY_STATE_SET.has(raw.wdacPolicy)) return null;
  const checks: IsolationCheck[] = [];
  for (const entry of asArray(raw.checks)) {
    if (!entry || typeof entry !== "object") continue;
    const check = entry as Record<string, unknown>;
    const id = asString(check.id);
    if (!id || typeof check.ok !== "boolean") continue;
    checks.push({
      id,
      ok: check.ok,
      ...(asString(check.code) ? { code: asString(check.code)! } : {}),
      ...(asString(check.detail) ? { detail: asString(check.detail)!.slice(0, 300) } : {}),
    });
  }
  return {
    version: 1,
    mode: raw.mode,
    status: raw.status as IsolationHealthStatus,
    code: asString(raw.code),
    checks,
    platform: raw.platform.slice(0, 80),
    privateDesktop: raw.privateDesktop as IsolationPrivateDesktop,
    fileBoundary: raw.fileBoundary as IsolationFileBoundary,
    appLockerPolicy: raw.appLockerPolicy as IsolationPolicyState,
    wdacPolicy: raw.wdacPolicy as IsolationPolicyState,
    generatedAt: asString(raw.generatedAt) ?? "",
  };
}

/**
 * Builds the health object deterministically from measured checks.
 * `fatalWhen` marks the checks that make a profile unhealthy. A failed
 * non-fatal check degrades the result instead of pretending everything is fine.
 */
export function summarizeIsolationHealth(input: {
  mode: IsolationMode;
  platform: string;
  checks: IsolationCheck[];
  privateDesktop: IsolationPrivateDesktop;
  fileBoundary: IsolationFileBoundary;
  appLockerPolicy?: IsolationPolicyState;
  wdacPolicy?: IsolationPolicyState;
  fatalCheckIds: string[];
  now?: Date;
}): IsolationHealth {
  const failed = input.checks.filter((check) => !check.ok);
  const fatal = failed.find((check) => input.fatalCheckIds.includes(check.id));
  const status: IsolationHealthStatus =
    input.mode === "off" ? "disabled" : fatal ? "unhealthy" : failed.length > 0 ? "degraded" : "healthy";
  return {
    version: 1,
    mode: input.mode,
    status,
    code: fatal?.code ?? failed[0]?.code ?? null,
    checks: input.checks,
    platform: input.platform,
    privateDesktop: input.privateDesktop,
    fileBoundary: input.fileBoundary,
    appLockerPolicy: input.appLockerPolicy ?? "not-configured",
    wdacPolicy: input.wdacPolicy ?? "not-configured",
    generatedAt: (input.now ?? new Date()).toISOString(),
  };
}

/**
 * A structured host report may only claim an AppContainer boundary when the
 * host also reported the measured check. Legacy hello capability strings have
 * no checks; they are accepted as a weaker compatibility path, but a
 * structured report without evidence is refused.
 */
export function hasMeasuredAppContainerBoundary(health: IsolationHealth): boolean {
  if (health.fileBoundary !== APPCONTAINER_FILE_BOUNDARY) return false;
  // Only the legacy hello capability strings have no checks and platform
  // "unknown"; a structured report that omits the measured check is refused.
  if (health.checks.length === 0) return health.platform === "unknown";
  return health.checks.some((check) => check.id === "appcontainer-boundary" && check.ok);
}

/**
 * Decides whether a launch may proceed. The caller must pass measured health,
 * never a hard-coded "healthy". Absence of a report fails closed whenever the
 * requirement is not explicitly off.
 */
export function evaluateHostIsolationLaunch(health: IsolationHealth | null, requirement: IsolationRequirement): IsolationDecision {
  if (requirement.mode === "off") {
    return {
      allowed: true,
      code: ISOLATION_CODES.disabled,
      message: "Isolation is explicitly disabled for this host; the session is not isolated.",
      degraded: true,
    };
  }
  if (!health) {
    return {
      allowed: false,
      code: ISOLATION_CODES.hostUnreported,
      message: "The host has not reported isolation health; restricted launches are refused.",
      degraded: false,
    };
  }
  if (health.status === "disabled") {
    return {
      allowed: false,
      code: ISOLATION_CODES.required,
      message: "The host runs with isolation disabled; the requested restricted profile cannot be served.",
      degraded: false,
    };
  }
  if (health.status === "unhealthy") {
    return {
      allowed: false,
      code: health.code ?? ISOLATION_CODES.unhealthy,
      message: `Host isolation is unhealthy${health.code ? ` (${health.code})` : ""}; the launch is refused.`,
      degraded: false,
    };
  }
  if (health.mode !== requirement.mode) {
    return {
      allowed: false,
      code: ISOLATION_CODES.profileMismatch,
      message: `Host isolation profile "${health.mode}" does not satisfy requested profile "${requirement.mode}".`,
      degraded: false,
    };
  }
  if (requirement.requirePrivateDesktop && health.privateDesktop !== "enforced") {
    return {
      allowed: false,
      code: ISOLATION_CODES.privateDesktopUnavailable,
      message: "The requested profile requires an enforced private desktop, but the host cannot provide it.",
      degraded: false,
    };
  }
  if (requirement.requireFileBoundary && !hasMeasuredAppContainerBoundary(health)) {
    return {
      allowed: false,
      code: ISOLATION_CODES.fileBoundaryUnverified,
      message: `The host reports file boundary "${health.fileBoundary}" without a measured AppContainer token; restricted launches are refused.`,
      degraded: false,
    };
  }
  return {
    allowed: true,
    code: ISOLATION_CODES.ok,
    message: health.status === "degraded" ? "Isolation is healthy with warnings." : "Isolation is healthy.",
    degraded: health.status === "degraded",
  };
}

/** Whole-desktop sessions are not an isolated application surface. */
export function evaluateApplicationKindForIsolation(requirement: IsolationRequirement, kind: "application" | "desktop"): IsolationDecision {
  if (requirement.mode !== "off" && kind === "desktop") {
    return {
      allowed: false,
      code: ISOLATION_CODES.desktopSessionUnsupported,
      message: "Desktop capture sessions cannot be served under a restricted application isolation profile.",
      degraded: false,
    };
  }
  return { allowed: true, code: ISOLATION_CODES.ok, message: "Application kind accepted.", degraded: false };
}

/**
 * Input routing decision. A restricted session may only receive input while
 * the foreground window belongs to the launched process. When the first check
 * fails the agent may focus the launched window once and pass `refocused=true`.
 */
export function evaluateForegroundInput(input: {
  mode: IsolationMode;
  expectedPid: number | null;
  targetPid: number | null;
  foregroundPid: number | null;
  refocused?: boolean;
}): IsolationDecision {
  if (input.mode === "off") {
    return { allowed: true, code: ISOLATION_CODES.ok, message: "Legacy input routing.", degraded: true };
  }
  if (!input.expectedPid || input.expectedPid <= 0) {
    return {
      allowed: false,
      code: ISOLATION_CODES.inputProcessUnknown,
      message: "The launched process identity is unknown; input is refused.",
      degraded: false,
    };
  }
  if (input.targetPid !== input.expectedPid) {
    return {
      allowed: false,
      code: ISOLATION_CODES.inputTargetNotOwned,
      message: "The captured window does not belong to the launched process; input is refused.",
      degraded: false,
    };
  }
  if (input.foregroundPid === input.expectedPid) {
    return { allowed: true, code: ISOLATION_CODES.ok, message: "Foreground window is owned by the session process.", degraded: false };
  }
  return {
    allowed: false,
    code: ISOLATION_CODES.inputNotFocused,
    message: input.refocused
      ? "The launched window could not be focused; input is refused."
      : "The foreground window is not owned by the session process; input is refused.",
    degraded: false,
  };
}

/**
 * Capability strings advertised in the agent hello. Structured health is sent
 * alongside them; these strings keep older control planes informative.
 */
export function isolationHelloCapabilities(health: IsolationHealth): string[] {
  return [
    `isolation:${health.mode}`,
    `isolation-health:${health.status}`,
    `isolation-file:${health.fileBoundary}`,
    `isolation-desktop:${health.privateDesktop}`,
    ...(health.code ? [`isolation-code:${health.code}`] : []),
  ];
}

export function healthFromHelloCapabilities(capabilities: readonly string[]): IsolationHealth | null {
  const find = (prefix: string): string | null => {
    const entry = capabilities.find((capability) => capability.startsWith(prefix));
    return entry ? entry.slice(prefix.length) : null;
  };
  const mode = find("isolation:");
  const status = find("isolation-health:");
  if (!isIsolationMode(mode) || !status || !STATUS_SET.has(status)) return null;
  return {
    version: 1,
    mode,
    status: status as IsolationHealthStatus,
    code: find("isolation-code:"),
    checks: [],
    platform: "unknown",
    privateDesktop: (find("isolation-desktop:") as IsolationPrivateDesktop | null) ?? "unavailable",
    fileBoundary: (find("isolation-file:") as IsolationFileBoundary | null) ?? "unknown",
    appLockerPolicy: "not-configured",
    wdacPolicy: "not-configured",
    generatedAt: "",
  };
}
