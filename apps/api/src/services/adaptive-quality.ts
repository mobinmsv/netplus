/**
 * Adaptive quality ladder for the frame transport.
 *
 * The browser picks a preset, so the preset is the ceiling. The control plane
 * steps down when the browser's socket queue proves the link cannot carry it,
 * and steps back up after two clean windows. The agent only applies whatever
 * quality it is told; it never owns the ladder.
 *
 * The signal is the per-client WebSocket backlog in `AgentHub`, which is where
 * congestion actually appears; the agent's own socket to the API is a LAN hop.
 */
import type { QualitySettings } from "@netplus/shared";

const RUNGS = [
  { fpsFactor: 1, qualityDelta: 0, scale: 1 },
  { fpsFactor: 0.75, qualityDelta: -10, scale: 1 },
  { fpsFactor: 0.5, qualityDelta: -15, scale: 1 },
  { fpsFactor: 0.5, qualityDelta: -20, scale: 0.75 },
] as const;

export const RUNG_COUNT = RUNGS.length;
/** One frame in five skipped means the preset does not fit the link. */
export const DROP_RATIO_THRESHOLD = 0.2;
export const CLEAN_WINDOWS_TO_STEP_UP = 2;

export function rungQuality(ceiling: QualitySettings, rung: number): QualitySettings {
  const step = RUNGS[Math.min(Math.max(rung, 0), RUNGS.length - 1)]!;
  return {
    ...ceiling,
    maxFps: Math.max(5, Math.round(ceiling.maxFps * step.fpsFactor)),
    quality: Math.max(25, ceiling.quality + step.qualityDelta),
    scale: Math.min(ceiling.scale, step.scale),
  };
}

export interface AdaptiveInput {
  rung: number;
  /** Frames delivered to a browser this window. */
  sent: number;
  /** Frames skipped because a client socket was backed up. */
  dropped: number;
  /** Consecutive drop-free windows before this one. */
  cleanWindows: number;
}

export interface AdaptiveResult {
  rung: number;
  cleanWindows: number;
}

export function nextRung(input: AdaptiveInput): AdaptiveResult {
  const attempted = input.sent + input.dropped;
  const dropRatio = attempted === 0 ? 0 : input.dropped / attempted;
  if (dropRatio > DROP_RATIO_THRESHOLD) {
    return { rung: Math.min(input.rung + 1, RUNGS.length - 1), cleanWindows: 0 };
  }
  if (input.dropped > 0) return { rung: input.rung, cleanWindows: 0 };
  if (input.rung === 0) return { rung: 0, cleanWindows: input.cleanWindows + 1 };
  const cleanWindows = input.cleanWindows + 1;
  if (cleanWindows < CLEAN_WINDOWS_TO_STEP_UP) return { rung: input.rung, cleanWindows };
  return { rung: input.rung - 1, cleanWindows: 0 };
}
