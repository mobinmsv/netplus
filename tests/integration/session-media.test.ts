import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { ServerToClient } from "@netplus/shared";
import { createTestServer, createUserViaAdmin, createApplication, assign, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FakeAgent } from "../helpers/fake-agent.js";

const USER_PASSWORD = "Media!Pass2026";

async function waitUntil<T>(fn: () => Promise<T | null | undefined | false> | T | null | undefined | false, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`condition not met within ${timeoutMs}ms`);
}

describe("session media policy and protocol", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let agent: FakeAgent;
  let strictApp: string;
  let microphoneApp: string;

  const launch = async (app: string) =>
    user.post<{ sessionId?: string; wsToken?: string; error?: { code?: string } }>(
      `/api/v1/__test/legacy/portal/applications/${app}/launch`,
      {},
    );

  const openSocket = async (sessionId: string, wsToken: string) => {
    const socket = new WebSocket(`${server.baseUrl.replace(/^http/, "ws")}/ws/session/${sessionId}`, [`npv1.${wsToken}`]);
    const messages: ServerToClient[] = [];
    socket.on("message", (data, isBinary) => {
      if (isBinary) return;
      try {
        messages.push(JSON.parse(data.toString()) as ServerToClient);
      } catch {
        /* ignore malformed test input */
      }
    });
    await waitUntil(() => (messages.some((message) => message.type === "ready") ? true : null), 5_000);
    return { socket, messages };
  };

  const startSession = async (app: string) => {
    const result = await launch(app);
    expect(result.status, JSON.stringify(result.data)).toBe(201);
    const sessionId = result.data.sessionId!;
    const wsToken = result.data.wsToken!;
    await waitUntil(() => agent.launches.find((entry) => entry.sessionId === sessionId) ?? null, 10_000);
    return { sessionId, ...(await openSocket(sessionId, wsToken)) };
  };

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    const userId = await createUserViaAdmin(admin, {
      email: "media.user@test.local",
      displayName: "کاربر رسانه",
      roleId: userRole.id,
      password: USER_PASSWORD,
    });
    agent = await FakeAgent.enroll(admin, server.baseUrl, "MEDIA-HOST");
    await waitUntil(async () => {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      return hosts.data.hosts.some((host) => host.id === agent.hostId && host.online);
    });
    strictApp = await createApplication(admin, {
      name: "Media Strict Desktop",
      kind: "desktop",
      executablePath: "",
      hostId: agent.hostId,
      instanceLimit: 10,
      policy: { audio: true, microphone: false, webcam: false, printing: false },
    });
    microphoneApp = await createApplication(admin, {
      name: "Media Microphone Desktop",
      kind: "desktop",
      executablePath: "",
      hostId: agent.hostId,
      instanceLimit: 10,
      policy: { audio: false, microphone: true, webcam: false, printing: false },
    });
    await assign(admin, strictApp, "user", userId);
    await assign(admin, microphoneApp, "user", userId);
    user = new TestClient(server.baseUrl);
    expect((await user.login("media.user@test.local", USER_PASSWORD)).status).toBe(200);
  });

  afterAll(async () => {
    await agent.close();
    await server.close();
  });

  it("starts and stops audio only when the assignment policy allows it", async () => {
    const { sessionId, socket, messages } = await startSession(strictApp);

    socket.send(JSON.stringify({ type: "media.start", channel: "audio" }));
    const request = await waitUntil(
      () => agent.received.find((message) => message.type === "session.media" && message.sessionId === sessionId) ?? null,
    );
    expect(request).toMatchObject({ channel: "audio", action: "start" });
    expect(await waitUntil(() => messages.find((message) => message.type === "media.state") ?? null)).toMatchObject({
      channel: "audio",
      state: "starting",
    });

    agent.respondMedia(sessionId, "audio", "active", { sampleRate: 48_000, channels: 2 });
    expect(await waitUntil(() => messages.find((message) => message.type === "media.state" && message.state === "active") ?? null)).toMatchObject({
      channel: "audio",
      state: "active",
    });

    socket.send(JSON.stringify({ type: "media.stop", channel: "audio" }));
    expect(await waitUntil(() => messages.find((message) => message.type === "media.state" && message.state === "stopped") ?? null)).toMatchObject({
      channel: "audio",
      state: "stopped",
    });
    socket.close();
  });

  it("denies webcam and microphone when the policy is false, without contacting the agent", async () => {
    const { sessionId, socket, messages } = await startSession(strictApp);
    const before = agent.received.length;

    socket.send(JSON.stringify({ type: "media.start", channel: "webcam" }));
    const webcamError = await waitUntil(() => messages.find((message) => message.type === "error") ?? null);
    expect(webcamError).toMatchObject({ code: "WEBCAM_DENIED" });

    socket.send(JSON.stringify({ type: "mic.start" }));
    const micError = await waitUntil(
      () => messages.find((message) => message.type === "error" && message.code === "MIC_DENIED") ?? null,
    );
    expect(micError).toMatchObject({ code: "MIC_DENIED" });

    expect(agent.received.slice(before).some((message) => message.type === "session.media" || message.type === "session.mic")).toBe(false);
    expect(messages.some((message) => message.type === "mic.state")).toBe(false);
    socket.close();
  });

  it("forwards only bounded microphone chunks for an allowed session", async () => {
    const { sessionId, socket, messages } = await startSession(microphoneApp);
    socket.send(JSON.stringify({ type: "mic.start" }));
    const request = await waitUntil(
      () => agent.received.find((message) => message.type === "session.mic" && message.sessionId === sessionId) ?? null,
    );
    expect(request).toMatchObject({ action: "start" });
    expect(await waitUntil(() => messages.find((message) => message.type === "mic.state") ?? null)).toMatchObject({
      state: "starting",
    });

    agent.respondMic(sessionId, "active");
    expect(await waitUntil(() => messages.find((message) => message.type === "mic.state" && message.state === "active") ?? null)).toMatchObject({
      state: "active",
    });

    socket.send(JSON.stringify({ type: "mic.chunk", seq: 0, sampleRate: 44_100, channels: 1, data: "AAAA" }));
    socket.send(JSON.stringify({ type: "mic.chunk", seq: 1, sampleRate: 48_000, channels: 1, data: "AAAA" }));
    const chunk = await waitUntil(
      () => agent.received.find((message) => message.type === "session.mic.chunk" && message.sessionId === sessionId) ?? null,
    );
    expect(chunk).toMatchObject({ seq: 1, sampleRate: 48_000, channels: 1 });
    expect(
      agent.received.filter(
        (message) => message.type === "session.mic.chunk" && message.sessionId === sessionId,
      ),
    ).toHaveLength(1);

    socket.send(JSON.stringify({ type: "mic.stop" }));
    expect(await waitUntil(() => messages.find((message) => message.type === "mic.state" && message.state === "stopped") ?? null)).toMatchObject({
      state: "stopped",
    });
    socket.close();
  });
});
