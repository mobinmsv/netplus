import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";

const PASSWORD = "Admin!Pass2026";

describe("delegated administrator cannot escalate to super_admin", () => {
  let server: TestServer;
  let superAdmin: TestClient;
  let delegated: TestClient;
  let normalUser: TestClient;
  let superAdminId: string;
  let delegatedId: string;
  let normalUserId: string;
  let superRoleId: string;

  beforeAll(async () => {
    server = await createTestServer();
    superAdmin = new TestClient(server.baseUrl);
    expect((await superAdmin.login(server.adminUsername, server.adminPassword)).status).toBe(200);

    const me = await superAdmin.get<{ user: { id: string } }>("/api/v1/auth/me");
    superAdminId = me.data.user.id;

    const roles = await superAdmin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const administrator = roles.data.roles.find((role) => role.key === "administrator")!;
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    superRoleId = roles.data.roles.find((role) => role.key === "super_admin")!.id;

    delegatedId = await createUserViaAdmin(superAdmin, {
      email: "delegated.admin@test.local",
      displayName: "مدیر واگذارشده",
      roleId: administrator.id,
      password: PASSWORD,
    });
    normalUserId = await createUserViaAdmin(superAdmin, {
      email: "normal.user@test.local",
      displayName: "کاربر عادی",
      roleId: userRole.id,
      password: PASSWORD,
    });

    delegated = new TestClient(server.baseUrl);
    expect((await delegated.login("delegated.admin@test.local", PASSWORD)).status).toBe(200);
    normalUser = new TestClient(server.baseUrl);
    expect((await normalUser.login("normal.user@test.local", PASSWORD)).status).toBe(200);
  });

  afterAll(async () => {
    await server?.close();
  });

  it("rejects self role assignment and granting a role with more permissions", async () => {
    const selfElevate = await delegated.patch(`/api/v1/admin/users/${delegatedId}`, { roleId: superRoleId });
    expect(selfElevate.status).toBe(403);
    expect((selfElevate.data as { error?: { code?: string } }).error?.code).toBe("SELF_ROLE_CHANGE_DENIED");

    const createSuper = await delegated.post("/api/v1/admin/users", {
      email: "escalated@test.local",
      username: "escalated",
      displayName: "Escalated",
      roleId: superRoleId,
      status: "active",
      mustChangePassword: false,
    });
    expect(createSuper.status).toBe(403);
    expect((createSuper.data as { error?: { code?: string } }).error?.code).toBe("ROLE_ESCALATION_DENIED");

    const createRole = await delegated.post("/api/v1/admin/roles", {
      key: "shadow_admin",
      name: "Shadow admin",
      permissions: ["users.write", "security.write"],
    });
    expect(createRole.status).toBe(403);
    expect((createRole.data as { error?: { code?: string } }).error?.code).toBe("ROLE_ESCALATION_DENIED");
    const selfGroup = await delegated.patch(`/api/v1/admin/users/${delegatedId}`, { groupIds: [randomUUID()] });
    expect(selfGroup.status).toBe(403);
    expect((selfGroup.data as { error?: { code?: string } }).error?.code).toBe("SELF_GROUP_CHANGE_DENIED");
  });

  it("cannot reset, suspend, or unlock a higher-privileged super_admin", async () => {
    const reset = await delegated.post(`/api/v1/admin/users/${superAdminId}/reset-password`, {});
    expect(reset.status).toBe(403);
    expect((reset.data as { error?: { code?: string } }).error?.code).toBe("PRIVILEGE_ESCALATION_DENIED");

    const suspend = await delegated.delete(`/api/v1/admin/users/${superAdminId}`);
    expect(suspend.status).toBe(403);

    const patch = await delegated.patch(`/api/v1/admin/users/${superAdminId}`, { status: "suspended" });
    expect(patch.status).toBe(403);
  });

  it("still allows managing a lower-privileged user", async () => {
    const reset = await delegated.post<{ temporaryPassword: string }>(`/api/v1/admin/users/${normalUserId}/reset-password`, {});
    expect(reset.status).toBe(200);
    expect(typeof reset.data.temporaryPassword).toBe("string");
  });

  it("keeps the super_admin account intact after the escalation attempts", async () => {
    const me = await superAdmin.get<{ user: { id: string; roleKeys: string[]; status: string } }>("/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.data.user.id).toBe(superAdminId);
    expect(me.data.user.roleKeys).toContain("super_admin");
    expect(me.data.user.status).toBe("active");
  });
});
