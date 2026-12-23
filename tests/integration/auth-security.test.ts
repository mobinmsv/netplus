import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { totpCode } from "../../apps/api/src/lib/totp.js";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { forceRecentAuthByEmail } from "../helpers/auth.js";

const PASSWORD = "Auth!Pass2026";

describe("authentication and session security", () => {
  let server: TestServer;
  let admin: TestClient;
  let userRoleId: string;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    const login = await admin.login(server.adminUsername, server.adminPassword);
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    userRoleId = roles.data.roles.find((role) => role.key === "user")!.id;
  });

  afterAll(async () => {
    await server?.close();
  });

  it("issues an HttpOnly, SameSite=Lax session cookie and never returns password material", async () => {
    const client = new TestClient(server.baseUrl);
    const result = await client.login("admin@netplus.test", server.adminPassword);
    expect(result.status).toBe(200);
    const setCookies = result.headers.getSetCookie();
    const sessionCookie = setCookies.find((cookie) => cookie.startsWith("np_session="));
    expect(sessionCookie).toContain("HttpOnly");
    expect(sessionCookie?.toLowerCase()).toContain("samesite=lax");
    expect(JSON.stringify(result.data)).not.toContain("password_hash");
    expect(JSON.stringify(result.data)).not.toContain("totp_secret");
  });

  it("locks an account after five failed passwords and audits every failure", async () => {
    const lockEmail = "lock@test.local";
    await createUserViaAdmin(admin, { email: lockEmail, displayName: "Lock Test", roleId: userRoleId, password: PASSWORD });
    const attacker = new TestClient(server.baseUrl);
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await attacker.login(lockEmail, "Wrong!Password2026");
      expect(result.status).toBe(401);
    }
    const locked = await attacker.login(lockEmail, PASSWORD);
    expect(locked.status).toBe(401);
    expect((locked.data as { error?: { code?: string } }).error?.code).toBe("ACCOUNT_LOCKED");
    const audit = await admin.get<{ meta: { total: number } }>("/api/v1/admin/audit?q=auth.login_failed&pageSize=50");
    expect(audit.data.meta.total).toBeGreaterThanOrEqual(5);
  });

  it("does not allow SQL injection through the login identifier", async () => {
    const attacker = new TestClient(server.baseUrl);
    const result = await attacker.login("' OR 1=1 --", PASSWORD);
    expect(result.status).toBe(401);
  });

  it("enrolls TOTP, requires it at login, and rejects code replay", async () => {
    const email = "mfa@test.local";
    await createUserViaAdmin(admin, { email, displayName: "MFA Test", roleId: userRoleId, password: PASSWORD });
    const client = new TestClient(server.baseUrl);
    const login = await client.login(email, PASSWORD);
    expect(login.status).toBe(200);
    await forceRecentAuthByEmail(server, email);
    const setup = await client.post<{ secret: string; otpauthUri: string }>("/api/v1/auth/mfa/setup", {});
    expect(setup.status).toBe(200);
    expect(setup.data.otpauthUri).toContain("otpauth://totp/");
    const step = Math.floor(Date.now() / 30_000);
    const enable = await client.post<{ recoveryCodes: string[] }>("/api/v1/auth/mfa/enable", { code: totpCode(setup.data.secret, step) });
    expect(enable.status, JSON.stringify(enable.data)).toBe(200);
    expect(enable.data.recoveryCodes.length).toBe(10);
    const stored = await server.db.query<{ totp_secret: string }>("SELECT totp_secret FROM users WHERE username=$1", [email.split("@")[0]]);
    expect(stored.rows[0]!.totp_secret).not.toContain(setup.data.secret);

    await client.post("/api/v1/auth/logout", {});
    const noCode = await client.login(email, PASSWORD);
    expect(noCode.status).toBe(401);
    expect((noCode.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");

    const withCode = await client.login(email, PASSWORD, { totp: totpCode(setup.data.secret, step + 1) });
    expect(withCode.status, JSON.stringify(withCode.data)).toBe(200);

    const replayClient = new TestClient(server.baseUrl);
    const replay = await replayClient.login(email, PASSWORD, { totp: totpCode(setup.data.secret, step + 1) });
    expect(replay.status).toBe(401);
    expect((replay.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");
  });

  it("logs in with a single-use recovery code and rejects the replay", async () => {
    const email = "mfa-recovery@test.local";
    await createUserViaAdmin(admin, { email, displayName: "MFA Recovery", roleId: userRoleId, password: PASSWORD });
    const client = new TestClient(server.baseUrl);
    expect((await client.login(email, PASSWORD)).status).toBe(200);
    await forceRecentAuthByEmail(server, email);
    const setup = await client.post<{ secret: string }>("/api/v1/auth/mfa/setup", {});
    const step = Math.floor(Date.now() / 30_000);
    const enable = await client.post<{ recoveryCodes: string[] }>("/api/v1/auth/mfa/enable", {
      code: totpCode(setup.data.secret, step),
    });
    expect(enable.status, JSON.stringify(enable.data)).toBe(200);
    const code = enable.data.recoveryCodes[0]!;
    expect(code).toMatch(/^[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/);
    await client.post("/api/v1/auth/logout", {});

    // Verification normalises case and separators, so a hand-typed code works.
    const recovered = new TestClient(server.baseUrl);
    const login = await recovered.login(email, PASSWORD, { recoveryCode: code.toLowerCase().replace(/-/g, " ") });
    expect(login.status, JSON.stringify(login.data)).toBe(200);

    const replayClient = new TestClient(server.baseUrl);
    const replay = await replayClient.login(email, PASSWORD, { recoveryCode: code });
    expect(replay.status).toBe(401);
    expect((replay.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");

    const audited = await server.db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_events
        WHERE action='auth.recovery_code_used' AND actor_id=(SELECT id FROM users WHERE username=$1)`,
      [email.split("@")[0]],
    );
    expect(audited.rows[0]?.count).toBe("1");
  });

  it("allows only one of two concurrent logins with the same TOTP step", async () => {
    const email = "mfa-race@test.local";
    await createUserViaAdmin(admin, { email, displayName: "MFA Race", roleId: userRoleId, password: PASSWORD });
    const setupClient = new TestClient(server.baseUrl);
    expect((await setupClient.login(email, PASSWORD)).status).toBe(200);
    await forceRecentAuthByEmail(server, email);
    const setup = await setupClient.post<{ secret: string }>("/api/v1/auth/mfa/setup", {});
    const step = Math.floor(Date.now() / 30_000);
    expect((await setupClient.post("/api/v1/auth/mfa/enable", { code: totpCode(setup.data.secret, step) })).status).toBe(200);
    await setupClient.post("/api/v1/auth/logout", {});

    const code = totpCode(setup.data.secret, step + 1);
    const first = new TestClient(server.baseUrl);
    const second = new TestClient(server.baseUrl);
    const results = await Promise.all([
      first.login(email, PASSWORD, { totp: code }),
      second.login(email, PASSWORD, { totp: code }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 401]);
    const rejected = results.find((result) => result.status === 401)!;
    expect((rejected.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");
  });

  it("counts wrong second-factor codes toward lockout and audits them", async () => {
    const email = "mfa-lock@test.local";
    await createUserViaAdmin(admin, { email, displayName: "MFA Lock Test", roleId: userRoleId, password: PASSWORD });
    const client = new TestClient(server.baseUrl);
    expect((await client.login(email, PASSWORD)).status).toBe(200);
    await forceRecentAuthByEmail(server, email);
    const setup = await client.post<{ secret: string }>("/api/v1/auth/mfa/setup", {});
    const step = Math.floor(Date.now() / 30_000);
    const enable = await client.post("/api/v1/auth/mfa/enable", { code: totpCode(setup.data.secret, step) });
    expect(enable.status, JSON.stringify(enable.data)).toBe(200);
    await client.post("/api/v1/auth/logout", {});

    const valid = totpCode(setup.data.secret, step + 1);
    const wrong = valid === "000000" ? "000001" : "000000";
    const attacker = new TestClient(server.baseUrl);
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await attacker.login(email, PASSWORD, { totp: wrong });
      expect(result.status).toBe(401);
      expect((result.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");
    }

    const locked = await attacker.login(email, PASSWORD, { totp: totpCode(setup.data.secret, step + 2) });
    expect(locked.status).toBe(401);
    expect((locked.data as { error?: { code?: string } }).error?.code).toBe("ACCOUNT_LOCKED");

    const stored = await server.db.query<{ failed_login_count: number; locked_until: Date | null }>(
      "SELECT failed_login_count, locked_until FROM users WHERE username=$1",
      [email.split("@")[0]],
    );
    expect(stored.rows[0]!.failed_login_count).toBe(5);
    expect(stored.rows[0]!.locked_until).not.toBeNull();

    const audit = await admin.get<{ meta: { total: number } }>("/api/v1/admin/audit?q=auth.mfa_failed&pageSize=50");
    expect(audit.data.meta.total).toBeGreaterThanOrEqual(5);
  });

  it("revokes the cookie session immediately when an administrator suspends the user", async () => {
    const email = "suspend@test.local";
    const userId = await createUserViaAdmin(admin, { email, displayName: "Suspend Test", roleId: userRoleId, password: PASSWORD });
    const client = new TestClient(server.baseUrl);
    expect((await client.login(email, PASSWORD)).status).toBe(200);
    expect((await client.get("/api/v1/auth/me")).status).toBe(200);
    const suspend = await admin.patch(`/api/v1/admin/users/${userId}`, { status: "suspended" });
    expect(suspend.status).toBe(200);
    expect((await client.get("/api/v1/auth/me")).status).toBe(401);
    expect((await client.login(email, PASSWORD)).status).toBe(401);
  });

  it("rejects admin reads for a normal user", async () => {
    const email = "plain@test.local";
    await createUserViaAdmin(admin, { email, displayName: "Plain User", roleId: userRoleId, password: PASSWORD });
    const client = new TestClient(server.baseUrl);
    expect((await client.login(email, PASSWORD)).status).toBe(200);
    const result = await client.get("/api/v1/admin/users");
    expect(result.status).toBe(403);
  });

  it("requires CSRF for every cookie-authenticated mutation", async () => {
    const result = await admin.post("/api/v1/admin/hosts/enrollment-tokens", { expiresMinutes: 15 }, false);
    expect(result.status).toBe(403);
    expect((result.data as { error?: { code?: string } }).error?.code).toBe("CSRF_INVALID");
  });

  it("enforces custom role permissions and prevents deleting an assigned role", async () => {
    const roleResult = await admin.post<{ id: string }>("/api/v1/admin/roles", {
      key: `sessions_reader_${Date.now()}`,
      name: "Sessions Reader Test",
      description: "integration test role",
      permissions: ["sessions.read", "applications.read"],
    });
    expect(roleResult.status).toBe(201);
    const email = "role.reader@test.local";
    const userId = await createUserViaAdmin(admin, {
      email,
      displayName: "Role Reader",
      roleId: roleResult.data.id,
      password: PASSWORD,
    });
    const reader = new TestClient(server.baseUrl);
    expect((await reader.login(email, PASSWORD)).status).toBe(200);
    expect((await reader.get("/api/v1/admin/sessions")).status).toBe(200);
    expect((await reader.get("/api/v1/admin/users")).status).toBe(403);
    const blockedDelete = await admin.delete(`/api/v1/admin/roles/${roleResult.data.id}`);
    expect(blockedDelete.status).toBe(409);
    const reassigned = await admin.patch(`/api/v1/admin/users/${userId}`, { roleId: userRoleId });
    expect(reassigned.status).toBe(200);
    const deleted = await admin.delete(`/api/v1/admin/roles/${roleResult.data.id}`);
    expect(deleted.status).toBe(200);
  });

  it("rejects a revoked session immediately", async () => {
    const client = new TestClient(server.baseUrl);
    expect((await client.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    expect((await client.get("/api/v1/auth/me")).status).toBe(200);
    const logout = await client.post("/api/v1/auth/logout", {});
    expect(logout.status).toBe(200);
    expect((await client.get("/api/v1/auth/me")).status).toBe(401);
  });
});
