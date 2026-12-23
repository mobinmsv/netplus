import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";

const PASSWORD = "Denial!Pass2026";

describe("expiring IP denials (SEC-B)", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;

  beforeAll(async () => {
    // A denial must be able to block loopback in this suite, otherwise the test
    // could never observe enforcement on the test transport.
    server = await createTestServer({ ACCESS_CONTROL_LOOPBACK_BYPASS: "false", ACCESS_CONTROL_CACHE_SECONDS: "0" });
    admin = new TestClient(server.baseUrl);
    const login = await admin.login(server.adminUsername, server.adminPassword);
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRoleId = roles.data.roles.find((role) => role.key === "user")!.id;
    await createUserViaAdmin(admin, {
      email: "denial-user@test.local",
      displayName: "Denial User",
      roleId: userRoleId,
      password: PASSWORD,
    });
    user = new TestClient(server.baseUrl);
  });

  afterAll(async () => {
    await server.db.query("DELETE FROM security_ip_denials WHERE org_id=$1", [server.orgId]).catch(() => undefined);
    await server?.close();
  });

  it("validates input and is permission-gated", async () => {
    const invalidIp = await admin.post<{ error?: { code?: string } }>("/api/v1/admin/security/denials", {
      ip: "999.1.1.1",
      reason: "bad",
      expiresInMinutes: 5,
    });
    expect(invalidIp.status).toBe(400);

    const badDuration = await admin.post<{ error?: { code?: string } }>("/api/v1/admin/security/denials", {
      ip: "203.0.113.9",
      reason: "bad",
      expiresInMinutes: 0,
    });
    expect(badDuration.status).toBe(400);

    const created = await admin.post<{ denial: { id: string; ip: string; active: boolean } }>(
      "/api/v1/admin/security/denials",
      { ip: "203.0.113.9", reason: "abuse", expiresInMinutes: 5 },
    );
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    expect(created.data.denial.ip).toBe("203.0.113.9");
    expect(created.data.denial.active).toBe(true);

    const listed = await admin.get<{ denials: { ip: string }[] }>("/api/v1/admin/security/denials");
    expect(listed.data.denials.some((denial) => denial.ip === "203.0.113.9")).toBe(true);

    const createdAudit = await server.db.query<{ detail: Record<string, unknown> }>(
      "SELECT detail FROM audit_events WHERE org_id=$1 AND action='security.ip_denial_created' ORDER BY created_at DESC LIMIT 1",
      [server.orgId],
    );
    expect(createdAudit.rows[0]?.detail.ip).toBe("203.0.113.9");

    // A normal user cannot read or create denials.
    const userLogin = await user.login("denial-user@test.local", PASSWORD);
    expect(userLogin.status, JSON.stringify(userLogin.data)).toBe(200);
    const deniedRead = await user.get<{ error?: { code?: string } }>("/api/v1/admin/security/denials");
    expect(deniedRead.status).toBe(403);
    const deniedWrite = await user.post<{ error?: { code?: string } }>("/api/v1/admin/security/denials", {
      ip: "198.51.100.7",
      reason: "nope",
      expiresInMinutes: 5,
    });
    expect(deniedWrite.status).toBe(403);

    await admin.delete(`/api/v1/admin/security/denials/${created.data.denial.id}`);
  });

  it("blocks an active denial before policy evaluation, audits it, and lifts automatically on expiry", async () => {
    await server.db.query(
      `INSERT INTO security_ip_denials (org_id, ip, reason, expires_at)
       VALUES ($1, '127.0.0.1'::inet, 'test block', now() + interval '10 minutes')`,
      [server.orgId],
    );

    const blocked = await new TestClient(server.baseUrl).login("denial-user@test.local", PASSWORD);
    expect(blocked.status).toBe(403);
    expect((blocked.data as { error?: { code?: string; details?: { reason?: string } } }).error?.code).toBe("ACCESS_NETWORK_DENIED");
    expect((blocked.data as { error?: { details?: { reason?: string } } }).error?.details?.reason).toBe("ip_temporarily_denied");

    const denialAudit = await server.db.query<{ detail: Record<string, unknown> }>(
      "SELECT detail FROM audit_events WHERE org_id=$1 AND action='security.network_denied' ORDER BY created_at DESC LIMIT 1",
      [server.orgId],
    );
    expect(denialAudit.rows[0]?.detail.reason).toBe("ip_temporarily_denied");
    expect(denialAudit.rows[0]?.detail.path).toBe("/api/v1/auth/login");

    // Expired rows must never be enforced, even though they remain stored.
    await server.db.query(
      "DELETE FROM security_ip_denials WHERE org_id=$1 AND ip='127.0.0.1'::inet",
      [server.orgId],
    );
    await server.db.query(
      `INSERT INTO security_ip_denials (org_id, ip, reason, expires_at)
       VALUES ($1, '127.0.0.1'::inet, 'already expired', now() - interval '1 minute')`,
      [server.orgId],
    );
    const afterExpiry = await new TestClient(server.baseUrl).login("denial-user@test.local", PASSWORD);
    expect(afterExpiry.status, JSON.stringify(afterExpiry.data)).toBe(200);

    await server.db.query(
      "DELETE FROM security_ip_denials WHERE org_id=$1 AND ip='127.0.0.1'::inet",
      [server.orgId],
    );
  });
});
