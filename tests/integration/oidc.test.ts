import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../apps/api/src/app.js";
import { OIDC_NO_PASSWORD_HASH } from "../../apps/api/src/auth/oidc.js";
import { createTestServer, createUserViaAdmin, setPasswordDirect, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { MockOidcProvider, generateForgedSigningKey, type MockIdTokenOverride } from "../helpers/mock-oidc-provider.js";

const PASSWORD = "LocalPass!2026";
const CLIENT_ID = "netplus-oidc-test";
const CLIENT_SECRET = "test-oidc-client-secret";
// The API listens on an ephemeral port, so the registered callback uses a
// placeholder loopback port. The test rewrites the IdP redirect host to the
// real test server; the token exchange still uses the exact configured value.
const REDIRECT_URI = "http://127.0.0.1:9/api/v1/auth/oidc/callback";

interface Flow {
  authUrl: URL;
  binding: string;
  callbackUrl: URL;
}

interface CallbackOutcome {
  response: Response;
  location: URL;
  errorCode: string | null;
}

describe("generic OIDC SSO", () => {
  let server: TestServer;
  let admin: TestClient;
  let provider: MockOidcProvider;
  let userRoleId: string;
  let adminAudit: <T>(query: string) => Promise<T>;

  beforeAll(async () => {
    provider = await new MockOidcProvider(CLIENT_ID, CLIENT_SECRET).start();
    server = await createTestServer({
      OIDC_ISSUER: provider.issuer,
      OIDC_CLIENT_ID: CLIENT_ID,
      OIDC_CLIENT_SECRET: CLIENT_SECRET,
      OIDC_REDIRECT_URI: REDIRECT_URI,
      OIDC_SCOPES: "openid email profile",
      OIDC_AUTO_PROVISION: "true",
      OIDC_AUTO_LINK_BY_VERIFIED_EMAIL: "false",
      OIDC_DEFAULT_ROLE: "user",
      OIDC_PROVIDER_NAME: "Mock SSO",
      OIDC_TRANSACTION_TTL_SECONDS: "600",
    });
    admin = new TestClient(server.baseUrl);
    const login = await admin.login(server.adminEmail, server.adminPassword);
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    userRoleId = roles.data.roles.find((role) => role.key === "user")!.id;
    adminAudit = async <T>(query: string) =>
      (await admin.get<T & { meta: { total: number } }>(`/api/v1/admin/audit?q=${encodeURIComponent(query)}&pageSize=200`)).data;
  });

  afterAll(async () => {
    await server?.close();
    await provider?.stop();
  });

  function cookieValue(headers: Headers, name: string): string | null {
    const raw = headers.getSetCookie().find((cookie) => cookie.startsWith(`${name}=`));
    if (!raw) return null;
    return raw.slice(name.length + 1).split(";")[0] ?? null;
  }

  function expectNoSession(headers: Headers): void {
    expect(headers.getSetCookie().some((cookie) => cookie.startsWith("np_session="))).toBe(false);
  }

  function clientFromCallback(headers: Headers): TestClient {
    const session = cookieValue(headers, "np_session");
    const csrf = cookieValue(headers, "np_csrf");
    expect(session).toBeTruthy();
    expect(csrf).toBeTruthy();
    const client = new TestClient(server.baseUrl);
    client.cookie = `np_session=${session}`;
    client.csrfCookie = `np_csrf=${csrf}`;
    client.csrf = csrf!;
    return client;
  }

  async function begin(returnTo = "/"): Promise<Flow> {
    provider.override = null;
    provider.lastAccessToken = null;
    provider.lastIdToken = null;
    const start = await fetch(
      `${server.baseUrl}/api/v1/auth/oidc/start?returnTo=${encodeURIComponent(returnTo)}`,
      { redirect: "manual" },
    );
    expect(start.status, JSON.stringify(await start.clone().text())).toBe(302);
    const location = start.headers.get("location");
    expect(location).toBeTruthy();
    const authUrl = new URL(location!);
    expect(authUrl.origin).toBe(provider.issuer);
    expect(authUrl.searchParams.get("response_type")).toBe("code");
    expect(authUrl.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(authUrl.searchParams.get("redirect_uri")).toBe(REDIRECT_URI);
    expect(authUrl.searchParams.get("scope")).toBe("openid email profile");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("code_challenge")?.length).toBeGreaterThan(20);
    expect(authUrl.searchParams.get("state")?.length).toBeGreaterThan(20);
    expect(authUrl.searchParams.get("nonce")?.length).toBeGreaterThan(20);
    const binding = cookieValue(start.headers, "np_oidc_binding");
    expect(binding).toBeTruthy();
    const bindingCookie = start.headers.getSetCookie().find((cookie) => cookie.startsWith("np_oidc_binding="));
    expect(bindingCookie).toContain("HttpOnly");
    expect(bindingCookie?.toLowerCase()).toContain("samesite=lax");
    const callbackUrl = await provider.authorize(authUrl);
    expect(callbackUrl.searchParams.get("code")).toBeTruthy();
    expect(callbackUrl.searchParams.get("state")).toBe(authUrl.searchParams.get("state"));
    // Move the placeholder callback host onto the real test server.
    callbackUrl.protocol = "http:";
    callbackUrl.host = new URL(server.baseUrl).host;
    return { authUrl, binding: binding!, callbackUrl };
  }

  async function finish(flow: Flow, override: MockIdTokenOverride | null = null): Promise<CallbackOutcome> {
    provider.override = override;
    const response = await fetch(flow.callbackUrl, {
      redirect: "manual",
      headers: { cookie: `np_oidc_binding=${flow.binding}` },
    });
    expect(response.status).toBe(302);
    const location = response.headers.get("location");
    expect(location).toBeTruthy();
    return {
      response,
      location: new URL(location!),
      errorCode: new URL(location!).searchParams.get("oidc_error"),
    };
  }

  function setClaims(input: { sub: string; email: string; emailVerified?: boolean; name?: string }): void {
    provider.claims = {
      sub: input.sub,
      email: input.email,
      email_verified: input.emailVerified ?? true,
      name: input.name ?? "SSO Test User",
      preferred_username: input.email.split("@")[0],
    };
  }

  it("runs discovery, PKCE, code exchange and first-time provisioning", async () => {
    const email = "sso.provision@test.local";
    const sub = "sub-provision";
    setClaims({ sub, email });
    const flow = await begin("/sessions");
    const outcome = await finish(flow);

    expect(outcome.errorCode).toBeNull();
    expect(outcome.location.origin).toBe("http://127.0.0.1:5173");
    expect(outcome.location.pathname).toBe("/sessions");
    const sessionCookie = outcome.response.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("np_session="));
    expect(sessionCookie).toContain("HttpOnly");
    expect(sessionCookie?.toLowerCase()).toContain("samesite=lax");

    const client = clientFromCallback(outcome.response.headers);
    const me = await client.get<{ user: { id: string; email: string; username: string } }>("/api/v1/auth/me");
    expect(me.status, JSON.stringify(me.data)).toBe(200);
    expect(me.data.user.email).toBe(email);

    const user = await server.db.query<{
      id: string;
      status: string;
      password_hash: string;
      must_change_password: boolean;
      role_keys: string[];
    }>(
      `SELECT u.id, u.status, u.password_hash, u.must_change_password,
              coalesce(array_agg(r.key) FILTER (WHERE r.key IS NOT NULL), '{}') AS role_keys
         FROM users u LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN roles r ON r.id=ur.role_id
        WHERE u.email=$1 GROUP BY u.id`,
      [email],
    );
    expect(user.rows).toHaveLength(1);
    expect(user.rows[0]!.status).toBe("active");
    expect(user.rows[0]!.password_hash).toBe(OIDC_NO_PASSWORD_HASH);
    expect(user.rows[0]!.must_change_password).toBe(false);
    expect(user.rows[0]!.role_keys).toEqual(["user"]);

    const identity = await server.db.query<{ issuer: string; subject: string; email_verified: boolean }>(
      "SELECT issuer, subject, email_verified FROM external_identities WHERE user_id=$1",
      [user.rows[0]!.id],
    );
    expect(identity.rows).toHaveLength(1);
    expect(identity.rows[0]!.issuer).toBe(provider.issuer);
    expect(identity.rows[0]!.subject).toBe(sub);
    expect(identity.rows[0]!.email_verified).toBe(true);

    const identities = await client.get<{ identities: { providerName: string; email: string }[]; canUnlink: boolean }>(
      "/api/v1/auth/oidc/identities",
    );
    expect(identities.status).toBe(200);
    expect(identities.data.identities).toHaveLength(1);
    expect(identities.data.identities[0]!.providerName).toBe("Mock SSO");
    expect(identities.data.canUnlink).toBe(false);

    // SSO-provisioned accounts have no usable password.
    const passwordAttempt = await new TestClient(server.baseUrl).login(email, "anything-at-all");
    expect(passwordAttempt.status).toBe(401);

    const audit = await adminAudit<{ events: { action: string; detail: Record<string, unknown> }[]; meta: { total: number } }>(
      "auth.oidc",
    );
    const actions = audit.events.map((event) => event.action);
    expect(actions).toContain("auth.oidc_login");
    expect(actions).toContain("auth.oidc_account_provisioned");

    const migration = await server.db.query<{ version: string }>(
      "SELECT version FROM schema_migrations WHERE version='004_oidc.sql'",
    );
    expect(migration.rows).toHaveLength(1);
  });

  it("never persists or returns provider tokens or authorization codes", async () => {
    const email = "sso.leak@test.local";
    setClaims({ sub: "sub-leak", email });
    const flow = await begin();
    const outcome = await finish(flow);
    expect(outcome.errorCode).toBeNull();
    const accessToken = provider.lastAccessToken!;
    const idToken = provider.lastIdToken!;
    const authorizationCode = flow.callbackUrl.searchParams.get("code")!;
    expect(accessToken).toContain(provider.accessTokenMarker);

    const responseText = [
      outcome.location.toString(),
      ...outcome.response.headers.getSetCookie(),
      JSON.stringify([...outcome.response.headers.entries()]),
    ].join("\n");
    expect(responseText).not.toContain(provider.accessTokenMarker);
    expect(responseText).not.toContain(authorizationCode);
    expect(responseText).not.toContain(idToken);

    const audit = await adminAudit<{ events: unknown[]; meta: { total: number } }>("auth.");
    const auditText = JSON.stringify(audit);
    expect(auditText).not.toContain(provider.accessTokenMarker);
    expect(auditText).not.toContain(authorizationCode);
    expect(auditText).not.toContain(idToken);

    const transactionText = (
      await server.db.query<{ row: string }>("SELECT row_to_json(t)::text AS row FROM oidc_transactions t")
    ).rows.map((row) => row.row).join("\n");
    expect(transactionText).not.toContain(provider.accessTokenMarker);
    expect(transactionText).not.toContain(authorizationCode);
    expect(transactionText).not.toContain(idToken);

    const identityText = (
      await server.db.query<{ row: string }>("SELECT row_to_json(t)::text AS row FROM external_identities t")
    ).rows.map((row) => row.row).join("\n");
    expect(identityText).not.toContain(provider.accessTokenMarker);
    expect(identityText).not.toContain(idToken);

    const tokenColumns = await server.db.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema='public' AND table_name IN ('external_identities','oidc_transactions')
          AND column_name ILIKE '%token%'`,
    );
    expect(tokenColumns.rows).toEqual([]);
  });

  it("rejects a replayed callback transaction and a tampered state", async () => {
    const email = "sso.replay@test.local";
    setClaims({ sub: "sub-replay", email });
    const flow = await begin();
    const first = await finish(flow);
    expect(first.errorCode).toBeNull();

    const replay = await fetch(flow.callbackUrl, {
      redirect: "manual",
      headers: { cookie: `np_oidc_binding=${flow.binding}` },
    });
    expect(replay.status).toBe(302);
    const replayLocation = new URL(replay.headers.get("location")!);
    expect(replayLocation.searchParams.get("oidc_error")).toBe("OIDC_TRANSACTION_INVALID");
    expect(replay.headers.getSetCookie().some((cookie) => cookie.startsWith("np_session="))).toBe(false);

    const second = await begin();
    const tampered = new URL(second.callbackUrl);
    tampered.searchParams.set("state", `${second.authUrl.searchParams.get("state")}tampered`);
    const tamperedResponse = await fetch(tampered, {
      redirect: "manual",
      headers: { cookie: `np_oidc_binding=${second.binding}` },
    });
    expect(tamperedResponse.status).toBe(302);
    expect(new URL(tamperedResponse.headers.get("location")!).searchParams.get("oidc_error")).toBe(
      "OIDC_TRANSACTION_INVALID",
    );
    expect(tamperedResponse.headers.getSetCookie().some((cookie) => cookie.startsWith("np_session="))).toBe(false);

    const failures = await adminAudit<{ meta: { total: number } }>("auth.oidc_login_failed");
    expect(failures.meta.total).toBeGreaterThanOrEqual(2);
  });

  it("rejects wrong issuer, wrong audience, expired token and invalid signature", async () => {
    type ForgedKey = Awaited<ReturnType<typeof generateForgedSigningKey>>;
    const cases: { name: string; override: (forged: ForgedKey) => MockIdTokenOverride; email: string }[] = [
      { name: "issuer", override: () => ({ issuer: "https://evil.example" }), email: "sso.bad-issuer@test.local" },
      { name: "audience", override: () => ({ audience: "some-other-client" }), email: "sso.bad-audience@test.local" },
      {
        name: "expiry",
        override: () => ({ exp: Math.floor(Date.now() / 1000) - 3600 }),
        email: "sso.expired@test.local",
      },
      { name: "signature", override: (forged) => ({ signWith: forged }), email: "sso.bad-signature@test.local" },
    ];
    const forged = await generateForgedSigningKey();

    for (const entry of cases) {
      setClaims({ sub: `sub-bad-${entry.name}`, email: entry.email });
      const before = await server.db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM users WHERE email=$1",
        [entry.email],
      );
      expect(before.rows[0]!.count).toBe("0");
      const flow = await begin();
      const outcome = await finish(flow, entry.override(forged));
      expect(outcome.errorCode, entry.name).toBe("OIDC_EXCHANGE_FAILED");
      expectNoSession(outcome.response.headers);
      const after = await server.db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM users WHERE email=$1",
        [entry.email],
      );
      expect(after.rows[0]!.count, entry.name).toBe("0");
    }

    const failures = await adminAudit<{ meta: { total: number } }>("auth.oidc_login_failed");
    expect(failures.meta.total).toBeGreaterThanOrEqual(4);
  });

  it("rejects a replayed nonce", async () => {
    const email = "sso.nonce@test.local";
    setClaims({ sub: "sub-nonce", email });
    const flow = await begin();
    const outcome = await finish(flow, { nonce: "nonce-from-an-earlier-transaction" });
    expect(outcome.errorCode).toBe("OIDC_EXCHANGE_FAILED");
    expectNoSession(outcome.response.headers);
    const user = await server.db.query("SELECT 1 FROM users WHERE email=$1", [email]);
    expect(user.rows).toHaveLength(0);
  });

  it("does not authenticate a disabled account even with a valid IdP token", async () => {
    const email = "sso.disabled@test.local";
    setClaims({ sub: "sub-disabled", email });
    const provisioned = await finish(await begin());
    expect(provisioned.errorCode).toBeNull();
    const user = await server.db.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [email]);
    const userId = user.rows[0]!.id;
    await server.db.query("UPDATE users SET status='suspended' WHERE id=$1", [userId]);

    const attempt = await finish(await begin());
    expect(attempt.errorCode).toBe("ACCOUNT_DISABLED");
    expectNoSession(attempt.response.headers);

    const sessions = await server.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM auth_sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at > now()",
      [userId],
    );
    // Only the session issued by the first, successful login remains.
    expect(sessions.rows[0]!.count).toBe("1");

    await server.db.query("UPDATE users SET status='active' WHERE id=$1", [userId]);
  });

  it("honours admin auto-provisioning disable and explicit email linking", async () => {
    const status = await admin.get<{
      oidc: { configured: boolean; clientSecret?: unknown; autoProvision: boolean; autoLinkByEmail: boolean };
    }>("/api/v1/admin/identity/oidc");
    expect(status.status, JSON.stringify(status.data)).toBe(200);
    expect(status.data.oidc.configured).toBe(true);
    expect(JSON.stringify(status.data)).not.toContain(CLIENT_SECRET);
    expect(status.data.oidc.autoProvision).toBe(true);

    const disabled = await admin.patch("/api/v1/admin/identity/oidc", { autoProvision: false });
    expect(disabled.status, JSON.stringify(disabled.data)).toBe(200);

    setClaims({ sub: "sub-no-provision", email: "sso.no-provision@test.local" });
    const blocked = await finish(await begin());
    expect(blocked.errorCode).toBe("OIDC_PROVISIONING_DISABLED");
    expectNoSession(blocked.response.headers);
    expect((await server.db.query("SELECT 1 FROM users WHERE email=$1", ["sso.no-provision@test.local"])).rows).toHaveLength(0);

    await admin.patch("/api/v1/admin/identity/oidc", { autoProvision: true });

    const localEmail = "sso.link@test.local";
    const localUserId = await createUserViaAdmin(admin, {
      email: localEmail,
      displayName: "Local Link User",
      roleId: userRoleId,
      password: PASSWORD,
    });

    setClaims({ sub: "sub-link", email: localEmail });
    const notLinked = await finish(await begin());
    expect(notLinked.errorCode).toBe("OIDC_ACCOUNT_NOT_LINKED");
    expectNoSession(notLinked.response.headers);
    expect(
      (await server.db.query("SELECT 1 FROM external_identities WHERE user_id=$1", [localUserId])).rows,
    ).toHaveLength(0);

    const linked = await admin.patch("/api/v1/admin/identity/oidc", { autoLinkByEmail: true });
    expect(linked.status, JSON.stringify(linked.data)).toBe(200);

    setClaims({ sub: "sub-link", email: localEmail });
    const success = await finish(await begin());
    expect(success.errorCode).toBeNull();
    const identity = await server.db.query<{ user_id: string; issuer: string }>(
      "SELECT user_id, issuer FROM external_identities WHERE subject='sub-link'",
    );
    expect(identity.rows).toHaveLength(1);
    expect(identity.rows[0]!.user_id).toBe(localUserId);
    expect(identity.rows[0]!.issuer).toBe(provider.issuer);

    const audit = await adminAudit<{ events: { action: string }[] }>("auth.oidc_identity_linked");
    expect(audit.events.map((event) => event.action)).toContain("auth.oidc_identity_linked");

    await admin.patch("/api/v1/admin/identity/oidc", { autoLinkByEmail: false });
  });

  it("requires a verified email and protects the last remaining sign-in method", async () => {
    setClaims({ sub: "sub-unverified", email: "sso.unverified@test.local", emailVerified: false });
    const unverified = await finish(await begin());
    expect(unverified.errorCode).toBe("OIDC_EMAIL_UNVERIFIED");
    expectNoSession(unverified.response.headers);
    expect(
      (await server.db.query("SELECT 1 FROM users WHERE email=$1", ["sso.unverified@test.local"])).rows,
    ).toHaveLength(0);

    const email = "sso.unlink@test.local";
    setClaims({ sub: "sub-unlink", email });
    const success = await finish(await begin());
    expect(success.errorCode).toBeNull();
    const client = clientFromCallback(success.response.headers);
    const user = await server.db.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [email]);
    const userId = user.rows[0]!.id;
    const identity = await server.db.query<{ id: string }>(
      "SELECT id FROM external_identities WHERE user_id=$1",
      [userId],
    );
    const identityId = identity.rows[0]!.id;

    const listBefore = await client.get<{ canUnlink: boolean }>("/api/v1/auth/oidc/identities");
    expect(listBefore.data.canUnlink).toBe(false);
    const blocked = await client.delete<{ error: { code: string } }>(`/api/v1/auth/oidc/identities/${identityId}`);
    expect(blocked.status).toBe(409);
    expect(blocked.data.error.code).toBe("OIDC_LAST_AUTH_METHOD");
    expect((await server.db.query("SELECT 1 FROM external_identities WHERE id=$1", [identityId])).rows).toHaveLength(1);

    // Another account cannot delete this link.
    const otherEmail = "sso.unlink-other@test.local";
    await createUserViaAdmin(admin, {
      email: otherEmail,
      displayName: "Other User",
      roleId: userRoleId,
      password: PASSWORD,
    });
    const other = new TestClient(server.baseUrl);
    expect((await other.login(otherEmail, PASSWORD)).status).toBe(200);
    const forbidden = await other.delete(`/api/v1/auth/oidc/identities/${identityId}`);
    expect(forbidden.status).toBe(404);

    // Give the account a real password, then unlinking is safe and works.
    await setPasswordDirect(server.db, userId, PASSWORD);
    const listAfter = await client.get<{ canUnlink: boolean }>("/api/v1/auth/oidc/identities");
    expect(listAfter.data.canUnlink).toBe(true);
    const removed = await client.delete<{ ok: boolean }>(`/api/v1/auth/oidc/identities/${identityId}`);
    expect(removed.status, JSON.stringify(removed.data)).toBe(200);
    expect(removed.data.ok).toBe(true);
    expect((await server.db.query("SELECT 1 FROM external_identities WHERE id=$1", [identityId])).rows).toHaveLength(0);

    const audit = await adminAudit<{ events: { action: string }[] }>("auth.oidc_identity_unlinked");
    expect(audit.events.map((event) => event.action)).toContain("auth.oidc_identity_unlinked");
  });

  it("does not allow an off-site or backslash-normalized returnTo", async () => {
    const targets = ["/\\evil.example", "//evil.example", "https://evil.example/path"];
    for (const [index, target] of targets.entries()) {
      const email = `sso.return-${index}@test.local`;
      setClaims({ sub: `sub-return-${index}`, email });
      const flow = await begin(target);
      const outcome = await finish(flow);
      expect(outcome.errorCode, target).toBeNull();
      expect(outcome.location.origin, target).toBe("http://127.0.0.1:5173");
      expect(outcome.location.pathname, target).toBe("/");
    }
  });

  it("fails closed when OIDC is not configured", async () => {
    const unconfiguredEnv: NodeJS.ProcessEnv = { ...server.env };
    for (const key of Object.keys(unconfiguredEnv)) {
      if (key.startsWith("OIDC_")) delete unconfiguredEnv[key];
    }
    const secondary = await buildApp({
      db: server.db,
      env: unconfiguredEnv,
      runMigrations: false,
      withStatic: false,
      logger: false,
    });
    try {
      const status = await secondary.app.inject({ method: "GET", url: "/api/v1/auth/oidc/status" });
      expect(status.statusCode).toBe(200);
      expect(status.json()).toMatchObject({ configured: false, providerName: null });

      const start = await secondary.app.inject({ method: "GET", url: "/api/v1/auth/oidc/start" });
      expect(start.statusCode).toBe(503);
      expect(start.json().error.code).toBe("OIDC_NOT_CONFIGURED");

      const callback = await secondary.app.inject({
        method: "GET",
        url: "/api/v1/auth/oidc/callback?code=x&state=y",
      });
      expect(callback.statusCode).toBe(302);
      expect(callback.headers.location).toContain("oidc_error=OIDC_NOT_CONFIGURED");
      expect(callback.headers["set-cookie"] ?? "").not.toContain("np_session=");
    } finally {
      await secondary.app.close();
    }
  });
});
