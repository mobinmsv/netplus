import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { decodeAgentFrame, type ServerToClient } from "@netplus/shared";
import { createTestServer, createUserViaAdmin, createApplication, assign, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FakeAgent } from "../helpers/fake-agent.js";

const USER_PASSWORD = "User!Pass2026";

async function waitUntil<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 8000, intervalMs = 100): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    last = value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`condition not met within ${timeoutMs}ms (last=${JSON.stringify(last)})`);
}

describe("USER_A / USER_B / USER_C application access scenario (real API + real Postgres)", () => {
  let server: TestServer;
  let admin: TestClient;
  let userA: TestClient;
  let userB: TestClient;
  let userC: TestClient;
  let agent: FakeAgent;
  let appA: string;
  let appB: string;
  let appC: string;
  let desktopApp: string;
  let userAId: string;
  let userBId: string;
  let userCId: string;
  let assignmentA: string;
  let sessionA: string;
  let wsTokenA: string;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    const login = await admin.login(server.adminUsername, server.adminPassword);
    expect(login.status, JSON.stringify(login.data)).toBe(200);

    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    expect(userRole).toBeTruthy();

    userAId = await createUserViaAdmin(admin, { email: "user.a@test.local", displayName: "کاربر آلفا", roleId: userRole.id, password: USER_PASSWORD });
    userBId = await createUserViaAdmin(admin, { email: "user.b@test.local", displayName: "کاربر بتا", roleId: userRole.id, password: USER_PASSWORD });
    userCId = await createUserViaAdmin(admin, { email: "user.c@test.local", displayName: "کاربر گاما", roleId: userRole.id, password: USER_PASSWORD });

    appA = await createApplication(admin, { name: "App_A", executablePath: "C:\\Windows\\System32\\charmap.exe", policy: { clipboard: "readwrite" } });
    appB = await createApplication(admin, { name: "App_B", executablePath: "C:\\Windows\\System32\\notepad.exe" });
    appC = await createApplication(admin, { name: "App_C", executablePath: "C:\\Windows\\System32\\charmap.exe" });
    desktopApp = await createApplication(admin, { name: "Full Desktop", executablePath: "", kind: "desktop" });
    assignmentA = await assign(admin, appA, "user", userAId, "allow", { clipboard: "disabled" });
    await assign(admin, appB, "user", userBId);
    await assign(admin, appC, "user", userBId);

    userA = new TestClient(server.baseUrl);
    userB = new TestClient(server.baseUrl);
    userC = new TestClient(server.baseUrl);
    expect((await userA.login("user.a@test.local", USER_PASSWORD)).status).toBe(200);
    expect((await userB.login("user.b@test.local", USER_PASSWORD)).status).toBe(200);
    expect((await userC.login("user.c@test.local", USER_PASSWORD)).status).toBe(200);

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

  it("USER_A sees only App_A and cannot see App_B, App_C, or the desktop", async () => {
    const result = await userA.get<{ applications: { id: string; name: string }[] }>("/api/v1/portal/applications");
    expect(result.status).toBe(200);
    expect(result.data.applications.map((app) => app.name)).toEqual(["App_A"]);
    expect(result.data.applications.some((app) => app.id === desktopApp)).toBe(false);
  });

  it("USER_A launches App_A; the fake agent receives a signed ticket and frames reach the browser", async () => {
    const launch = await userA.post<{ sessionId: string; wsToken: string }>(`/api/v1/__test/legacy/portal/applications/${appA}/launch`, {});
    expect(launch.status, JSON.stringify(launch.data)).toBe(201);
    sessionA = launch.data.sessionId;
    wsTokenA = launch.data.wsToken;
    const received = await agent.waitForLaunch(5000, 0);
    expect(received.sessionId).toBe(sessionA);
    expect(received.app.id).toBe(appA);
    expect(received.claims).toMatchObject({ typ: "launch", sid: sessionA, app: appA, host: agent.hostId, sub: userAId });
    // Assignment overrides must be applied at runtime, not just in the admin preview.
    expect(received.app.policy.clipboard).toBe("disabled");
    await waitUntil(async () => {
      const sessions = await userA.get<{ sessions: { id: string; status: string }[] }>("/api/v1/portal/sessions");
      return sessions.data.sessions.find((session) => session.id === sessionA && session.status === "running");
    });

    const ws = new WebSocket(`${server.baseUrl.replace(/^http/, "ws")}/ws/session/${sessionA}`, [`npv1.${wsTokenA}`]);
    const messages: ServerToClient[] = [];
    let binary: Buffer | null = null;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("session websocket timeout")), 5000);
      ws.on("message", (data, isBinary) => {
        if (isBinary) {
          binary = Buffer.from(data);
          clearTimeout(timer);
          resolve();
        } else {
          messages.push(JSON.parse(data.toString()));
          if (messages.some((m) => m.type === "ready")) agent.sendFrame(sessionA, 1);
        }
      });
      ws.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    expect(messages.some((m) => m.type === "ready")).toBe(true);
    expect(binary).not.toBeNull();
    const frame = decodeAgentFrame(new Uint8Array(binary!));
    expect(frame?.header.sessionId).toBe(sessionA);
    expect(frame?.header.width).toBe(2);

    // The gateway must use the effective assignment policy, not the wider
    // base application policy, for clipboard decisions.
    ws.send(JSON.stringify({ type: "clipboard.set", text: "must-be-blocked" }));
    await waitUntil(async () => messages.some((message) => message.type === "error" && message.code === "CLIPBOARD_DENIED"));

    // Logout must close an already-open stream, not only reject new upgrades.
    const openClose = new Promise<number>((resolve) => {
      ws.on("close", (code) => resolve(code));
    });
    expect((await userA.post("/api/v1/auth/logout", {})).status).toBe(200);
    expect(await openClose).toBe(4003);

    // The WS token is bound to the auth session. Logout must make the old
    // token unusable even though the remote session remains alive.
    const rejected = new WebSocket(`${server.baseUrl.replace(/^http/, "ws")}/ws/session/${sessionA}`, [`npv1.${wsTokenA}`]);
    const closeCode = await new Promise<number>((resolve) => {
      const timer = setTimeout(() => resolve(-1), 5000);
      rejected.on("close", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
      rejected.on("error", () => undefined);
    });
    try {
      // The socket may complete the HTTP upgrade before the gateway checks the
      // auth session, so only the close code proves the rejection.
      expect(closeCode).toBe(4003);
    } finally {
      // Restore the shared client for the remaining tests even if the assertion fails.
      expect((await userA.login("user.a@test.local", USER_PASSWORD)).status).toBe(200);
    }
  });

  it("USER_A cannot launch App_B, an arbitrary executable, or a full desktop through direct API requests", async () => {
    const appBLaunch = await userA.post(`/api/v1/__test/legacy/portal/applications/${appB}/launch`, {});
    expect(appBLaunch.status).toBe(403);
    expect((appBLaunch.data as { error?: { code?: string } }).error?.code).toBe("APPLICATION_ACCESS_DENIED");

    const arbitrary = await userA.post(`/api/v1/__test/legacy/portal/applications/${randomUUID()}/launch`, {});
    expect(arbitrary.status).toBe(404);

    const desktop = await userA.post(`/api/v1/__test/legacy/portal/applications/${desktopApp}/launch`, {});
    expect(desktop.status).toBe(403);

    const adminAttempt = await userA.get("/api/v1/admin/users");
    expect(adminAttempt.status).toBe(403);
  });

  it("USER_B sees and can launch App_B/App_C, but cannot touch USER_A's session", async () => {
    const apps = await userB.get<{ applications: { name: string }[] }>("/api/v1/portal/applications");
    expect(apps.data.applications.map((app) => app.name).sort()).toEqual(["App_B", "App_C"]);

    const launch = await userB.post<{ sessionId: string }>(`/api/v1/__test/legacy/portal/applications/${appC}/launch`, {});
    expect(launch.status).toBe(201);
    await agent.waitForLaunch(5000, 1);

    const crossDelete = await userB.delete(`/api/v1/portal/sessions/${sessionA}`);
    expect(crossDelete.status).toBe(404);

    const terminate = await admin.post(`/api/v1/admin/sessions/${launch.data.sessionId}/terminate`, { reason: "test" });
    expect(terminate.status).toBe(200);
    await waitUntil(async () => agent.terminations.some((termination) => termination.sessionId === launch.data.sessionId));
  });

  it("USER_C sees no applications and cannot establish an application session", async () => {
    const apps = await userC.get<{ applications: unknown[] }>("/api/v1/portal/applications");
    expect(apps.data.applications).toEqual([]);
    const launch = await userC.post(`/api/v1/__test/legacy/portal/applications/${appA}/launch`, {});
    expect(launch.status).toBe(403);
  });

  it("revoking an assignment takes effect on the active session and is audited", async () => {
    const removed = await admin.delete(`/api/v1/admin/applications/${appA}/assignments/${assignmentA}`);
    expect(removed.status).toBe(200);
    await waitUntil(async () => agent.terminations.some((termination) => termination.sessionId === sessionA));
    await waitUntil(async () => {
      const sessions = await userA.get<{ sessions: { id: string; status: string }[] }>("/api/v1/portal/sessions");
      return !sessions.data.sessions.some((session) => session.id === sessionA);
    });
    const after = await userA.get<{ applications: unknown[] }>("/api/v1/portal/applications");
    expect(after.data.applications).toEqual([]);
    const launch = await userA.post(`/api/v1/__test/legacy/portal/applications/${appA}/launch`, {});
    expect(launch.status).toBe(403);

    const audit = await admin.get<{ events: { action: string }[]; meta: { total: number } }>("/api/v1/admin/audit?q=session.launch_denied&pageSize=100");
    expect(audit.data.meta.total).toBeGreaterThanOrEqual(2);
    const revokeAudit = await admin.get<{ events: { action: string }[]; meta: { total: number } }>("/api/v1/admin/audit?pageSize=100");
    expect(revokeAudit.data.events.some((event) => event.action === "session.terminated" || event.action === "assignment.deleted")).toBe(true);
  });

  it("rejects a cookie-authenticated mutation without the CSRF header", async () => {
    const result = await admin.post("/api/v1/admin/groups", { name: "CSRF bypass attempt", description: "" }, false);
    expect(result.status).toBe(403);
    expect((result.data as { error?: { code?: string } }).error?.code).toBe("CSRF_INVALID");
  });

  it("serves real inventory scans from the connected host agent", async () => {
    const scan = await admin.post<{ apps: { name: string }[] }>(`/api/v1/admin/hosts/${agent.hostId}/inventory/scan`, {});
    expect(scan.status).toBe(200);
    expect(scan.data.apps.map((app) => app.name)).toContain("Fake App");
  });
});
