import { describe, expect, it } from "vitest";
import { createLdapDirectoryAdapter, directoryUserAccessDecision, testLdapConnection, toAdminLdapSettings } from "../../apps/api/src/auth/directory/ldap.js";
import { DirectoryAuthError, type LdapClientFactory, type LdapClientLike, type LdapClientOptions, type LdapProviderRow, type LdapRuntimeSettings, type LdapSearchOptions, type LdapSearchResultLike } from "../../apps/api/src/auth/directory/types.js";
import { encryptSecret } from "../../apps/api/src/lib/crypto.js";
import type { Db } from "../../apps/api/src/db/index.js";
import type { RuntimeConfig } from "../../apps/api/src/config.js";

interface FakeClientRecord {
  options: LdapClientOptions;
  binds: Array<{ dn: string; password: string | undefined }>;
  searches: Array<{ baseDn: string; options: LdapSearchOptions }>;
  startTls: Array<{ rejectUnauthorized: boolean; minVersion: string }>;
  unbound: boolean;
}

interface FakeBehavior {
  serviceBindDn: string;
  onServiceBind?: () => void;
  onUserBind?: (dn: string, password: string | undefined) => void;
  search?: (options: LdapSearchOptions) => LdapSearchResultLike;
}

function fakeFactory(behavior: FakeBehavior): { factory: LdapClientFactory; clients: FakeClientRecord[] } {
  const clients: FakeClientRecord[] = [];
  const factory: LdapClientFactory = (options) => {
    const record: FakeClientRecord = { options, binds: [], searches: [], startTls: [], unbound: false };
    clients.push(record);
    const client: LdapClientLike = {
      async bind(dn, password) {
        record.binds.push({ dn, password });
        if (dn === behavior.serviceBindDn) behavior.onServiceBind?.();
        else behavior.onUserBind?.(dn, password);
      },
      async search(baseDn, options) {
        record.searches.push({ baseDn, options });
        return behavior.search?.(options) ?? { searchEntries: [] };
      },
      async startTLS(tlsOptions) {
        record.startTls.push({ ...tlsOptions });
      },
      async unbind() {
        record.unbound = true;
      },
    };
    return client;
  };
  return { factory, clients };
}

const SETTINGS: LdapRuntimeSettings = {
  id: "11111111-1111-4111-8111-111111111111",
  orgId: "22222222-2222-4222-8222-222222222222",
  name: "AD",
  enabled: true,
  url: "ldaps://dc01.example.com:636",
  baseDn: "OU=People,DC=example,DC=com",
  bindDn: "CN=svc-netplus,OU=Service,DC=example,DC=com",
  userFilter: "(&(objectClass=user)(sAMAccountName={{login}}))",
  groupAttribute: "memberOf",
  uniqueIdAttribute: "objectGUID",
  displayNameAttribute: "displayName",
  groupRoleMap: [{ group: "Domain Users", role: "user" }],
  jitProvisioning: false,
  startTls: false,
  tlsVerify: true,
  connectTimeoutMs: 5000,
  operationTimeoutMs: 10000,
};

const ALICE = {
  dn: "CN=Alice,OU=People,DC=example,DC=com",
  objectGUID: Buffer.from([0x01, 0xab, 0xff]),
  mail: "Alice@Example.com",
  displayName: "Alice Example",
  sAMAccountName: "alice",
  memberOf: ["CN=Domain Users,OU=Groups,DC=example,DC=com", "CN=NetPlus Users,OU=Groups,DC=example,DC=com"],
};

const PROVIDER_ROW: LdapProviderRow = {
  id: SETTINGS.id,
  org_id: SETTINGS.orgId,
  provider_type: "ldap",
  name: SETTINGS.name,
  enabled: true,
  url: SETTINGS.url,
  base_dn: SETTINGS.baseDn,
  bind_dn: SETTINGS.bindDn,
  bind_password_encrypted: null,
  user_filter: SETTINGS.userFilter,
  group_attribute: SETTINGS.groupAttribute,
  unique_id_attribute: SETTINGS.uniqueIdAttribute,
  display_name_attribute: SETTINGS.displayNameAttribute,
  group_role_map: SETTINGS.groupRoleMap,
  jit_provisioning: false,
  start_tls: false,
  tls_verify: true,
  connect_timeout_ms: 5000,
  operation_timeout_ms: 10000,
  last_test_at: null,
  last_test_ok: null,
  last_error_code: null,
  created_at: new Date("2026-12-05T00:00:00Z"),
  updated_at: new Date("2026-12-05T00:00:00Z"),
};

