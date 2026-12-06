import { describe, expect, it } from "vitest";
import { isWithinWorkingWindows, type WorkingWindow } from "@netplus/shared";

function window(overrides: Partial<WorkingWindow> = {}): WorkingWindow {
  return {
    id: overrides.id ?? "w-1",
    principalType: "organization",
    principalId: null,
    days: [0, 1, 2, 3, 4, 5, 6],
    start: "09:00",
    end: "17:00",
    timezone: "UTC",
    ...overrides,
  };
}

describe("security working hours (SEC-004)", () => {
  it("allows when no window is configured", () => {
    const decision = isWithinWorkingWindows([], new Date("2026-03-02T22:00:00Z"));
    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBe("NO_WINDOWS");
  });

  it("denies outside the window and reports the denying window id", () => {
    const decision = isWithinWorkingWindows([window({ id: "org-1" })], new Date("2026-03-02T18:00:00Z"));
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("OUTSIDE_WINDOW");
    expect(decision.windowId).toBe("org-1");
  });

  it("honours the day list", () => {
    // 2026-03-02 is a Monday (1). A Sunday-only window must deny.
    const decision = isWithinWorkingWindows([window({ days: [0] })], new Date("2026-03-02T10:00:00Z"));
    expect(decision.allowed).toBe(false);
  });

  it("treats windows for the same principal as alternatives (OR)", () => {
    const morning = window({ id: "m", start: "08:00", end: "10:00" });
    const evening = window({ id: "e", start: "18:00", end: "20:00" });
    expect(isWithinWorkingWindows([morning, evening], new Date("2026-03-02T19:00:00Z")).allowed).toBe(true);
  });

  it("requires every principal that has windows to be satisfied (stricter wins)", () => {
    const org = window({ id: "org", start: "08:00", end: "20:00", principalType: "organization", principalId: null });
    const group = window({ id: "grp", start: "12:00", end: "13:00", principalType: "group", principalId: "g-1" });
    expect(isWithinWorkingWindows([org, group], new Date("2026-03-02T10:00:00Z")).allowed).toBe(false);
    expect(isWithinWorkingWindows([org, group], new Date("2026-03-02T12:30:00Z")).allowed).toBe(true);
  });

  it("supports an overnight window", () => {
    const night = window({ start: "22:00", end: "06:00" });
    expect(isWithinWorkingWindows([night], new Date("2026-03-02T23:30:00Z")).allowed).toBe(true);
    expect(isWithinWorkingWindows([night], new Date("2026-03-02T05:30:00Z")).allowed).toBe(true);
    expect(isWithinWorkingWindows([night], new Date("2026-03-02T12:00:00Z")).allowed).toBe(false);
  });

  it("applies the daylight-saving offset change instead of a fixed UTC offset", () => {
    // US DST starts 2026-03-08 02:00 local. 09:00-17:00 New York is 14:00-22:00Z
    // before the switch and 13:00-21:00Z after it.
    const ny = window({ timezone: "America/New_York" });
    expect(isWithinWorkingWindows([ny], new Date("2026-03-04T13:30:00Z")).allowed).toBe(false);
    expect(isWithinWorkingWindows([ny], new Date("2026-03-04T14:30:00Z")).allowed).toBe(true);
    expect(isWithinWorkingWindows([ny], new Date("2026-03-09T13:30:00Z")).allowed).toBe(true);
  });

  it("fails closed on an invalid timezone", () => {
    const decision = isWithinWorkingWindows([window({ timezone: "Mars/Olympus" })], new Date("2026-03-02T10:00:00Z"));
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("OUTSIDE_WINDOW");
  });
});
