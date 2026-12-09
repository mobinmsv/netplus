import { describe, expect, it } from "vitest";
import {
  H264_ENCODER_NAMES,
  availableH264Encoders,
  resetH264CapabilityCache,
  findFfmpeg,
  h264EncoderArgs,
  h264InputArgs,
  normalizeH264Encoder,
  splitAccessUnits,
  H264Encoder,
  type H264AccessUnit,
} from "../../apps/host-agent/src/h264.js";

const AUD4 = [0, 0, 0, 1, 9, 0xf0];
const AUD3 = [0, 0, 1, 9, 0xf0];
const SPS = [0, 0, 0, 1, 0x67, 0x42, 0x00, 0x28];
const PPS = [0, 0, 0, 1, 0x68, 0xce, 0x38, 0x80];
const IDR = [0, 0, 0, 1, 0x65, 0x88, 0x84, 0x21];
const DELTA = [0, 0, 0, 1, 0x41, 0x9a, 0x00];

function annexB(parts: number[][]): Buffer {
  return Buffer.from(parts.flat());
}

describe("H.264 encoder selection", () => {
  it("normalizes known encoders and rejects unknown values", () => {
    expect(normalizeH264Encoder("h264_mf")).toBe("h264_mf");
    expect(normalizeH264Encoder(" H264_NVENC ")).toBe("h264_nvenc");
    expect(normalizeH264Encoder(undefined)).toBe("libx264");
    expect(normalizeH264Encoder("av1_nvenc")).toBe("libx264");
    expect(H264_ENCODER_NAMES).toContain("libx264");
  });

  it("builds codec-specific arguments without changing the shared input path", () => {
    const x264 = h264EncoderArgs("libx264").join(" ");
    expect(x264).toContain("-c:v libx264");
    expect(x264).toContain("aud=1");
    expect(x264).toContain("rc-lookahead=0");
    expect(x264).toContain("sliced-threads=1");
    expect(x264).toContain("scale=trunc(iw/2)*2:trunc(ih/2)*2");
    const mediaFoundation = h264EncoderArgs("h264_mf").join(" ");
    expect(mediaFoundation).toContain("-c:v h264_mf");
    expect(mediaFoundation).not.toContain("x264-params");
  });

  it("lists libx264 when ffmpeg is available", () => {
    if (!findFfmpeg()) return;
    expect(availableH264Encoders(findFfmpeg()!)).toContain("libx264");
  });

  it("caches encoder discovery and can reset it", () => {
    const ffmpeg = findFfmpeg();
    if (!ffmpeg) return;
    resetH264CapabilityCache();
    const first = availableH264Encoders(ffmpeg);
    const second = availableH264Encoders(ffmpeg);
    expect(second).toEqual(first);
    resetH264CapabilityCache();
    expect(availableH264Encoders(ffmpeg)).toEqual(first);
  });
});

describe("H.264 low-latency input", () => {
  it("disables demuxer and AVIO buffering before the live MJPEG pipe", () => {
    const args = h264InputArgs();
    expect(args).toContain("-fflags");
    expect(args).toContain("nobuffer");
    expect(args).toContain("-avioflags");
    expect(args).toContain("direct");
    expect(args.join(" ")).toContain("low_delay");
  });
});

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