describe("LDAP directory adapter", () => {
  it("binds the service account, searches with an escaped filter and binds the user", async () => {
    const { factory, clients } = fakeFactory({
      serviceBindDn: SETTINGS.bindDn,
      search: () => ({ searchEntries: [ALICE] }),
    });
    const adapter = createLdapDirectoryAdapter({ settings: SETTINGS, bindPassword: "service-secret", clientFactory: factory });

    const user = await adapter.authenticate("alice", "user-secret");

    expect(user).toEqual({
      directoryKey: "01abff",
      dn: ALICE.dn,
      username: "alice",
      displayName: "Alice Example",
      groups: ALICE.memberOf,
    });
    expect(clients).toHaveLength(2);
    expect(clients[0]!.binds).toEqual([{ dn: SETTINGS.bindDn, password: "service-secret" }]);
    expect(clients[0]!.searches[0]!.baseDn).toBe(SETTINGS.baseDn);
    expect(clients[0]!.searches[0]!.options).toMatchObject({
      scope: "sub",
      filter: "(&(objectClass=user)(sAMAccountName=alice))",
      sizeLimit: 2,
      derefAliases: "never",
      explicitBufferAttributes: ["objectGUID"],
    });
    expect(clients[0]!.searches[0]!.options.attributes).toEqual(
      expect.arrayContaining(["objectGUID", "displayName", "memberOf", "sAMAccountName"]),
    );
    expect(clients[1]!.binds).toEqual([{ dn: ALICE.dn, password: "user-secret" }]);
    expect(clients[0]!.options).toMatchObject({
      url: SETTINGS.url,
      timeout: 10000,
      connectTimeout: 5000,
      tlsOptions: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
    });
    expect(clients[0]!.unbound).toBe(true);
    expect(clients[1]!.unbound).toBe(true);
  });

  it("escapes a filter-injection login before searching", async () => {
    const { factory, clients } = fakeFactory({ serviceBindDn: SETTINGS.bindDn, search: () => ({ searchEntries: [] }) });
    const adapter = createLdapDirectoryAdapter({ settings: SETTINGS, bindPassword: "service-secret", clientFactory: factory });

    expect(await adapter.authenticate("*)(sAMAccountName=admin)", "x")).toBeNull();
    expect(clients[0]!.searches[0]!.options.filter).toBe(
      "(&(objectClass=user)(sAMAccountName=\\2a\\29\\28sAMAccountName=admin\\29))",
    );
    expect(clients).toHaveLength(1);
  });

  it("returns null when the search finds no entry and never attempts a user bind", async () => {
    const { factory, clients } = fakeFactory({ serviceBindDn: SETTINGS.bindDn, search: () => ({ searchEntries: [] }) });
    const adapter = createLdapDirectoryAdapter({ settings: SETTINGS, bindPassword: "service-secret", clientFactory: factory });
    expect(await adapter.authenticate("nobody", "x")).toBeNull();
    expect(clients[0]!.searches).toHaveLength(1);
    expect(clients).toHaveLength(1);
  });

  it("fails closed when the search is ambiguous", async () => {
    const { factory, clients } = fakeFactory({
      serviceBindDn: SETTINGS.bindDn,
      search: () => ({ searchEntries: [ALICE, { ...ALICE, dn: "CN=Alice2,OU=People,DC=example,DC=com" }] }),
    });
    const adapter = createLdapDirectoryAdapter({ settings: SETTINGS, bindPassword: "service-secret", clientFactory: factory });
    await expect(adapter.authenticate("alice", "x")).rejects.toMatchObject({ code: "DIRECTORY_USER_AMBIGUOUS" });
    expect(clients).toHaveLength(1);
  });

  it("reports a rejected user bind without leaking the directory error", async () => {
    const { factory, clients } = fakeFactory({
      serviceBindDn: SETTINGS.bindDn,
      search: () => ({ searchEntries: [ALICE] }),
      onUserBind: () => {
        throw new Error("LDAP result code 49: invalid credentials for CN=Alice");
      },
    });
    const adapter = createLdapDirectoryAdapter({ settings: SETTINGS, bindPassword: "service-secret", clientFactory: factory });
    const error = await adapter.authenticate("alice", "wrong").catch((value: unknown) => value);
    expect(error).toBeInstanceOf(DirectoryAuthError);
    expect(error).toMatchObject({ code: "DIRECTORY_USER_BIND_REJECTED" });
    expect(String(error)).not.toContain("CN=Alice");
    expect(clients[1]!.unbound).toBe(true);
  });

  it("reports a rejected service bind as a configuration failure, not a user failure", async () => {
    const { factory, clients } = fakeFactory({
      serviceBindDn: SETTINGS.bindDn,
      onServiceBind: () => {
        throw new Error("invalid credentials");
      },
      search: () => ({ searchEntries: [ALICE] }),
    });
    const adapter = createLdapDirectoryAdapter({ settings: SETTINGS, bindPassword: "wrong", clientFactory: factory });
    await expect(adapter.authenticate("alice", "x")).rejects.toMatchObject({ code: "DIRECTORY_BIND_REJECTED" });
    expect(clients[0]!.searches).toEqual([]);
  });

  it("classifies connection failures as unavailable", async () => {
    const { factory } = fakeFactory({
      serviceBindDn: SETTINGS.bindDn,
      onServiceBind: () => {
        throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
      },
    });
    const adapter = createLdapDirectoryAdapter({ settings: SETTINGS, bindPassword: "service-secret", clientFactory: factory });
    await expect(adapter.authenticate("alice", "x")).rejects.toMatchObject({ code: "DIRECTORY_UNAVAILABLE" });
  });

  it("uses StartTLS before the service and user binds when configured", async () => {
    const { factory, clients } = fakeFactory({ serviceBindDn: SETTINGS.bindDn, search: () => ({ searchEntries: [ALICE] }) });
    const adapter = createLdapDirectoryAdapter({
      settings: { ...SETTINGS, url: "ldap://dc01.example.com:389", startTls: true },
      bindPassword: "service-secret",
      clientFactory: factory,
    });
    await adapter.authenticate("alice", "user-secret");
    expect(clients[0]!.startTls).toEqual([{ rejectUnauthorized: true, minVersion: "TLSv1.2" }]);
    expect(clients[1]!.startTls).toEqual([{ rejectUnauthorized: true, minVersion: "TLSv1.2" }]);
  });

  it("tests the service bind and base entry without searching users", async () => {
    const { factory, clients } = fakeFactory({ serviceBindDn: SETTINGS.bindDn });
    const adapter = createLdapDirectoryAdapter({ settings: SETTINGS, bindPassword: "service-secret", clientFactory: factory });
    await adapter.verifyServiceBind();
    expect(clients[0]!.searches[0]!.options).toMatchObject({ scope: "base", filter: "(objectClass=*)", sizeLimit: 1 });
    expect(clients[0]!.unbound).toBe(true);
  });

  it("falls back to the DN when the unique attribute is absent and uses CN for a display name", async () => {
    const { factory } = fakeFactory({
      serviceBindDn: SETTINGS.bindDn,
      search: () => ({
        searchEntries: [{ dn: "CN=Bob,OU=People,DC=example,DC=com", cn: "Bob", mail: "" }],
      }),
    });
    const adapter = createLdapDirectoryAdapter({ settings: SETTINGS, bindPassword: "service-secret", clientFactory: factory });
    const user = await adapter.authenticate("bob", "x");
    expect(user).toMatchObject({
      directoryKey: "cn=bob,ou=people,dc=example,dc=com",
      username: "bob",
      displayName: "Bob",
      groups: [],
    });
  });

  it("rejects a template with no login placeholder before connecting", async () => {
    const { factory, clients } = fakeFactory({ serviceBindDn: SETTINGS.bindDn });
    const adapter = createLdapDirectoryAdapter({
      settings: { ...SETTINGS, userFilter: "(&(objectClass=user)(sAMAccountName=alice))" },
      bindPassword: "service-secret",
      clientFactory: factory,
    });
    await expect(adapter.authenticate("alice", "x")).rejects.toMatchObject({ code: "DIRECTORY_SETTINGS_INVALID" });
    expect(clients).toEqual([]);
  });
});

