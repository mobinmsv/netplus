/**
 * Remote-canvas geometry helpers.
 *
 * The remote frame arrives in physical pixels while the canvas element is laid
 * out in CSS pixels. The canvas uses `object-fit: contain`, so its drawn pixels
 * occupy a centered sub-rectangle of the element whenever the element's aspect
 * ratio differs from the frame. Pointer and cursor math must use that drawn
 * rectangle, never the element box, or edge clicks land on the wrong remote
 * pixel and a fixed-aspect window appears stretched.
 */

export interface BoxRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface NormalizedPoint {
  x: number;
  y: number;
}

function validSize(width: number, height: number): boolean {
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Largest frame that fits inside the available box without changing the frame
 * aspect ratio. Returns null when either size is missing.
 */
export function fitFrame(boxWidth: number, boxHeight: number, pixelWidth: number, pixelHeight: number): Size | null {
  if (!validSize(boxWidth, boxHeight) || !validSize(pixelWidth, pixelHeight)) return null;
  const scale = Math.min(boxWidth / pixelWidth, boxHeight / pixelHeight);
  return { width: pixelWidth * scale, height: pixelHeight * scale };
}

/**
 * The rectangle actually painted by an `object-fit: contain` canvas inside its
 * element box. The result is in the same CSS coordinate space as the input.
 */
export function drawnFrame(rect: BoxRect, pixelWidth: number, pixelHeight: number): BoxRect | null {
  if (!validSize(rect.width, rect.height) || !validSize(pixelWidth, pixelHeight)) return null;
  const scale = Math.min(rect.width / pixelWidth, rect.height / pixelHeight);
  const width = pixelWidth * scale;
  const height = pixelHeight * scale;
  return {
    left: rect.left + (rect.width - width) / 2,
    top: rect.top + (rect.height - height) / 2,
    width,
    height,
  };
}

/**
 * Converts a pointer position into normalized remote coordinates (0..1),
 * compensated for any letterboxing inside the canvas element and clamped so a
 * pointer captured slightly outside the canvas never sends an out-of-range
 * coordinate.
 */
export function mapPointerToRemote(
  clientX: number,
  clientY: number,
  rect: BoxRect,
  pixelWidth: number,
  pixelHeight: number,
): NormalizedPoint {
  const drawn = drawnFrame(rect, pixelWidth, pixelHeight);
  if (!drawn) return { x: 0, y: 0 };
  return {
    x: clamp01((clientX - drawn.left) / drawn.width),
    y: clamp01((clientY - drawn.top) / drawn.height),
  };
}
