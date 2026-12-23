import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";

const PASSWORD = "Posture!Pass2026";

describe("endpoint protection and firewall status are read-only (SEC-006/007)", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    const login = await admin.login(server.adminUsername, server.adminPassword);
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRoleId = roles.data.roles.find((role) => role.key === "user")!.id;
    await createUserViaAdmin(admin, {
      email: "posture-user@test.local",
      displayName: "Posture User",
      roleId: userRoleId,
      password: PASSWORD,
    });
    user = new TestClient(server.baseUrl);
    const userLogin = await user.login("posture-user@test.local", PASSWORD);
    expect(userLogin.status, JSON.stringify(userLogin.data)).toBe(200);
  });

  afterAll(async () => {
    await server?.close();
  });

  it("is permission-gated", async () => {
    expect((await user.get("/api/v1/admin/security/endpoint-protection")).status).toBe(403);
    expect((await user.get("/api/v1/admin/security/firewall")).status).toBe(403);
  });

  it("returns honest, parseable status without claiming EDR or enforcement", async () => {
    const endpoint = await admin.get<{
      available: boolean;
      source: string;
      limitations: string[];
      defender?: { runningMode: string; thirdPartyAv: unknown[] };
    }>("/api/v1/admin/security/endpoint-protection");
    expect(endpoint.status).toBe(200);
    expect(["windows-defender", "unsupported"]).toContain(endpoint.data.source);
    expect(endpoint.data.limitations.join(" ")).toMatch(/not an EDR integration/);
    if (endpoint.data.available) {
      expect(typeof endpoint.data.defender?.runningMode).toBe("string");
      expect(Array.isArray(endpoint.data.defender?.thirdPartyAv)).toBe(true);
    }

    const firewall = await admin.get<{
      available: boolean;
      expectedPort: number;
      profiles: unknown[];
      netplusRules: unknown[];
      drift: string[];
      limitations: string[];
    }>("/api/v1/admin/security/firewall");
    expect(firewall.status).toBe(200);
    expect(firewall.data.expectedPort).toBe(8080);
    expect(Array.isArray(firewall.data.profiles)).toBe(true);
    expect(Array.isArray(firewall.data.netplusRules)).toBe(true);
    expect(firewall.data.limitations.join(" ")).toMatch(/never opens/i);
  });

  it("exposes no runtime mutation route", async () => {
    const postEndpoint = await admin.post("/api/v1/admin/security/endpoint-protection", {});
    const putFirewall = await admin.put("/api/v1/admin/security/firewall", {});
    expect(postEndpoint.status).toBe(404);
    expect(putFirewall.status).toBe(404);
  });
});
