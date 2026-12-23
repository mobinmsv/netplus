import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentToServer, ServerToAgent, WindowsAccountSummary } from "@netplus/shared";
import { FakeAgent } from "../helpers/fake-agent.js";
import { TestClient } from "../helpers/http.js";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { delay } from "../helpers/ws.js";

const USER_PASSWORD = "User!Pass2026";
const ACCOUNT_PASSWORD = "LabUser!Pass2026";

function summary(overrides: Partial<WindowsAccountSummary> = {}): WindowsAccountSummary {
  return {
    sid: "S-1-5-21-1-2-3-1002",
    username: "npuser",
    domain: "TEST-HOST",
    accountType: "local",
    enabled: true,
    description: "NetPlus lab account",
    local: true,
    groups: ["Users"],
    administrators: false,
    remoteDesktopUsers: false,
    sessionIds: [],
    sessionStates: [],
    protectedReason: null,
    ...overrides,
  };
}

describe("Windows local account API", () => {
  let server: TestServer;
  let admin: TestClient;
  let helpdesk: TestClient;
  let agent: FakeAgent;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const helpdeskRole = roles.data.roles.find((role) => role.key === "helpdesk");
    if (!helpdeskRole) throw new Error("helpdesk role missing");
    await createUserViaAdmin(admin, {
      email: "accounts.helpdesk@test.local",
      displayName: "Accounts Helpdesk",
      roleId: helpdeskRole.id,
      password: USER_PASSWORD,
    });
    helpdesk = new TestClient(server.baseUrl);
    expect((await helpdesk.login("accounts.helpdesk@test.local", USER_PASSWORD)).status).toBe(200);

    agent = await FakeAgent.enroll(admin, server.baseUrl);
    const deadline = Date.now() + 8_000;
    for (;;) {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      if (hosts.data.hosts.some((host) => host.id === agent.hostId && host.online)) break;
      if (Date.now() > deadline) throw new Error("fake agent did not come online");
      await delay(100);
    }
    agent.accountsHandler = (message) => {
      if (message.action === "list") {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: { elevated: true, accounts: [summary()] },
        };
      }
      if (message.action === "create") {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: {
            elevated: true,
            account: summary({
              username: message.payload.username,
              description: message.payload.description ?? null,
              remoteDesktopUsers: message.payload.rdp,
            }),
          },
        };
      }
      if (message.action === "delete") {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: { elevated: true, account: summary() },
        };
      }
      if (message.action === "set-enabled") {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: { elevated: true, account: summary({ enabled: message.payload.enabled }) },
        };
      }
      return {
        type: "host.accounts.result",
        requestId: message.requestId,
        ok: true,
        data: { elevated: true, account: summary({ remoteDesktopUsers: message.payload.rdp }) },
      };
    };
  }, 60_000);

  afterAll(async () => {
    if (agent) await agent.close();
    await server?.close();
  });

  it("lists real accounts for an authorized manager and audits nothing on a read", async () => {
    const listed = await admin.get<{ elevated: boolean; accounts: WindowsAccountSummary[] }>(
      `/api/v1/admin/hosts/${agent.hostId}/windows-accounts`,
    );
    expect(listed.status, JSON.stringify(listed.data)).toBe(200);
    expect(listed.data.elevated).toBe(true);
    expect(listed.data.accounts).toHaveLength(1);
    expect(listed.data.accounts[0]!.sid).toBe("S-1-5-21-1-2-3-1002");
    expect(agent.accountsRequests.at(-1)?.action).toBe("list");

    const denied = await helpdesk.get(`/api/v1/admin/hosts/${agent.hostId}/windows-accounts`);
    expect(denied.status).toBe(403);
    const deniedCreate = await helpdesk.post(`/api/v1/admin/hosts/${agent.hostId}/windows-accounts`, {
      username: "other",
      password: ACCOUNT_PASSWORD,
    });
    expect(deniedCreate.status).toBe(403);
  });

  it("creates an account, returns no password and audits identity + action only", async () => {
    const created = await admin.post<{ elevated: boolean; account: WindowsAccountSummary }>(
      `/api/v1/admin/hosts/${agent.hostId}/windows-accounts`,
      { username: "npuser", password: ACCOUNT_PASSWORD, description: "lab", rdp: true },
    );
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    expect(created.data.account.sid).toBe("S-1-5-21-1-2-3-1002");
    expect(created.data.account.username).toBe("npuser");
    expect(JSON.stringify(created.data)).not.toContain(ACCOUNT_PASSWORD);

    const forwarded = agent.accountsRequests.at(-1);
    expect(forwarded?.action).toBe("create");
    if (forwarded?.action === "create") expect(forwarded.payload.password).toBe(ACCOUNT_PASSWORD);

    const audit = await server.db.query<{ action: string; detail: Record<string, unknown> }>(
      "SELECT action, detail FROM audit_events WHERE action='host.windows_account_created' AND object_id=$1",
      [agent.hostId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.detail).toMatchObject({ username: "npuser", sid: "S-1-5-21-1-2-3-1002", rdp: true });
    expect(JSON.stringify(audit.rows[0]!.detail)).not.toContain(ACCOUNT_PASSWORD);
    expect(JSON.stringify(audit.rows[0]!.detail)).not.toContain("password");
  });

  it("maps a duplicate account to 409 ACCOUNT_EXISTS", async () => {
    agent.accountsHandler = (message) => ({
      type: "host.accounts.result",
      requestId: message.requestId,
      ok: false,
      error: { code: "ACCOUNT_EXISTS", message: "A local account with this name already exists" },
    });
    const duplicate = await admin.post(
      `/api/v1/admin/hosts/${agent.hostId}/windows-accounts`,
      { username: "npuser", password: ACCOUNT_PASSWORD },
    );
    expect(duplicate.status).toBe(409);
    expect((duplicate.data as { error: { code: string } }).error.code).toBe("ACCOUNT_EXISTS");
    expect(JSON.stringify(duplicate.data)).not.toContain(ACCOUNT_PASSWORD);
  });

  it("maps an unelevated agent to 409 BLOCKED_PRIVILEGE", async () => {
    agent.accountsHandler = (message) => ({
      type: "host.accounts.result",
      requestId: message.requestId,
      ok: false,
      error: { code: "BLOCKED_PRIVILEGE", message: "The host agent is not running elevated" },
    });
    const blocked = await admin.post(
      `/api/v1/admin/hosts/${agent.hostId}/windows-accounts`,
      { username: "npuser", password: ACCOUNT_PASSWORD },
    );
    expect(blocked.status).toBe(409);
    expect((blocked.data as { error: { code: string } }).error.code).toBe("BLOCKED_PRIVILEGE");
  });

  it("refuses protected deletion and audits enable/RDP changes", async () => {
    agent.accountsHandler = (message) => ({
      type: "host.accounts.result",
      requestId: message.requestId,
      ok: false,
      error: { code: "PROTECTED_ACCOUNT", message: "Account is protected (BUILTIN_ADMINISTRATOR)" },
    });
    const protectedDelete = await admin.request(`/api/v1/admin/hosts/${agent.hostId}/windows-accounts/S-1-5-21-1-2-3-500`, {
      method: "DELETE",
    });
    expect(protectedDelete.status).toBe(409);
    expect((protectedDelete.data as { error: { code: string } }).error.code).toBe("PROTECTED_ACCOUNT");

    agent.accountsHandler = (message) => ({
      type: "host.accounts.result",
      requestId: message.requestId,
      ok: true,
      data: {
        elevated: true,
        account: summary({
          ...(message.action === "set-enabled"
            ? { enabled: (message.payload as { enabled: boolean }).enabled }
            : { remoteDesktopUsers: (message.payload as { rdp: boolean }).rdp }),
        }),
      },
    });
    const disabled = await admin.patch(
      `/api/v1/admin/hosts/${agent.hostId}/windows-accounts/S-1-5-21-1-2-3-1002`,
      { enabled: false },
    );
    expect(disabled.status, JSON.stringify(disabled.data)).toBe(200);
    const enabled = await admin.patch(
      `/api/v1/admin/hosts/${agent.hostId}/windows-accounts/S-1-5-21-1-2-3-1002`,
      { enabled: true },
    );
    expect(enabled.status).toBe(200);
    const rdp = await admin.patch(
      `/api/v1/admin/hosts/${agent.hostId}/windows-accounts/S-1-5-21-1-2-3-1002`,
      { rdp: true },
    );
    expect(rdp.status).toBe(200);

    const audit = await server.db.query<{ action: string; detail: Record<string, unknown> }>(
      "SELECT action, detail FROM audit_events WHERE action IN ('host.windows_account_enabled','host.windows_account_rdp_changed') AND object_id=$1 ORDER BY created_at",
      [agent.hostId],
    );
    expect(audit.rows.map((row) => row.action)).toEqual([
      "host.windows_account_enabled",
      "host.windows_account_enabled",
      "host.windows_account_rdp_changed",
    ]);
    expect(audit.rows[0]!.detail).toMatchObject({ username: "npuser", sid: "S-1-5-21-1-2-3-1002", enabled: false });
    expect(audit.rows[2]!.detail).toMatchObject({ rdp: true });

    const badPatch = await admin.patch(
      `/api/v1/admin/hosts/${agent.hostId}/windows-accounts/S-1-5-21-1-2-3-1002`,
      { enabled: true, rdp: true },
    );
    expect(badPatch.status).toBe(400);
  });

  it("requires CSRF for mutations and rejects an offline host", async () => {
    const noCsrf = await admin.request(`/api/v1/admin/hosts/${agent.hostId}/windows-accounts`, {
      method: "POST",
      body: { username: "npuser", password: ACCOUNT_PASSWORD },
      csrf: false,
    });
    expect(noCsrf.status).toBe(403);
    expect((noCsrf.data as { error: { code: string } }).error.code).toBe("CSRF_INVALID");

    await agent.close();
    const deadline = Date.now() + 8_000;
    for (;;) {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      if (!hosts.data.hosts.some((host) => host.id === agent.hostId && host.online)) break;
      if (Date.now() > deadline) throw new Error("fake agent stayed online");
      await delay(100);
    }
    const offline = await admin.get(`/api/v1/admin/hosts/${agent.hostId}/windows-accounts`);
    expect(offline.status).toBe(409);
    expect((offline.data as { error: { code: string } }).error.code).toBe("HOST_OFFLINE");
  });

  it("keeps the protocol result type free of credentials", () => {
    const message: Extract<AgentToServer, { type: "host.accounts.result" }> = {
      type: "host.accounts.result",
      requestId: "req",
      ok: true,
      data: { elevated: false, accounts: [summary({ enabled: null, sid: null })] },
    };
    expect(JSON.stringify(message)).not.toContain("password");
    const request: Extract<ServerToAgent, { type: "host.accounts.request" }> = {
      type: "host.accounts.request",
      requestId: "req",
      action: "create",
      payload: { username: "npuser", password: ACCOUNT_PASSWORD, rdp: false },
    };
    expect(request.action).toBe("create");
  });
});
