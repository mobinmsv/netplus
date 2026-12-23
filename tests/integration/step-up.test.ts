import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueSessionForUser } from "../../apps/api/src/auth/service.js";
import { totpCode } from "../../apps/api/src/lib/totp.js";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";

const PASSWORD = "StepUp!Pass2026";

function errorCode(result: { data: unknown }): string | undefined {
  return (result.data as { error?: { code?: string } })?.error?.code;
}

describe("fresh step-up for sensitive operations (F-020)", () => {
  let server: TestServer;
  let admin: TestClient;
  let userRoleId: string;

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

  async function createUser(email: string): Promise<string> {
    return createUserViaAdmin(admin, { email, displayName: email, roleId: userRoleId, password: PASSWORD });
  }

  it("does not accept a fresh login as a step-up", async () => {
    const email = "stepup-basic@test.local";
    await createUser(email);
    const client = new TestClient(server.baseUrl);
    expect((await client.login(email, PASSWORD)).status).toBe(200);

    const blocked = await client.post("/api/v1/auth/mfa/setup", {});
    expect(blocked.status).toBe(403);
    expect(errorCode(blocked)).toBe("STEP_UP_REQUIRED");

    const wrong = await client.post("/api/v1/auth/reauth", { password: "Wrong!Pass2026" });
    expect(wrong.status).toBe(401);

    const stepUp = await client.post("/api/v1/auth/reauth", { password: PASSWORD });
    expect(stepUp.status).toBe(200);
    const allowed = await client.post<{ secret: string }>("/api/v1/auth/mfa/setup", {});
    expect(allowed.status).toBe(200);
  });

  it("requires the current TOTP code for an MFA user's step-up", async () => {
    const email = "stepup-mfa@test.local";
    const userId = await createUser(email);
    const bootstrap = new TestClient(server.baseUrl);
    expect((await bootstrap.login(email, PASSWORD)).status).toBe(200);
    expect((await bootstrap.post("/api/v1/auth/reauth", { password: PASSWORD })).status).toBe(200);
    const setup = await bootstrap.post<{ secret: string }>("/api/v1/auth/mfa/setup", {});
    const step = Math.floor(Date.now() / 30_000);
    expect((await bootstrap.post("/api/v1/auth/mfa/enable", { code: totpCode(setup.data.secret, step) })).status).toBe(200);
    await bootstrap.post("/api/v1/auth/logout", {});

    const client = new TestClient(server.baseUrl);
    await server.db.query("UPDATE users SET totp_last_step=NULL WHERE id=$1", [userId]);
    expect((await client.login(email, PASSWORD, { totp: totpCode(setup.data.secret, step + 1) })).status).toBe(200);

    const noCode = await client.post("/api/v1/auth/mfa/recovery-codes", {});
    expect(noCode.status).toBe(403);
    expect(errorCode(noCode)).toBe("STEP_UP_REQUIRED");

    const missingTotp = await client.post("/api/v1/auth/reauth", { password: PASSWORD });
    expect(missingTotp.status).toBe(401);
    expect(errorCode(missingTotp)).toBe("MFA_REQUIRED");

    await server.db.query("UPDATE users SET totp_last_step=NULL WHERE id=$1", [userId]);
    const withTotp = await client.post("/api/v1/auth/reauth", {
      password: PASSWORD,
      totp: totpCode(setup.data.secret, Math.floor(Date.now() / 30_000)),
    });
    expect(withTotp.status).toBe(200);
    expect((await client.post("/api/v1/auth/mfa/recovery-codes", {})).status).toBe(200);
  });

  it("requires step-up before minting a host enrollment token", async () => {
    const blocked = await admin.post("/api/v1/admin/hosts/enrollment-tokens", { expiresMinutes: 15 });
    expect(blocked.status).toBe(403);
    expect(errorCode(blocked)).toBe("STEP_UP_REQUIRED");
    expect((await admin.post("/api/v1/auth/reauth", { password: server.adminPassword })).status).toBe(200);
    const created = await admin.post<{ token: string }>("/api/v1/admin/hosts/enrollment-tokens", { expiresMinutes: 15 });
    expect(created.status).toBe(201);
    expect(created.data.token.length).toBeGreaterThan(20);
  });

  it("fails closed when the session has no local password to prove", async () => {
    const email = "stepup-federated@test.local";
    const userId = await createUser(email);
    await server.db.query("UPDATE users SET password_hash=$2 WHERE id=$1", [userId, "!"]);
    const issued = await issueSessionForUser(server.db, server.config, userId, {
      ip: "127.0.0.1",
      userAgent: "step-up-test",
    }, "oidc");
    const client = new TestClient(server.baseUrl);
    client.cookie = `np_session=${issued.sessionToken}`;
    client.csrf = issued.csrfToken;
    client.csrfCookie = `np_csrf=${issued.csrfToken}`;

    const blocked = await client.post("/api/v1/auth/mfa/setup", {});
    expect(blocked.status).toBe(403);
    expect(errorCode(blocked)).toBe("STEP_UP_REQUIRED");
    const cannotProve = await client.post("/api/v1/auth/reauth", { password: PASSWORD });
    expect(cannotProve.status).toBe(401);
  });
});
