import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assign, createApplication, createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FakeAgent } from "../helpers/fake-agent.js";
import type { RdpLaunchResponse } from "../../packages/shared/src/rdp.js";

const PASSWORD = "Rdp!Pass2026";

describe("shared Windows desktop assignment", () => {
  let server: TestServer;
  let admin: TestClient;
  let userRoleId: string;

  async function createUser(prefix: string): Promise<{ id: string; email: string; client: TestClient }> {
    const email = `${prefix}@test.local`;
    const id = await createUserViaAdmin(admin, {
      email,
      displayName: prefix,
      roleId: userRoleId,
      password: PASSWORD,
    });
    const client = new TestClient(server.baseUrl);
    const login = await client.login(email, PASSWORD);
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    return { id, email, client };
  }

  async function createApp(name: string, kind: "application" | "desktop", userId: string | null): Promise<string> {
    const appId = await createApplication(admin, {
      name,
      kind,
      executablePath: kind === "desktop" ? "" : "C:\\Windows\\System32\\charmap.exe",
      instanceLimit: 5,
    });
    if (userId) await assign(admin, appId, "user", userId);
    return appId;
  }

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    userRoleId = roles.data.roles.find((role) => role.key === "user")!.id;
  });

  afterAll(async () => {
    await server?.close();
  });

  it("runs a shared desktop under the assigned Windows account and blocks concurrent use of that account", async () => {
    const agent = await FakeAgent.enroll(admin, server.baseUrl, "RDP-SHARED-DESKTOP-HOST");
    try {
      const refresh = await admin.post(`/api/v1/admin/hosts/${agent.hostId}/rdp-readiness/refresh`, {});
      expect(refresh.status, JSON.stringify(refresh.data)).toBe(200);
      const owner = await createUser("rdpdeskowner");
      const requester = await createUser("rdpdeskuser");
      const appId = await createApp("Shared Windows Desktop", "desktop", requester.id);
      const updated = await admin.patch(`/api/v1/admin/applications/${appId}`, { desktopUserId: owner.id });
      expect(updated.status, JSON.stringify(updated.data)).toBe(200);

      const launch = await requester.client.post<RdpLaunchResponse>(
        `/api/v1/portal/applications/${appId}/launch`,
        {},
      );
      expect(launch.status, JSON.stringify(launch.data)).toBe(201);
      expect(launch.data.credentialHint).toMatchObject({
        username: "rdpdeskowner",
        isOwnAccount: false,
      });
      const ownerAccount = await server.db.query<{ sid: string }>(
        "SELECT sid FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2",
        [owner.id, agent.hostId],
      );
      const session = await server.db.query<{
        windows_sid: string;
        metadata: { assignedDesktop?: boolean; windowsUserId?: string };
      }>(
        "SELECT s.windows_sid, s.metadata FROM sessions s JOIN rdp_launches l ON l.session_id=s.id WHERE l.id=$1",
        [launch.data.launchId],
      );
      expect(session.rows[0]?.windows_sid).toBe(ownerAccount.rows[0]?.sid);
      expect(session.rows[0]?.metadata.assignedDesktop).toBe(true);
      expect(session.rows[0]?.metadata.windowsUserId).toBe(owner.id);
      const launchRow = await server.db.query<{ windows_user_id: string }>(
        "SELECT windows_user_id FROM rdp_launches WHERE id=$1",
        [launch.data.launchId],
      );
      expect(launchRow.rows[0]?.windows_user_id).toBe(owner.id);

      const second = await requester.client.post<{ error?: { code?: string } }>(
        `/api/v1/portal/applications/${appId}/launch`,
        {},
      );
      expect(second.status, JSON.stringify(second.data)).toBe(409);
      expect(second.data.error?.code).toBe("WINDOWS_DESKTOP_IN_USE");

      await server.db.query("UPDATE users SET status='suspended' WHERE id=$1", [owner.id]);
      await server.db.query(
        "UPDATE sessions SET status='ended' WHERE id=(SELECT session_id FROM rdp_launches WHERE id=$1)",
        [launch.data.launchId],
      );
      const unavailable = await requester.client.post<{ error?: { code?: string } }>(
        `/api/v1/portal/applications/${appId}/launch`,
        {},
      );
      expect(unavailable.status, JSON.stringify(unavailable.data)).toBe(409);
      expect(unavailable.data.error?.code).toBe("DESKTOP_ASSIGNED_USER_UNAVAILABLE");

      const invalidOwner = await admin.patch<{ error?: { code?: string } }>(`/api/v1/admin/applications/${appId}`, {
        desktopUserId: owner.id,
      });
      expect(invalidOwner.status).toBe(400);
    } finally {
      await agent.close();
    }
  });

  it("rejects a desktop assignment on a RemoteApp application during update", async () => {
    const { id: userId } = await createUser("rdpdeskassign1");
    const appId = await createApp("RAIL Only App", "application", null);
    const invalid = await admin.patch<{ error?: { code?: string } }>(`/api/v1/admin/applications/${appId}`, {
      desktopUserId: userId,
    });
    expect(invalid.status).toBe(400);
  });
});
