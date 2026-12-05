import { describe, expect, it } from "vitest";
import {
  drawnFrame,
  fitFrame,
  mapPointerToRemote,
  type BoxRect,
} from "../../apps/web/src/lib/remote-pointer.js";

function rect(left: number, top: number, width: number, height: number): BoxRect {
  return { left, top, width, height };
}

describe("drawnFrame", () => {
  it("uses the whole element when the element already has the pixel aspect ratio", () => {
    expect(drawnFrame(rect(10, 20, 640, 480), 640, 480)).toEqual(rect(10, 20, 640, 480));
  });

  it("centers a pillarboxed frame inside a wider element", () => {
    expect(drawnFrame(rect(0, 0, 800, 400), 400, 400)).toEqual(rect(200, 0, 400, 400));
  });

  it("centers a letterboxed frame inside a taller element", () => {
    expect(drawnFrame(rect(0, 0, 400, 800), 400, 200)).toEqual(rect(0, 300, 400, 200));
  });

  it("rejects missing or invalid sizes", () => {
    expect(drawnFrame(rect(0, 0, 0, 400), 400, 200)).toBeNull();
    expect(drawnFrame(rect(0, 0, 400, 800), 0, 200)).toBeNull();
  });
});

describe("fitFrame", () => {
  it("preserves the pixel aspect ratio inside the available box", () => {
    const wide = fitFrame(1440, 852, 1216, 665);
    expect(wide?.width).toBeCloseTo(1440, 6);
    expect(wide?.height).toBeCloseTo((665 / 1216) * 1440, 6);
    expect(fitFrame(800, 400, 400, 400)).toEqual({ width: 400, height: 400 });
    expect(fitFrame(400, 800, 400, 200)).toEqual({ width: 400, height: 200 });
  });

  it("rejects invalid boxes and frames", () => {
    expect(fitFrame(0, 800, 400, 200)).toBeNull();
    expect(fitFrame(400, 800, 0, 200)).toBeNull();
  });
});

describe("mapPointerToRemote", () => {
  it("maps the four corners of an exact-aspect canvas to 0..1", () => {
    const box = rect(41, 69, 659, 701);
    expect(mapPointerToRemote(41, 69, box, 659, 701)).toEqual({ x: 0, y: 0 });
    expect(mapPointerToRemote(700, 770, box, 659, 701)).toEqual({ x: 1, y: 1 });
    expect(mapPointerToRemote(41 + 659 / 2, 69 + 701 / 2, box, 659, 701)).toEqual({ x: 0.5, y: 0.5 });
  });

  it("compensates for pillarbox bars instead of stretching the remote window", () => {
    const box = rect(0, 0, 800, 400);
    expect(mapPointerToRemote(200, 0, box, 400, 400)).toEqual({ x: 0, y: 0 });
    expect(mapPointerToRemote(600, 400, box, 400, 400)).toEqual({ x: 1, y: 1 });
    expect(mapPointerToRemote(0, 200, box, 400, 400)).toEqual({ x: 0, y: 0.5 });
    expect(mapPointerToRemote(800, 200, box, 400, 400)).toEqual({ x: 1, y: 0.5 });
  });

  it("compensates for letterbox bars", () => {
    const box = rect(0, 0, 400, 800);
    expect(mapPointerToRemote(0, 300, box, 400, 200)).toEqual({ x: 0, y: 0 });
    expect(mapPointerToRemote(400, 500, box, 400, 200)).toEqual({ x: 1, y: 1 });
  });

  it("clamps positions outside the drawn frame", () => {
    const box = rect(0, 0, 800, 400);
    expect(mapPointerToRemote(-50, -50, box, 400, 400)).toEqual({ x: 0, y: 0 });
    expect(mapPointerToRemote(900, 500, box, 400, 400)).toEqual({ x: 1, y: 1 });
  });

  it("returns the origin for a canvas without pixels", () => {
    expect(mapPointerToRemote(100, 100, rect(0, 0, 800, 400), 0, 0)).toEqual({ x: 0, y: 0 });
  });
});
