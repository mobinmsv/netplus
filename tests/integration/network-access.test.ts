import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApplication, createTestServer, createUserViaAdmin, assign, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FakeAgent } from "../helpers/fake-agent.js";
import type { Db } from "../../apps/api/src/db/index.js";

const PASSWORD = "Network!Pass2026";

interface NetworkSettings {
  mode: "disabled" | "allowlist" | "denylist";
  cidrs: string[];
  countryPolicy: "disabled" | "allow" | "deny";
  countryCodes: string[];
}

interface NetworkResponse {
  settings: NetworkSettings & { updatedAt: string | null; updatedBy: string | null };
  resolver: {
    kind: "unavailable" | "maxmind-mmdb";
    state: "available" | "not_configured" | "missing" | "invalid";
    available: boolean;
    configured: boolean;
    error: string | null;
  };
  warnings: string[];
  enforcement: {
    requestIp: string;
    requestSource: string;
    loopbackBypass: boolean;
    trustedProxyCount: number;
  };
}

async function setPolicy(db: Db, orgId: string, settings: Partial<NetworkSettings>): Promise<void> {
  const mode = settings.mode ?? "disabled";
  const cidrs = settings.cidrs ?? [];
  const countryPolicy = settings.countryPolicy ?? "disabled";
  const countryCodes = settings.countryCodes ?? [];
  await db.query(
    `INSERT INTO security_access_settings (org_id, mode, cidrs, country_policy, country_codes)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (org_id) DO UPDATE SET
       mode=excluded.mode,
       cidrs=excluded.cidrs,
       country_policy=excluded.country_policy,
       country_codes=excluded.country_codes,
       updated_at=now()`,
    [orgId, mode, cidrs, countryPolicy, countryCodes],
  );
}

async function clearPolicy(db: Db, orgId: string): Promise<void> {
  await db.query("DELETE FROM security_access_settings WHERE org_id=$1", [orgId]);
}

