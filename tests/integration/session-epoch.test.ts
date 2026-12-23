import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { randomToken, sha256Hex } from "../../apps/api/src/lib/crypto.js";

const PASSWORD = "Epoch!Pass2026";

describe("session epoch revocation guard (F-019)", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let userId: string;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    const adminLogin = await admin.login(server.adminUsername, server.adminPassword);
    expect(adminLogin.status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    userId = await createUserViaAdmin(admin, {
      email: "epoch.user@test.local",
      displayName: "Epoch User",
      roleId: userRole.id,
      password: PASSWORD,
    });
    user = new TestClient(server.baseUrl);
    expect((await user.login("epoch.user@test.local", PASSWORD)).status).toBe(200);
  });

  afterAll(async () => {
    await server?.close();
  });

  it("rejects and revokes a session whose epoch is older than the user's", async () => {
    const row = await server.db.query<{ session_epoch: number }>(
      "SELECT session_epoch FROM users WHERE id=$1",
      [userId],
    );
    const raw = randomToken(32);
    await server.db.query(
      `INSERT INTO auth_sessions
         (user_id, token_hash, csrf_hash, ip, user_agent, expires_at, assurance, reauth_at, session_epoch)
       VALUES ($1,$2,$3,$4,$5,now() + interval '1 hour','multi_factor',now(),$6)`,
      [userId, sha256Hex(raw), sha256Hex("csrf"), "127.0.0.1", "epoch-test", row.rows[0].session_epoch - 1],
    );
    const stale = new TestClient(server.baseUrl);
    stale.cookie = `np_session=${raw}`;
    const result = await stale.get("/api/v1/auth/me");
    expect(result.status).toBe(401);
    const revoked = await server.db.query<{ revoked_at: Date | null }>(
      "SELECT revoked_at FROM auth_sessions WHERE token_hash=$1",
      [sha256Hex(raw)],
    );
    expect(revoked.rows[0]?.revoked_at).not.toBeNull();
  });

  it("bumps the epoch on an admin password reset and invalidates the old session", async () => {
    const before = await server.db.query<{ session_epoch: number }>(
      "SELECT session_epoch FROM users WHERE id=$1",
      [userId],
    );
    const reset = await admin.post<{ temporaryPassword: string }>(
      `/api/v1/admin/users/${userId}/reset-password`,
      {},
    );
    expect(reset.status).toBe(200);
    const after = await server.db.query<{ session_epoch: number }>(
      "SELECT session_epoch FROM users WHERE id=$1",
      [userId],
    );
    expect(after.rows[0].session_epoch).toBe(before.rows[0].session_epoch + 1);
    expect((await user.get("/api/v1/auth/me")).status).toBe(401);

    const fresh = new TestClient(server.baseUrl);
    expect((await fresh.login("epoch.user@test.local", reset.data.temporaryPassword)).status).toBe(200);
    expect((await fresh.get("/api/v1/auth/me")).status).toBe(200);
    user = fresh;
  });

  it("bumps the epoch on suspension", async () => {
    const before = await server.db.query<{ session_epoch: number }>(
      "SELECT session_epoch FROM users WHERE id=$1",
      [userId],
    );
    const suspended = await admin.patch(`/api/v1/admin/users/${userId}`, { status: "suspended" });
    expect(suspended.status).toBe(200);
    const after = await server.db.query<{ session_epoch: number }>(
      "SELECT session_epoch FROM users WHERE id=$1",
      [userId],
    );
    expect(after.rows[0].session_epoch).toBe(before.rows[0].session_epoch + 1);
    expect((await user.get("/api/v1/auth/me")).status).toBe(401);
  });
});
