import { describe, expect, it } from "vitest";
import {
  AssignmentCreateSchema,
  DEFAULT_APPLICATION_POLICY,
  evaluateApplicationAccess,
  isWithinSchedule,
  mergePolicy,
  type AccessAssignment,
  type AccessApplication,
  type ApplicationPolicy,
} from "@netplus/shared";

const app: AccessApplication = {
  id: "app-a",
  kind: "application",
  enabled: true,
  policy: {
    ...DEFAULT_APPLICATION_POLICY,
    clipboard: "readwrite",
    printing: true,
    fileTransfer: "both",
    allowedChildProcesses: ["child.exe"],
    allowedDirectories: ["C:\\Data"],
    fileSizeLimitMb: 100,
  },
  schedule: null,
};

function allow(principalType: "user" | "group", principalId: string, overrides: Partial<ApplicationPolicy> = {}): AccessAssignment {
  return {
    id: `a-${principalType}-${principalId}`,
    applicationId: "app-a",
    principalType,
    principalId,
    effect: "allow",
    enabled: true,
    policyOverrides: overrides,
  };
}

function deny(principalType: "user" | "group", principalId: string): AccessAssignment {
  return {
    id: `d-${principalType}-${principalId}`,
    applicationId: "app-a",
    principalType,
    principalId,
    effect: "deny",
    enabled: true,
  };
}