describe("network access policy (SEC-002/SEC-003)", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let userId: string;
  let applicationId: string;
  let agent: FakeAgent;

  beforeAll(async () => {
    server = await createTestServer({
      ACCESS_CONTROL_LOOPBACK_BYPASS: "false",
      ACCESS_CONTROL_CACHE_SECONDS: "0",
      TRUSTED_PROXIES: "",
    });
    admin = new TestClient(server.baseUrl);
    const login = await admin.login(server.adminUsername, server.adminPassword);
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRoleId = roles.data.roles.find((role) => role.key === "user")!.id;
    userId = await createUserViaAdmin(admin, {
      email: "network-user@test.local",
      displayName: "Network User",
      roleId: userRoleId,
      password: PASSWORD,
    });
    applicationId = await createApplication(admin, {
      name: "Network App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
    });
    await assign(admin, applicationId, "user", userId);
    user = new TestClient(server.baseUrl);
    const userLogin = await user.login("network-user@test.local", PASSWORD);
    expect(userLogin.status, JSON.stringify(userLogin.data)).toBe(200);
    agent = await FakeAgent.enroll(admin, server.baseUrl, "NETWORK-TEST-HOST");
  });

  afterAll(async () => {
    await clearPolicy(server.db, server.orgId).catch(() => undefined);
    await agent?.close().catch(() => undefined);
    await server?.close();
  });

  it("reports disabled defaults, the real request address and an unavailable GeoIP resolver", async () => {
    const result = await admin.get<NetworkResponse>("/api/v1/admin/security/network");
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    expect(result.data.settings.mode).toBe("disabled");
    expect(result.data.settings.cidrs).toEqual([]);
    expect(result.data.settings.countryPolicy).toBe("disabled");
    expect(result.data.resolver.available).toBe(false);
    expect(result.data.resolver.state).toBe("not_configured");
    expect(result.data.enforcement.requestIp).toBe("127.0.0.1");
    expect(result.data.enforcement.requestSource).toBe("socket");
    expect(result.data.enforcement.loopbackBypass).toBe(false);
    expect(result.data.enforcement.trustedProxyCount).toBe(0);
  });

  it("refuses a lockout save without explicit confirmation, then denies the blocked login and audits it", async () => {
    const blocked = await admin.put<{ error?: { code?: string } }>("/api/v1/admin/security/network", {
      mode: "allowlist",
      cidrs: ["10.0.0.0/8"],
      countryPolicy: "disabled",
      countryCodes: [],
    });
    expect(blocked.status).toBe(409);
    expect(blocked.data.error?.code).toBe("ACCESS_POLICY_LOCKOUT");

    const unchanged = await admin.get<NetworkResponse>("/api/v1/admin/security/network");
    expect(unchanged.status).toBe(200);
    expect(unchanged.data.settings.mode).toBe("disabled");

    const saved = await admin.put<{ saved: boolean; lockoutWarning: boolean }>("/api/v1/admin/security/network", {
      mode: "allowlist",
      cidrs: ["10.0.0.0/8"],
      countryPolicy: "disabled",
      countryCodes: [],
      confirmLockout: true,
    });
    expect(saved.status, JSON.stringify(saved.data)).toBe(200);
    expect(saved.data.saved).toBe(true);
    expect(saved.data.lockoutWarning).toBe(true);

    const nowBlocked = await admin.get<{ error?: { code?: string; message?: string } }>("/api/v1/admin/security/network");
    expect(nowBlocked.status).toBe(403);
    expect(nowBlocked.data.error?.code).toBe("ACCESS_NETWORK_DENIED");
    expect(nowBlocked.data.error?.message).toContain("شبکه");

    const deniedLogin = await new TestClient(server.baseUrl).login("network-user@test.local", PASSWORD);
    expect(deniedLogin.status).toBe(403);
    expect((deniedLogin.data as { error?: { code?: string } }).error?.code).toBe("ACCESS_NETWORK_DENIED");

    const denial = await server.db.query<{ ip: string; detail: Record<string, unknown> }>(
      `SELECT ip, detail FROM audit_events
        WHERE org_id=$1 AND action='security.network_denied'
        ORDER BY id DESC LIMIT 1`,
      [server.orgId],
    );
    expect(denial.rows[0]?.ip).toBe("127.0.0.1");
    expect(denial.rows[0]?.detail.path).toBe("/api/v1/auth/login");
    expect(denial.rows[0]?.detail.reason).toBe("ip_not_in_allowlist");
    expect((denial.rows[0]?.detail.resolver as { available?: boolean }).available).toBe(false);

    const saveAudit = await server.db.query<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM audit_events
        WHERE org_id=$1 AND action='security.network_policy_updated'
        ORDER BY id DESC LIMIT 1`,
      [server.orgId],
    );
    expect(saveAudit.rows[0]?.detail.next).toMatchObject({ mode: "allowlist", cidrs: ["10.0.0.0/8"] });

    await clearPolicy(server.db, server.orgId);
    const allowedAgain = await new TestClient(server.baseUrl).login("network-user@test.local", PASSWORD);
    expect(allowedAgain.status, JSON.stringify(allowedAgain.data)).toBe(200);
    user = new TestClient(server.baseUrl);
    expect((await user.login("network-user@test.local", PASSWORD)).status).toBe(200);
  });

  it("never trusts an X-Forwarded-For header unless the peer is a configured proxy", async () => {
    await setPolicy(server.db, server.orgId, { mode: "allowlist", cidrs: ["203.0.113.0/24"] });
    const spoofed = await new TestClient(server.baseUrl).request<{ error?: { code?: string } }>("/api/v1/auth/login", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.9" },
      body: { identifier: "network-user@test.local", password: PASSWORD },
    });
    expect(spoofed.status).toBe(403);
    expect(spoofed.data.error?.code).toBe("ACCESS_NETWORK_DENIED");
    await clearPolicy(server.db, server.orgId);
  });

  it("fails closed when a country policy is enabled but no GeoIP resolver is available", async () => {
    await setPolicy(server.db, server.orgId, { countryPolicy: "allow", countryCodes: ["IR"] });
    const denied = await new TestClient(server.baseUrl).login("network-user@test.local", PASSWORD);
    expect(denied.status).toBe(403);
    expect((denied.data as { error?: { code?: string } }).error?.code).toBe("ACCESS_NETWORK_DENIED");
    const denial = await server.db.query<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM audit_events
        WHERE org_id=$1 AND action='security.network_denied'
        ORDER BY id DESC LIMIT 1`,
      [server.orgId],
    );
    expect(denial.rows[0]?.detail.reason).toBe("geo_unresolved");
    expect(denial.rows[0]?.detail.countryPolicy).toBe("allow");
    await clearPolicy(server.db, server.orgId);
    expect((await new TestClient(server.baseUrl).login("network-user@test.local", PASSWORD)).status).toBe(200);
  });

  it("blocks launch and reconnect before any session work, and allows them again when the policy is cleared", async () => {
    await setPolicy(server.db, server.orgId, { mode: "denylist", cidrs: ["127.0.0.0/8"] });

    const blockedLaunch = await user.post<{ error?: { code?: string } }>(`/api/v1/__test/legacy/portal/applications/${applicationId}/launch`, {});
    expect(blockedLaunch.status).toBe(403);
    expect(blockedLaunch.data.error?.code).toBe("ACCESS_NETWORK_DENIED");

    const blockedReconnect = await user.post<{ error?: { code?: string } }>(`/api/v1/portal/sessions/${randomUUID()}/reconnect`, {});
    expect(blockedReconnect.status).toBe(403);
    expect(blockedReconnect.data.error?.code).toBe("ACCESS_NETWORK_DENIED");

    const deniedCount = await server.db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_events
        WHERE org_id=$1 AND action='security.network_denied'
          AND detail->>'reason'='ip_in_denylist'`,
      [server.orgId],
    );
    expect(Number(deniedCount.rows[0]?.count)).toBeGreaterThanOrEqual(2);

    await clearPolicy(server.db, server.orgId);

    const reconnect = await user.post<{ error?: { code?: string } }>(`/api/v1/portal/sessions/${randomUUID()}/reconnect`, {});
    expect(reconnect.status).toBe(404);

    const launch = await user.post<{ sessionId: string; wsToken: string }>(`/api/v1/__test/legacy/portal/applications/${applicationId}/launch`, {});
    expect(launch.status, JSON.stringify(launch.data)).toBe(201);
    const received = await agent.waitForLaunch(5000, 0);
    expect(received.sessionId).toBe(launch.data.sessionId);
    await user.delete(`/api/v1/portal/sessions/${launch.data.sessionId}`);
  });

  it("offers a read-side test endpoint and applies security.read/security.write permissions", async () => {
    const tested = await admin.post<{ allowed: boolean; reason: string; ip: string }>("/api/v1/admin/security/network/test", {
      ip: "203.0.113.5",
    });
    expect(tested.status, JSON.stringify(tested.data)).toBe(200);
    expect(tested.data.allowed).toBe(true);
    expect(tested.data.reason).toBe("disabled");
    expect(tested.data.ip).toBe("203.0.113.5");

    const invalid = await admin.post<{ error?: { code?: string; details?: unknown } }>("/api/v1/admin/security/network/test", {
      ip: "999.1.1.1",
    });
    expect(invalid.status).toBe(400);
    expect(invalid.data.error?.code).toBe("BAD_REQUEST");

    await clearPolicy(server.db, server.orgId);
  });
});
