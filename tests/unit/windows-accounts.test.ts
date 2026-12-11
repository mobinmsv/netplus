import { describe, expect, it } from "vitest";
import {
  WindowsAccountCreateInputSchema,
  WindowsAccountPayloadSchema,
  isValidWindowsUsername,
  type WindowsAccountSummary,
} from "@netplus/shared";
import {
  groupMembershipFlags,
  mapNetApiStatusForTests,
  protectedAccountReason,
  requiredGroupSids,
} from "../../apps/host-agent/src/windows-accounts.js";
import { parseServerToAgent } from "../../apps/host-agent/src/control-validation.js";

const PASSWORD = "Sup3r-Secret!pw";

describe("Windows local account validation", () => {
  it("accepts normal local usernames and rejects SAM-invalid ones", () => {
    for (const name of ["npuser", "NP_Test-01", "ali.reza", "کاربر"]) {
      expect(isValidWindowsUsername(name), name).toBe(true);
    }
    for (const name of ["", ".", "..", "a\\b", "a/b", "a[b]", "a:b", "a;b", "a|b", "a=b", "a,b", "a+b", "a*b", "a?b", "a<b", "a>b", 'a"b', "a b ", "trail.", "tab\tname", "x".repeat(21)]) {
      expect(isValidWindowsUsername(name), JSON.stringify(name)).toBe(false);
    }
  });

  it("bounds the password and description without echoing the password", () => {
    expect(WindowsAccountCreateInputSchema.safeParse({ username: "npuser", password: "short" }).success).toBe(false);
    expect(WindowsAccountCreateInputSchema.safeParse({ username: "npuser", password: "x".repeat(257) }).success).toBe(false);
    const parsed = WindowsAccountCreateInputSchema.safeParse({ username: "npuser", password: PASSWORD });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.rdp).toBe(false);
    expect(WindowsAccountCreateInputSchema.safeParse({ username: "npuser", password: PASSWORD, description: "x".repeat(257) }).success).toBe(false);
  });

  it("refuses Administrators as a payload field (no arbitrary group write)", () => {
    const withGroup = {
      action: "set-rdp",
      payload: { sid: "S-1-5-21-1-2-3-1001", rdp: true, group: "Administrators" },
    };
    expect(WindowsAccountPayloadSchema.safeParse(withGroup).success).toBe(false);
    const createWithGroup = {
      action: "create",
      payload: { username: "npuser", password: PASSWORD, groups: ["Administrators"] },
    };
    expect(WindowsAccountPayloadSchema.safeParse(createWithGroup).success).toBe(false);
  });

  it("always grants Users (interactive logon) and never Administrators", () => {
    expect(requiredGroupSids(false)).toEqual(["S-1-5-32-545"]);
    expect(requiredGroupSids(true)).toEqual(["S-1-5-32-545", "S-1-5-32-555"]);
    for (const rdp of [false, true]) {
      expect(requiredGroupSids(rdp)).not.toContain("S-1-5-32-544");
    }
  });
});

describe("control-message account validation", () => {
  const validCreate = {
    type: "host.accounts.request",
    requestId: "req-1",
    action: "create",
    payload: { username: "npuser", password: PASSWORD, description: "lab account", rdp: true },
  };

  it("accepts list/create/delete/set-enabled/set-rdp", () => {
    for (const message of [
      { type: "host.accounts.request", requestId: "r1", action: "list", payload: {} },
      validCreate,
      { type: "host.accounts.request", requestId: "r2", action: "delete", payload: { sid: "S-1-5-21-1-2-3-1001" } },
      { type: "host.accounts.request", requestId: "r3", action: "set-enabled", payload: { sid: "S-1-5-21-1-2-3-1001", enabled: false } },
      { type: "host.accounts.request", requestId: "r4", action: "set-rdp", payload: { sid: "S-1-5-21-1-2-3-1001", rdp: true } },
    ]) {
      const parsed = parseServerToAgent(JSON.stringify(message));
      expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    }
  });

  it("rejects bad usernames, short passwords and unknown payload fields", () => {
    for (const payload of [
      { username: "bad/name", password: PASSWORD },
      { username: "npuser", password: "short" },
      { username: "npuser", password: PASSWORD, isAdmin: true },
    ]) {
      const parsed = parseServerToAgent(JSON.stringify({ ...validCreate, payload }));
      expect(parsed.ok).toBe(false);
    }
  });

  it("never includes the password in a rejection reason", () => {
    const parsed = parseServerToAgent(
      JSON.stringify({ ...validCreate, payload: { username: "bad/name", password: PASSWORD } }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.reason).not.toContain(PASSWORD);
      expect(parsed.reason).not.toContain("Sup3r");
    }
  });
});

