import { describe, expect, it } from "vitest";
import {
  evaluateHostIsolationLaunch,
  hasMeasuredAppContainerBoundary,
  requirementForMode,
  summarizeIsolationHealth,
  type IsolationHealth,
} from "@netplus/shared";
import {
  APPCONTAINER_CAPABILITY_SIDS,
  DEFAULT_APPCONTAINER_POLICY,
  appContainerBoundaryValue,
  evaluateAppContainerTokenMeasurement,
  planAppContainer,
  resolveAppContainerPolicy,
  validateAppContainerProfileName,
} from "../../apps/host-agent/src/appcontainer.js";

/**
 * Pure policy/token-planning tests. These run on every platform: no native
 * module is loaded until a launch or measurement function is called.
 */

const WINDOWS = "C:\\Windows";
const SESSION = "C:\\Users\\tester\\AppData\\Local\\Temp\\netplus-iso\\session-1";
const EXE = "C:\\Windows\\System32\\notepad.exe";

function plan(overrides: Record<string, unknown> = {}) {
  return planAppContainer({
    sessionId: "session-1",
    executablePath: EXE,
    sessionDirectory: SESSION,
    systemRoot: WINDOWS,
    ...overrides,
  });
}

describe("AppContainer profile naming", () => {
  it("derives a deterministic, package-safe profile name", () => {
    const first = plan();
    const second = plan();
    expect(first.profileName).toBe(second.profileName);
    expect(first.profileName).toMatch(/^NetPlus\.Session\.[a-f0-9]{16}$/);
    expect(first.profileName.length).toBeLessThanOrEqual(50);
  });

  it("separates different sessions and different executables", () => {
    const a = plan();
    const b = plan({ sessionId: "session-2" });
    const c = plan({ executablePath: "C:\\Windows\\System32\\mspaint.exe" });
    expect(new Set([a.profileName, b.profileName, c.profileName]).size).toBe(3);
  });

  it("rejects unsafe session ids and non-absolute executables", () => {
    expect(() => plan({ sessionId: "../escape" })).toThrowError(/session id/i);
    expect(() => plan({ sessionId: ".." })).toThrowError(/session id/i);
    expect(() => plan({ executablePath: "notepad.exe" })).toThrowError(/absolute/i);
    expect(() => plan({ executablePath: "C:\\Windows\\System32\\%COMSPEC%" })).toThrowError(/absolute|invalid/i);
    expect(() => plan({ executablePath: "C:\\Windows\\System32\\*.exe" })).toThrowError(/invalid/i);
    expect(() => plan({ executablePath: "C:\\Users\\tester\\notepad.exe" })).toThrowError(/app-scoped|unsafe/i);
  });

  it("validates package names before they reach CreateAppContainerProfile", () => {
    expect(validateAppContainerProfileName("NetPlus.Session.0123456789abcdef")).toBe("NetPlus.Session.0123456789abcdef");
    expect(() => validateAppContainerProfileName("has space")).toThrowError(/profile name/i);
    expect(() => validateAppContainerProfileName("NetPlus..Session")).toThrowError(/profile name/i);
    expect(() => validateAppContainerProfileName("NetPlus.Session.")).toThrowError(/profile name/i);
    expect(() => validateAppContainerProfileName(`A${".".repeat(60)}`)).toThrowError(/profile name/i);
    expect(() => validateAppContainerProfileName("../escape")).toThrowError(/profile name/i);
  });
});

