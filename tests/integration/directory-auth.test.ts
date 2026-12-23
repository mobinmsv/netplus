import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DirectoryAdapterFactory } from "../../apps/api/src/auth/directory/types.js";
import { createTestServer, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";

const DIRECTORY_PASSWORD = "Directory!Pass2026";

const PEOPLE: Record<string, { key: string; username: string; display: string; groups: string[] }> = {
  "alice@example.com": {
    key: "guid-alice",
    username: "alice",
    display: "Alice Example",
    groups: ["CN=NetPlus Users,OU=Groups,DC=example,DC=com"],
  },
};

/** Fake LDAP client seam: no directory server is needed for the route tests. */
const fakeDirectory: DirectoryAdapterFactory = () => ({
  async verifyServiceBind() {
    /* the service bind is a no-op in this fake */
  },
  async authenticate(login, password) {
    const person = PEOPLE[login.trim().toLowerCase()];
    if (!person || password !== DIRECTORY_PASSWORD) return null;
    return {
      directoryKey: person.key,
      dn: `CN=${person.display},OU=People,DC=example,DC=com`,
      username: person.username,
      displayName: person.display,
      groups: person.groups,
    };
  },
});

function settingsBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "Test AD",
    enabled: true,
    url: "ldap://127.0.0.1:389",
    baseDn: "OU=People,DC=example,DC=com",
    bindDn: "CN=svc-netplus,OU=Service,DC=example,DC=com",
    bindPassword: "service-secret",
    userFilter: "(&(objectClass=user)(sAMAccountName={{login}}))",
    groupRoleMap: [{ group: "CN=NetPlus Users", role: "user" }],
    jitProvisioning: true,
    ...overrides,
  };
}

async function directoryLogin(identifier: string, password: string) {
  return new TestClient(server.baseUrl).post("/api/v1/auth/directory/login", { identifier, password });
}

let server: TestServer;
let admin: TestClient;

describe("LDAP / Active Directory login", () => {
  beforeAll(async () => {
    server = await createTestServer({}, { directoryAdapterFactory: fakeDirectory });
    admin = new TestClient(server.baseUrl);
    const login = await admin.login(server.adminUsername, server.adminPassword);
    expect(login.status, JSON.stringify(login.data)).toBe(200);
  });

  afterAll(async () => {
    await server?.close();
  });

  it("stores the provider without ever returning the bind password", async () => {
    const empty = await admin.get<{ ldap: { configured: boolean } }>("/api/v1/admin/directory/ldap");
    expect(empty.status).toBe(200);
    expect(empty.data.ldap.configured).toBe(false);

    const saved = await admin.put<{ ldap: { configured: boolean; enabled: boolean; hasBindPassword: boolean } }>(
      "/api/v1/admin/directory/ldap",
      settingsBody(),
    );
    expect(saved.status, JSON.stringify(saved.data)).toBe(200);
    expect(saved.data.ldap.configured).toBe(true);
    expect(saved.data.ldap.enabled).toBe(true);
    expect(saved.data.ldap.hasBindPassword).toBe(true);
    expect(JSON.stringify(saved.data)).not.toContain("service-secret");

    const status = await new TestClient(server.baseUrl).get<{ enabled: boolean; configured: boolean }>(
      "/api/v1/auth/directory/status",
    );
    expect(status.data).toMatchObject({ enabled: true, configured: true });
  });

  it("rejects a group mapping to a role that does not exist", async () => {
    const rejected = await admin.put("/api/v1/admin/directory/ldap", settingsBody({
      groupRoleMap: [{ group: "CN=NetPlus Users", role: "no_such_role" }],
    }));
    expect(rejected.status).toBe(400);
    expect((rejected.data as { error?: { details?: { code?: string } } }).error?.details?.code).toBe(
      "LDAP_ROLE_MAPPING_INVALID",
    );
  });

  it("provisions a JIT account once, maps its role and issues a session", async () => {
    const wrong = await directoryLogin("alice@example.com", "WrongPassword2026");
    expect(wrong.status).toBe(401);
    expect((wrong.data as { error?: { code?: string } }).error?.code).toBe("INVALID_CREDENTIALS");

    const first = await directoryLogin("alice@example.com", DIRECTORY_PASSWORD);
    expect(first.status, JSON.stringify(first.data)).toBe(200);
    const firstUser = (first.data as { user: { id: string; username: string } }).user;
    expect(firstUser.username).toBe("alice");
    expect(first.headers.getSetCookie().some((cookie) => cookie.startsWith("np_session="))).toBe(true);

    const second = await directoryLogin("alice@example.com", DIRECTORY_PASSWORD);
    expect(second.status, JSON.stringify(second.data)).toBe(200);
    expect((second.data as { user: { id: string } }).user.id).toBe(firstUser.id);

    const users = await server.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM users WHERE lower(username)='alice'",
    );
    expect(users.rows[0]!.count).toBe("1");

    const roles = await server.db.query<{ key: string }>(
      `SELECT r.key FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1`,
      [firstUser.id],
    );
    expect(roles.rows.map((row) => row.key)).toEqual(["user"]);

    const audit = await server.db.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE action IN ('auth.directory_login','auth.directory_account_provisioned')",
    );
    expect(audit.rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(["auth.directory_login", "auth.directory_account_provisioned"]),
    );
  });

  it("refuses a directory login when the provider is disabled", async () => {
    const disabled = await admin.put("/api/v1/admin/directory/ldap", settingsBody({ enabled: false }));
    expect(disabled.status).toBe(200);

    const result = await directoryLogin("alice@example.com", DIRECTORY_PASSWORD);
    expect(result.status).toBe(503);
    expect((result.data as { error?: { code?: string } }).error?.code).toBe("DIRECTORY_NOT_CONFIGURED");
  });

  it("never skips local MFA: a directory account with TOTP is refused", async () => {
    await admin.put("/api/v1/admin/directory/ldap", settingsBody({ enabled: true }));
    await server.db.query("UPDATE users SET totp_enabled=true WHERE lower(username)='alice'");

    const result = await directoryLogin("alice@example.com", DIRECTORY_PASSWORD);
    expect(result.status).toBe(403);
    expect((result.data as { error?: { code?: string } }).error?.code).toBe("DIRECTORY_MFA_REQUIRED");
    expect(result.headers.getSetCookie().some((cookie) => cookie.startsWith("np_session="))).toBe(false);
  });
});
