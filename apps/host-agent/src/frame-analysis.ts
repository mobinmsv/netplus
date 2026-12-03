/**
 * Pure frame heuristics used by the host agent. Kept free of native imports so
 * the decision logic can be unit-tested on any platform.
 */

export interface FrameBlacknessOptions {
  /** A pixel counts as black when every RGB channel is <= this value. */
  channelMax?: number;
  /** Fraction of sampled pixels that must be black to call the frame black. */
  threshold?: number;
  /** Upper bound on sampled pixels; the stride grows for larger frames. */
  maxSamples?: number;
}

export interface FrameBlackness {
  sampledPixels: number;
  blackPixels: number;
  blackRatio: number;
  isNearlyBlack: boolean;
}

export const DEFAULT_BLACK_CHANNEL_MAX = 8;
export const DEFAULT_BLACK_RATIO_THRESHOLD = 0.995;
const DEFAULT_MAX_SAMPLES = 120_000;

/**
 * Estimates how much of an RGBA frame is black. Transparent pixels are treated
 * as empty/black content, so a failed capture (fully transparent) also triggers
 * the fallback. Sampling is strided for large frames so the analyzer stays
 * cheap enough to run on every capture tick.
 */
export function analyzeFrameBlackness(
  raw: Uint8Array,
  width: number,
  height: number,
  options: FrameBlacknessOptions = {},
): FrameBlackness {
  const channelMax = options.channelMax ?? DEFAULT_BLACK_CHANNEL_MAX;
  const threshold = options.threshold ?? DEFAULT_BLACK_RATIO_THRESHOLD;
  const maxSamples = Math.max(1, options.maxSamples ?? DEFAULT_MAX_SAMPLES);
  const pixelWidth = Math.floor(width);
  const pixelHeight = Math.floor(height);

  if (pixelWidth < 1 || pixelHeight < 1 || raw.length < pixelWidth * pixelHeight * 4) {
    // An unreadable frame is not something worth sending; let the caller fall
    // back instead of presenting an invalid image.
    return { sampledPixels: 0, blackPixels: 0, blackRatio: 1, isNearlyBlack: true };
  }

  const pixelCount = pixelWidth * pixelHeight;
  const stride = Math.max(1, Math.ceil(Math.sqrt(pixelCount / maxSamples)));
  let sampledPixels = 0;
  let blackPixels = 0;

  for (let y = 0; y < pixelHeight; y += stride) {
    const row = y * pixelWidth;
    for (let x = 0; x < pixelWidth; x += stride) {
      const offset = (row + x) * 4;
      const alpha = raw[offset + 3]!;
      if (alpha < 8 || (raw[offset]! <= channelMax && raw[offset + 1]! <= channelMax && raw[offset + 2]! <= channelMax)) {
        blackPixels++;
      }
      sampledPixels++;
    }
  }

  const blackRatio = sampledPixels === 0 ? 1 : blackPixels / sampledPixels;
  return {
    sampledPixels,
    blackPixels,
    blackRatio,
    isNearlyBlack: blackRatio > threshold,
  };
}
