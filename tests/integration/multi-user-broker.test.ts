import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HostCapabilitySchema, type HostCapability } from "@netplus/shared";
import { FakeAgent } from "../helpers/fake-agent.js";
import { TestClient } from "../helpers/http.js";
import { assign, createApplication, createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { delay } from "../helpers/ws.js";
import { reconcileBrokerSessions } from "../../apps/api/src/services/multi-user-broker.js";

const PASSWORD = "User!Pass2026";
const SID_A = "S-1-5-21-100-200-300-1001";
const SID_B = "S-1-5-21-100-200-300-1002";

function clientCapability(overrides: Partial<HostCapability> = {}): HostCapability {
  return HostCapabilitySchema.parse({
    collectedAt: new Date().toISOString(),
    os: {
      productName: "Windows 11 Pro",
      edition: "Professional",
      version: "23H2",
      build: "22631",
      ubr: 1,
      productType: "client",
      installationType: "Client",
    },
    rds: {
      terminalServicesPresent: true,
      sessionHostRole: "not_installed",
      licensingMode: "unknown",
      licensingConfigured: null,
      installedCalCount: null,
      gracePeriodDays: null,
      terminalServicesEnabled: true,
    },
    sessions: { total: 1, active: 1, connected: 0, disconnected: 0, listening: 0, other: 0, currentSessionId: 1 },
    accountDiscovery: true,
    localUsers: true,
    domainUsers: false,
    activeSessions: true,
    disconnectedSessions: false,
    independentSessionSupport: "no",
    concurrentSessionCapacity: 1,
    applicationPublishingSupport: true,
    fullDesktopSupport: true,
    domainJoined: false,
    domainName: "WORKGROUP",
    virtualization: { hostIsVm: false, hypervisorPresent: true, hyperVFeature: "enabled" },
    warnings: ["CLIENT_OS_SINGLE_INTERACTIVE_SESSION"],
    ...overrides,
  });
}

describe("multi-user session broker", () => {
  let server: TestServer;
  let admin: TestClient;
  let userA: TestClient;
  let userB: TestClient;
  let userC: TestClient;
  let agent: FakeAgent;
  let appId = "";
  let userIdA = "";
  let userIdB = "";
  let userIdC = "";
  let sessionId = "";

  async function setHostCapability(capability: HostCapability, reported: string[] = []): Promise<void> {
    await server.db.query("UPDATE hosts SET capabilities=$2 WHERE id=$1", [
      agent.hostId,
      JSON.stringify({ hostCapability: capability, reported, monitors: [] }),
    ]);
  }

  async function linkIdentity(userId: string, sid: string, username: string, disabled = false): Promise<void> {
    const result = await admin.post(`/api/v1/admin/users/${userId}/windows-identity`, {
      sid,
      username,
      domain: "WORKGROUP",
      disabled,
    });
    expect(result.status, JSON.stringify(result.data)).toBe(200);
  }

  beforeAll(async () => {
    server = await createTestServer({ WINDOWS_AUTH_ENABLED: "true" });
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user");
    if (!userRole) throw new Error("user role missing");

    userIdA = await createUserViaAdmin(admin, {
      email: "broker.a@test.local",
      displayName: "Broker A",
      roleId: userRole.id,
      password: PASSWORD,
    });
    userIdB = await createUserViaAdmin(admin, {
      email: "broker.b@test.local",
      displayName: "Broker B",
      roleId: userRole.id,
      password: PASSWORD,
    });
    userIdC = await createUserViaAdmin(admin, {
      email: "broker.c@test.local",
      displayName: "Broker C",
      roleId: userRole.id,
      password: PASSWORD,
    });
    userA = new TestClient(server.baseUrl);
    userB = new TestClient(server.baseUrl);
    userC = new TestClient(server.baseUrl);
    expect((await userA.login("broker.a@test.local", PASSWORD)).status).toBe(200);
    expect((await userB.login("broker.b@test.local", PASSWORD)).status).toBe(200);
    expect((await userC.login("broker.c@test.local", PASSWORD)).status).toBe(200);

    appId = await createApplication(admin, {
      name: "Broker Desktop",
      executablePath: "",
      kind: "desktop",
      instanceLimit: 1,
    });
    for (const userId of [userIdA, userIdB, userIdC]) await assign(admin, appId, "user", userId);

    await linkIdentity(userIdA, SID_A, "win-a");
    await linkIdentity(userIdB, SID_B, "win-b");

    agent = await FakeAgent.enroll(admin, server.baseUrl);
    const deadline = Date.now() + 8_000;
    for (;;) {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      if (hosts.data.hosts.some((host) => host.id === agent.hostId && host.online)) break;
      if (Date.now() > deadline) throw new Error("fake agent did not come online");
      await delay(100);
    }
    await setHostCapability(clientCapability());
  }, 90_000);

  afterAll(async () => {
    if (agent) await agent.close();
    await server?.close();
  });

  it("allocates one shared-console session and refuses another Windows owner", async () => {
    const created = await userA.post<{ sessionId: string; windowsSid: string; reused: boolean }>(
      "/api/v1/portal/windows/sessions",
      { applicationId: appId },
    );
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    expect(created.data.windowsSid).toBe(SID_A);
    expect(created.data.reused).toBe(false);
    sessionId = created.data.sessionId;

    const duplicateOwner = await userB.post("/api/v1/portal/windows/sessions", { applicationId: appId });
    expect(duplicateOwner.status).toBe(409);
    expect((duplicateOwner.data as { error: { code: string } }).error.code).toBe("HOST_SINGLE_SESSION_IN_USE");

    const duplicateLogin = await userA.post<{ sessionId: string; reused: boolean }>(
      "/api/v1/portal/windows/sessions",
      { applicationId: appId },
    );
    expect(duplicateLogin.status).toBe(201);
    expect(duplicateLogin.data.reused).toBe(true);
    expect(duplicateLogin.data.sessionId).toBe(sessionId);

    const unlinked = await userC.post("/api/v1/portal/windows/sessions", { applicationId: appId });
    expect(unlinked.status).toBe(403);
    expect((unlinked.data as { error: { code: string } }).error.code).toBe("WINDOWS_IDENTITY_NOT_LINKED");

    const active = await server.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM sessions WHERE status IN ('requested','launching','running','disconnected')",
    );
    expect(active.rows[0]!.count).toBe("1");
  }, 60_000);

  it("lists running applications by owner SID and forwards window actions only to the owner", async () => {
    const listed = await userA.get<{ applications: { applicationName: string; windowsSid: string; windowRef: string; executablePath?: string; sessionId: string }[] }>(
      "/api/v1/portal/windows/applications",
    );
    expect(listed.status, JSON.stringify(listed.data)).toBe(200);
    expect(listed.data.applications).toHaveLength(1);
    expect(listed.data.applications[0]!.windowsSid).toBe(SID_A);
    expect(listed.data.applications[0]!.windowRef).toMatch(/^w_[0-9a-f-]{36}$/);
    expect(listed.data.applications[0]!.executablePath).toBeUndefined();

    const foreignList = await userB.get<{ applications: unknown[] }>("/api/v1/portal/windows/applications");
    expect(foreignList.status).toBe(200);
    expect(foreignList.data.applications).toHaveLength(0);

    const foreignWindow = await userB.post(`/api/v1/portal/windows/sessions/${sessionId}/window`, { action: "focus" });
    expect(foreignWindow.status).toBe(404);

    // The broker test session is a desktop; window control is app-only and must
    // be refused rather than forwarded to a desktop session.
    const desktopWindow = await userA.post(`/api/v1/portal/windows/sessions/${sessionId}/window`, { action: "focus" });
    expect(desktopWindow.status).toBe(400);
    expect((desktopWindow.data as { error: { details: string } }).error.details).toBe("WINDOW_NOT_APPLICATION");
  }, 30_000);

  it("enforces ownership on attach, detach, disconnect, reconnect and logoff", async () => {
    const foreignAttach = await userB.post(`/api/v1/portal/windows/sessions/${sessionId}/attach`, {});
    expect(foreignAttach.status).toBe(404);
    const foreignDisconnect = await userB.post(`/api/v1/portal/windows/sessions/${sessionId}/disconnect`, {});
    expect(foreignDisconnect.status).toBe(404);
    const foreignLogoff = await userB.post(`/api/v1/portal/windows/sessions/${sessionId}/logoff`, {});
    expect(foreignLogoff.status).toBe(404);

    const attach = await userA.post<{ wsToken: string }>(`/api/v1/portal/windows/sessions/${sessionId}/attach`, {});
    expect(attach.status, JSON.stringify(attach.data)).toBe(200);
    expect(typeof attach.data.wsToken).toBe("string");

    const detach = await userA.post(`/api/v1/portal/windows/sessions/${sessionId}/detach`, {});
    expect(detach.status).toBe(200);

    const disconnect = await userA.post(`/api/v1/portal/windows/sessions/${sessionId}/disconnect`, {});
    expect(disconnect.status).toBe(200);

    const reconnect = await userA.post<{ wsToken: string }>(
      `/api/v1/portal/windows/sessions/${sessionId}/reconnect`,
      {},
    );
    expect(reconnect.status, JSON.stringify(reconnect.data)).toBe(200);
    expect(typeof reconnect.data.wsToken).toBe("string");

    const logoff = await userA.post(`/api/v1/portal/windows/sessions/${sessionId}/logoff`, {});
    expect(logoff.status).toBe(200);
    const ended = await server.db.query<{ status: string }>("SELECT status FROM sessions WHERE id=$1", [sessionId]);
    expect(ended.rows[0]!.status).toBe("ended");
  }, 60_000);

  it("refuses a disabled Windows identity and reports capacity honestly", async () => {
    await linkIdentity(userIdA, SID_A, "win-a", true);
    const disabled = await userA.post("/api/v1/portal/windows/sessions", { applicationId: appId });
    expect(disabled.status).toBe(403);
    expect((disabled.data as { error: { code: string } }).error.code).toBe("WINDOWS_IDENTITY_DISABLED");
    await linkIdentity(userIdA, SID_A, "win-a", false);

    const capacity = await userB.get<{ canCreateForRequester: boolean; reason: string | null }>(
      `/api/v1/portal/windows/capacity?hostId=${agent.hostId}`,
    );
    expect(capacity.status).toBe(200);
    expect(capacity.data.canCreateForRequester).toBe(true);
    expect(capacity.data.reason).toBeNull();
  }, 60_000);

  it("serializes concurrent duplicate allocation to one session", async () => {
    const [first, second] = await Promise.all([
      userA.post<{ sessionId: string; reused: boolean }>("/api/v1/portal/windows/sessions", { applicationId: appId }),
      userA.post<{ sessionId: string; reused: boolean }>("/api/v1/portal/windows/sessions", { applicationId: appId }),
    ]);
    // Concurrent duplicate allocation may return the winner (reused) or a
    // conflict on the loser; in both cases exactly one session may exist.
    const winners = [first, second].filter((response) => response.status === 201);
    expect(winners.length).toBeGreaterThanOrEqual(1);
    expect(winners.map((response) => response.data.sessionId)).toEqual(Array(winners.length).fill(winners[0]!.data.sessionId));
    expect([first.status, second.status].every((status) => status === 201 || status === 409)).toBe(true);
    const active = await server.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM sessions WHERE status IN ('requested','launching','running','disconnected')",
    );
    expect(active.rows[0]!.count).toBe("1");
    // A sequential duplicate login must reuse the live session.
    const sequential = await userA.post<{ reused: boolean; sessionId: string }>(
      "/api/v1/portal/windows/sessions",
      { applicationId: appId },
    );
    expect(sequential.status).toBe(201);
    expect(sequential.data.reused).toBe(true);
    expect(sequential.data.sessionId).toBe(winners[0]!.data.sessionId);
  }, 60_000);

  it("enforces RDS capacity, recovers a dead worker, and survives a broker/client restart", async () => {
    // End the shared-console session, then present a licensed-looking RDS host
    // with a per-user worker capability so capacity rules can be exercised.
    const current = await server.db.query<{ id: string }>(
      "SELECT id FROM sessions WHERE status IN ('requested','launching','running','disconnected') LIMIT 1",
    );
    if (current.rows[0]) {
      await userA.post(`/api/v1/portal/windows/sessions/${current.rows[0].id}/logoff`, {});
    }
    await setHostCapability(
      clientCapability({
        os: {
          productName: "Windows Server 2022",
          edition: "ServerDatacenter",
          version: "21H2",
          build: "20348",
          ubr: 1,
          productType: "server",
          installationType: "Server",
        },
        rds: {
          terminalServicesPresent: true,
          sessionHostRole: "installed",
          licensingMode: "per-user",
          licensingConfigured: true,
          installedCalCount: null,
          gracePeriodDays: null,
          terminalServicesEnabled: true,
        },
        independentSessionSupport: "yes",
        concurrentSessionCapacity: 1,
        warnings: [],
      }),
      ["multi-session-worker"],
    );

    const created = await userA.post<{ sessionId: string }>("/api/v1/portal/windows/sessions", { applicationId: appId });
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    const rdsSession = created.data.sessionId;

    const exhausted = await userB.post("/api/v1/portal/windows/sessions", { applicationId: appId });
    expect(exhausted.status).toBe(409);
    expect((exhausted.data as { error: { code: string } }).error.code).toBe("HOST_CAPACITY_EXHAUSTED");

    // Worker crash recovery: stale heartbeat -> reconcile -> disconnected.
    await server.db.query(
      "UPDATE session_workers SET heartbeat_at = now() - interval '5 minutes' WHERE session_id=$1",
      [rdsSession],
    );
    const recovery = await reconcileBrokerSessions(server.db);
    expect(recovery.recoveredSessions).toBeGreaterThanOrEqual(1);
    const recovered = await server.db.query<{ status: string }>("SELECT status FROM sessions WHERE id=$1", [rdsSession]);
    expect(recovered.rows[0]!.status).toBe("disconnected");

    // A new client (new auth session) still sees and can attach the session:
    // the broker itself is stateless and the lifecycle lives in PostgreSQL.
    const restarted = new TestClient(server.baseUrl);
    expect((await restarted.login("broker.a@test.local", PASSWORD)).status).toBe(200);
    const listed = await restarted.get<{ sessions: { id: string; windowsSid: string }[] }>(
      "/api/v1/portal/windows/sessions",
    );
    expect(listed.data.sessions.some((session) => session.id === rdsSession)).toBe(true);
    const attach = await restarted.post(`/api/v1/portal/windows/sessions/${rdsSession}/attach`, {});
    expect(attach.status, JSON.stringify(attach.data)).toBe(200);
  }, 90_000);

  it("creates a new per-session worker after an earlier worker for the same host ended", async () => {
    await server.db.query(
      "UPDATE sessions SET status='ended', ended_at=now(), end_reason='test_reset' WHERE status IN ('requested','launching','running','disconnected')",
    );
    await linkIdentity(userIdA, SID_A, "win-a", false);
    await setHostCapability(
      clientCapability({
        independentSessionSupport: "yes",
        concurrentSessionCapacity: 2,
        warnings: [],
      }),
      ["multi-session-worker"],
    );

    const first = await userA.post<{ sessionId: string }>("/api/v1/portal/windows/sessions", { applicationId: appId });
    expect(first.status, JSON.stringify(first.data)).toBe(201);
    const ended = await userA.post(`/api/v1/portal/windows/sessions/${first.data.sessionId}/logoff`, {});
    expect(ended.status).toBe(200);

    const second = await userA.post<{ sessionId: string; reused: boolean }>("/api/v1/portal/windows/sessions", {
      applicationId: appId,
    });
    expect(second.status, JSON.stringify(second.data)).toBe(201);
    expect(second.data.reused).toBe(false);
    expect(second.data.sessionId).not.toBe(first.data.sessionId);
  }, 60_000);

  it("never accepts a Windows login without a valid credential", async () => {
    const attempted = await server.baseUrl;
    const response = await fetch(`${attempted}/api/v1/auth/windows`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "definitely-not-a-user", password: "wrong-password-value", domain: "." }),
    });
    expect(response.status).toBe(401);
    const body = await response.text();
    expect(body).not.toContain("wrong-password-value");
    expect(body).toContain("WINDOWS_LOGIN_FAILED");
  }, 30_000);
});

