import { describe, expect, it } from "vitest";
import { evaluateAllocation, type AllocationFacts, type AllocationSession } from "../../apps/api/src/services/multi-user-broker.js";

const sidA = "S-1-5-21-100-200-300-1001";
const sidB = "S-1-5-21-100-200-300-1002";
const appA = "11111111-1111-4111-8111-111111111111";
const appB = "22222222-2222-4222-8222-222222222222";

function facts(overrides: Partial<AllocationFacts> = {}): AllocationFacts {
  return {
    independentSessionSupport: "no",
    concurrentSessionCapacity: 1,
    reportedCapabilities: [],
    activeSessions: [],
    requesterUserId: "user-a",
    requesterSid: sidA,
    applicationId: appA,
    ...overrides,
  };
}

function session(overrides: Partial<AllocationSession> = {}): AllocationSession {
  return { id: "session-1", userId: "user-a", applicationId: appA, windowsSid: sidA, ...overrides };
}

describe("multi-user allocation policy", () => {
  it("allows the first session on a single-session client as a shared console", () => {
    expect(evaluateAllocation(facts())).toEqual({ allow: true, sharedConsole: true });
  });

  it("reuses the same user's live session for the same application (duplicate login)", () => {
    const decision = evaluateAllocation(facts({ activeSessions: [session()] }));
    expect(decision).toEqual({ allow: true, sharedConsole: false, reuseSessionId: "session-1" });
  });

  it("refuses a second interactive application for the same owner on a shared console", () => {
    const decision = evaluateAllocation(
      facts({ activeSessions: [session({ applicationId: appB })] }),
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) expect(decision.code).toBe("HOST_SINGLE_SESSION_IN_USE");
  });

  it("refuses another Windows owner on a shared console", () => {
    const decision = evaluateAllocation(
      facts({ activeSessions: [session({ userId: "user-b", windowsSid: sidB, applicationId: appB })] }),
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) expect(decision.code).toBe("HOST_SINGLE_SESSION_IN_USE");
  });

  it("treats a legacy active session without a SID as another owner", () => {
    const decision = evaluateAllocation(
      facts({ activeSessions: [session({ userId: "legacy-user", windowsSid: null, applicationId: appB })] }),
    );
    expect(decision.allow).toBe(false);
  });

  it("never shares a Server administrative-session host without a per-user worker", () => {
    const decision = evaluateAllocation(facts({ independentSessionSupport: "limited", concurrentSessionCapacity: 2 }));
    expect(decision.allow).toBe(false);
    if (!decision.allow) expect(decision.code).toBe("MULTI_USER_WORKER_UNAVAILABLE");
  });

  it("refuses a second RDS session when the agent does not advertise a per-user worker", () => {
    const decision = evaluateAllocation(
      facts({
        independentSessionSupport: "yes",
        concurrentSessionCapacity: "unknown",
        activeSessions: [session({ userId: "user-b", windowsSid: sidB, applicationId: appB })],
      }),
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) expect(decision.code).toBe("MULTI_USER_WORKER_UNAVAILABLE");
  });

  it("allows independent RDS sessions only with a worker and within a numeric capacity", () => {
    const worker = ["multi-session-worker"];
    const first = evaluateAllocation(
      facts({ independentSessionSupport: "yes", concurrentSessionCapacity: 2, reportedCapabilities: worker }),
    );
    expect(first).toEqual({ allow: true, sharedConsole: false });

    const second = evaluateAllocation(
      facts({
        independentSessionSupport: "yes",
        concurrentSessionCapacity: 2,
        reportedCapabilities: worker,
        activeSessions: [session({ userId: "user-b", windowsSid: sidB })],
      }),
    );
    expect(second.allow).toBe(true);

    const exhausted = evaluateAllocation(
      facts({
        independentSessionSupport: "yes",
        concurrentSessionCapacity: 2,
        reportedCapabilities: worker,
        activeSessions: [
          session({ id: "session-b", userId: "user-b", windowsSid: sidB, applicationId: appB }),
          session({
            id: "session-c",
            userId: "user-c",
            windowsSid: "S-1-5-21-100-200-300-1003",
            applicationId: "33333333-3333-4333-8333-333333333333",
          }),
        ],
      }),
    );
    expect(exhausted.allow).toBe(false);
    if (!exhausted.allow) expect(exhausted.code).toBe("HOST_CAPACITY_EXHAUSTED");
  });

  it("permits an RDS session with unknown CAL capacity rather than inventing a number", () => {
    const decision = evaluateAllocation(
      facts({
        independentSessionSupport: "yes",
        concurrentSessionCapacity: "unknown",
        reportedCapabilities: ["multi-session-worker"],
        activeSessions: [session({ userId: "user-b", windowsSid: sidB })],
      }),
    );
    expect(decision.allow).toBe(true);
  });

  it("fails closed when the host capability is unknown", () => {
    const decision = evaluateAllocation(facts({ independentSessionSupport: "unknown", concurrentSessionCapacity: "unknown" }));
    expect(decision.allow).toBe(false);
    if (!decision.allow) expect(decision.code).toBe("HOST_CAPABILITY_UNKNOWN");
  });

  it("compares SIDs case-insensitively", () => {
    const decision = evaluateAllocation(
      facts({ activeSessions: [session({ windowsSid: sidA.toLowerCase() })] }),
    );
    expect(decision).toEqual({ allow: true, sharedConsole: false, reuseSessionId: "session-1" });
  });
});
