/**
 * Synthetic I420 test pattern with an embedded 16-bit timestamp barcode.
 *
 * The barcode is the ground truth for the video latency measurement: every
 * frame encodes `Date.now() % 65536` as 16 high-contrast blocks in a strip at
 * the top of the frame. The browser decodes the blocks from the *decoded*
 * video pixels (canvas.getImageData on a <video>), so the measured delay is
 * generate -> encode -> network -> decode -> present. Both processes run on the
 * same machine, therefore their wall clocks agree (worst case one 16.7 ms tick).
 *
 * This is a real, honest measurement of the media path; it is not a simulation.
 */

const BITS = 16;

export function createTestPattern({ width = 1280, height = 720 } = {}) {
  if (width % 2 !== 0 || height % 2 !== 0) {
    throw new Error("test pattern requires even width/height for I420");
  }

  const ySize = width * height;
  const cSize = (width >> 1) * (height >> 1);
  const buffer = new Uint8Array(ySize + cSize * 2);

  const blockW = Math.floor(width / BITS);
  const stripY = 8;
  const stripH = 56;

  // Static chroma: neutral grey, keeps the pattern cheap and the luma barcode
  // unambiguous after VP8/VP9 quantization.
  buffer.fill(128, ySize, ySize + cSize * 2);

  // Static background, computed once. Motion comes from the disc and the
  // per-frame barcode, which together prove the stream is live.
  const background = new Uint8Array(ySize);
  for (let y = 0; y < height; y++) {
    const rowBase = y * width;
    for (let x = 0; x < width; x++) {
      background[rowBase + x] = (x * 3 + ((y * 255) / height) * 0.6) & 0xff;
    }
  }

  function render(timestampMs) {
    const t = timestampMs / 1000;
    const cx = width / 2 + Math.cos(t * 1.1) * (width / 3);
    const cy = height / 2 + Math.sin(t * 1.6) * (height / 3);
    const r = Math.min(width, height) * 0.12;
    const r2 = r * r;

    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(width - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(height - 1, Math.ceil(cy + r));

    buffer.set(background);

    // Moving disc: proves the stream is live, not a frozen frame.
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const rowBase = y * width;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          buffer[rowBase + x] = 235;
        }
      }
    }

    // Barcode strip: 16 blocks, MSB first, timestamp in ms modulo 65536.
    const stamp = Math.floor(timestampMs) % 65536;
    for (let i = 0; i < BITS; i++) {
      const bit = (stamp >> (BITS - 1 - i)) & 1;
      const value = bit === 1 ? 235 : 16;
      const bx0 = i * blockW;
      const bx1 = Math.min(width, bx0 + blockW);
      for (let y = stripY; y < stripY + stripH && y < height; y++) {
        const rowBase = y * width;
        for (let x = bx0; x < bx1; x++) {
          buffer[rowBase + x] = value;
        }
      }
    }

    return { width, height, data: buffer, timestampMs };
  }

  return { width, height, buffer, render, barcode: { bits: BITS, blockW, stripY, stripH } };
}

/**
 * Decode the barcode from an RGBA/Uint8ClampedArray luma sampling function.
 * `sample(x, y)` returns the luma (0..255) of a decoded pixel.
 */
function decodeBits(sample, { width, blockW, stripY, stripH }) {
  let stamp = 0;
  const midY = stripY + Math.floor(stripH / 2);
  for (let i = 0; i < BITS; i++) {
    const cx = i * blockW + Math.floor(blockW / 2);
    let acc = 0;
    let n = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const x = Math.min(width - 1, Math.max(0, cx + dx));
        acc += sample(x, midY + dy);
        n++;
      }
    }
    const luma = acc / n;
    stamp = (stamp << 1) | (luma > 128 ? 1 : 0);
  }
  return stamp;
}

function unwrapLatency(stamp, nowMod) {
  let delta = (nowMod - stamp + 65536) % 65536;
  if (delta > 32768) delta -= 65536; // decoded stamp is in the "future" -> stale/wrap
  return delta;
}

export { decodeBits, unwrapLatency };
