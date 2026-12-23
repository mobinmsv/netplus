import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HostDiscoveryReportSchema, type AgentToServer, type HostDiscoveryReport } from "@netplus/shared";
import { FakeAgent } from "../helpers/fake-agent.js";
import { TestClient } from "../helpers/http.js";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { delay } from "../helpers/ws.js";

const USER_PASSWORD = "User!Pass2026";

function discoveryReport(includeUsers: boolean): HostDiscoveryReport {
  const users = [
    {
      sid: "S-1-5-21-1-2-3-1001",
      username: "labuser",
      displayName: "Lab User",
      domain: "LAB",
      accountType: "local" as const,
      enabled: true,
      guest: false,
      service: false,
      sessionIds: [1],
      sessionStates: ["active" as const],
      logonTypes: ["interactive"],
      remoteSessionEligible: "unknown" as const,
      remoteSessionReason: "HOST_SINGLE_SESSION",
      sources: ["local" as const],
    },
  ];
  return HostDiscoveryReportSchema.parse({
    version: 1,
    capability: {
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
      sessions: { total: 2, active: 1, connected: 0, disconnected: 0, listening: 1, other: 1, currentSessionId: 1 },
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
    },
    users: includeUsers ? users : [],
    sessions: [
      {
        id: 1,
        state: "active",
        stationName: "Console",
        username: "labuser",
        domain: "LAB",
        userSid: "S-1-5-21-1-2-3-1001",
        logonType: null,
        clientName: null,
        clientAddress: null,
        current: true,
        remote: false,
      },
    ],
    usersTruncated: false,
    sessionsTruncated: false,
  });
}

describe("host discovery API", () => {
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
      email: "discovery.helpdesk@test.local",
      displayName: "Discovery Helpdesk",
      roleId: helpdeskRole.id,
      password: USER_PASSWORD,
    });
    helpdesk = new TestClient(server.baseUrl);
    expect((await helpdesk.login("discovery.helpdesk@test.local", USER_PASSWORD)).status).toBe(200);

    agent = await FakeAgent.enroll(admin, server.baseUrl);
    const deadline = Date.now() + 8_000;
    for (;;) {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      if (hosts.data.hosts.some((host) => host.id === agent.hostId && host.online)) break;
      if (Date.now() > deadline) throw new Error("fake agent did not come online");
      await delay(100);
    }
    agent.discoveryHandler = (message) => ({
      type: "host.discovery.result",
      requestId: message.requestId,
      ok: true,
      report: discoveryReport(message.includeUsers),
    });
  }, 60_000);

  afterAll(async () => {
    if (agent) await agent.close();
    await server?.close();
  });

  it("requires hosts.discover and reports a not-yet-reported capability honestly", async () => {
    const adminCapability = await admin.get(`/api/v1/admin/hosts/${agent.hostId}/capability`);
    expect(adminCapability.status).toBe(409);
    expect((adminCapability.data as { error: { code: string } }).error.code).toBe("HOST_CAPABILITY_NOT_REPORTED");

    expect((await helpdesk.get(`/api/v1/admin/hosts/${agent.hostId}/capability`)).status).toBe(403);
    expect((await helpdesk.post(`/api/v1/admin/hosts/${agent.hostId}/users/discover`, {})).status).toBe(403);

    const refreshed = await admin.post<{ capability: { os: { productType: string }; independentSessionSupport: string; concurrentSessionCapacity: number | string } }>(
      `/api/v1/admin/hosts/${agent.hostId}/capability/refresh`,
      {},
    );
    expect(refreshed.status, JSON.stringify(refreshed.data)).toBe(200);
    expect(refreshed.data.capability.os.productType).toBe("client");
    expect(refreshed.data.capability.independentSessionSupport).toBe("no");
    expect(refreshed.data.capability.concurrentSessionCapacity).toBe(1);

    const cached = await admin.get<{ capability: { os: { productType: string } } }>(
      `/api/v1/admin/hosts/${agent.hostId}/capability`,
    );
    expect(cached.status).toBe(200);
    expect(cached.data.capability.os.productType).toBe("client");
  });

  it("returns real accounts and sessions to an authorized caller and audits counts only", async () => {
    const discovered = await admin.post<{
      users: { username: string; sid: string }[];
      sessions: { id: number; state: string }[];
      usersTruncated: boolean;
    }>(`/api/v1/admin/hosts/${agent.hostId}/users/discover`, {});
    expect(discovered.status, JSON.stringify(discovered.data)).toBe(200);
    expect(discovered.data.users).toHaveLength(1);
    expect(discovered.data.users[0]!.sid).toBe("S-1-5-21-1-2-3-1001");
    expect(discovered.data.sessions).toHaveLength(1);
    expect(discovered.data.usersTruncated).toBe(false);

    const audit = await server.db.query<{ detail: Record<string, unknown> }>(
      "SELECT detail FROM audit_events WHERE action='host.users_discovered' AND object_id=$1",
      [agent.hostId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.detail.userCount).toBe(1);
    expect(JSON.stringify(audit.rows[0]!.detail)).not.toContain("labuser");
  });

  it("rejects a malformed agent report instead of storing it", async () => {
    agent.discoveryHandler = (message) =>
      ({ type: "host.discovery.result", requestId: message.requestId, ok: true, report: {} }) as unknown as Extract<
        AgentToServer,
        { type: "host.discovery.result" }
      >;
    const invalid = await admin.post(`/api/v1/admin/hosts/${agent.hostId}/capability/refresh`, {});
    expect(invalid.status).toBe(409);
    expect((invalid.data as { error: { code: string } }).error.code).toBe("DISCOVERY_INVALID");
  });

  it("refuses discovery for an offline host", async () => {
    agent.discoveryHandler = (message) => ({
      type: "host.discovery.result",
      requestId: message.requestId,
      ok: true,
      report: discoveryReport(false),
    });
    await agent.close();
    const deadline = Date.now() + 8_000;
    for (;;) {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      const online = hosts.data.hosts.some((host) => host.id === agent.hostId && host.online);
      if (!online) break;
      if (Date.now() > deadline) throw new Error("fake agent stayed online");
      await delay(100);
    }
    const offline = await admin.post(`/api/v1/admin/hosts/${agent.hostId}/capability/refresh`, {});
    expect(offline.status).toBe(409);
    expect((offline.data as { error: { code: string } }).error.code).toBe("HOST_OFFLINE");
  });
});
