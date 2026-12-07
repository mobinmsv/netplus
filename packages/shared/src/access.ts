import type { ApplicationPolicy } from "./schemas.js";

export type PrincipalType = "user" | "group";
export type AssignmentEffect = "allow" | "deny";

export interface AccessAssignment {
  id: string;
  applicationId: string;
  principalType: PrincipalType;
  principalId: string;
  effect: AssignmentEffect;
  enabled: boolean;
  policyOverrides?: Partial<ApplicationPolicy> | null;
}

export interface AccessApplication {
  id: string;
  kind: "application" | "desktop";
  enabled: boolean;
  policy?: Partial<ApplicationPolicy> | null;
  schedule?: AccessSchedule | null;
}

export interface AccessSubject {
  userId: string;
  groupIds: readonly string[];
  now?: Date;
}

export interface AccessSchedule {
  /** JavaScript getDay() numbering: 0 Sunday … 6 Saturday. */
  days: number[];
  /** Local time in HH:MM, 24-hour. */
  start: string;
  end: string;
  timezone: string;
}

export type AccessReason =
  | "ALLOWED"
  | "NO_ALLOW"
  | "EXPLICIT_DENY"
  | "APPLICATION_DISABLED"
  | "OUTSIDE_SCHEDULE"
  | "INVALID_SUBJECT";

export interface AccessDecision {
  allowed: boolean;
  reason: AccessReason;
  matchedAssignmentId: string | null;
  allowedBy: string[];
  deniedBy: string[];
  policy: ApplicationPolicy;
}

export const DEFAULT_APPLICATION_POLICY: ApplicationPolicy = {
  clipboard: "disabled",
  fileTransfer: "disabled",
  printing: false,
  // Audio redirection is not implemented; default to the least-privilege value
  // so a future transport cannot silently turn it on.
  audio: false,
  microphone: false,
  webcam: false,
  allowedChildProcesses: [],
  allowedDirectories: [],
  allowedExtensions: [],
  fileSizeLimitMb: 100,
  network: "allow",
  captureMode: "window",
  sessionRecording: false,
};

const CLIPBOARD_RANK = { disabled: 0, read: 1, write: 2, readwrite: 3 } as const;
const TRANSFER_RANK = { disabled: 0, upload: 1, download: 2, both: 3 } as const;

function mostRestrictiveEnum<T extends string>(a: T, b: T, rank: Record<T, number>): T {
  return rank[a] <= rank[b] ? a : b;
}

function intersectStrings(a: readonly string[], b: readonly string[]): string[] {
  if (a.length === 0) return [...b];
  if (b.length === 0) return [...a];
  const set = new Set(b.map((v) => v.toLowerCase()));
  return a.filter((v) => set.has(v.toLowerCase()));
}

/** Policy overrides may only tighten. They can never grant more than the base.
 *  This is intentionally monotonic so a group cannot widen a user's access. */
export function mergePolicy(base: ApplicationPolicy, override?: Partial<ApplicationPolicy> | null): ApplicationPolicy {
  if (!override) return { ...base };
  const out: ApplicationPolicy = { ...base };
  if (override.clipboard) out.clipboard = mostRestrictiveEnum(base.clipboard, override.clipboard, CLIPBOARD_RANK);
  if (override.fileTransfer) out.fileTransfer = mostRestrictiveEnum(base.fileTransfer, override.fileTransfer, TRANSFER_RANK);
  if (typeof override.printing === "boolean") out.printing = base.printing && override.printing;
  if (typeof override.audio === "boolean") out.audio = base.audio && override.audio;
  if (typeof override.microphone === "boolean") out.microphone = base.microphone && override.microphone;
  if (typeof override.webcam === "boolean") out.webcam = base.webcam && override.webcam;
  if (typeof override.sessionRecording === "boolean") out.sessionRecording = base.sessionRecording && override.sessionRecording;
  if (Array.isArray(override.allowedChildProcesses)) out.allowedChildProcesses = intersectStrings(base.allowedChildProcesses, override.allowedChildProcesses);
  if (Array.isArray(override.allowedDirectories)) out.allowedDirectories = intersectStrings(base.allowedDirectories, override.allowedDirectories);
  if (Array.isArray(override.allowedExtensions)) out.allowedExtensions = intersectStrings(base.allowedExtensions, override.allowedExtensions);
  if (typeof override.fileSizeLimitMb === "number") out.fileSizeLimitMb = Math.min(base.fileSizeLimitMb, override.fileSizeLimitMb);
  if (override.network) out.network = base.network === "deny" || override.network === "deny" ? "deny" : "allow";
  // Overrides may only tighten. Desktop capture is broader than window capture,
  // so an assignment can request window mode but can never widen to desktop.
  if (override.captureMode === "window") out.captureMode = "window";
  return out;
}

/** Resolve a wall-clock schedule without adding a date library. */
export function isWithinSchedule(schedule: AccessSchedule | null | undefined, now = new Date()): boolean {
  if (!schedule) return true;
  if (!Array.isArray(schedule.days) || schedule.days.length === 0) return true;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: schedule.timezone || "UTC",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
  } catch {
    return false;
  }
  const weekday = parts.find((p) => p.type === "weekday")?.value;
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const day = weekday ? dayMap[weekday] : undefined;
  if (day === undefined || !schedule.days.includes(day)) return false;
  const toMinutes = (v: string) => {
    const [h, m] = v.split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  const start = toMinutes(schedule.start);
  const end = toMinutes(schedule.end);
  const current = hour * 60 + minute;
  if (start === end) return true;
  if (start < end) return current >= start && current < end;
  // Overnight window: 22:00–06:00.
  return current >= start || current < end;
}

