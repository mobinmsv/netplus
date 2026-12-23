import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer, createUserViaAdmin, createApplication, assign, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FakeAgent } from "../helpers/fake-agent.js";

const USER_PASSWORD = "User!Pass2026";

async function waitUntil<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`condition not met within ${timeoutMs}ms`);
}

describe("per-user instance limit under concurrent launches", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let agent: FakeAgent;
  let applicationId: string;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);

    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    const userId = await createUserViaAdmin(admin, {
      email: "limit.user@test.local",
      displayName: "کاربر محدودیت",
      roleId: userRole.id,
      password: USER_PASSWORD,
    });
    applicationId = await createApplication(admin, {
      name: "Single Instance App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      instanceLimit: 1,
    });
    await assign(admin, applicationId, "user", userId);

    user = new TestClient(server.baseUrl);
    expect((await user.login("limit.user@test.local", USER_PASSWORD)).status).toBe(200);

    agent = await FakeAgent.enroll(admin, server.baseUrl);
    await waitUntil(async () => {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      return hosts.data.hosts.some((host) => host.id === agent.hostId && host.online);
    });
  });

  afterAll(async () => {
    if (agent) await agent.close();
    await server?.close();
  });

  it("allows exactly one of two simultaneous launches when instance_limit is 1", async () => {
    const [first, second] = await Promise.all([
      user.post<{ sessionId: string }>(`/api/v1/__test/legacy/portal/applications/${applicationId}/launch`, {}),
      user.post<{ sessionId: string }>(`/api/v1/__test/legacy/portal/applications/${applicationId}/launch`, {}),
    ]);

    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
    const conflict = first.status === 409 ? first : second;
    expect((conflict.data as { error?: { code?: string } }).error?.code).toBe("INSTANCE_LIMIT");

    const accepted = first.status === 201 ? first : second;
    const sessionId = accepted.data.sessionId;
    const ended = await user.delete(`/api/v1/portal/sessions/${sessionId}`);
    expect(ended.status).toBe(200);
    await waitUntil(async () => agent.terminations.some((termination) => termination.sessionId === sessionId));

    // After termination the slot is reusable, proving the limit is not a stale counter.
    const relaunch = await user.post<{ sessionId: string }>(`/api/v1/__test/legacy/portal/applications/${applicationId}/launch`, {});
    expect(relaunch.status).toBe(201);
    expect((await user.delete(`/api/v1/portal/sessions/${relaunch.data.sessionId}`)).status).toBe(200);
  });
});
