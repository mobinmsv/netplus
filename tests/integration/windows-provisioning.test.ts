import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createTestServer, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FakeAgent } from "../helpers/fake-agent.js";
import { hashPassword } from "../../apps/api/src/lib/crypto.js";
import { findLaunchReadyWindowsAccount } from "../../apps/api/src/services/windows-provisioning.js";

const PASSWORD = "WinPass!2026";

describe("automatic Windows account provisioning lifecycle", () => {
  let server: TestServer;
  let admin: TestClient;
  let userRoleId: string;
  const agents: FakeAgent[] = [];

  async function enroll(name: string): Promise<FakeAgent> {
    const agent = await FakeAgent.enroll(admin, server.baseUrl, name);
    agents.push(agent);
    return agent;
  }

  afterEach(async () => {
    for (const agent of agents.splice(0)) await agent.close().catch(() => undefined);
    // Wait until the hub observes the disconnect so the next test is isolated.
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    userRoleId = roles.data.roles.find((role) => role.key === "user")!.id;
  });

  afterAll(async () => {
    await server?.close();
  });

  it("creates a matching Windows account with the initial portal password and lists its status", async () => {
    const agent = await enroll("WIN-CREATE");
    const password = "Create!Pass2026";
    const response = await admin.post<{
      id: string;
      windowsAccounts: { hostId: string; username: string; sid: string }[];
    }>("/api/v1/admin/users", {
      email: "wp.create@test.local",
      username: "wpcreate",
      displayName: "WP Create",
      password,
      roleId: userRoleId,
      groupIds: [],
      status: "active",
    });
    expect(response.status, JSON.stringify(response.data)).toBe(201);
    expect(response.data.windowsAccounts).toHaveLength(1);
    expect(response.data.windowsAccounts[0]!.hostId).toBe(agent.hostId);
    expect(response.data.windowsAccounts[0]!.username).toBe("wpcreate");
    expect(JSON.stringify(response.data)).not.toContain(password);

    const create = agent.accountsRequests.find((request) => request.action === "create");
    expect(create).toBeDefined();
    expect(create!.payload).toMatchObject({ username: "wpcreate", password, rdp: true });

    const accountRows = await server.db.query<{
      windows_username: string;
      sid: string;
      domain: string | null;
      disabled_desired: boolean;
      synced_password_version: number;
    }>("SELECT windows_username, sid, domain, disabled_desired, synced_password_version FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2", [
      response.data.id,
      agent.hostId,
    ]);
    expect(accountRows.rows[0]).toMatchObject({
      windows_username: "wpcreate",
      disabled_desired: false,
      synced_password_version: 1,
    });
    expect(accountRows.rows[0]!.sid).toMatch(/^S-1-5-21-/);

    const audit = await server.db.query<{ detail: string }>(
      "SELECT detail::text AS detail FROM audit_events WHERE action='user.created' AND object_id=$1",
      [response.data.id],
    );
    expect(audit.rows[0]?.detail).toBeTruthy();
    expect(audit.rows[0]!.detail).not.toContain(password);

    const detail = await admin.get<{
      user: {
        windowsPasswordVersion: number;
        windowsAccounts: { hostId: string; hostName: string; synced: boolean; disabledDesired: boolean }[];
      };
    }>(`/api/v1/admin/users/${response.data.id}`);
    expect(detail.status).toBe(200);
    expect(detail.data.user.windowsPasswordVersion).toBe(1);
    expect(detail.data.user.windowsAccounts).toHaveLength(1);
    expect(detail.data.user.windowsAccounts[0]).toMatchObject({
      hostId: agent.hostId,
      synced: true,
      disabledDesired: false,
    });

    const list = await admin.get<{ users: { id: string; windowsAccounts: { hostId: string }[] }[] }>(
      "/api/v1/admin/users?pageSize=100",
    );
    const listed = list.data.users.find((user) => user.id === response.data.id);
    expect(listed?.windowsAccounts[0]?.hostId).toBe(agent.hostId);
  });

  it("fails closed when no eligible host is available and leaves no portal user", async () => {
    const response = await admin.post<{ error?: { code?: string } }>("/api/v1/admin/users", {
      email: "wp.nohost@test.local",
      username: "wpnohost",
      displayName: "No Host",
      password: PASSWORD,
      roleId: userRoleId,
      groupIds: [],
      status: "active",
    });
    expect(response.status).toBe(409);
    expect(response.data.error?.code).toBe("WINDOWS_HOST_UNAVAILABLE");
    const row = await server.db.query("SELECT 1 FROM users WHERE username=$1", ["wp.nohost"]);
    expect(row.rowCount).toBe(0);
  });

  it("rolls back created Windows accounts and the portal user when any eligible host fails", async () => {
    const first = await enroll("WIN-ROLL-A");
    const second = await enroll("WIN-ROLL-B");
    second.accountsHandler = (message) =>
      message.action === "create"
        ? {
            type: "host.accounts.result",
            requestId: message.requestId,
            ok: false,
            error: { code: "ACCOUNT_EXISTS", message: "Preexisting local account" },
          }
        : { type: "host.accounts.result", requestId: message.requestId, ok: true, data: { elevated: true } };
    const response = await admin.post<{ error?: { code?: string } }>("/api/v1/admin/users", {
      email: "wp.rollback@test.local",
      username: "wprollback",
      displayName: "Rollback",
      password: PASSWORD,
      roleId: userRoleId,
      groupIds: [],
      status: "active",
    });
    expect(response.status).toBe(409);
    expect(response.data.error?.code).toBe("WINDOWS_ACCOUNT_EXISTS");
    const created = first.accountsRequests.find((request) => request.action === "create");
    expect(created).toBeDefined();
    const deletion = first.accountsRequests.find((request) => request.action === "delete");
    expect(deletion).toBeDefined();
    expect(deletion!.payload).toMatchObject({ sid: expect.stringMatching(/^S-1-5-21-/) });
    const users = await server.db.query("SELECT 1 FROM users WHERE username=$1", ["wp.rollback"]);
    expect(users.rowCount).toBe(0);
    const accounts = await server.db.query(
      "SELECT 1 FROM user_windows_accounts WHERE host_id IN ($1,$2)",
      [first.hostId, second.hostId],
    );
    expect(accounts.rowCount).toBe(0);
  });

  it("syncs password change, admin reset, suspend, reactivate and delete without leaking secrets", async () => {
    const agent = await enroll("WIN-LIFE");
    const created = await admin.post<{ id: string }>("/api/v1/admin/users", {
      email: "wp.life@test.local",
      username: "wplife",
      displayName: "WP Life",
      password: "Life!Pass2026",
      roleId: userRoleId,
      groupIds: [],
      status: "active",
    });
    expect(created.status).toBe(201);
    const userId = created.data.id;
    const user = new TestClient(server.baseUrl);
    expect((await user.login("wp.life@test.local", "Life!Pass2026")).status).toBe(200);

    const changed = await user.post<{ windowsSync?: { synced: number } }>("/api/v1/auth/change-password", {
      currentPassword: "Life!Pass2026",
      newPassword: "Life!Pass2027",
    });
    expect(changed.status, JSON.stringify(changed.data)).toBe(200);
    expect(changed.data.windowsSync?.synced).toBe(1);
    expect(agent.accountsRequests.at(-1)).toMatchObject({
      action: "set-password",
      payload: { password: "Life!Pass2027" },
    });
    let versions = await server.db.query<{ windows_password_version: number; synced_password_version: number }>(
      `SELECT u.windows_password_version, a.synced_password_version
         FROM users u JOIN user_windows_accounts a ON a.user_id=u.id
        WHERE u.id=$1 AND a.host_id=$2`,
      [userId, agent.hostId],
    );
    expect(versions.rows[0]).toEqual({ windows_password_version: 2, synced_password_version: 2 });

    const reset = await admin.post<{ temporaryPassword: string; windowsSync: { synced: number } }>(
      `/api/v1/admin/users/${userId}/reset-password`,
      {},
    );
    expect(reset.status, JSON.stringify(reset.data)).toBe(200);
    expect(reset.data.windowsSync.synced).toBe(1);
    const temporaryPassword = reset.data.temporaryPassword;
    expect(agent.accountsRequests.at(-1)).toMatchObject({
      action: "set-password",
      payload: { password: temporaryPassword },
    });
    versions = await server.db.query<{ windows_password_version: number; synced_password_version: number }>(
      `SELECT u.windows_password_version, a.synced_password_version
         FROM users u JOIN user_windows_accounts a ON a.user_id=u.id
        WHERE u.id=$1 AND a.host_id=$2`,
      [userId, agent.hostId],
    );
    expect(versions.rows[0]).toEqual({ windows_password_version: 3, synced_password_version: 3 });

    const suspended = await admin.patch<{ windowsSync?: { synced: number } }>(`/api/v1/admin/users/${userId}`, {
      status: "suspended",
    });
    expect(suspended.status).toBe(200);
    expect(suspended.data.windowsSync?.synced).toBe(1);
    expect(agent.accountsRequests.at(-1)).toMatchObject({
      action: "set-enabled",
      payload: { enabled: false },
    });
    let disabled = await server.db.query<{ disabled_desired: boolean }>(
      "SELECT disabled_desired FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2",
      [userId, agent.hostId],
    );
    expect(disabled.rows[0]?.disabled_desired).toBe(true);

    const reactivated = await admin.patch(`/api/v1/admin/users/${userId}`, { status: "active" });
    expect(reactivated.status).toBe(200);
    expect(agent.accountsRequests.at(-1)).toMatchObject({
      action: "set-enabled",
      payload: { enabled: true },
    });
    disabled = await server.db.query<{ disabled_desired: boolean }>(
      "SELECT disabled_desired FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2",
      [userId, agent.hostId],
    );
    expect(disabled.rows[0]?.disabled_desired).toBe(false);

    const removed = await admin.delete(`/api/v1/admin/users/${userId}`);
    expect(removed.status).toBe(200);
    expect(agent.accountsRequests.at(-1)).toMatchObject({
      action: "set-enabled",
      payload: { enabled: false },
    });

    const audits = await server.db.query<{ detail: string }>(
      "SELECT detail::text AS detail FROM audit_events WHERE object_id=$1",
      [userId],
    );
    for (const row of audits.rows) {
      expect(row.detail).not.toContain("Life!Pass2027");
      expect(row.detail).not.toContain(temporaryPassword);
    }
  });

  it("reconciles missing host accounts and pending password versions on login", async () => {
    const hostA = await enroll("WIN-LOGIN-A");
    const created = await admin.post<{ id: string }>("/api/v1/admin/users", {
      email: "wp.login@test.local",
      username: "wplogin",
      displayName: "WP Login",
      password: "Login!Pass2026",
      roleId: userRoleId,
      groupIds: [],
      status: "active",
    });
    expect(created.status).toBe(201);
    const userId = created.data.id;
    // A second host joins after creation and a password version bump is pending.
    const hostB = await enroll("WIN-LOGIN-B");
    await server.db.query("UPDATE users SET windows_password_version = 2 WHERE id=$1", [userId]);
    await server.db.query("UPDATE user_windows_accounts SET synced_password_version = 1 WHERE user_id=$1", [userId]);

    const user = new TestClient(server.baseUrl);
    const login = await user.post<{ windowsSync?: { synced: number; failed: unknown[] } }>(
      "/api/v1/auth/login",
      { identifier: "wp.login@test.local", password: "Login!Pass2026" },
    );
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    expect(login.data.windowsSync).toEqual({ synced: 2, failed: [] });
    expect(hostA.accountsRequests.at(-1)).toMatchObject({
      action: "set-password",
      payload: { password: "Login!Pass2026" },
    });
    expect(hostB.accountsRequests.at(-1)).toMatchObject({
      action: "create",
      payload: { username: "wplogin", password: "Login!Pass2026", rdp: true },
    });
    const rows = await server.db.query<{ host_id: string; synced_password_version: number }>(
      "SELECT host_id, synced_password_version FROM user_windows_accounts WHERE user_id=$1",
      [userId],
    );
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows.every((row) => row.synced_password_version === 2)).toBe(true);
  });

  it("adopts a matching legacy identity on login but never takes over an unlinked local account", async () => {
    const agent = await enroll("WIN-LEGACY");
    const orgId = server.orgId;
    const sid = "S-1-5-21-777777-888888-999999-1001";
    const insertUser = async (email: string, username: string): Promise<string> => {
      const row = await server.db.query<{ id: string }>(
        `INSERT INTO users (org_id, email, username, display_name, password_hash, status, must_change_password)
         VALUES ($1,$2,$3,$4,$5,'active',false) RETURNING id`,
        [orgId, email, username, username, await hashPassword(PASSWORD)],
      );
      const id = row.rows[0]!.id;
      await server.db.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)", [id, userRoleId]);
      return id;
    };

    const adoptedId = await insertUser("wp.legacy@test.local", "wplegacy");
    await server.db.query(
      `INSERT INTO windows_identities (org_id, user_id, sid, username, domain, provider, source, disabled)
       VALUES ($1,$2,$3,'wplegacy','TEST','windows-logon','manual',false)`,
      [orgId, adoptedId, sid],
    );
    agent.accountsHandler = (message) => {
      if (message.action === "create") {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: false,
          error: { code: "ACCOUNT_EXISTS", message: "A local account with this name already exists" },
        };
      }
      if (message.action === "list") {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: {
            elevated: true,
            accounts: [
              {
                sid,
                username: "wplegacy",
                domain: "TEST",
                accountType: "local",
                enabled: true,
                description: null,
                local: true,
                groups: ["Users", "Remote Desktop Users"],
                administrators: false,
                remoteDesktopUsers: true,
                sessionIds: [],
                sessionStates: [],
                protectedReason: null,
              },
            ],
          },
        };
      }
      return { type: "host.accounts.result", requestId: message.requestId, ok: true, data: { elevated: true } };
    };
    const legacyUser = new TestClient(server.baseUrl);
    const legacyLogin = await legacyUser.login("wp.legacy@test.local", PASSWORD);
    expect(legacyLogin.status, JSON.stringify(legacyLogin.data)).toBe(200);
    expect(agent.accountsRequests.some((request) => request.action === "set-password")).toBe(true);
    const adopted = await server.db.query<{ sid: string; synced_password_version: number }>(
      "SELECT sid, synced_password_version FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2",
      [adoptedId, agent.hostId],
    );
    expect(adopted.rows[0]).toEqual({ sid, synced_password_version: 1 });

    // An unrelated pre-existing local account with no legacy identity is left untouched.
    const unlinkedId = await insertUser("wp.unlinked@test.local", "wpunlinked");
    const unlinkedUser = new TestClient(server.baseUrl);
    const unlinkedLogin = await unlinkedUser.login("wp.unlinked@test.local", PASSWORD);
    expect(unlinkedLogin.status, JSON.stringify(unlinkedLogin.data)).toBe(200);
    const rows = await server.db.query(
      "SELECT 1 FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2",
      [unlinkedId, agent.hostId],
    );
    expect(rows.rowCount).toBe(0);
    const failedAudit = await server.db.query(
      "SELECT 1 FROM audit_events WHERE action='user.windows_sync_failed' AND object_id=$1",
      [unlinkedId],
    );
    expect(failedAudit.rowCount).toBeGreaterThan(0);
  });

  it("links an existing local Windows account to a portal user, syncs its password on next login and unlinks", async () => {
    const agent = await enroll("WIN-LINK");
    const sid = "S-1-5-21-1594837261-1229612363-3615011590-1017";
    let localEnabled = false;
    let localRdp = false;
    agent.accountsHandler = (message) => {
      if (message.action === "list") {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: {
            elevated: true,
            accounts: [
              {
                sid,
                username: "demouser",
                domain: "TEST",
                accountType: "local",
                enabled: localEnabled,
                description: "NetPlus portal user (Demo User)",
                local: true,
                groups: localRdp ? ["Users", "Remote Desktop Users"] : ["Users"],
                administrators: false,
                remoteDesktopUsers: localRdp,
                sessionIds: [],
                sessionStates: [],
                protectedReason: null,
              },
            ],
          },
        };
      }
      if (message.action === "set-enabled") {
        localEnabled = message.payload.enabled;
      }
      if (message.action === "set-rdp") {
        localRdp = message.payload.rdp;
      }
      return { type: "host.accounts.result", requestId: message.requestId, ok: true, data: { elevated: true } };
    };
    const adminRow = await server.db.query<{ id: string }>("SELECT id FROM users WHERE username=$1", ["admin"]);
    const adminId = adminRow.rows[0]!.id;

    const linked = await admin.post<{
      account: { hostId: string; hostName: string; username: string; sid: string; synced: boolean; syncedPasswordVersion: number };
    }>(`/api/v1/admin/users/${adminId}/windows-accounts`, { hostId: agent.hostId, sid });
    expect(linked.status, JSON.stringify(linked.data)).toBe(200);
    expect(linked.data.account).toMatchObject({
      hostId: agent.hostId,
      hostName: "WIN-LINK",
      username: "demouser",
      sid,
      synced: false,
      syncedPasswordVersion: 0,
    });
    expect(localEnabled).toBe(true);
    expect(localRdp).toBe(true);

    let row = await server.db.query<{
      windows_username: string;
      sid: string;
      synced_password_version: number;
      last_synced_at: Date | null;
    }>(
      `SELECT windows_username, sid, synced_password_version, last_synced_at
         FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2`,
      [adminId, agent.hostId],
    );
    expect(row.rows[0]).toMatchObject({
      windows_username: "demouser",
      sid,
      synced_password_version: 0,
      last_synced_at: null,
    });
    expect(await findLaunchReadyWindowsAccount(server.db, adminId, agent.hostId)).toBeNull();

    const listedAccounts = await admin.get<{
      accounts: Array<{ username: string; linkedUser: { id: string; username: string; displayName: string } | null }>;
    }>(`/api/v1/admin/hosts/${agent.hostId}/windows-accounts`);
    expect(listedAccounts.status, JSON.stringify(listedAccounts.data)).toBe(200);
    expect(listedAccounts.data.accounts.find((account) => account.username === "demouser")?.linkedUser).toEqual({
      id: adminId,
      username: "admin",
      displayName: expect.any(String),
    });

    const audit = await server.db.query("SELECT 1 FROM audit_events WHERE action='user.windows_account_linked' AND object_id=$1", [
      adminId,
    ]);
    expect(audit.rowCount).toBe(1);

    // The next password-bearing login pushes the portal password to the linked local account.
    const relogin = new TestClient(server.baseUrl);
    const login = await relogin.login(server.adminUsername, server.adminPassword);
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    expect(agent.accountsRequests.at(-1)).toMatchObject({
      action: "set-password",
      payload: { sid, password: server.adminPassword },
    });
    row = await server.db.query(
      `SELECT windows_username, sid, synced_password_version, last_synced_at
         FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2`,
      [adminId, agent.hostId],
    );
    expect(row.rows[0]?.synced_password_version).toBe(1);
    expect(row.rows[0]?.last_synced_at).not.toBeNull();
    expect(await findLaunchReadyWindowsAccount(server.db, adminId, agent.hostId)).toMatchObject({
      username: "demouser",
      sid,
      domain: "TEST",
    });

    // The relogin must not have created a second account with the portal username.
    expect(agent.accountsRequests.some((request) => request.action === "create")).toBe(false);

    const removed = await admin.delete(`/api/v1/admin/users/${adminId}/windows-accounts/${agent.hostId}`);
    expect(removed.status, JSON.stringify(removed.data)).toBe(200);
    const gone = await server.db.query("SELECT 1 FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2", [
      adminId,
      agent.hostId,
    ]);
    expect(gone.rowCount).toBe(0);
    expect(agent.accountsRequests.some((request) => request.action === "delete")).toBe(false);
    const unlinkAudit = await server.db.query(
      "SELECT 1 FROM audit_events WHERE action='user.windows_account_unlinked' AND object_id=$1",
      [adminId],
    );
    expect(unlinkAudit.rowCount).toBe(1);
  });

  it("refuses linking protected, unknown, domain and already-linked accounts and checks permissions", async () => {
    const agent = await enroll("WIN-LINK-SAFE");
    const protectedSid = "S-1-5-21-1-2-3-500";
    const localSid = "S-1-5-21-1-2-3-1002";
    const secondSid = "S-1-5-21-1-2-3-1003";
    const domainSid = "S-1-5-21-9-9-9-1004";
    const summary = (sid: string, username: string, overrides: Record<string, unknown> = {}) => ({
      sid,
      username,
      domain: "TEST",
      accountType: "local",
      enabled: true,
      description: null,
      local: true,
      groups: ["Users", "Remote Desktop Users"],
      administrators: false,
      remoteDesktopUsers: true,
      sessionIds: [],
      sessionStates: [],
      protectedReason: null,
      ...overrides,
    });
    agent.accountsHandler = (message) => {
      if (message.action === "list") {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: {
            elevated: true,
            accounts: [
              summary(protectedSid, "Administrator", {
                enabled: false,
                remoteDesktopUsers: false,
                protectedReason: "BUILTIN_ADMINISTRATOR",
              }),
              summary(localSid, "demouser"),
              summary(secondSid, "demouser2"),
              summary(domainSid, "CORP\\contractor", { local: false, accountType: "domain", domain: "CORP" }),
            ],
          },
        };
      }
      if (message.action === "create") {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: false,
          error: { code: "ACCOUNT_EXISTS", message: "A local account with this name already exists" },
        };
      }
      return { type: "host.accounts.result", requestId: message.requestId, ok: true, data: { elevated: true } };
    };
    const adminRow = await server.db.query<{ id: string }>("SELECT id FROM users WHERE username=$1", ["admin"]);
    const adminId = adminRow.rows[0]!.id;

    const protectedLink = await admin.post<{ error: { code: string } }>(
      `/api/v1/admin/users/${adminId}/windows-accounts`,
      { hostId: agent.hostId, sid: protectedSid },
    );
    expect(protectedLink.status).toBe(409);
    expect(protectedLink.data.error.code).toBe("WINDOWS_ACCOUNT_PROTECTED");
    const unknownLink = await admin.post<{ error: { code: string } }>(
      `/api/v1/admin/users/${adminId}/windows-accounts`,
      { hostId: agent.hostId, sid: "S-1-5-21-1-2-3-9999" },
    );
    expect(unknownLink.status).toBe(404);
    const domainLink = await admin.post<{ error: { code: string } }>(
      `/api/v1/admin/users/${adminId}/windows-accounts`,
      { hostId: agent.hostId, sid: domainSid },
    );
    expect(domainLink.status).toBe(400);
    expect(domainLink.data.error.code).toBe("WINDOWS_ACCOUNT_NOT_LOCAL");
    const unlinked = await server.db.query(
      "SELECT 1 FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2",
      [adminId, agent.hostId],
    );
    expect(unlinked.rowCount).toBe(0);
    expect(agent.accountsRequests.some((request) => request.action === "set-enabled")).toBe(false);
    expect(agent.accountsRequests.some((request) => request.action === "set-rdp")).toBe(false);

    const wrongHost = await admin.post<{ error: { code: string } }>(
      `/api/v1/admin/users/${adminId}/windows-accounts`,
      { hostId: "11111111-1111-4111-8111-111111111111", sid: localSid },
    );
    expect(wrongHost.status).toBe(404);

    // A plain portal user without users.write cannot use the link API.
    const plainRow = await server.db.query<{ id: string }>(
      `INSERT INTO users (org_id, email, username, display_name, password_hash, status, must_change_password)
       VALUES ($1,$2,$3,$4,$5,'active',false) RETURNING id`,
      [server.orgId, "wp.plain@test.local", "wpplain", "Plain", await hashPassword(PASSWORD)],
    );
    const plainId = plainRow.rows[0]!.id;
    await server.db.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)", [plainId, userRoleId]);
    const plain = new TestClient(server.baseUrl);
    expect((await plain.login("wp.plain@test.local", PASSWORD)).status).toBe(200);
    const forbiddenLink = await plain.post(`/api/v1/admin/users/${adminId}/windows-accounts`, {
      hostId: agent.hostId,
      sid: localSid,
    });
    expect(forbiddenLink.status).toBe(403);

    const first = await admin.post(`/api/v1/admin/users/${adminId}/windows-accounts`, {
      hostId: agent.hostId,
      sid: localSid,
    });
    expect(first.status).toBe(200);
    const same = await admin.post(`/api/v1/admin/users/${adminId}/windows-accounts`, {
      hostId: agent.hostId,
      sid: localSid,
    });
    expect(same.status).toBe(200);
    const conflictLink = await admin.post<{ error: { code: string } }>(
      `/api/v1/admin/users/${adminId}/windows-accounts`,
      { hostId: agent.hostId, sid: secondSid },
    );
    expect(conflictLink.status).toBe(409);
    expect(conflictLink.data.error.code).toBe("WINDOWS_ACCOUNT_ALREADY_LINKED");
    const removed = await admin.delete(`/api/v1/admin/users/${adminId}/windows-accounts/${agent.hostId}`);
    expect(removed.status).toBe(200);
    const missing = await admin.delete(`/api/v1/admin/users/${adminId}/windows-accounts/${agent.hostId}`);
    expect(missing.status).toBe(404);
  });

  it("adopts a pre-existing local account during user creation only with explicit opt-in", async () => {
    const agent = await enroll("WIN-CREATE-ADOPT");
    const sid = "S-1-5-21-1-2-3-1025";
    const requests: Array<{ action: string; payload: Record<string, unknown> }> = [];
    agent.accountsHandler = (message) => {
      requests.push({ action: message.action, payload: message.payload as Record<string, unknown> });
      if (message.action === "list") {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: {
            elevated: true,
            accounts: [
              {
                sid,
                username: "demoadopt",
                domain: "TEST",
                accountType: "local",
                enabled: true,
                description: "NetPlus portal user (Old)",
                local: true,
                groups: ["Users"],
                administrators: false,
                remoteDesktopUsers: false,
                sessionIds: [],
                sessionStates: [],
                protectedReason: null,
              },
            ],
          },
        };
      }
      if (message.action === "create") {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: false,
          error: { code: "ACCOUNT_EXISTS", message: "A local account with this name already exists" },
        };
      }
      return { type: "host.accounts.result", requestId: message.requestId, ok: true, data: { elevated: true } };
    };

    // Without explicit opt-in the existing local account is never taken over.
    const noOptIn = await admin.post<{ error?: { code?: string } }>("/api/v1/admin/users", {
      email: "wp.adopt.no@test.local",
      username: "demoadopt",
      displayName: "Adopt No",
      password: PASSWORD,
      roleId: userRoleId,
      groupIds: [],
      status: "active",
    });
    expect(noOptIn.status).toBe(409);
    expect(noOptIn.data.error?.code).toBe("WINDOWS_ACCOUNT_EXISTS");
    const absent = await server.db.query("SELECT 1 FROM users WHERE username=$1", ["wp.adopt.no"]);
    expect(absent.rowCount).toBe(0);

    const adopted = await admin.post<{ id: string; windowsAccounts: Array<{ username: string; sid: string }> }>(
      "/api/v1/admin/users",
      {
        email: "wp.adopt@test.local",
        username: "demoadopt",
        displayName: "Adopt Yes",
        password: PASSWORD,
        roleId: userRoleId,
        groupIds: [],
        status: "active",
        linkExistingWindowsAccount: true,
      },
    );
    expect(adopted.status, JSON.stringify(adopted.data)).toBe(201);
    expect(adopted.data.windowsAccounts).toEqual([expect.objectContaining({ username: "demoadopt", sid })]);
    expect(requests.some((request) => request.action === "set-rdp" && request.payload.rdp === true && request.payload.sid === sid)).toBe(true);
    expect(
      requests.some(
        (request) =>
          request.action === "set-password" && request.payload.password === PASSWORD && request.payload.sid === sid,
      ),
    ).toBe(true);
    expect(requests.some((request) => request.action === "delete")).toBe(false);
    const row = await server.db.query<{ windows_username: string; sid: string; synced_password_version: number }>(
      "SELECT windows_username, sid, synced_password_version FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2",
      [adopted.data.id, agent.hostId],
    );
    expect(row.rows[0]).toEqual({ windows_username: "demoadopt", sid, synced_password_version: 1 });
  });
});