describe("account protection and group logic", () => {
  const current = "S-1-5-21-1-2-3-1001";

  it("protects the current user, system SIDs, built-in groups, Administrator and Guest", () => {
    expect(protectedAccountReason(current, current)).toBe("CURRENT_USER");
    expect(protectedAccountReason("S-1-5-18", current)).toBe("SYSTEM_ACCOUNT");
    expect(protectedAccountReason("S-1-5-19", current)).toBe("SYSTEM_ACCOUNT");
    expect(protectedAccountReason("S-1-5-20", current)).toBe("SYSTEM_ACCOUNT");
    expect(protectedAccountReason("S-1-5-32-544", current)).toBe("BUILTIN_GROUP");
    expect(protectedAccountReason("S-1-5-21-1-2-3-500", current)).toBe("BUILTIN_ADMINISTRATOR");
    expect(protectedAccountReason("S-1-5-21-1-2-3-501", current)).toBe("BUILTIN_GUEST");
    expect(protectedAccountReason("S-1-5-21-1-2-3-503", current)).toBe("SYSTEM_MANAGED_ACCOUNT");
    expect(protectedAccountReason("S-1-5-21-1-2-3-504", current)).toBe("SYSTEM_MANAGED_ACCOUNT");
    expect(protectedAccountReason("S-1-5-21-1-2-3-1002", current)).toBeNull();
    expect(protectedAccountReason(null, current)).toBe("UNRESOLVED_SID");
  });

  it("maps NetAPI status codes to stable product codes", () => {
    expect(mapNetApiStatusForTests(5)).toBe("BLOCKED_PRIVILEGE");
    expect(mapNetApiStatusForTests(1316)).toBe("ACCOUNT_EXISTS");
    expect(mapNetApiStatusForTests(2224)).toBe("ACCOUNT_EXISTS");
    expect(mapNetApiStatusForTests(1321)).toBe("ACCOUNT_NOT_FOUND");
    expect(mapNetApiStatusForTests(2221)).toBe("ACCOUNT_NOT_FOUND");
    expect(mapNetApiStatusForTests(1325)).toBe("PASSWORD_REJECTED");
    expect(mapNetApiStatusForTests(2245)).toBe("PASSWORD_REJECTED");
    expect(mapNetApiStatusForTests(1373)).toBe("PROTECTED_ACCOUNT");
    expect(mapNetApiStatusForTests(9999)).toBe("ACCOUNT_OPERATION_FAILED");
  });

  it("matches localized group names but ignores unrelated groups", () => {
    expect(groupMembershipFlags(["Administrators", "Users"], "Administrators", "Remote Desktop Users")).toEqual({
      administrators: true,
      remoteDesktopUsers: false,
    });
    expect(groupMembershipFlags(["Administrateurs", "Utilisateurs du Bureau à distance"], "Administrateurs", "Utilisateurs du Bureau à distance")).toEqual({
      administrators: true,
      remoteDesktopUsers: true,
    });
    expect(groupMembershipFlags(["Users"], "Administrators", "Remote Desktop Users")).toEqual({
      administrators: false,
      remoteDesktopUsers: false,
    });
  });

  it("summary contract carries no password field", () => {
    const summary: WindowsAccountSummary = {
      sid: "S-1-5-21-1-2-3-1002",
      username: "npuser",
      domain: "LAB",
      accountType: "local",
      enabled: true,
      description: null,
      local: true,
      groups: [],
      administrators: false,
      remoteDesktopUsers: false,
      sessionIds: [],
      sessionStates: [],
      protectedReason: null,
    };
    expect(JSON.stringify(summary)).not.toContain("password");
  });
});