describe("directory account access gate", () => {
  const NOW = Date.parse("2026-12-05T12:00:00Z");

  it("allows an active account without local MFA", () => {
    expect(
      directoryUserAccessDecision({ status: "active", totp_enabled: false, locked_until: null }, NOW),
    ).toBeNull();
  });

  it("refuses a suspended account", () => {
    expect(
      directoryUserAccessDecision({ status: "suspended", totp_enabled: false, locked_until: null }, NOW),
    ).toBe("ACCOUNT_DISABLED");
  });

  it("refuses a currently locked account and allows an expired lock", () => {
    expect(
      directoryUserAccessDecision(
        { status: "active", totp_enabled: false, locked_until: new Date(NOW + 60_000) },
        NOW,
      ),
    ).toBe("ACCOUNT_LOCKED");
    expect(
      directoryUserAccessDecision(
        { status: "active", totp_enabled: false, locked_until: new Date(NOW - 60_000) },
        NOW,
      ),
    ).toBeNull();
  });

  it("never issues a directory session for a TOTP-enabled account without step-up", () => {
    expect(
      directoryUserAccessDecision({ status: "active", totp_enabled: true, locked_until: null }, NOW),
    ).toBe("DIRECTORY_MFA_REQUIRED");
  });
});

describe("LDAP provider storage", () => {  it("never exposes the bind password and decrypts it only for the adapter", async () => {
    const config = {
      isProduction: false,
      SESSION_SECRET: "unit-test-session-secret-0123456789abcdef",
    } as RuntimeConfig;
    const encrypted = encryptSecret("service-secret", config.SESSION_SECRET);
    const row = { ...PROVIDER_ROW, bind_password_encrypted: encrypted };
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const fakeDb = {
      query: async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values: values ?? [] });
        return { rows: [] };
      },
    } as unknown as Db;

    const view = toAdminLdapSettings(row);
    expect(view.hasBindPassword).toBe(true);
    expect(JSON.stringify(view)).not.toContain("service-secret");
    expect(JSON.stringify(view)).not.toContain(encrypted);
    expect(JSON.stringify(view)).not.toContain("bind_password_encrypted");

    let receivedPassword = "";
    const result = await testLdapConnection(fakeDb, config, row, (settings, password) => {
      expect(settings.bindDn).toBe(SETTINGS.bindDn);
      receivedPassword = password;
      return { verifyServiceBind: async () => undefined, authenticate: async () => null };
    });

    expect(result).toMatchObject({ ok: true, code: "OK" });
    expect(receivedPassword).toBe("service-secret");
    expect(calls[0]!.values).toEqual([row.id, true, null]);
  });

  it("persists only a stable failure code when the bind test fails", async () => {
    const config = {
      isProduction: false,
      SESSION_SECRET: "unit-test-session-secret-0123456789abcdef",
    } as RuntimeConfig;
    const row = {
      ...PROVIDER_ROW,
      bind_password_encrypted: encryptSecret("service-secret", config.SESSION_SECRET),
    };
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const fakeDb = {
      query: async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values: values ?? [] });
        return { rows: [] };
      },
    } as unknown as Db;

    const result = await testLdapConnection(fakeDb, config, row, () => ({
      verifyServiceBind: async () => {
        throw new DirectoryAuthError("DIRECTORY_BIND_REJECTED");
      },
      authenticate: async () => null,
    }));

    expect(result).toMatchObject({ ok: false, code: "DIRECTORY_BIND_REJECTED" });
    expect(calls[0]!.values).toEqual([row.id, false, "DIRECTORY_BIND_REJECTED"]);
    expect(JSON.stringify(result)).not.toContain("invalid credentials");
  });

  it("fails closed without calling the adapter when the stored secret cannot be decrypted", async () => {
    const config = {
      isProduction: false,
      SESSION_SECRET: "different-session-secret-0123456789abcdef",
    } as RuntimeConfig;
    const row = {
      ...PROVIDER_ROW,
      bind_password_encrypted: encryptSecret("service-secret", "original-session-secret-0123456789abcdef"),
    };
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const fakeDb = {
      query: async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values: values ?? [] });
        return { rows: [] };
      },
    } as unknown as Db;

    const result = await testLdapConnection(fakeDb, config, row, () => {
      throw new Error("adapter must not be called");
    });

    expect(result).toMatchObject({ ok: false, code: "DIRECTORY_SECRET_UNREADABLE" });
    expect(calls[0]!.values).toEqual([row.id, false, "DIRECTORY_SECRET_UNREADABLE"]);
  });
});