describe("AppContainer file boundary plan", () => {
  it("grants write access only to the session directory", () => {
    const result = plan();
    expect(result.writablePaths).toEqual([SESSION]);
    expect(result.sessionDirectory).toBe(SESSION);
    expect(result.workingDirectory).toBe(SESSION);
  });

  it("accepts a working directory inside the session and refuses an escape", () => {
    expect(plan({ workingDirectory: `${SESSION}\\work` }).workingDirectory).toContain("session-1\\work");
    expect(() => plan({ workingDirectory: "C:\\Users\\tester" })).toThrowError(/inside the session/i);
    expect(() => plan({ workingDirectory: `${SESSION}\\..\\..\\escape` })).toThrowError(/inside the session|invalid|unsafe/i);
  });

  it("refuses broad or ambiguous session directories", () => {
    expect(() => plan({ sessionDirectory: "C:\\" })).toThrowError(/unsafe/i);
    expect(() => plan({ sessionDirectory: "C:\\Users" })).toThrowError(/unsafe/i);
    expect(() => plan({ sessionDirectory: "C:\\Users\\tester" })).toThrowError(/unsafe/i);
    expect(() => plan({ sessionDirectory: "C:\\Windows" })).toThrowError(/unsafe/i);
    expect(() => plan({ sessionDirectory: "C:\\Windows\\Temp" })).toThrowError(/unsafe/i);
    expect(() => plan({ sessionDirectory: "C:\\Windows\\System32\\session" })).toThrowError(/unsafe/i);
    expect(() => plan({ sessionDirectory: "C:\\Program Files\\NetPlus\\session" })).toThrowError(/unsafe/i);
    expect(() => plan({ sessionDirectory: "D:\\Users\\tester" })).toThrowError(/unsafe/i);
    expect(() => plan({ sessionDirectory: "\\\\server\\share\\session" })).toThrowError(/UNC|unsupported/i);
    expect(() => plan({ sessionDirectory: "relative\\session" })).toThrowError(/absolute/i);
    expect(() => plan({ sessionDirectory: "C:\\Users\\tester\\AppData\\Local\\Temp\\%TEMP%" })).toThrowError(/invalid|unsafe/i);
  });

  it("lists required read-only system paths without making them writable", () => {
    const result = plan();
    expect(result.readOnlyPaths).toEqual(
      expect.arrayContaining([WINDOWS, `${WINDOWS}\\System32`, "C:\\Windows\\System32"]),
    );
    for (const path of result.readOnlyPaths) {
      expect(result.writablePaths).not.toContain(path);
    }
    expect(result.readOnlyPaths).not.toContain("C:\\Users");
  });

  it("builds a session-scoped environment and never inherits agent secrets", () => {
    const result = plan({
      baseEnvironment: {
        SystemRoot: WINDOWS,
        PATH: "C:\\agent-private-tools;C:\\Windows\\System32",
        SESSION_SECRET: "must-not-leak",
        DATABASE_URL: "postgres://must-not-leak",
        NODE_OPTIONS: "--require evil",
        USERPROFILE: "C:\\Users\\tester",
      },
    });
    expect(result.environment.TEMP?.toLowerCase().startsWith(SESSION.toLowerCase())).toBe(true);
    expect(result.environment.TMP?.toLowerCase().startsWith(SESSION.toLowerCase())).toBe(true);
    expect(result.environment.LOCALAPPDATA?.toLowerCase().startsWith(SESSION.toLowerCase())).toBe(true);
    expect(result.environment.APPDATA?.toLowerCase().startsWith(SESSION.toLowerCase())).toBe(true);
    expect(result.environment.USERPROFILE?.toLowerCase().startsWith(SESSION.toLowerCase())).toBe(true);
    expect(result.environment.PATH).toBe("C:\\Windows\\System32;C:\\Windows");
    expect(result.environment.SESSION_SECRET).toBeUndefined();
    expect(result.environment.DATABASE_URL).toBeUndefined();
    expect(result.environment.NODE_OPTIONS).toBeUndefined();
  });
});

