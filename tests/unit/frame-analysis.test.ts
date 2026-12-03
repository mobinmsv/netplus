import { describe, expect, it } from "vitest";
import { analyzeFrameBlackness, DEFAULT_BLACK_RATIO_THRESHOLD } from "../../apps/host-agent/src/frame-analysis.js";

function blankFrame(width: number, height: number, rgba: [number, number, number, number] = [0, 0, 0, 255]): Uint8Array {
  const raw = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) raw.set(rgba, i * 4);
  return raw;
}

function paintPixel(raw: Uint8Array, width: number, x: number, y: number, rgba: [number, number, number, number]): void {
  raw.set(rgba, (y * width + x) * 4);
}

describe("analyzeFrameBlackness", () => {
  it("flags a fully black opaque frame", () => {
    const result = analyzeFrameBlackness(blankFrame(64, 32), 64, 32);
    expect(result.sampledPixels).toBe(64 * 32);
    expect(result.blackRatio).toBe(1);
    expect(result.isNearlyBlack).toBe(true);
  });

  it("flags a frame that is more than 99.5% black", () => {
    const width = 200;
    const height = 200;
    const raw = blankFrame(width, height);
    paintPixel(raw, width, 10, 10, [255, 255, 255, 255]);
    const result = analyzeFrameBlackness(raw, width, height);
    expect(result.blackRatio).toBeGreaterThan(DEFAULT_BLACK_RATIO_THRESHOLD);
    expect(result.isNearlyBlack).toBe(true);
  });

  it("does not flag a frame with substantial content", () => {
    const width = 100;
    const height = 100;
    const raw = blankFrame(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (x < width / 2) paintPixel(raw, width, x, y, [40, 120, 220, 255]);
      }
    }
    const result = analyzeFrameBlackness(raw, width, height);
    expect(result.blackRatio).toBeCloseTo(0.5, 5);
    expect(result.isNearlyBlack).toBe(false);
  });

  it("uses a strict greater-than threshold", () => {
    const width = 200;
    const raw = blankFrame(width, 1);
    paintPixel(raw, width, 199, 0, [250, 250, 250, 255]);
    const result = analyzeFrameBlackness(raw, width, 1);
    expect(result.blackRatio).toBe(0.995);
    expect(result.isNearlyBlack).toBe(false);
  });

  it("treats transparent pixels as empty content (failed capture)", () => {
    const result = analyzeFrameBlackness(blankFrame(32, 32, [0, 0, 0, 0]), 32, 32);
    expect(result.blackRatio).toBe(1);
    expect(result.isNearlyBlack).toBe(true);
  });

  it("fails closed for a buffer that is too short", () => {
    const result = analyzeFrameBlackness(new Uint8Array(16), 64, 64);
    expect(result.sampledPixels).toBe(0);
    expect(result.isNearlyBlack).toBe(true);
  });

  it("accepts explicit threshold and sample options", () => {
    const width = 100;
    const raw = blankFrame(width, 100);
    // 1% white content: not black at the default threshold, black at 98%.
    for (let x = 0; x < width; x++) paintPixel(raw, width, x, 0, [255, 255, 255, 255]);
    expect(analyzeFrameBlackness(raw, width, 100).isNearlyBlack).toBe(false);
    expect(analyzeFrameBlackness(raw, width, 100, { threshold: 0.98 }).isNearlyBlack).toBe(true);
    expect(analyzeFrameBlackness(raw, width, 100, { maxSamples: 100 }).sampledPixels).toBeLessThanOrEqual(100);
  });
});
