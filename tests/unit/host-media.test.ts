import { describe, expect, it } from "vitest";
import { webcamArgs } from "../../apps/host-agent/src/host-media.js";

describe("host webcam helper arguments", () => {
  it("uses the default camera and bounded fps", () => {
    expect(webcamArgs()).toEqual([
      "--fps", "5", "--width", "640", "--height", "480", "--device", "0",
    ]);
  });

  it("passes a valid device index and clamps fps", () => {
    expect(webcamArgs({ maxFps: 99, device: 3 })).toEqual([
      "--fps", "15", "--width", "640", "--height", "480", "--device", "3",
    ]);
    expect(webcamArgs({ maxFps: 0, device: 0 })).toEqual([
      "--fps", "1", "--width", "640", "--height", "480", "--device", "0",
    ]);
  });

  it("fails safe to camera 0 for malformed or out-of-range device values", () => {
    expect(webcamArgs({ device: -1 })).toContain("0");
    expect(webcamArgs({ device: 10 })).toContain("0");
    expect(webcamArgs({ device: 1.5 })).toContain("0");
  });
});
