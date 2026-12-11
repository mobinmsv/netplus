import { afterAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { handleWindowsAccountsRequest } from "../../apps/host-agent/src/windows-accounts.js";
import { currentTokenElevation } from "../../apps/host-agent/src/wts-session.js";

/**
 * Opt-in real-Windows local account test.
 *
 * WARNING: when the test process is elevated, this creates a disposable local
 * user (`NPTest_<random>`), optionally joins it to Remote Desktop Users and
 * deletes it again. Run it only on a disposable lab VM — never on production.
 * When unelevated it asserts BLOCKED_PRIVILEGE and performs no mutation.
 *
 *   NETPLUS_WINDOWS_ACCOUNTS=1 pnpm exec vitest run --config vitest.windows.config.ts tests/windows/windows-accounts.test.ts
 */

const RUN = process.platform === "win32" && process.env.NETPLUS_WINDOWS_ACCOUNTS === "1";
const testName = `NPTest_${randomBytes(4).toString("hex")}`;
const testPassword = `Np!${randomBytes(9).toString("base64url")}`;
let createdSid: string | null = null;

describe.skipIf(!RUN)("real Windows local account lifecycle", () => {
  const elevation = RUN ? currentTokenElevation() : null;

  it("lists accounts and reports the real elevation state", () => {
    const result = handleWindowsAccountsRequest({ requestId: "list", action: "list", payload: {} });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (result.ok) {
      expect(result.data.elevated).toBe(elevation?.elevated === true);
      expect(Array.isArray(result.data.accounts)).toBe(true);
      expect((result.data.accounts ?? []).length).toBeGreaterThan(0);
    }
  });

  it("refuses mutation before touching the system when unelevated", () => {
    if (elevation?.elevated) return; // covered by the lifecycle test below
    const result = handleWindowsAccountsRequest({
      requestId: "create",
      action: "create",
      payload: { username: testName, password: testPassword, rdp: false },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("BLOCKED_PRIVILEGE");
  });

  it("creates, verifies, disables and deletes a disposable standard account", () => {
    if (!elevation?.elevated) {
      console.warn("[windows-accounts] process is not elevated; mutations skipped (BLOCKED_PRIVILEGE)");
      return;
    }
    const created = handleWindowsAccountsRequest({
      requestId: "create",
      action: "create",
      payload: { username: testName, password: testPassword, description: "NetPlus disposable test", rdp: true },
    });
    expect(created.ok, JSON.stringify(created)).toBe(true);
    if (!created.ok) return;
    const account = created.data.account;
    expect(account?.username).toBe(testName);
    expect(account?.sid).toMatch(/^S-1-5-/);
    expect(account?.enabled).toBe(true);
    expect(account?.administrators).toBe(false);
    expect(account?.remoteDesktopUsers).toBe(true);
    createdSid = account?.sid ?? null;
    // NetUserAdd alone leaves the account outside Users (no interactive logon).
    // Resolve by SID so the assertion survives localized group names.
    const usersGroupSids = execFileSync(
      "powershell",
      ["-NoProfile", "-Command", "(Get-LocalGroupMember -SID S-1-5-32-545).SID.Value"],
      { encoding: "utf8" },
    );
    expect(usersGroupSids).toContain(account?.sid);

    const listed = handleWindowsAccountsRequest({ requestId: "list", action: "list", payload: {} });
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      const found = listed.data.accounts?.find((entry) => entry.sid === createdSid);
      expect(found, "created account is visible in the list").toBeTruthy();
      expect(found?.administrators).toBe(false);
      expect(found?.remoteDesktopUsers).toBe(true);
    }

    expect(createdSid).toBeTruthy();
    const disabled = handleWindowsAccountsRequest({
      requestId: "disable",
      action: "set-enabled",
      payload: { sid: createdSid!, enabled: false },
    });
    expect(disabled.ok, JSON.stringify(disabled)).toBe(true);
    if (disabled.ok) expect(disabled.data.account?.enabled).toBe(false);

    const deleted = handleWindowsAccountsRequest({
      requestId: "delete",
      action: "delete",
      payload: { sid: createdSid! },
    });
    expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
    if (deleted.ok) createdSid = null;

    const after = handleWindowsAccountsRequest({ requestId: "after", action: "list", payload: {} });
    if (after.ok) expect(after.data.accounts?.some((entry) => entry.username === testName)).toBe(false);
  });

  it("protects the current user from deletion", () => {
    const listed = handleWindowsAccountsRequest({ requestId: "list", action: "list", payload: {} });
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    const current = listed.data.accounts?.find((entry) => entry.protectedReason === "CURRENT_USER");
    if (!current?.sid) return; // account enumeration did not expose the session identity
    const deleted = handleWindowsAccountsRequest({
      requestId: "delete-self",
      action: "delete",
      payload: { sid: current.sid },
    });
    expect(deleted.ok).toBe(false);
    // Unelevated the privilege check runs first; elevated the protection check
    // runs first. Both are correct refusals.
    if (!deleted.ok) expect(["PROTECTED_ACCOUNT", "BLOCKED_PRIVILEGE"]).toContain(deleted.error.code);
  });

  afterAll(() => {
    if (!elevation?.elevated || !createdSid) return;
    handleWindowsAccountsRequest({ requestId: "cleanup", action: "delete", payload: { sid: createdSid } });
  });
});
