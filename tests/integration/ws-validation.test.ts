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

describe("session WebSocket rejects malformed client messages without closing", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let agent: FakeAgent;
  let socket: WebSocket | null = null;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    const userId = await createUserViaAdmin(admin, {
      email: "ws.validation@test.local",
      displayName: "کاربر اعتبارسنجی",
      roleId: userRole.id,
      password: USER_PASSWORD,
    });
    const applicationId = await createApplication(admin, {
      name: "Validation App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      policy: { clipboard: "readwrite" },
    });
    await assign(admin, applicationId, "user", userId);
    user = new TestClient(server.baseUrl);
    expect((await user.login("ws.validation@test.local", USER_PASSWORD)).status).toBe(200);
    agent = await FakeAgent.enroll(admin, server.baseUrl);
    await waitUntil(async () => {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      return hosts.data.hosts.some((host) => host.id === agent.hostId && host.online);
    });

    const launch = await user.post<{ sessionId: string; wsToken: string }>(`/api/v1/__test/legacy/portal/applications/${applicationId}/launch`, {});
    expect(launch.status, JSON.stringify(launch.data)).toBe(201);
    await agent.waitForLaunch(5000, 0);
    socket = new WebSocket(`${server.baseUrl.replace(/^http/, "ws")}/ws/session/${launch.data.sessionId}`, [`npv1.${launch.data.wsToken}`]);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("session websocket timeout")), 5000);
      socket!.on("message", (data, isBinary) => {
        if (isBinary) return;
        const message = JSON.parse(data.toString()) as ServerToClient;
        if (message.type === "ready") {
          clearTimeout(timer);
          resolve();
        }
      });
      socket!.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  });

  afterAll(async () => {
    socket?.close();
    if (agent) await agent.close();
    await server?.close();
  });

  it("ignores null/malformed quality, input and clipboard payloads and still answers ping", async () => {
    const pong = new Promise<ServerToClient>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no pong after malformed messages")), 5000);
      socket!.on("message", (data, isBinary) => {
        if (isBinary) return;
        const message = JSON.parse(data.toString()) as ServerToClient;
        if (message.type === "pong") {
          clearTimeout(timer);
          resolve(message);
        }
      });
    });

    socket!.send(JSON.stringify({ type: "quality", quality: null }));
    socket!.send(JSON.stringify({ type: "input", event: null }));
    socket!.send(JSON.stringify({ type: "input", event: { kind: "mouse" } }));
    socket!.send(JSON.stringify({ type: "clipboard.set", text: 12345 }));
    socket!.send(JSON.stringify({ type: "ping", ts: Date.now() }));
    const message = await pong;
    expect(message.type).toBe("pong");
    expect(socket!.readyState).toBe(WebSocket.OPEN);
  });
});
