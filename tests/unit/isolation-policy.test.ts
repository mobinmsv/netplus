import { describe, expect, it } from "vitest";
import {
  evaluateApplicationKindForIsolation,
  evaluateForegroundInput,
  evaluateHostIsolationLaunch,
  healthFromHelloCapabilities,
  isolationHelloCapabilities,
  parseIsolationHealth,
  requirementForMode,
  summarizeIsolationHealth,
  type IsolationCheck,
  type IsolationHealth,
} from "@netplus/shared";
import {
  evaluateHostLaunchIsolation,
  readHostIsolationHealth,
  requirementFromPolicy,
} from "../../apps/api/src/services/isolation.js";
import { buildWindowsCommandLine, sessionDirectoryPath } from "../../apps/host-agent/src/isolation.js";

const healthyChecks: IsolationCheck[] = [
  { id: "restricted-token", ok: true },
  { id: "job-object", ok: true },
  { id: "session-directory", ok: true },
  { id: "foreground-query", ok: true },
  { id: "appcontainer-boundary", ok: true },
];

function health(overrides: Partial<IsolationHealth> = {}): IsolationHealth {
  return {
    ...summarizeIsolationHealth({
      mode: "restricted",
      platform: "win32 10.0.26100",
      checks: healthyChecks,
      privateDesktop: "not-used",
      fileBoundary: "appcontainer",
      fatalCheckIds: ["restricted-token", "job-object", "session-directory", "foreground-query"],
      now: new Date("2026-12-02T12:00:00Z"),
    }),
    ...overrides,
  };
}

describe("isolation health summarization", () => {
  it("is healthy only when every fatal check passes", () => {
    expect(health().status).toBe("healthy");
    expect(health().code).toBeNull();
  });

  it("fails the profile when a fatal check fails", () => {
    const result = summarizeIsolationHealth({
      mode: "restricted",
      platform: "win32",
      checks: [...healthyChecks, { id: "restricted-token", ok: false, code: "ISOLATION_RESTRICTED_TOKEN_FAILED" }],
      privateDesktop: "not-used",
      fileBoundary: "acl-only",
      fatalCheckIds: ["restricted-token"],
    });
    expect(result.status).toBe("unhealthy");
    expect(result.code).toBe("ISOLATION_RESTRICTED_TOKEN_FAILED");
  });

  it("degrades rather than pretending a non-fatal failure is healthy", () => {
    const result = summarizeIsolationHealth({
      mode: "restricted",
      platform: "win32",
      checks: [...healthyChecks, { id: "appcontainer-api", ok: false, code: "ISOLATION_APPCONTAINER_UNAVAILABLE" }],
      privateDesktop: "not-used",
      fileBoundary: "acl-only",
      fatalCheckIds: ["restricted-token"],
    });
    expect(result.status).toBe("degraded");
    expect(result.code).toBe("ISOLATION_APPCONTAINER_UNAVAILABLE");
  });

  it("reports explicit off as disabled, never healthy", () => {
    const result = summarizeIsolationHealth({
      mode: "off",
      platform: "win32",
      checks: [],
      privateDesktop: "not-used",
      fileBoundary: "none",
      fatalCheckIds: [],
    });
    expect(result.status).toBe("disabled");
  });
});

