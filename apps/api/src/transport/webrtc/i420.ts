/**
 * Minimal RGB -> I420 conversion for @roamhq/wrtc.
 *
 * Limited-range BT.601 (Y 16..235) matches the POC and avoids the washed-out
 * look of full-range data in Chromium. Width/height must be even.
 */
export function rgbToI420(
  rgb: Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
): Uint8Array {
  const w = width - (width % 2);
  const h = height - (height % 2);
  if (w < 2 || h < 2) throw new Error("I420 requires at least 2x2");
  if (rgb.length < sourceWidth * sourceHeight * 3) throw new Error("RGB buffer is too small");
  const ySize = w * h;
  const cSize = (w / 2) * (h / 2);
  const out = new Uint8Array(ySize + cSize * 2);
  const uOffset = ySize;
  const vOffset = ySize + cSize;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * sourceWidth + x) * 3;
      const r = rgb[i]!;
      const g = rgb[i + 1]!;
      const b = rgb[i + 2]!;
      out[y * w + x] = Math.max(16, Math.min(235, Math.round(16 + (65.738 * r + 129.057 * g + 25.064 * b) / 256)));
    }
  }
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const i = ((y + dy) * sourceWidth + (x + dx)) * 3;
          r += rgb[i]!;
          g += rgb[i + 1]!;
          b += rgb[i + 2]!;
        }
      }
      r /= 4;
      g /= 4;
      b /= 4;
      const ci = (y / 2) * (w / 2) + x / 2;
      out[uOffset + ci] = Math.max(16, Math.min(240, Math.round(128 + (-37.945 * r - 74.494 * g + 112.439 * b) / 256)));
      out[vOffset + ci] = Math.max(16, Math.min(240, Math.round(128 + (112.439 * r - 94.154 * g - 18.285 * b) / 256)));
    }
  }
  return out;
}

export interface I420Frame {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Decode a real agent JPEG to an even-sized I420 frame for VP8. */
export async function jpegToI420(
  jpeg: Uint8Array,
  options: { maxWidth?: number; maxHeight?: number } = {},
): Promise<I420Frame> {
  const sharp = (await import("sharp")).default;
  const maxWidth = options.maxWidth ?? 960;
  const maxHeight = options.maxHeight ?? 540;
  const { data, info } = await sharp(Buffer.from(jpeg))
    .resize({ width: maxWidth, height: maxHeight, fit: "inside", withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const width = info.width - (info.width % 2);
  const height = info.height - (info.height % 2);
  if (width < 2 || height < 2) throw new Error("agent frame is too small for I420");
  return { width, height, data: rgbToI420(data, info.width, info.height, width, height) };
}
