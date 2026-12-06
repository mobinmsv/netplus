import { describe, expect, it } from "vitest";
import { CLEAN_WINDOWS_TO_STEP_UP, DROP_RATIO_THRESHOLD, RUNG_COUNT, nextRung, rungQuality } from "../../apps/api/src/services/adaptive-quality.js";

const balanced = { maxFps: 30, quality: 65, scale: 1, preferredFormat: "jpeg" as const };
const low = { maxFps: 15, quality: 50, scale: 0.7, preferredFormat: "jpeg" as const };

describe("adaptive quality ladder", () => {
  it("never exceeds the browser's ceiling", () => {
    for (let rung = 0; rung < RUNG_COUNT; rung++) {
      const q = rungQuality(low, rung);
      expect(q.maxFps).toBeLessThanOrEqual(low.maxFps);
      expect(q.quality).toBeLessThanOrEqual(low.quality);
      expect(q.scale).toBeLessThanOrEqual(low.scale);
    }
    expect(rungQuality(balanced, 0)).toEqual(balanced);
  });

  it("applies the documented steps to the ceiling", () => {
    expect(rungQuality(balanced, 1)).toMatchObject({ maxFps: 23, quality: 55, scale: 1 });
    expect(rungQuality(balanced, 3)).toMatchObject({ maxFps: 15, quality: 45, scale: 0.75 });
  });

  it("keeps a floor the transport can still sustain", () => {
    const floor = rungQuality({ maxFps: 6, quality: 30, scale: 0.5, preferredFormat: "jpeg" }, RUNG_COUNT - 1);
    expect(floor.maxFps).toBeGreaterThanOrEqual(5);
    expect(floor.quality).toBeGreaterThanOrEqual(25);
  });

  it("steps down when more than one frame in five is dropped", () => {
    expect(nextRung({ rung: 0, sent: 10, dropped: 3, cleanWindows: 0 })).toEqual({ rung: 1, cleanWindows: 0 });
    expect(nextRung({ rung: 0, sent: 10, dropped: 2, cleanWindows: 5 }).rung).toBe(0);
    expect(DROP_RATIO_THRESHOLD).toBe(0.2);
  });

  it("holds the rung when drops stay under the threshold", () => {
    expect(nextRung({ rung: 2, sent: 10, dropped: 1, cleanWindows: 1 })).toEqual({ rung: 2, cleanWindows: 0 });
  });

  it("never steps below the floor or above the ceiling", () => {
    const floor = RUNG_COUNT - 1;
    expect(nextRung({ rung: floor, sent: 5, dropped: 5, cleanWindows: 0 }).rung).toBe(floor);
    expect(nextRung({ rung: 0, sent: 30, dropped: 0, cleanWindows: 99 }).rung).toBe(0);
  });

  it("steps back up only after consecutive clean windows", () => {
    let result = nextRung({ rung: 3, sent: 20, dropped: 0, cleanWindows: 0 });
    expect(result.rung).toBe(3);
    result = nextRung({ rung: 3, sent: 20, dropped: 0, cleanWindows: result.cleanWindows });
    expect(CLEAN_WINDOWS_TO_STEP_UP).toBe(2);
    expect(result).toEqual({ rung: 2, cleanWindows: 0 });
  });

  it("does not treat an idle window as proof of headroom above the ceiling", () => {
    expect(nextRung({ rung: 0, sent: 0, dropped: 0, cleanWindows: 0 }).rung).toBe(0);
  });
});
