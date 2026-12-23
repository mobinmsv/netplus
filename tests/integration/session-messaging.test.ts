import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { FakeAgent } from "../helpers/fake-agent.js";
import { TestClient } from "../helpers/http.js";
import { assign, createApplication, createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { delay, waitForMessage } from "../helpers/ws.js";

const USER_PASSWORD = "User!Pass2026";

describe("admin to user session messaging", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let agent: FakeAgent;
  let ownerSocket: WebSocket;
  let sessionId = "";

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);

    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userId = await createUserViaAdmin(admin, {
      email: "message.user@test.local",
      displayName: "کاربر پیام",
      roleId: roles.data.roles.find((role) => role.key === "user")!.id,
      password: USER_PASSWORD,
    });
    const applicationId = await createApplication(admin, {
      name: "Message App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
    });
    await assign(admin, applicationId, "user", userId);

    user = new TestClient(server.baseUrl);
    expect((await user.login("message.user@test.local", USER_PASSWORD)).status).toBe(200);

    agent = await FakeAgent.enroll(admin, server.baseUrl);
    const deadline = Date.now() + 8000;
    for (;;) {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      if (hosts.data.hosts.some((host) => host.id === agent.hostId && host.online)) break;
      if (Date.now() > deadline) throw new Error("fake agent did not come online");
      await delay(100);
    }

    const launch = await user.post<{ sessionId: string; wsToken: string }>(
      `/api/v1/__test/legacy/portal/applications/${applicationId}/launch`,
      {},
    );
    expect(launch.status, JSON.stringify(launch.data)).toBe(201);
    sessionId = launch.data.sessionId;
    await agent.waitForLaunch();
    ownerSocket = new WebSocket(`${server.baseUrl.replace(/^http/, "ws")}/ws/session/${sessionId}`, [
      `npv1.${launch.data.wsToken}`,
    ]);
    await waitForMessage(ownerSocket, (message) => message.type === "ready");
  });

  afterAll(async () => {
    ownerSocket?.close();
    if (agent) await agent.close();
    await server?.close();
  });

  it("delivers an operator message to the session and audits it", async () => {
    const delivered = waitForMessage(ownerSocket, (message) => message.type === "notice");
    const sent = await admin.post<{ ok: boolean; deliveredTo: number }>(`/api/v1/admin/sessions/${sessionId}/message`, {
      text: "لطفاً پنجره را ببندید",
    });
    expect(sent.status, JSON.stringify(sent.data)).toBe(200);
    expect(sent.data.deliveredTo).toBe(1);
    const notice = await delivered;
    if (notice.type !== "notice") throw new Error("unreachable");
    expect(notice.message).toBe("لطفاً پنجره را ببندید");

    const events = await server.db.query<{ detail: { text?: string } }>(
      "SELECT detail FROM session_events WHERE session_id=$1 AND type='message'",
      [sessionId],
    );
    expect(events.rows.some((row) => row.detail.text === "لطفاً پنجره را ببندید")).toBe(true);
    const audited = await server.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_events WHERE action='session.message_sent' AND object_id=$1",
      [sessionId],
    );
    expect(audited.rows[0]?.count).toBe("1");
  });

  it("refuses messaging to a user session for a caller without sessions.manage", async () => {
    const denied = await user.post(`/api/v1/admin/sessions/${sessionId}/message`, { text: "hi" });
    expect(denied.status).toBe(403);
  });

  it("forwards a window-state refresh request after a reconnect", async () => {
    // A reloaded/reconnected client has no last state event; the owner asks the
    // agent for the current native state. This must reach the host unchanged.
    ownerSocket.send(JSON.stringify({ type: "window", action: "state" }));
    const deadline = Date.now() + 5000;
    for (;;) {
      const received = agent.received.some(
        (message) => message.type === "session.window" && message.sessionId === sessionId && message.action === "state",
      );
      if (received) break;
      if (Date.now() > deadline) throw new Error("window state request was not forwarded");
      await delay(25);
    }
    expect(
      agent.received.some(
        (message) => message.type === "session.window" && message.sessionId === sessionId && message.action === "state",
      ),
    ).toBe(true);
  });
});
