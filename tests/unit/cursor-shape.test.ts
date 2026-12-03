import { describe, expect, it } from "vitest";
import {
  cursorShapeFromHandle,
  normalizeCursorPosition,
  SYSTEM_CURSOR_RESOURCES,
} from "../../apps/host-agent/src/cursor-shape.js";

describe("cursorShapeFromHandle", () => {
  const handles = new Map<number, "arrow" | "ibeam" | "hand" | "wait">([
    [101, "hand"],
    [102, "ibeam"],
    [103, "wait"],
  ]);

  it("maps known handles to coarse shapes", () => {
    expect(cursorShapeFromHandle(101, handles)).toBe("hand");
    expect(cursorShapeFromHandle(102, handles)).toBe("ibeam");
    expect(cursorShapeFromHandle(103, handles)).toBe("wait");
  });

  it("falls back to arrow for unknown or missing handles", () => {
    expect(cursorShapeFromHandle(999, handles)).toBe("arrow");
    expect(cursorShapeFromHandle(null, handles)).toBe("arrow");
    expect(cursorShapeFromHandle(undefined, handles)).toBe("arrow");
    expect(cursorShapeFromHandle(Number.NaN, handles)).toBe("arrow");
  });

  it("documents the Win32 IDC resources used to build the handle map", () => {
    expect(SYSTEM_CURSOR_RESOURCES).toContainEqual(["arrow", 32512]);
    expect(SYSTEM_CURSOR_RESOURCES).toContainEqual(["ibeam", 32513]);
    expect(SYSTEM_CURSOR_RESOURCES).toContainEqual(["hand", 32649]);
    expect(SYSTEM_CURSOR_RESOURCES).toContainEqual(["sizeall", 32646]);
    expect(SYSTEM_CURSOR_RESOURCES).toContainEqual(["sizewe", 32644]);
    expect(SYSTEM_CURSOR_RESOURCES).toContainEqual(["sizens", 32645]);
    expect(SYSTEM_CURSOR_RESOURCES).toContainEqual(["no", 32648]);
  });
});

describe("normalizeCursorPosition", () => {
  const rect = { x: 100, y: 50, width: 200, height: 100 };

  it("maps the rectangle corners to 0..1", () => {
    expect(normalizeCursorPosition(100, 50, rect)).toEqual({ x: 0, y: 0, inside: true });
    expect(normalizeCursorPosition(300, 150, rect)).toEqual({ x: 1, y: 1, inside: true });
  });

  it("clamps outside positions but reports them as outside", () => {
    expect(normalizeCursorPosition(50, 50, rect)).toEqual({ x: 0, y: 0, inside: false });
    expect(normalizeCursorPosition(500, 500, rect)).toEqual({ x: 1, y: 1, inside: false });
  });

  it("rejects invalid coordinates and empty rectangles", () => {
    expect(normalizeCursorPosition(Number.NaN, 10, rect).inside).toBe(false);
    expect(normalizeCursorPosition(10, 10, { x: 0, y: 0, width: 0, height: 0 })).toEqual({ x: 0, y: 0, inside: false });
  });
});
