import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { ServerToClient } from "@netplus/shared";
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

describe("host binding for agent-originated session messages", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let agentA: FakeAgent;
  let agentB: FakeAgent;
  let socketB: WebSocket | null = null;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);

    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    const userId = await createUserViaAdmin(admin, {
      email: "binding.user@test.local",
      displayName: "کاربر اتصال میزبان",
      roleId: userRole.id,
      password: USER_PASSWORD,
    });

    agentA = await FakeAgent.enroll(admin, server.baseUrl, "HOST-A");
    agentB = await FakeAgent.enroll(admin, server.baseUrl, "HOST-B");
    await waitUntil(async () => {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      return hosts.data.hosts.filter((host) => [agentA.hostId, agentB.hostId].includes(host.id) && host.online).length === 2;
    });

    const appA = await createApplication(admin, {
      name: "Pinned A",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      hostId: agentA.hostId,
      policy: { clipboard: "readwrite" },
    });
    const appB = await createApplication(admin, {
      name: "Pinned B",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      hostId: agentB.hostId,
      policy: { clipboard: "readwrite" },
    });
    await assign(admin, appA, "user", userId);
    await assign(admin, appB, "user", userId);

    user = new TestClient(server.baseUrl);
    expect((await user.login("binding.user@test.local", USER_PASSWORD)).status).toBe(200);

    // Two sessions are not needed: launch one on B, then have A try to inject into it.
    const launchB = await user.post<{ sessionId: string; wsToken: string }>(`/api/v1/__test/legacy/portal/applications/${appB}/launch`, {});
    expect(launchB.status, JSON.stringify(launchB.data)).toBe(201);
    await agentB.waitForLaunch(5000, 0);

    socketB = new WebSocket(`${server.baseUrl.replace(/^http/, "ws")}/ws/session/${launchB.data.sessionId}`, [
      `npv1.${launchB.data.wsToken}`,
    ]);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("session websocket timeout")), 5000);
      socketB!.on("message", (data, isBinary) => {
        if (isBinary) return;
        const message = JSON.parse(data.toString()) as ServerToClient;
        if (message.type === "ready") {
          clearTimeout(timer);
          resolve();
        }
      });
      socketB!.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  });

  afterAll(async () => {
    socketB?.close();
    if (agentA) await agentA.close();
    if (agentB) await agentB.close();
    await server?.close();
  });

  it("drops clipboard text from a different host and accepts it from the owning host", async () => {
    const sessionId = [...agentB.launches].at(-1)!.sessionId;
    const received: string[] = [];
    socketB!.on("message", (data, isBinary) => {
      if (isBinary) return;
      const message = JSON.parse(data.toString()) as ServerToClient;
      if (message.type === "clipboard") received.push(message.text);
    });

    agentA.send({ type: "session.clipboard", sessionId, text: "INJECTED-FROM-WRONG-HOST" });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(received).toEqual([]);

    agentB.send({ type: "session.clipboard", sessionId, text: "VALID-FROM-OWNING-HOST" });
    await waitUntil(async () => received.includes("VALID-FROM-OWNING-HOST"));
    expect(received).toContain("VALID-FROM-OWNING-HOST");
  });
});
