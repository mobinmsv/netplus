import type { MonitorInfo } from "@netplus/shared";

/**
 * Control-plane half of multi-monitor session placement.
 *
 * The host agent reports its displays in the signed `hello` message. The
 * control plane stores that bounded list on the host row and validates every
 * launch/switch request against it; it never lets the browser name a capture
 * device directly. The agent re-reads the live monitor list before switching,
 * so a stale hello cannot make it capture a monitor that has gone away.
 */

/** A single host cannot reasonably expose more than this many displays. */
export const MAX_MONITORS = 16;

const MAX_COORDINATE = 1_000_000;

function isFiniteInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

/**
 * Normalizes a JSON value from host capabilities into a bounded, de-duplicated
 * monitor list. Invalid entries are dropped rather than repaired. The primary
 * flag is preserved, but callers must not assume one exists.
 */
export function parseMonitorList(value: unknown): MonitorInfo[] {
  if (!Array.isArray(value)) return [];
  const output: MonitorInfo[] = [];
  const seen = new Set<number>();
  for (const entry of value) {
    if (output.length >= MAX_MONITORS) break;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    if (!isFiniteInteger(record.id, 0, Number.MAX_SAFE_INTEGER)) continue;
    if (seen.has(record.id)) continue;
    if (typeof record.name !== "string" || record.name.length > 256) continue;
    if (!isFiniteInteger(record.x, -MAX_COORDINATE, MAX_COORDINATE)) continue;
    if (!isFiniteInteger(record.y, -MAX_COORDINATE, MAX_COORDINATE)) continue;
    if (!isFiniteInteger(record.width, 1, MAX_COORDINATE)) continue;
    if (!isFiniteInteger(record.height, 1, MAX_COORDINATE)) continue;
    if (typeof record.primary !== "boolean") continue;
    if (typeof record.scaleFactor !== "number" || !Number.isFinite(record.scaleFactor) || record.scaleFactor <= 0 || record.scaleFactor > 8) continue;
    seen.add(record.id);
    output.push({
      id: record.id,
      name: record.name,
      x: record.x,
      y: record.y,
      width: record.width,
      height: record.height,
      primary: record.primary,
      scaleFactor: record.scaleFactor,
    });
  }
  return output;
}

/** Reads the monitor list stored in `hosts.capabilities.monitors`. */
export function monitorsFromCapabilities(capabilities: unknown): MonitorInfo[] {
  if (typeof capabilities !== "object" || capabilities === null || Array.isArray(capabilities)) return [];
  return parseMonitorList((capabilities as Record<string, unknown>).monitors);
}

/** The host's primary display, or the first reported display when none is marked. */
export function defaultMonitor(monitors: readonly MonitorInfo[]): MonitorInfo | null {
  return monitors.find((monitor) => monitor.primary) ?? monitors[0] ?? null;
}

export type MonitorSelection =
  | { ok: true; monitor: MonitorInfo | null; defaulted: boolean }
  | { ok: false; code: "MONITOR_INVALID" | "MONITOR_NOT_FOUND" | "MONITOR_UNAVAILABLE"; requested: unknown };

/**
 * Resolves a client-requested monitor id against the host's reported list.
 *
 * - An absent request selects the primary/first reported monitor and is marked
 *   `defaulted` so the caller can record the choice instead of pretending the
 *   user selected it.
 * - An explicit request must be an integer that exists in the reported list.
 * - A host with no reported displays cannot honour an explicit request.
 */
export function resolveMonitorSelection(monitors: readonly MonitorInfo[], requested: unknown): MonitorSelection {
  if (requested === undefined || requested === null) {
    return { ok: true, monitor: defaultMonitor(monitors), defaulted: true };
  }
  if (!isFiniteInteger(requested, 0, Number.MAX_SAFE_INTEGER)) {
    return { ok: false, code: "MONITOR_INVALID", requested };
  }
  if (monitors.length === 0) {
    return { ok: false, code: "MONITOR_UNAVAILABLE", requested };
  }
  const monitor = monitors.find((entry) => entry.id === requested);
  if (!monitor) return { ok: false, code: "MONITOR_NOT_FOUND", requested };
  return { ok: true, monitor, defaulted: false };
}

/** Human-independent display label used in audit details. */
export function monitorLabel(monitor: MonitorInfo | null): string {
  if (!monitor) return "unknown";
  return `${monitor.name || "display"}:${monitor.width}x${monitor.height}@${monitor.x},${monitor.y}`;
}
