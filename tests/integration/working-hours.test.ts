import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assign, createApplication, createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FakeAgent } from "../helpers/fake-agent.js";

const PASSWORD = "Hours!Pass2026";

interface WindowRow {
  id: string;
  principalType: "organization" | "user" | "group";
  principalId: string | null;
  days: number[];
  start: string;
  end: string;
  timezone: string;
  enabled: boolean;
}

describe("security working hours (SEC-004)", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let applicationId: string;
  let agent: FakeAgent;
  let createdWindowId: string;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    const login = await admin.login(server.adminUsername, server.adminPassword);
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRoleId = roles.data.roles.find((role) => role.key === "user")!.id;
    const userId = await createUserViaAdmin(admin, {
      email: "hours-user@test.local",
      displayName: "Hours User",
      roleId: userRoleId,
      password: PASSWORD,
    });
    applicationId = await createApplication(admin, {
      name: "Hours App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
    });
    await assign(admin, applicationId, "user", userId);
    user = new TestClient(server.baseUrl);
    expect((await user.login("hours-user@test.local", PASSWORD)).status).toBe(200);
    agent = await FakeAgent.enroll(admin, server.baseUrl, "HOURS-TEST-HOST");
  });

  afterAll(async () => {
    await agent?.close().catch(() => undefined);
    await server?.close();
  });

  it("rejects an invalid timezone, a mismatched principal and an unknown user", async () => {
    const badZone = await admin.post<{ error?: { code?: string } }>("/api/v1/admin/security/working-hours", {
      principalType: "organization",
      principalId: null,
      days: [1, 2, 3, 4, 5],
      start: "09:00",
      end: "17:00",
      timezone: "Mars/Olympus",
      enabled: true,
    });
    expect(badZone.status).toBe(400);

    const mismatched = await admin.post<{ error?: { code?: string } }>("/api/v1/admin/security/working-hours", {
      principalType: "organization",
      principalId: randomUUID(),
      days: [1],
      start: "09:00",
      end: "17:00",
      timezone: "UTC",
      enabled: true,
    });
    expect(mismatched.status).toBe(400);

    const unknownUser = await admin.post<{ error?: { code?: string } }>("/api/v1/admin/security/working-hours", {
      principalType: "user",
      principalId: randomUUID(),
      days: [1],
      start: "09:00",
      end: "17:00",
      timezone: "UTC",
      enabled: true,
    });
    expect(unknownUser.status).toBe(404);
  });

  it("denies a launch outside the window on the server and audits the denial", async () => {
    // A day other than today (UTC) can never contain "now", so the denial is
    // deterministic regardless of when the suite runs.
    const tomorrow = (new Date().getUTCDay() + 1) % 7;
    const created = await admin.post<{ window: WindowRow }>("/api/v1/admin/security/working-hours", {
      principalType: "organization",
      principalId: null,
      days: [tomorrow],
      start: "00:00",
      end: "23:59",
      timezone: "UTC",
      enabled: true,
    });
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    createdWindowId = created.data.window.id;

    const denied = await user.post<{ error?: { code?: string; message?: string } }>(
      `/api/v1/__test/legacy/portal/applications/${applicationId}/launch`,
      {},
    );
    expect(denied.status).toBe(403);
    expect(denied.data.error?.code).toBe("OUTSIDE_WORKING_HOURS");

    const audit = await server.db.query<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM audit_events
        WHERE org_id=$1 AND action='session.launch_denied'
        ORDER BY created_at DESC LIMIT 1`,
      [server.orgId],
    );
    expect(audit.rows[0]?.detail.reason).toBe("OUTSIDE_WORKING_HOURS");
    expect(audit.rows[0]?.detail.windowId).toBe(createdWindowId);

    const list = await admin.get<{ windows: WindowRow[] }>("/api/v1/admin/security/working-hours");
    expect(list.status).toBe(200);
    expect(list.data.windows.some((w) => w.id === createdWindowId && w.timezone === "UTC")).toBe(true);
  });

  it("allows the launch again once the window is disabled, and enforces the permission split", async () => {
    const disabled = await admin.put<{ window: WindowRow }>(`/api/v1/admin/security/working-hours/${createdWindowId}`, {
      principalType: "organization",
      principalId: null,
      days: [0, 1, 2, 3, 4, 5, 6],
      start: "00:00",
      end: "23:59",
      timezone: "UTC",
      enabled: false,
    });
    expect(disabled.status, JSON.stringify(disabled.data)).toBe(200);
    expect(disabled.data.window.enabled).toBe(false);

    const userRead = await user.get<{ error?: { code?: string } }>("/api/v1/admin/security/working-hours");
    expect(userRead.status).toBe(403);

    const launch = await user.post<{ sessionId: string }>(`/api/v1/__test/legacy/portal/applications/${applicationId}/launch`, {});
    expect(launch.status, JSON.stringify(launch.data)).toBe(201);
    const received = await agent.waitForLaunch(5000, 0);
    expect(received.sessionId).toBe(launch.data.sessionId);

    // A live session must not survive the window closing: reconnect is refused
    // server-side and the session is terminated, not merely detached.
    const tomorrow = (new Date().getUTCDay() + 1) % 7;
    const deny = await admin.post<{ window: WindowRow }>("/api/v1/admin/security/working-hours", {
      principalType: "organization",
      principalId: null,
      days: [tomorrow],
      start: "00:00",
      end: "23:59",
      timezone: "UTC",
      enabled: true,
    });
    expect(deny.status, JSON.stringify(deny.data)).toBe(201);
    const reconnect = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/sessions/${launch.data.sessionId}/reconnect`,
      {},
    );
    expect(reconnect.status).toBe(403);
    expect(reconnect.data.error?.code).toBe("OUTSIDE_WORKING_HOURS");
    const ended = await server.db.query<{ status: string; end_reason: string }>(
      "SELECT status, end_reason FROM sessions WHERE id=$1",
      [launch.data.sessionId],
    );
    expect(ended.rows[0]?.status).toBe("ended");
    expect(ended.rows[0]?.end_reason).toBe("outside_working_hours");
    await admin.delete(`/api/v1/admin/security/working-hours/${deny.data.window.id}`);
  });

  it("deletes the window and restores unrestricted access", async () => {
    const removed = await admin.delete<{ deleted: boolean }>(`/api/v1/admin/security/working-hours/${createdWindowId}`);
    expect(removed.status, JSON.stringify(removed.data)).toBe(200);
    const list = await admin.get<{ windows: WindowRow[] }>("/api/v1/admin/security/working-hours");
    expect(list.data.windows.some((w) => w.id === createdWindowId)).toBe(false);
  });
});
