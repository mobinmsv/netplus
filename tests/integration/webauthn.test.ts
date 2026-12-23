import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { totpCode } from "../../apps/api/src/lib/totp.js";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { SoftAuthenticator } from "../helpers/soft-authenticator.js";
import { forceRecentAuthByEmail } from "../helpers/auth.js";

const PASSWORD = "Passkey!Pass2026";

interface CeremonyOptions {
  challenge: string;
  rp?: { id?: string };
  authenticatorSelection?: { userVerification?: string; residentKey?: string };
  allowCredentials?: { id: string; type?: string }[];
  userVerification?: string;
}

interface OptionsResult {
  challengeId: string;
  options: CeremonyOptions;
}

interface CredentialSummary {
  id: string;
  label: string;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

describe("WebAuthn / passkeys", () => {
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

  async function createUser(email: string, displayName = "Passkey Test"): Promise<string> {
    return createUserViaAdmin(admin, { email, displayName, roleId: userRoleId, password: PASSWORD });
  }

  async function loginWithPassword(email: string): Promise<TestClient> {
    const client = new TestClient(server.baseUrl);
    const result = await client.login(email, PASSWORD);
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    await forceRecentAuthByEmail(server, email);
    return client;
  }

  async function registerPasskey(
    client: TestClient,
    userId: string,
    label = "لپ‌تاپ کار",
  ): Promise<{ authenticator: SoftAuthenticator; credential: CredentialSummary; options: OptionsResult }> {
    const options = await client.post<OptionsResult>("/api/v1/auth/webauthn/register/options", {});
    expect(options.status, JSON.stringify(options.data)).toBe(200);
    const authenticator = new SoftAuthenticator({
      rpId: server.webauthnRpId,
      origin: server.webauthnOrigin,
      userId,
    });
    const verify = await client.post<{ credential: CredentialSummary }>("/api/v1/auth/webauthn/register/verify", {
      challengeId: options.data.challengeId,
      credential: authenticator.registrationResponse(options.data.options.challenge),
      label,
    });
    expect(verify.status, JSON.stringify(verify.data)).toBe(201);
    return { authenticator, credential: verify.data.credential, options: options.data };
  }

  async function requestLoginOptions(identifier?: string): Promise<{ client: TestClient; result: OptionsResult }> {
    const client = new TestClient(server.baseUrl);
    const result = await client.post<OptionsResult>(
      "/api/v1/auth/webauthn/login/options",
      identifier ? { identifier: identifier.split("@")[0] } : {},
      false,
    );
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    return { client, result: result.data };
  }

  it("registers a real attestation and signs in with a real assertion", async () => {
    const email = "passkey.lifecycle@test.local";
    const userId = await createUser(email, "Passkey Lifecycle");
    const client = await loginWithPassword(email);

    const options = await client.post<OptionsResult>("/api/v1/auth/webauthn/register/options", {});
    expect(options.status, JSON.stringify(options.data)).toBe(200);
    expect(options.data.options.rp?.id).toBe(server.webauthnRpId);
    expect(options.data.options.authenticatorSelection?.userVerification).toBe("required");
    expect(options.data.options.authenticatorSelection?.residentKey).toBe("required");
    expect(options.data.options.challenge.length).toBeGreaterThan(20);

    const authenticator = new SoftAuthenticator({
      rpId: server.webauthnRpId,
      origin: server.webauthnOrigin,
      userId,
    });
    const verify = await client.post<{ credential: CredentialSummary }>("/api/v1/auth/webauthn/register/verify", {
      challengeId: options.data.challengeId,
      credential: authenticator.registrationResponse(options.data.options.challenge),
      label: "کلید امنیتی دفتر",
    });
    expect(verify.status, JSON.stringify(verify.data)).toBe(201);
    expect(verify.data.credential.label).toBe("کلید امنیتی دفتر");
    expect(JSON.stringify(verify.data)).not.toContain("publicKey");

    const stored = await server.db.query<{ public_key: Buffer; counter: string }>(
      "SELECT public_key, counter::text FROM webauthn_credentials WHERE user_id=$1",
      [userId],
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]!.public_key.length).toBeGreaterThan(50);
    expect(stored.rows[0]!.counter).toBe("0");

    const list = await client.get<{ credentials: CredentialSummary[] }>("/api/v1/auth/webauthn/credentials");
    expect(list.status).toBe(200);
    expect(list.data.credentials).toHaveLength(1);
    expect(list.data.credentials[0]!.label).toBe("کلید امنیتی دفتر");
    expect(JSON.stringify(list.data)).not.toContain("publicKey");

    await client.post("/api/v1/auth/logout", {});

    const anonymous = new TestClient(server.baseUrl);
    const loginOptions = await anonymous.post<OptionsResult>(
      "/api/v1/auth/webauthn/login/options",
      { identifier: email.split("@")[0] },
      false,
    );
    expect(loginOptions.status, JSON.stringify(loginOptions.data)).toBe(200);
    expect(loginOptions.data.options.userVerification).toBe("required");
    expect(loginOptions.data.options.allowCredentials).toHaveLength(1);

    const assertion = authenticator.authenticationResponse(loginOptions.data.options.challenge);
    const login = await anonymous.post<{ user: { username: string; id: string }; method: string; csrfToken: string }>(
      "/api/v1/auth/webauthn/login/verify",
      { challengeId: loginOptions.data.challengeId, credential: assertion },
      false,
    );
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    expect(login.data.user.username).toBe(email.split("@")[0]);
    expect(login.data.user.id).toBe(userId);
    expect(login.data.method).toBe("passkey");
    expect(JSON.stringify(login.data)).not.toContain("challenge");
    expect(login.data.csrfToken.length).toBeGreaterThan(20);

    const cookies = login.headers.getSetCookie();
    expect(cookies.find((cookie) => cookie.startsWith("np_session="))).toContain("HttpOnly");
    expect(cookies.find((cookie) => cookie.startsWith("np_session="))?.toLowerCase()).toContain("samesite=lax");
    const me = await anonymous.get<{ user: { username: string } }>("/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.data.user.username).toBe(email.split("@")[0]);

    const counter = await server.db.query<{ counter: string }>(
      "SELECT counter::text FROM webauthn_credentials WHERE user_id=$1",
      [userId],
    );
    expect(counter.rows[0]!.counter).toBe("1");

    const audit = await admin.get<{ meta: { total: number } }>("/api/v1/admin/audit?q=auth.passkey&pageSize=100");
    expect(audit.data.meta.total).toBeGreaterThanOrEqual(2);
    const auditPayload = JSON.stringify(audit.data);
    expect(auditPayload).not.toContain(loginOptions.data.options.challenge);
    expect(auditPayload).not.toContain(assertion.response.signature);
  });

  it("reports the implemented passkey capability to the admin UI", async () => {
    const capabilities = await admin.get<{ capabilities: Record<string, boolean> }>("/api/v1/admin/capabilities");
    expect(capabilities.status).toBe(200);
    expect(capabilities.data.capabilities.passkeys).toBe(true);
    expect(capabilities.data.capabilities.saml).toBe(false);
  });

  it("rejects a replayed registration challenge and an unbound challenge", async () => {
    const email = "passkey.replay@test.local";
    const userId = await createUser(email);
    const client = await loginWithPassword(email);
    const { authenticator, options } = await registerPasskey(client, userId);

    const replay = await client.post<{ error?: { code?: string } }>("/api/v1/auth/webauthn/register/verify", {
      challengeId: options.challengeId,
      credential: authenticator.registrationResponse(options.options.challenge),
    });
    expect(replay.status).toBe(400);
    expect(replay.data.error?.code).toBe("WEBAUTHN_CHALLENGE_INVALID");

    const list = await client.get<{ credentials: CredentialSummary[] }>("/api/v1/auth/webauthn/credentials");
    expect(list.data.credentials).toHaveLength(1);

    // A second browser that never received the binding cookie cannot complete
    // a challenged ceremony started elsewhere.
    const other = await loginWithPassword(email);
    const freshOptions = await client.post<OptionsResult>("/api/v1/auth/webauthn/register/options", {});
    const stolen = await other.post<{ error?: { code?: string } }>("/api/v1/auth/webauthn/register/verify", {
      challengeId: freshOptions.data.challengeId,
      credential: authenticator.registrationResponse(freshOptions.data.options.challenge),
    });
    expect(stolen.status).toBe(400);
    expect(stolen.data.error?.code).toBe("WEBAUTHN_CHALLENGE_INVALID");
  });

  it("rejects a replayed login challenge", async () => {
    const email = "passkey.login-replay@test.local";
    const userId = await createUser(email);
    const client = await loginWithPassword(email);
    const { authenticator } = await registerPasskey(client, userId);
    await client.post("/api/v1/auth/logout", {});

    const { client: anonymous, result } = await requestLoginOptions(email);
    const body = {
      challengeId: result.challengeId,
      credential: authenticator.authenticationResponse(result.options.challenge),
    };
    const first = await anonymous.post("/api/v1/auth/webauthn/login/verify", body, false);
    expect(first.status, JSON.stringify(first.data)).toBe(200);

    const replay = await anonymous.post<{ error?: { code?: string } }>("/api/v1/auth/webauthn/login/verify", body, false);
    expect(replay.status).toBe(400);
    expect(replay.data.error?.code).toBe("WEBAUTHN_CHALLENGE_INVALID");
  });

  it("rejects a cloned authenticator whose signature counter regressed or repeated", async () => {
    const email = "passkey.counter@test.local";
    const userId = await createUser(email);
    const client = await loginWithPassword(email);
    const { authenticator } = await registerPasskey(client, userId);
    await client.post("/api/v1/auth/logout", {});

    const readCounter = async (): Promise<string> => {
      const row = await server.db.query<{ counter: string }>(
        "SELECT counter::text FROM webauthn_credentials WHERE user_id=$1",
        [userId],
      );
      return row.rows[0]!.counter;
    };

    const first = await requestLoginOptions(email);
    const accepted = await first.client.post(
      "/api/v1/auth/webauthn/login/verify",
      {
        challengeId: first.result.challengeId,
        credential: authenticator.authenticationResponse(first.result.options.challenge, 5),
      },
      false,
    );
    expect(accepted.status, JSON.stringify(accepted.data)).toBe(200);
    expect(await readCounter()).toBe("5");

    const repeated = await requestLoginOptions(email);
    const repeatedResult = await repeated.client.post<{ error?: { code?: string } }>(
      "/api/v1/auth/webauthn/login/verify",
      {
        challengeId: repeated.result.challengeId,
        credential: authenticator.authenticationResponse(repeated.result.options.challenge, 5),
      },
      false,
    );
    expect(repeatedResult.status).toBe(401);
    expect(repeatedResult.data.error?.code).toBe("WEBAUTHN_VERIFICATION_FAILED");
    expect(await readCounter()).toBe("5");

    const regressed = await requestLoginOptions(email);
    const regressedResult = await regressed.client.post<{ error?: { code?: string } }>(
      "/api/v1/auth/webauthn/login/verify",
      {
        challengeId: regressed.result.challengeId,
        credential: authenticator.authenticationResponse(regressed.result.options.challenge, 3),
      },
      false,
    );
    expect(regressedResult.status).toBe(401);
    expect(await readCounter()).toBe("5");

    const healthy = await requestLoginOptions(email);
    const recovered = await healthy.client.post(
      "/api/v1/auth/webauthn/login/verify",
      {
        challengeId: healthy.result.challengeId,
        credential: authenticator.authenticationResponse(healthy.result.options.challenge, 6),
      },
      false,
    );
    expect(recovered.status, JSON.stringify(recovered.data)).toBe(200);
    expect(await readCounter()).toBe("6");

    const failures = await admin.get<{ meta: { total: number } }>(
      "/api/v1/admin/audit?q=auth.passkey_login_failed&pageSize=100",
    );
    expect(failures.data.meta.total).toBeGreaterThanOrEqual(2);
  });

  it("requires CSRF for enrolment and credential deletion", async () => {
    const email = "passkey.csrf@test.local";
    const userId = await createUser(email);
    const client = await loginWithPassword(email);
    const { credential } = await registerPasskey(client, userId);

    const optionsWithoutCsrf = await client.post<{ error?: { code?: string } }>(
      "/api/v1/auth/webauthn/register/options",
      {},
      false,
    );
    expect(optionsWithoutCsrf.status).toBe(403);
    expect(optionsWithoutCsrf.data.error?.code).toBe("CSRF_INVALID");

    const deleteWithoutCsrf = await client.request<{ error?: { code?: string } }>(
      `/api/v1/auth/webauthn/credentials/${credential.id}`,
      { method: "DELETE", csrf: false },
    );
    expect(deleteWithoutCsrf.status).toBe(403);
    expect(deleteWithoutCsrf.data.error?.code).toBe("CSRF_INVALID");
  });

  it("lists and removes only the signed-in user's credentials", async () => {
    const email = "passkey.delete@test.local";
    const userId = await createUser(email);
    const client = await loginWithPassword(email);
    const { authenticator, credential } = await registerPasskey(client, userId);

    const list = await client.get<{ credentials: CredentialSummary[] }>("/api/v1/auth/webauthn/credentials");
    expect(list.data.credentials.map((item) => item.id)).toEqual([credential.id]);

    // Another user cannot delete it.
    const otherEmail = "passkey.delete-other@test.local";
    const otherId = await createUser(otherEmail);
    expect(otherId).not.toBe(userId);
    const other = await loginWithPassword(otherEmail);
    const forbidden = await other.request<{ error?: { code?: string } }>(
      `/api/v1/auth/webauthn/credentials/${credential.id}`,
      { method: "DELETE" },
    );
    expect(forbidden.status).toBe(404);

    const removed = await client.delete(`/api/v1/auth/webauthn/credentials/${credential.id}`);
    expect(removed.status).toBe(200);
    const after = await client.get<{ credentials: CredentialSummary[] }>("/api/v1/auth/webauthn/credentials");
    expect(after.data.credentials).toHaveLength(0);

    const removedAgain = await client.delete(`/api/v1/auth/webauthn/credentials/${credential.id}`);
    expect(removedAgain.status).toBe(404);

    await client.post("/api/v1/auth/logout", {});
    const { client: anonymous, result } = await requestLoginOptions(email);
    expect(result.options.allowCredentials).toHaveLength(0);
    const attempt = await anonymous.post<{ error?: { code?: string } }>(
      "/api/v1/auth/webauthn/login/verify",
      {
        challengeId: result.challengeId,
        credential: authenticator.authenticationResponse(result.options.challenge),
      },
      false,
    );
    expect(attempt.status).toBe(401);
    expect(attempt.data.error?.code).toBe("WEBAUTHN_VERIFICATION_FAILED");
  });

  it("keeps TOTP enforced for password login while a passkey remains an alternative", async () => {
    const email = "passkey.totp@test.local";
    const userId = await createUser(email);
    const client = await loginWithPassword(email);
    const { authenticator } = await registerPasskey(client, userId);

    const setup = await client.post<{ secret: string }>("/api/v1/auth/mfa/setup", {});
    expect(setup.status, JSON.stringify(setup.data)).toBe(200);
    const step = Math.floor(Date.now() / 30_000);
    const enabled = await client.post("/api/v1/auth/mfa/enable", { code: totpCode(setup.data.secret, step) });
    expect(enabled.status, JSON.stringify(enabled.data)).toBe(200);
    await client.post("/api/v1/auth/logout", {});

    const passwordOnly = new TestClient(server.baseUrl);
    const noCode = await passwordOnly.login(email, PASSWORD);
    expect(noCode.status).toBe(401);
    expect((noCode.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");

    const passkey = await requestLoginOptions(email);
    const passkeyLogin = await passkey.client.post(
      "/api/v1/auth/webauthn/login/verify",
      {
        challengeId: passkey.result.challengeId,
        credential: authenticator.authenticationResponse(passkey.result.options.challenge),
      },
      false,
    );
    expect(passkeyLogin.status, JSON.stringify(passkeyLogin.data)).toBe(200);

    const withTotp = new TestClient(server.baseUrl);
    const totpLogin = await withTotp.login(email, PASSWORD, { totp: totpCode(setup.data.secret, step + 1) });
    expect(totpLogin.status, JSON.stringify(totpLogin.data)).toBe(200);
  });

  it("does not authenticate a disabled account even with a valid assertion", async () => {
    const email = "passkey.disabled@test.local";
    const userId = await createUser(email);
    const client = await loginWithPassword(email);
    const { authenticator } = await registerPasskey(client, userId);
    await client.post("/api/v1/auth/logout", {});
    await server.db.query("UPDATE users SET status='suspended' WHERE id=$1", [userId]);

    const { client: anonymous, result } = await requestLoginOptions(email);
    const attempt = await anonymous.post<{ error?: { code?: string } }>(
      "/api/v1/auth/webauthn/login/verify",
      {
        challengeId: result.challengeId,
        credential: authenticator.authenticationResponse(result.options.challenge),
      },
      false,
    );
    expect(attempt.status).toBe(401);
    expect(attempt.data.error?.code).toBe("ACCOUNT_DISABLED");
    await server.db.query("UPDATE users SET status='active' WHERE id=$1", [userId]);
  });
});
