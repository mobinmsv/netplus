import { describe, expect, it } from "vitest";
import {
  computeCompositedCrop,
  intersectionArea,
  selectMonitorForWindow,
  type MonitorBounds,
  type ScreenRect,
} from "../../apps/host-agent/src/capture-geometry.js";

const primary: MonitorBounds = { x: 0, y: 0, width: 1920, height: 1080, primary: true };
const leftSecondary: MonitorBounds = { x: -1280, y: 0, width: 1280, height: 1024 };

const windowRect: ScreenRect = { x: 100, y: 120, width: 800, height: 600 };

describe("capture geometry", () => {
  it("calculates intersection area and ignores non-overlapping rectangles", () => {
    expect(intersectionArea(windowRect, primary)).toBe(800 * 600);
    expect(intersectionArea({ x: 5000, y: 5000, width: 10, height: 10 }, primary)).toBe(0);
  });

  it("selects the monitor that contains the window", () => {
    expect(selectMonitorForWindow(windowRect, [primary, leftSecondary])).toBe(primary);
    expect(selectMonitorForWindow({ x: -1000, y: 50, width: 400, height: 300 }, [primary, leftSecondary])).toBe(leftSecondary);
  });

  it("selects the monitor with the largest overlap for a straddling window", () => {
    expect(selectMonitorForWindow({ x: -300, y: 100, width: 1000, height: 500 }, [primary, leftSecondary])).toBe(primary);
    expect(selectMonitorForWindow({ x: -900, y: 100, width: 1000, height: 500 }, [primary, leftSecondary])).toBe(leftSecondary);
  });

  it("uses the primary monitor as a tie-breaker for a zero-area window", () => {
    expect(selectMonitorForWindow({ x: 2500, y: 2000, width: 100, height: 100 }, [leftSecondary, primary])).toBe(primary);
  });

  it("maps a 100% DPI window to bitmap pixels", () => {
    const crop = computeCompositedCrop(windowRect, primary, 1920, 1080);
    expect(crop).not.toBeNull();
    expect(crop!.cropX).toBe(100);
    expect(crop!.cropY).toBe(120);
    expect(crop!.cropWidth).toBe(800);
    expect(crop!.cropHeight).toBe(600);
    expect(crop!.sourceRect).toEqual(windowRect);
  });

  it("maps a 125% DPI capture bitmap back to the agent coordinate space", () => {
    const crop = computeCompositedCrop(windowRect, primary, 2400, 1350);
    expect(crop).not.toBeNull();
    expect(crop!.cropX).toBe(125);
    expect(crop!.cropY).toBe(150);
    expect(crop!.cropWidth).toBe(1000);
    expect(crop!.cropHeight).toBe(750);
    expect(crop!.sourceRect).toEqual({ x: 100, y: 120, width: 800, height: 600 });
  });

  it("clamps a partially off-screen window and keeps the visible source rectangle", () => {
    const offscreen: ScreenRect = { x: -100, y: -50, width: 500, height: 400 };
    const crop = computeCompositedCrop(offscreen, primary, 1920, 1080);
    expect(crop).not.toBeNull();
    expect(crop!.cropX).toBe(0);
    expect(crop!.cropY).toBe(0);
    expect(crop!.cropWidth).toBe(400);
    expect(crop!.cropHeight).toBe(350);
    expect(crop!.sourceRect).toEqual({ x: 0, y: 0, width: 400, height: 350 });
  });

  it("handles a negative-origin secondary monitor", () => {
    const secondaryWindow: ScreenRect = { x: -1200, y: 100, width: 600, height: 400 };
    const crop = computeCompositedCrop(secondaryWindow, leftSecondary, 1280, 1024);
    expect(crop).not.toBeNull();
    expect(crop!.cropX).toBe(80);
    expect(crop!.cropY).toBe(100);
    expect(crop!.cropWidth).toBe(600);
    expect(crop!.cropHeight).toBe(400);
    expect(crop!.sourceRect).toEqual(secondaryWindow);
  });

  it("returns null when the window is outside the monitor or too small", () => {
    expect(computeCompositedCrop({ x: 2000, y: 0, width: 400, height: 400 }, primary, 1920, 1080)).toBeNull();
    expect(computeCompositedCrop({ x: 10, y: 10, width: 1, height: 1 }, primary, 1920, 1080)).toBeNull();
    expect(computeCompositedCrop(windowRect, primary, 1, 1)).toBeNull();
  });
});
