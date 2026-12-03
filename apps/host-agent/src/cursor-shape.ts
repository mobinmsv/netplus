import type { CursorShape } from "@netplus/shared";

/**
 * Pure cursor metadata helpers. No native handle ever leaves the agent: the
 * Win32 layer compares the current HCURSOR with system cursors loaded by
 * `LoadCursor`, then only this coarse shape enum crosses the wire.
 */

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NormalizedCursorPosition {
  /** Clamped to 0..1 for schema safety. */
  x: number;
  y: number;
  /** True only when the raw cursor position is inside the rectangle. */
  inside: boolean;
}

/**
 * Win32 `IDC_*` resource identifiers. The same shape can appear more than once
 * (for example both diagonal resize cursors collapse into `sizenesw`).
 */
export const SYSTEM_CURSOR_RESOURCES: ReadonlyArray<readonly [CursorShape, number]> = [
  ["arrow", 32512],
  ["ibeam", 32513],
  ["wait", 32514],
  ["wait", 32650], // IDC_APPSTARTING
  ["cross", 32515],
  ["sizenesw", 32642], // IDC_SIZENWSE
  ["sizenesw", 32643], // IDC_SIZENESW
  ["sizewe", 32644],
  ["sizens", 32645],
  ["sizeall", 32646],
  ["no", 32648],
  ["hand", 32649],
  ["help", 32651],
];

/**
 * Maps a cursor handle to a coarse shape. Unknown or custom application
 * cursors fall back to `arrow`, which is safe for a remote overlay.
 */
export function cursorShapeFromHandle(handle: number | null | undefined, handles: ReadonlyMap<number, CursorShape>): CursorShape {
  if (handle === null || handle === undefined || !Number.isFinite(handle)) return "arrow";
  return handles.get(handle) ?? "arrow";
}

/** Converts screen coordinates into normalized coordinates inside a source rect. */
export function normalizeCursorPosition(px: number, py: number, rect: ScreenRect): NormalizedCursorPosition {
  if (!Number.isFinite(px) || !Number.isFinite(py) || rect.width < 1 || rect.height < 1) {
    return { x: 0, y: 0, inside: false };
  }
  const nx = (px - rect.x) / rect.width;
  const ny = (py - rect.y) / rect.height;
  return {
    x: Math.max(0, Math.min(1, nx)),
    y: Math.max(0, Math.min(1, ny)),
    inside: nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1,
  };
}