describe("host isolation launch gate", () => {
  it("allows an explicit off requirement with a degraded flag", () => {
    const decision = evaluateHostIsolationLaunch(null, requirementForMode("off"));
    expect(decision.allowed).toBe(true);
    expect(decision.degraded).toBe(true);
  });

  it("fails closed when the host has not reported health", () => {
    const decision = evaluateHostIsolationLaunch(null, requirementForMode("restricted"));
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("ISOLATION_HOST_UNREPORTED");
  });

  it("refuses a restricted launch when the host is running with isolation off", () => {
    const decision = evaluateHostIsolationLaunch(
      summarizeIsolationHealth({
        mode: "off",
        platform: "win32",
        checks: [],
        privateDesktop: "not-used",
        fileBoundary: "none",
        fatalCheckIds: [],
      }),
      requirementForMode("restricted"),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("ISOLATION_REQUIRED");
  });

  it("propagates the measured unhealthy code", () => {
    const decision = evaluateHostIsolationLaunch(health({ status: "unhealthy", code: "ISOLATION_JOB_OBJECT_FAILED" }), requirementForMode("restricted"));
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("ISOLATION_JOB_OBJECT_FAILED");
  });

  it("rejects a profile mismatch instead of silently downgrading", () => {
    const decision = evaluateHostIsolationLaunch(health({ mode: "restricted" }), requirementForMode("restricted-desktop"));
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("ISOLATION_PROFILE_MISMATCH");
  });

  it("rejects ACL-only file isolation when a real boundary is required", () => {
    const decision = evaluateHostIsolationLaunch(health({ fileBoundary: "acl-only" }), requirementForMode("restricted"));
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("ISOLATION_FILE_BOUNDARY_UNVERIFIED");
  });

  it("allows ACL-only only when the operator explicitly permits it", () => {
    const decision = evaluateHostIsolationLaunch(
      health({ status: "degraded", code: "ISOLATION_FILE_BOUNDARY_UNVERIFIED", fileBoundary: "acl-only" }),
      requirementForMode("restricted", { requireFileBoundary: false }),
    );
    expect(decision.allowed).toBe(true);
    expect(decision.degraded).toBe(true);
  });

  it("requires an enforced private desktop for the strict profile", () => {
    const decision = evaluateHostIsolationLaunch(
      health({ mode: "restricted-desktop", privateDesktop: "not-used" }),
      requirementForMode("restricted-desktop"),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("ISOLATION_PRIVATE_DESKTOP_UNAVAILABLE");
  });

  it("allows a fully healthy restricted profile", () => {
    const decision = evaluateHostIsolationLaunch(health(), requirementForMode("restricted"));
    expect(decision.allowed).toBe(true);
    expect(decision.code).toBe("ISOLATION_OK");
  });

  it("refuses whole-desktop capture under a restricted profile", () => {
    const decision = evaluateApplicationKindForIsolation(requirementForMode("restricted"), "desktop");
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("ISOLATION_DESKTOP_SESSION_UNSUPPORTED");
  });
});

describe("foreground input ownership", () => {
  it("keeps legacy routing when isolation is off", () => {
    expect(evaluateForegroundInput({ mode: "off", expectedPid: 1, targetPid: 2, foregroundPid: 3 }).allowed).toBe(true);
  });

  it("rejects a target window owned by another process", () => {
    const decision = evaluateForegroundInput({ mode: "restricted", expectedPid: 10, targetPid: 11, foregroundPid: 10 });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("INPUT_TARGET_NOT_OWNED");
  });

  it("rejects input when the foreground window belongs to another process", () => {
    const decision = evaluateForegroundInput({ mode: "restricted", expectedPid: 10, targetPid: 10, foregroundPid: 55 });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("INPUT_NOT_FOCUSED");
  });

  it("allows input when the foreground window belongs to the launched process", () => {
    const decision = evaluateForegroundInput({ mode: "restricted", expectedPid: 10, targetPid: 10, foregroundPid: 10 });
    expect(decision.allowed).toBe(true);
  });

  it("rejects unknown process identity", () => {
    const decision = evaluateForegroundInput({ mode: "restricted", expectedPid: null, targetPid: 10, foregroundPid: 10 });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("INPUT_PROCESS_UNKNOWN");
  });
});

describe("health serialization and control-plane gate", () => {
  it("round-trips structured health through hello capability strings", () => {
    const original = health();
    const parsed = healthFromHelloCapabilities(isolationHelloCapabilities(original));
    expect(parsed?.mode).toBe("restricted");
    expect(parsed?.status).toBe("healthy");
    expect(parsed?.fileBoundary).toBe("appcontainer");
  });

  it("rejects malformed persisted health instead of trusting it", () => {
    expect(parseIsolationHealth({ version: 1, mode: "restricted", status: "healthy" })).toBeNull();
    expect(parseIsolationHealth({ version: 2, mode: "restricted" })).toBeNull();
    expect(parseIsolationHealth("healthy")).toBeNull();
  });

  it("prefers structured health over legacy strings", () => {
    const capabilities = {
      reported: ["isolation:off", "isolation-health:disabled"],
      reportedIsolation: health(),
    };
    expect(readHostIsolationHealth(capabilities)?.fileBoundary).toBe("appcontainer");
  });

  it("fails closed when the control plane requires isolation and the host has no report", () => {
    const decision = evaluateHostLaunchIsolation({
      capabilities: {},
      policy: { mode: "restricted", required: true, requireFileBoundary: true },
      appKind: "application",
    });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("ISOLATION_HOST_UNREPORTED");
  });

  it("allows legacy behavior when the control plane does not require isolation", () => {
    const decision = evaluateHostLaunchIsolation({
      capabilities: {},
      policy: { mode: "restricted", required: false, requireFileBoundary: true },
      appKind: "application",
    });
    expect(decision.allowed).toBe(true);
    expect(decision.code).toBe("ISOLATION_NOT_REQUIRED");
  });

  it("accepts a healthy structured report", () => {
    const decision = evaluateHostLaunchIsolation({
      capabilities: { reportedIsolation: health() },
      policy: { mode: "restricted", required: true, requireFileBoundary: true },
      appKind: "application",
    });
    expect(decision.allowed).toBe(true);
  });

  it("maps a disabled policy to an off requirement", () => {
    expect(requirementFromPolicy({ mode: "restricted", required: false, requireFileBoundary: true }).mode).toBe("off");
  });
});

describe("safe path and command-line helpers", () => {
  it("keeps session directories under the configured root", () => {
    const path = sessionDirectoryPath("C:\\NetPlus\\sessions", "session-abc_123");
    expect(path.toLowerCase()).toContain("session-abc_123");
  });

  it("rejects traversal and unsafe ids", () => {
    expect(() => sessionDirectoryPath("C:\\NetPlus\\sessions", "..\\escape")).toThrow(/unsafe path/);
    expect(() => sessionDirectoryPath("C:\\NetPlus\\sessions", "..")).toThrow(/unsafe path/);
    expect(() => sessionDirectoryPath("relative\\root", "session-1")).toThrow(/absolute/);
  });

  it("quotes Windows arguments without invoking a shell", () => {
    expect(buildWindowsCommandLine("C:\\Program Files\\App\\app.exe", ["a b", 'q"uote', ""])).toBe(
      '"C:\\Program Files\\App\\app.exe" "a b" "q\\"uote" ""',
    );
  });
});
