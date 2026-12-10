import { describe, expect, it } from "vitest";
import { collectWindowsDiscovery } from "../../apps/host-agent/src/windows-discovery.js";
import { currentUserSid, currentWindowsSessionId } from "../../apps/host-agent/src/wts-session.js";

/**
 * Opt-in real-Windows discovery test (read-only NetAPI/CIM/WTS/registry).
 *
 * Run:
 *   NETPLUS_WINDOWS_DISCOVERY=1 pnpm exec vitest run --config vitest.windows.config.ts tests/windows/windows-discovery.test.ts
 *
 * It never writes to the host and never reads credential material.
 */

const RUN = process.platform === "win32" && process.env.NETPLUS_WINDOWS_DISCOVERY === "1";

describe.skipIf(!RUN)("Windows user/session discovery (real host)", () => {
  it("discovers real local accounts, sessions and honest host capability", () => {
    const report = collectWindowsDiscovery({ includeUsers: true });
    expect(report.capability.accountDiscovery).toBe(true);
    expect(report.capability.localUsers).toBe(true);
    expect(report.users.length).toBeGreaterThan(0);
    expect(report.users.length).toBeLessThanOrEqual(500);
    expect(report.sessions.length).toBeGreaterThan(0);

    const currentSid = currentUserSid();
    expect(currentSid).toBeTruthy();
    const me = report.users.find((user) => user.sid === currentSid);
    expect(me, "the current process user must be discovered by SID").toBeTruthy();
    expect(me!.enabled).toBe(true);
    expect(me!.username.toUpperCase()).toBe(String(process.env.USERNAME ?? me!.username).toUpperCase());

    const guest = report.users.find((user) => user.sid?.endsWith("-501"));
    if (guest) {
      expect(guest.guest).toBe(true);
      expect(guest.remoteSessionEligible).toBe("no");
    }

    const currentSession = report.sessions.find((session) => session.id === currentWindowsSessionId());
    expect(currentSession, "the worker/session table must include the current session").toBeTruthy();
    expect(currentSession!.current).toBe(true);
    expect(currentSession!.userSid).toBe(currentSid);
    expect(me!.sessionIds).toContain(currentWindowsSessionId());
    expect(report.users.filter((user) => user.username.toUpperCase() === me!.username.toUpperCase())).toHaveLength(1);
    // Logon types are account-level; at least the current interactive logon
    // should be attached when CIM exposes the links on this host.
    if (report.users.some((user) => user.logonTypes.length > 0)) {
      expect(me!.logonTypes).toContain("interactive");
    }
    expect(report.capability.sessions.active).toBeGreaterThanOrEqual(1);

    for (const user of report.users) {
      if (user.sid) expect(user.sid).toMatch(/^S-1-5-/);
      expect(user.username.length).toBeGreaterThan(0);
      expect(user.sessionIds.length).toBeLessThanOrEqual(64);
    }
    for (const session of report.sessions) {
      expect(typeof session.id).toBe("number");
      expect(session.state.length).toBeGreaterThan(0);
    }

    // This lab host is Windows 11 Pro: one interactive session, never
    // multi-user RDS capacity inferred from the account count.
    if (report.capability.os.productType === "client") {
      expect(report.capability.independentSessionSupport).toBe("no");
      expect(report.capability.concurrentSessionCapacity).toBe(1);
      expect(report.capability.warnings).toContain("CLIENT_OS_SINGLE_INTERACTIVE_SESSION");
    }
    // A local workgroup host must not claim domain account discovery.
    if (report.capability.domainJoined === false) {
      expect(report.capability.domainUsers).toBe(false);
    }

    const serialized = JSON.stringify(report).toLowerCase();
    expect(serialized).not.toContain("password");
    expect(serialized).not.toContain("ntlm");
    console.log(
      "EVIDENCE_WINDOWS_DISCOVERY",
      JSON.stringify({
        productType: report.capability.os.productType,
        build: report.capability.os.build,
        users: report.users.length,
        sessions: report.sessions.length,
        active: report.capability.sessions.active,
        disconnected: report.capability.sessions.disconnected,
        localUsers: report.capability.localUsers,
        domainUsers: report.capability.domainUsers,
        independentSessionSupport: report.capability.independentSessionSupport,
        capacity: report.capability.concurrentSessionCapacity,
        warnings: report.capability.warnings,
      }),
    );
  }, 60_000);
});
