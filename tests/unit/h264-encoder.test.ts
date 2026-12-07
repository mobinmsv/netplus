import { describe, expect, it } from "vitest";
import { splitAccessUnits, findFfmpeg, H264Encoder, type H264AccessUnit } from "../../apps/host-agent/src/h264.js";

const AUD4 = [0, 0, 0, 1, 9, 0xf0];
const AUD3 = [0, 0, 1, 9, 0xf0];
const SPS = [0, 0, 0, 1, 0x67, 0x42, 0x00, 0x28];
const PPS = [0, 0, 0, 1, 0x68, 0xce, 0x38, 0x80];
const IDR = [0, 0, 0, 1, 0x65, 0x88, 0x84, 0x21];
const DELTA = [0, 0, 0, 1, 0x41, 0x9a, 0x00];

function annexB(parts: number[][]): Buffer {
  return Buffer.from(parts.flat());
}

describe("H.264 access unit splitting", () => {
  it("splits at access-unit delimiters and marks IDR units", () => {
    const stream = annexB([AUD4, SPS, PPS, IDR, AUD3, DELTA, AUD4, IDR]);
    const { units, rest } = splitAccessUnits(stream);
    // The last unit stays buffered until the following AUD arrives.
    expect(units).toHaveLength(2);
    expect(units[0]!.key).toBe(true);
    expect(units[0]!.data.includes(Buffer.from(IDR))).toBe(true);
    expect(units[1]!.key).toBe(false);
    expect(rest.subarray(0, 6)).toEqual(Buffer.from(AUD4));
  });

  it("keeps bytes before the first AUD with the first unit", () => {
    const stream = annexB([SPS, PPS, AUD4, IDR, AUD4, DELTA]);
    const { units } = splitAccessUnits(stream);
    expect(units).toHaveLength(1);
    expect(units[0]!.key).toBe(true);
    expect(units[0]!.data.includes(Buffer.from(SPS))).toBe(true);
  });

  it("returns the whole buffer while no AUD is complete", () => {
    const stream = annexB([SPS, PPS, IDR]);
    const { units, rest } = splitAccessUnits(stream);
    expect(units).toHaveLength(0);
    expect(rest).toHaveLength(stream.length);
  });
});

const ffmpeg = findFfmpeg();

describe.skipIf(!ffmpeg)("H.264 encoder (real ffmpeg)", () => {
  it("encodes JPEG frames into at least one key access unit", async () => {
    const sharp = (await import("sharp")).default;
    const jpeg = await sharp({
      create: { width: 641, height: 481, channels: 3, background: { r: 20, g: 40, b: 80 } },
    })
      .jpeg({ quality: 70 })
      .toBuffer();
    const units: H264AccessUnit[] = [];
    const failure = { reason: "" };
    const encoder = new H264Encoder({
      ffmpegPath: ffmpeg!,
      onAccessUnit: (unit) => units.push(unit),
      onFailure: (reason) => {
        failure.reason = reason;
      },
    });
    try {
      for (let i = 0; i < 8; i++) {
        encoder.push(jpeg);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const deadline = Date.now() + 8_000;
      while (units.length === 0 && !failure.reason && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(failure.reason).toBe("");
      expect(units.length).toBeGreaterThan(0);
      expect(units[0]!.key).toBe(true);
      expect(units[0]!.data.length).toBeGreaterThan(0);
    } finally {
      encoder.close();
    }
  }, 20_000);
});