describe("AppContainer capability policy", () => {
  it("grants no capabilities by default", () => {
    const policy = resolveAppContainerPolicy(DEFAULT_APPCONTAINER_POLICY);
    expect(policy.capabilities).toEqual([]);
    const result = plan();
    expect(result.capabilityNames).toEqual([]);
    expect(result.capabilitySids).toEqual([]);
  });

  it("maps only the explicit network allowlist to capability SIDs", () => {
    const result = plan({ policy: { version: 1, capabilities: ["internetClient", "privateNetworkClientServer"] } });
    expect(result.capabilityNames).toEqual(["internetClient", "privateNetworkClientServer"]);
    expect(result.capabilitySids).toEqual([
      APPCONTAINER_CAPABILITY_SIDS.internetClient,
      APPCONTAINER_CAPABILITY_SIDS.privateNetworkClientServer,
    ]);
  });

  it("deduplicates repeated capabilities and rejects unknown names", () => {
    const result = plan({ policy: { version: 1, capabilities: ["internetClient", "internetClient"] } });
    expect(result.capabilityNames).toEqual(["internetClient"]);
    expect(() => plan({ policy: { version: 1, capabilities: ["documentsLibrary" as never] } })).toThrowError(
      /capability/i,
    );
    expect(() => plan({ policy: { version: 2, capabilities: [] } as never })).toThrowError(/version/i);
  });

  it("validates read-only policy paths and never adds them to the writable set", () => {
    const result = plan({ policy: { version: 1, capabilities: [], readOnlyPaths: ["C:\\ProgramData\\NetPlus\\shared"] } });
    expect(result.readOnlyPaths).toContain("C:\\ProgramData\\NetPlus\\shared");
    expect(result.writablePaths).toEqual([SESSION]);
    expect(() => plan({ policy: { version: 1, capabilities: [], readOnlyPaths: ["relative"] } })).toThrowError(
      /absolute/i,
    );
    expect(() => plan({ policy: { version: 1, capabilities: [], readOnlyPaths: ["C:\\Users"] } })).toThrowError(
      /unsafe|broad/i,
    );
  });
});

describe("measured AppContainer boundary", () => {
  it("accepts only a child token whose AppContainer SID matches the profile", () => {
    const sid = "S-1-15-2-1-2-3-4-5-6-7";
    expect(
      evaluateAppContainerTokenMeasurement({
        tokenIsAppContainer: true,
        tokenAppContainerSid: sid,
        expectedAppContainerSid: sid,
      }).ok,
    ).toBe(true);
    expect(
      evaluateAppContainerTokenMeasurement({
        tokenIsAppContainer: false,
        tokenAppContainerSid: sid,
        expectedAppContainerSid: sid,
      }),
    ).toMatchObject({ ok: false, code: "APPCONTAINER_BOUNDARY_UNVERIFIED" });
    expect(
      evaluateAppContainerTokenMeasurement({
        tokenIsAppContainer: true,
        tokenAppContainerSid: "S-1-15-2-9-9",
        expectedAppContainerSid: sid,
      }),
    ).toMatchObject({ ok: false, code: "APPCONTAINER_SID_MISMATCH" });
  });

  it("maps the measured result to the honest file-boundary value", () => {
    expect(appContainerBoundaryValue(true)).toBe("appcontainer");
    expect(appContainerBoundaryValue(false)).toBe("acl-only");
  });

  it("requires a measured check before shared policy trusts an appcontainer label", () => {
    const base = summarizeIsolationHealth({
      mode: "restricted",
      platform: "win32",
      checks: [{ id: "appcontainer-boundary", ok: true }],
      privateDesktop: "not-used",
      fileBoundary: "appcontainer",
      fatalCheckIds: [],
      now: new Date("2026-12-05T00:00:00Z"),
    });
    expect(hasMeasuredAppContainerBoundary(base)).toBe(true);
    expect(
      hasMeasuredAppContainerBoundary({
        ...base,
        checks: [{ id: "appcontainer-boundary", ok: false, code: "APPCONTAINER_BOUNDARY_UNVERIFIED" }],
      } as IsolationHealth),
    ).toBe(false);
    expect(
      hasMeasuredAppContainerBoundary({
        ...base,
        fileBoundary: "acl-only",
      }),
    ).toBe(false);
    expect(
      hasMeasuredAppContainerBoundary({
        ...base,
        checks: [],
        platform: "unknown",
      }),
    ).toBe(true); // legacy hello capability strings carry no structured checks
    expect(
      hasMeasuredAppContainerBoundary({
        ...base,
        checks: [],
      }),
    ).toBe(false); // a structured report that omits the measured check is refused

    const unstructured = {
      ...base,
      checks: [{ id: "restricted-token", ok: true }],
    } as IsolationHealth;
    expect(evaluateHostIsolationLaunch(unstructured, requirementForMode("restricted"))).toMatchObject({
      allowed: false,
      code: "ISOLATION_FILE_BOUNDARY_UNVERIFIED",
    });
  });
});
