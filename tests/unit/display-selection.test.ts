import { describe, expect, it } from "vitest";
import {
  defaultMonitor,
  monitorsFromCapabilities,
  parseMonitorList,
  resolveMonitorSelection,
  MAX_MONITORS,
} from "../../apps/api/src/services/display.js";

const PRIMARY = { id: 65537, name: "\\\\.\\DISPLAY1", x: 0, y: 0, width: 1920, height: 1080, primary: true, scaleFactor: 1 };
const SECONDARY = { id: 65539, name: "\\\\.\\DISPLAY2", x: 1920, y: -200, width: 2560, height: 1440, primary: false, scaleFactor: 1.25 };

describe("control-plane monitor list parsing", () => {
  it("keeps valid monitors only and drops duplicates or malformed entries", () => {
    const parsed = parseMonitorList([
      PRIMARY,
      SECONDARY,
      { ...SECONDARY },
      { ...PRIMARY, id: -1 },
      { ...PRIMARY, id: 7, width: 0 },
      { ...PRIMARY, id: 8, primary: "yes" },
      { ...PRIMARY, id: 9, scaleFactor: 0 },
      "not-a-monitor",
      null,
    ]);
    expect(parsed).toEqual([PRIMARY, SECONDARY]);
  });

  it("bounds the number of monitors and survives non-array capabilities", () => {
    const many = Array.from({ length: MAX_MONITORS + 4 }, (_, index) => ({
      ...SECONDARY,
      id: 1000 + index,
      x: index * 100,
    }));
    expect(parseMonitorList(many)).toHaveLength(MAX_MONITORS);
    expect(parseMonitorList(null)).toEqual([]);
    expect(parseMonitorList({})).toEqual([]);
    expect(monitorsFromCapabilities({ monitors: [PRIMARY] })).toEqual([PRIMARY]);
    expect(monitorsFromCapabilities({ reported: ["multi-monitor"] })).toEqual([]);
    expect(monitorsFromCapabilities("garbage")).toEqual([]);
  });

  it("chooses a primary, or the first display when none is marked", () => {
    expect(defaultMonitor([SECONDARY, PRIMARY])).toEqual(PRIMARY);
    expect(defaultMonitor([SECONDARY])).toEqual(SECONDARY);
    expect(defaultMonitor([])).toBeNull();
  });
});

describe("control-plane monitor selection", () => {
  it("defaults an absent request to the reported primary and marks it defaulted", () => {
    expect(resolveMonitorSelection([PRIMARY, SECONDARY], undefined)).toEqual({
      ok: true,
      monitor: PRIMARY,
      defaulted: true,
    });
    expect(resolveMonitorSelection([PRIMARY, SECONDARY], null)).toMatchObject({ ok: true, monitor: PRIMARY, defaulted: true });
    expect(resolveMonitorSelection([], undefined)).toEqual({ ok: true, monitor: null, defaulted: true });
  });

  it("accepts only monitor ids that the host actually reported", () => {
    expect(resolveMonitorSelection([PRIMARY, SECONDARY], PRIMARY.id)).toEqual({
      ok: true,
      monitor: PRIMARY,
      defaulted: false,
    });
    expect(resolveMonitorSelection([PRIMARY, SECONDARY], 999)).toEqual({
      ok: false,
      code: "MONITOR_NOT_FOUND",
      requested: 999,
    });
  });

  it("rejects malformed ids and explicit selections on a host with no reported displays", () => {
    for (const value of [-1, 1.5, "65537", Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(resolveMonitorSelection([PRIMARY], value), String(value)).toMatchObject({
        ok: false,
        code: "MONITOR_INVALID",
      });
    }
    expect(resolveMonitorSelection([], PRIMARY.id)).toMatchObject({ ok: false, code: "MONITOR_UNAVAILABLE" });
  });
});