describe("deny-by-default application access", () => {
  it("denies an application with no matching assignment", () => {
    const result = evaluateApplicationAccess(app, [], { userId: "user-a", groupIds: [] });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("NO_ALLOW");
  });

  it("allows only direct user assignment for that user", () => {
    const result = evaluateApplicationAccess(app, [allow("user", "user-a")], { userId: "user-a", groupIds: [] });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("ALLOWED");
  });

  it("does not leak another user's assignment", () => {
    const result = evaluateApplicationAccess(
      { ...app, id: "app-b" },
      [allow("user", "user-a")],
      { userId: "user-b", groupIds: [] },
    );
    expect(result.allowed).toBe(false);
  });

  it("allows through group membership", () => {
    const result = evaluateApplicationAccess(app, [allow("group", "g-1")], { userId: "user-a", groupIds: ["g-1"] });
    expect(result.allowed).toBe(true);
  });

  it("explicit deny wins even when a direct user allow exists", () => {
    const result = evaluateApplicationAccess(app, [allow("user", "user-a"), deny("group", "g-1")], {
      userId: "user-a",
      groupIds: ["g-1"],
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("EXPLICIT_DENY");
    expect(result.deniedBy).toContain("d-group-g-1");
  });

  it("denies a disabled application regardless of assignments", () => {
    const result = evaluateApplicationAccess({ ...app, enabled: false }, [allow("user", "user-a")], {
      userId: "user-a",
      groupIds: [],
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("APPLICATION_DISABLED");
  });

  it("ignores disabled assignments", () => {
    const disabled = { ...allow("user", "user-a"), enabled: false };
    const result = evaluateApplicationAccess(app, [disabled], { userId: "user-a", groupIds: [] });
    expect(result.allowed).toBe(false);
  });

  it("denies outside the schedule and allows inside it in the configured timezone", () => {
    const scheduled = { ...app, schedule: { days: [3], start: "08:00", end: "18:00", timezone: "Asia/Tehran" } };
    const inside = new Date("2026-12-02T06:00:00Z"); // Wednesday 09:30 Tehran
    const outside = new Date("2026-12-02T16:00:00Z"); // Wednesday 19:30 Tehran
    expect(isWithinSchedule(scheduled.schedule, inside)).toBe(true);
    expect(evaluateApplicationAccess(scheduled, [allow("user", "user-a")], { userId: "user-a", groupIds: [], now: inside }).allowed).toBe(true);
    expect(evaluateApplicationAccess(scheduled, [allow("user", "user-a")], { userId: "user-a", groupIds: [], now: outside }).reason).toBe("OUTSIDE_SCHEDULE");
  });

  it("supports overnight schedule windows", () => {
    const schedule = { days: [3], start: "22:00", end: "06:00", timezone: "UTC" };
    expect(isWithinSchedule(schedule, new Date("2026-12-02T23:30:00Z"))).toBe(true);
    expect(isWithinSchedule(schedule, new Date("2026-12-02T05:30:00Z"))).toBe(true);
    expect(isWithinSchedule(schedule, new Date("2026-12-02T12:00:00Z"))).toBe(false);
  });
});

describe("policy overrides are monotonic (tighten only)", () => {
  it("never widens a base policy", () => {
    const merged = mergePolicy(
      { ...DEFAULT_APPLICATION_POLICY, clipboard: "read", printing: false, fileSizeLimitMb: 10 },
      { clipboard: "readwrite", printing: true, fileSizeLimitMb: 500 },
    );
    expect(merged.clipboard).toBe("read");
    expect(merged.printing).toBe(false);
    expect(merged.fileSizeLimitMb).toBe(10);
  });

  it("cannot widen capture mode or enable audio", () => {
    const merged = mergePolicy(
      { ...DEFAULT_APPLICATION_POLICY, captureMode: "window", audio: false },
      { captureMode: "desktop", audio: true },
    );
    expect(merged.captureMode).toBe("window");
    expect(merged.audio).toBe(false);
  });

  it("intersects path and child-process allowlists", () => {
    const merged = mergePolicy(
      { ...DEFAULT_APPLICATION_POLICY, allowedDirectories: ["C:\\A", "C:\\B"], allowedChildProcesses: ["a.exe", "b.exe"] },
      { allowedDirectories: ["C:\\B", "C:\\C"], allowedChildProcesses: ["b.exe"] },
    );
    expect(merged.allowedDirectories).toEqual(["C:\\B"]);
    expect(merged.allowedChildProcesses).toEqual(["b.exe"]);
  });

  it("applies allowed assignment overrides to the effective decision", () => {
    const result = evaluateApplicationAccess(
      app,
      [allow("user", "user-a", { clipboard: "read", printing: false, fileTransfer: "upload" })],
      { userId: "user-a", groupIds: [] },
    );
    expect(result.allowed).toBe(true);
    expect(result.policy.clipboard).toBe("read");
    expect(result.policy.printing).toBe(false);
    expect(result.policy.fileTransfer).toBe("upload");
  });

  it("empty assignment overrides do not disable media allowed by the app", () => {
    const mediaApp: AccessApplication = {
      ...app,
      policy: { ...app.policy, webcam: true, audio: true, microphone: true },
    };
    const result = evaluateApplicationAccess(mediaApp, [allow("user", "user-a")], { userId: "user-a", groupIds: [] });
    expect(result.allowed).toBe(true);
    expect(result.policy.webcam).toBe(true);
    expect(result.policy.audio).toBe(true);
    expect(result.policy.microphone).toBe(true);
  });

  it("parses an empty assignment override without injecting false defaults", () => {
    const parsed = AssignmentCreateSchema.parse({
      applicationId: "11111111-1111-4111-8111-111111111111",
      principalType: "user",
      principalId: "22222222-2222-4222-8222-222222222222",
      effect: "allow",
      policyOverrides: {},
    });
    expect(parsed.policyOverrides).toEqual({});
    expect("webcam" in parsed.policyOverrides).toBe(false);
    expect("audio" in parsed.policyOverrides).toBe(false);
  });

  it("a group allow cannot widen a user allow", () => {
    const result = evaluateApplicationAccess(
      app,
      [allow("user", "user-a", { clipboard: "read" }), allow("group", "g-1", { clipboard: "readwrite" })],
      { userId: "user-a", groupIds: ["g-1"] },
    );
    expect(result.policy.clipboard).toBe("read");
  });
});