export type WorkingWindowPrincipal = "organization" | "user" | "group";

/** Security working hours: a separate, org/group/user-wide restriction that is
 *  evaluated in addition to per-application assignment schedules. */
export interface WorkingWindow {
  id: string;
  principalType: WorkingWindowPrincipal;
  principalId: string | null;
  /** JavaScript getDay() numbering: 0 Sunday … 6 Saturday. */
  days: number[];
  /** Local time in HH:MM, 24-hour. */
  start: string;
  end: string;
  timezone: string;
}

export type WorkingWindowReason = "ALLOWED" | "NO_WINDOWS" | "OUTSIDE_WINDOW";

export interface WorkingWindowDecision {
  allowed: boolean;
  reason: WorkingWindowReason;
  /** The window that denied access, for audit. Null when allowed. */
  windowId: string | null;
}

/**
 * Evaluate security working hours with "the stricter rule wins".
 *
 * - Windows configured for one principal are alternatives (OR): an organization
 *   may have a morning and an evening window.
 * - Every principal that has windows must be satisfied (AND): an organization
 *   window, a group window and a user window all constrain the subject.
 * - No applicable window means unrestricted, which preserves the behaviour of
 *   installations that never configured working hours.
 * - An invalid timezone makes the window fail closed (denied).
 */
export function isWithinWorkingWindows(
  windows: readonly WorkingWindow[] | null | undefined,
  now = new Date(),
): WorkingWindowDecision {
  if (!windows || windows.length === 0) return { allowed: true, reason: "NO_WINDOWS", windowId: null };
  const byPrincipal = new Map<string, WorkingWindow[]>();
  for (const window of windows) {
    const key = `${window.principalType}:${window.principalId ?? ""}`;
    const group = byPrincipal.get(key);
    if (group) group.push(window);
    else byPrincipal.set(key, [window]);
  }
  for (const group of byPrincipal.values()) {
    const inside = group.some((window) => isWithinSchedule(window, now));
    if (!inside) return { allowed: false, reason: "OUTSIDE_WINDOW", windowId: group[0]!.id };
  }
  return { allowed: true, reason: "ALLOWED", windowId: null };
}

/**
 * Deterministic, deny-by-default effective access.
 *
 * 1. A disabled app is always denied.
 * 2. Any matching deny assignment always wins.
 * 3. At least one matching allow (direct user or group) is required.
 * 4. A schedule outside its window is denied.
 * 5. Policy overrides only tighten the published policy.
 *
 * Matching is scoped to the requested application; assignments for other
 * applications can never influence this decision.
 */
export function evaluateApplicationAccess(
  application: AccessApplication,
  assignments: readonly AccessAssignment[],
  subject: AccessSubject,
): AccessDecision {
  const policy = mergePolicy({ ...DEFAULT_APPLICATION_POLICY, ...(application.policy ?? {}) });
  if (!application.enabled) {
    return { allowed: false, reason: "APPLICATION_DISABLED", matchedAssignmentId: null, allowedBy: [], deniedBy: [], policy };
  }
  if (!subject.userId) {
    return { allowed: false, reason: "INVALID_SUBJECT", matchedAssignmentId: null, allowedBy: [], deniedBy: [], policy };
  }
  const groupSet = new Set(subject.groupIds);
  const relevant = assignments
    .filter((a) => a.applicationId === application.id && a.enabled)
    .filter((a) =>
      a.principalType === "user"
        ? a.principalId === subject.userId
        : groupSet.has(a.principalId),
    )
    .slice()
    .sort((a, b) => (a.principalType === b.principalType ? a.id.localeCompare(b.id) : a.principalType === "group" ? -1 : 1));

  const denies = relevant.filter((a) => a.effect === "deny");
  const allows = relevant.filter((a) => a.effect === "allow");
  if (denies.length > 0) {
    return {
      allowed: false,
      reason: "EXPLICIT_DENY",
      matchedAssignmentId: denies[0]!.id,
      allowedBy: allows.map((a) => a.id),
      deniedBy: denies.map((a) => a.id),
      policy,
    };
  }
  if (allows.length === 0) {
    return { allowed: false, reason: "NO_ALLOW", matchedAssignmentId: null, allowedBy: [], deniedBy: [], policy };
  }
  if (!isWithinSchedule(application.schedule, subject.now)) {
    return {
      allowed: false,
      reason: "OUTSIDE_SCHEDULE",
      matchedAssignmentId: null,
      allowedBy: allows.map((a) => a.id),
      deniedBy: [],
      policy,
    };
  }
  // Allows are applied in group→user order. Because overrides only tighten,
  // order cannot escalate privileges even if assignment IDs change.
  let effective = policy;
  for (const a of allows) effective = mergePolicy(effective, a.policyOverrides);
  return {
    allowed: true,
    reason: "ALLOWED",
    matchedAssignmentId: allows[allows.length - 1]!.id,
    allowedBy: allows.map((a) => a.id),
    deniedBy: [],
    policy: effective,
  };
}
