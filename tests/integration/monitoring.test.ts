import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";

describe("monitoring endpoints", () => {
  let server: TestServer;
  let admin: TestClient;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
  });

  afterAll(async () => {
    await server.close();
  });

  it("serves health under the portal API prefix used by the monitoring page", async () => {
    const response = await admin.get<{ status: string; database: string; version: string }>("/api/v1/health");
    expect(response.status, JSON.stringify(response.data)).toBe(200);
    expect(response.data).toMatchObject({ status: "ok", database: "ok" });
  });

  it("serves Prometheus metrics to authorized monitoring users without loopback-only 403", async () => {
    const anonymous = new TestClient(server.baseUrl);
    expect((await anonymous.getBytes("/api/v1/admin/monitoring/metrics")).status).toBe(401);

    const metrics = await admin.getBytes("/api/v1/admin/monitoring/metrics");
    expect(metrics.status).toBe(200);
    expect(metrics.headers.get("content-type") ?? "").toContain("text/plain");
    const body = metrics.bytes.toString("utf8");
    expect(body).toContain("netplus_up 1");
    expect(body).toContain("netplus_users_active");
    expect(body).toContain("netplus_hosts_online");

    const role = await server.db.query<{ id: string }>("SELECT id FROM roles WHERE org_id=$1 AND key='user'", [server.orgId]);
    const roleId = role.rows[0]?.id;
    expect(roleId).toBeTruthy();
    await createUserViaAdmin(admin, {
      email: "monuser@example.test",
      displayName: "Monitoring Unprivileged",
      roleId: roleId!,
      password: "MonitoringUser!2026",
    });
    const unprivileged = new TestClient(server.baseUrl);
    expect((await unprivileged.login("monuser@example.test", "MonitoringUser!2026")).status).toBe(200);
    expect((await unprivileged.getBytes("/api/v1/admin/monitoring/metrics")).status).toBe(403);
  });
});
