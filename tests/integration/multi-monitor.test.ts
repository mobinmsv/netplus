import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { ServerToClient } from "@netplus/shared";
import { createTestServer, createUserViaAdmin, createApplication, assign, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FAKE_MONITORS, FakeAgent } from "../helpers/fake-agent.js";

const USER_PASSWORD = "User!Pass2026";

async function waitUntil<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`condition not met within ${timeoutMs}ms`);
}

interface DisplayResponse {
  monitors: { id: number; primary: boolean; width: number; height: number }[];
  monitorId: number | null;
  applicationKind: string;
  canSwitch: boolean;
}

describe("multi-monitor desktop session placement", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let agent: FakeAgent;
  let desktopApp: string;
  let applicationApp: string;

  const launch = async (app: string, body: Record<string, unknown>) =>
    user.post<{ sessionId?: string; wsToken?: string; error?: { code?: string } }>(
      `/api/v1/__test/legacy/portal/applications/${app}/launch`,
      body,
    );

  const waitForLaunch = async (sessionId: string) =>
    waitUntil(async () => agent.launches.find((entry) => entry.sessionId === sessionId) ?? null, 10_000);

  const waitForRunning = async (sessionId: string) =>
    waitUntil(async () => {
      const result = await user.get<DisplayResponse>(`/api/v1/portal/sessions/${sessionId}/display`);
      return result.status === 200 && result.data.applicationKind === "desktop" && result.data.canSwitch ? result.data : null;
    });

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
    await waitUntil(async () => (messages.some((message) => message.type === "ready") ? true : null), 5_000);
    return { socket, messages };
  };

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    const userId = await createUserViaAdmin(admin, {
      email: "monitor.user@test.local",
      displayName: "کاربر نمایشگر",
      roleId: userRole.id,
      password: USER_PASSWORD,
    });
    agent = await FakeAgent.enroll(admin, server.baseUrl, "MONITOR-HOST");
    await waitUntil(async () => {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      return hosts.data.hosts.some((host) => host.id === agent.hostId && host.online);
    });
    desktopApp = await createApplication(admin, {
      name: "Monitor Desktop",
      executablePath: "",
      kind: "desktop",
      hostId: agent.hostId,
      instanceLimit: 10,
      policy: {},
    });
    applicationApp = await createApplication(admin, {
      name: "Monitor App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      hostId: agent.hostId,
      instanceLimit: 10,
      policy: {},
    });
    await assign(admin, desktopApp, "user", userId);
    await assign(admin, applicationApp, "user", userId);
    user = new TestClient(server.baseUrl);
    expect((await user.login("monitor.user@test.local", USER_PASSWORD)).status).toBe(200);
  });

  afterAll(async () => {
    await agent.close();
    await server.close();
  });

  it("lists the host displays before launch and defaults to the reported primary", async () => {
    const displays = await waitUntil(async () => {
      const result = await user.get<{ monitors: { id: number }[]; defaultMonitorId: number | null; canSelect: boolean }>(
        `/api/v1/portal/applications/${desktopApp}/displays`,
      );
      return result.status === 200 && result.data.monitors.length === 2 ? result.data : null;
    });
    expect(displays.monitors.map((monitor) => monitor.id)).toEqual(FAKE_MONITORS.map((monitor) => monitor.id));
    expect(displays.defaultMonitorId).toBe(FAKE_MONITORS[0].id);
    expect(displays.canSelect).toBe(true);

    const result = await launch(desktopApp, {});
    expect(result.status, JSON.stringify(result.data)).toBe(201);
    const received = await waitForLaunch(result.data.sessionId!);
    expect(received.monitorId).toBe(FAKE_MONITORS[0].id);

    const display = await waitForRunning(result.data.sessionId!);
    expect(display.monitorId).toBe(FAKE_MONITORS[0].id);
    expect(display.monitors).toHaveLength(2);
  });

  it("places a launch on the requested monitor instead of always using the primary", async () => {
    const result = await launch(desktopApp, { monitorId: FAKE_MONITORS[1].id });
    expect(result.status, JSON.stringify(result.data)).toBe(201);
    const received = await waitForLaunch(result.data.sessionId!);
    expect(received.monitorId).toBe(FAKE_MONITORS[1].id);
    const display = await user.get<DisplayResponse>(`/api/v1/portal/sessions/${result.data.sessionId}/display`);
    expect(display.data.monitorId).toBe(FAKE_MONITORS[1].id);
  });

  it("rejects unknown or malformed monitor ids and monitor selection for application sessions", async () => {
    const unknown = await launch(desktopApp, { monitorId: 999_999 });
    expect(unknown.status).toBe(400);
    expect((unknown.data as { error?: { code?: string } }).error?.code).toBe("MONITOR_NOT_FOUND");
    expect(agent.launches).toHaveLength(2);

    const malformed = await launch(desktopApp, { monitorId: "65537" });
    expect(malformed.status).toBe(400);
    expect((malformed.data as { error?: { code?: string } }).error?.code).toBe("BAD_REQUEST");

    const wrongKind = await launch(applicationApp, { monitorId: FAKE_MONITORS[1].id });
    expect(wrongKind.status).toBe(400);
    expect((wrongKind.data as { error?: { code?: string } }).error?.code).toBe("DISPLAY_NOT_DESKTOP");
  });

  it("switches a running desktop session to another reported monitor over the session socket", async () => {
    const result = await launch(desktopApp, { monitorId: FAKE_MONITORS[1].id });
    expect(result.status, JSON.stringify(result.data)).toBe(201);
    const sessionId = result.data.sessionId!;
    const wsToken = result.data.wsToken!;
    await waitForLaunch(sessionId);
    await waitForRunning(sessionId);
    const { socket, messages } = await openSocket(sessionId, wsToken);

    socket.send(JSON.stringify({ type: "display.set", monitorId: FAKE_MONITORS[0].id }));
    const request = await agent.waitForDisplayRequest(5_000);
    expect(request).toEqual({ sessionId, monitorId: FAKE_MONITORS[0].id });
    const changed = await waitUntil(
      async () => messages.find((message) => message.type === "display") ?? null,
      5_000,
    );
    expect(changed).toMatchObject({ type: "display", monitorId: FAKE_MONITORS[0].id });

    const display = await user.get<DisplayResponse>(`/api/v1/portal/sessions/${sessionId}/display`);
    expect(display.data.monitorId).toBe(FAKE_MONITORS[0].id);

    socket.send(JSON.stringify({ type: "display.set", monitorId: 999_999 }));
    const error = await waitUntil(
      async () => messages.find((message) => message.type === "error") ?? null,
      5_000,
    );
    expect(error).toMatchObject({ code: "DISPLAY_MONITOR_NOT_FOUND" });
    socket.close();
  });

  it("does not expose display state to an unauthenticated client", async () => {
    const anonymous = new TestClient(server.baseUrl);
    const result = await anonymous.get(`/api/v1/portal/sessions/00000000-0000-4000-8000-000000000000/display`);
    expect(result.status).toBe(401);
  });
});
