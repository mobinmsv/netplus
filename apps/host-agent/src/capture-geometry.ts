/**
 * Pure screen/window geometry used by the composited-desktop capture fallback.
 * XCap reports monitor and window rectangles in the agent's DPI-aware
 * coordinate space; the captured bitmap can have a different pixel size under
 * display scaling. These helpers keep that mapping testable without Windows.
 */

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MonitorBounds extends ScreenRect {
  primary?: boolean;
}

export interface CompositedCrop {
  /** Crop rectangle in captured bitmap pixels. */
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
  /** Screen rectangle represented by the cropped bitmap, in agent coordinates. */
  sourceRect: ScreenRect;
}

export function intersectionArea(a: ScreenRect, b: ScreenRect): number {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

export function rectContains(rect: ScreenRect, x: number, y: number): boolean {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;
}

/**
 * Picks the monitor with the largest overlap with the window. This supports
 * negative-origin secondary monitors and windows that straddle two displays;
 * the primary monitor is only a tie-breaker, never the default for every
 * window.
 */
export function selectMonitorForWindow(windowRect: ScreenRect, monitors: readonly MonitorBounds[]): MonitorBounds | null {
  if (monitors.length === 0) return null;
  const centerX = windowRect.x + windowRect.width / 2;
  const centerY = windowRect.y + windowRect.height / 2;
  let best: MonitorBounds | null = null;
  let bestArea = 0;
  for (const monitor of monitors) {
    const area = intersectionArea(windowRect, monitor);
    if (area > bestArea) {
      best = monitor;
      bestArea = area;
    } else if (area > 0 && area === bestArea && rectContains(monitor, centerX, centerY)) {
      best = monitor;
    }
  }
  if (best) return best;
  return monitors.find((monitor) => rectContains(monitor, centerX, centerY)) ??
    monitors.find((monitor) => monitor.primary) ??
    monitors[0]!;
}

/**
 * Maps the visible part of a window onto a captured monitor bitmap. The
 * window is clamped to the monitor so the agent never exposes pixels outside
 * the target rectangle. `desktopWidth`/`desktopHeight` are the actual captured
 * bitmap dimensions; `monitor.width`/`monitor.height` are the coordinates the
 * agent uses for input and cursor metadata.
 */
export function computeCompositedCrop(
  windowRect: ScreenRect,
  monitor: MonitorBounds,
  desktopWidth: number,
  desktopHeight: number,
): CompositedCrop | null {
  if (desktopWidth < 2 || desktopHeight < 2 || monitor.width < 1 || monitor.height < 1) return null;
  if (windowRect.width < 2 || windowRect.height < 2) return null;

  const left = Math.max(monitor.x, windowRect.x);
  const top = Math.max(monitor.y, windowRect.y);
  const right = Math.min(monitor.x + monitor.width, windowRect.x + windowRect.width);
  const bottom = Math.min(monitor.y + monitor.height, windowRect.y + windowRect.height);
  if (right - left < 2 || bottom - top < 2) return null;

  const scaleX = desktopWidth / monitor.width;
  const scaleY = desktopHeight / monitor.height;
  let cropX = Math.round((left - monitor.x) * scaleX);
  let cropY = Math.round((top - monitor.y) * scaleY);
  let cropWidth = Math.round((right - left) * scaleX);
  let cropHeight = Math.round((bottom - top) * scaleY);
  if (cropX < 0) {
    cropWidth += cropX;
    cropX = 0;
  }
  if (cropY < 0) {
    cropHeight += cropY;
    cropY = 0;
  }
  cropWidth = Math.min(cropWidth, desktopWidth - cropX);
  cropHeight = Math.min(cropHeight, desktopHeight - cropY);
  if (cropX >= desktopWidth || cropY >= desktopHeight || cropWidth < 2 || cropHeight < 2) return null;

  return {
    cropX,
    cropY,
    cropWidth,
    cropHeight,
    // Report the exact screen area represented by the cropped pixels so the
    // cursor overlay and diagnostics stay aligned with what was sent.
    sourceRect: {
      x: monitor.x + cropX / scaleX,
      y: monitor.y + cropY / scaleY,
      width: cropWidth / scaleX,
      height: cropHeight / scaleY,
    },
  };
}
