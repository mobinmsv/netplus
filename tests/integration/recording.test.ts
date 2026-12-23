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

describe("authorized session recording", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let agent: FakeAgent;
  let recordedApp: string;
  let plainApp: string;
  let userId: string;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    userId = await createUserViaAdmin(admin, {
      email: "recording.user@test.local",
      displayName: "کاربر ضبط",
      roleId: userRole.id,
      password: USER_PASSWORD,
    });
    recordedApp = await createApplication(admin, {
      name: "Recorded App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      policy: { sessionRecording: true },
    });
    plainApp = await createApplication(admin, {
      name: "Plain App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
    });
    await assign(admin, recordedApp, "user", userId);
    await assign(admin, plainApp, "user", userId);
    user = new TestClient(server.baseUrl);
    expect((await user.login("recording.user@test.local", USER_PASSWORD)).status).toBe(200);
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

  it("records frames only for a session whose effective policy enables recording", async () => {
    const recordedLaunch = await user.post<{ sessionId: string }>(`/api/v1/__test/legacy/portal/applications/${recordedApp}/launch`, {});
    expect(recordedLaunch.status, JSON.stringify(recordedLaunch.data)).toBe(201);
    const recordedSession = recordedLaunch.data.sessionId;
    await agent.waitForLaunch(5000, 0);
    agent.sendFrame(recordedSession, 1);
    await new Promise((resolve) => setTimeout(resolve, 120));
    agent.sendFrame(recordedSession, 2);

    const frames = await waitUntil(async () => {
      const result = await admin.get<{ frames: { seq: number; url: string; bytes: number }[] }>(
        `/api/v1/admin/sessions/${recordedSession}/recordings`,
      );
      return result.data.frames.length ? result.data : null;
    });
    expect(frames.frames[0]!.url).toContain(`/admin/sessions/${recordedSession}/recordings/`);
    expect(frames.frames[0]!.bytes).toBeGreaterThan(0);

    // Recording stores browser-viewable stills, not an H.264 inter-frame
    // stream. A client asking for H.264 while recording is on must not create a
    // corrupt .jpg entry (the browser normally keeps JPEG in this policy).
    await new Promise((resolve) => setTimeout(resolve, 250));
    const beforeH264 = await admin.get<{ frames: unknown[] }>(`/api/v1/admin/sessions/${recordedSession}/recordings`);
    agent.sendH264Frame(recordedSession, 3);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const afterH264 = await admin.get<{ frames: unknown[] }>(`/api/v1/admin/sessions/${recordedSession}/recordings`);
    expect(afterH264.data.frames.length).toBe(beforeH264.data.frames.length);

    const image = await fetch(`${server.baseUrl}${frames.frames[0]!.url}`, {
      headers: { cookie: [admin.cookie, admin.csrfCookie].filter(Boolean).join("; ") },
    });
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toContain("image/jpeg");
    expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(0);

    const plainLaunch = await user.post<{ sessionId: string }>(`/api/v1/__test/legacy/portal/applications/${plainApp}/launch`, {});
    expect(plainLaunch.status).toBe(201);
    const plainSession = plainLaunch.data.sessionId;
    await agent.waitForLaunch(5000, 1);
    agent.sendFrame(plainSession, 1);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const plainFrames = await admin.get<{ frames: unknown[] }>(`/api/v1/admin/sessions/${plainSession}/recordings`);
    expect(plainFrames.data.frames).toEqual([]);

    await user.delete(`/api/v1/portal/sessions/${recordedSession}`);
    await user.delete(`/api/v1/portal/sessions/${plainSession}`);
  });
});
