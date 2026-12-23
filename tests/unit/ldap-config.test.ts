import { describe, expect, it } from "vitest";
import {
  DirectoryLoginSchema,
  LdapSettingsInputSchema,
  validateLdapSecurityPolicy,
  type LdapSettingsInput,
} from "../../packages/shared/src/auth-directory.js";

const BASE: LdapSettingsInput = LdapSettingsInputSchema.parse({
  enabled: true,
  url: "ldaps://dc01.example.com:636",
  baseDn: "OU=People,DC=example,DC=com",
  bindDn: "CN=svc-netplus,OU=Service,DC=example,DC=com",
  bindPassword: "not-returned",
  userFilter: "(&(objectClass=user)(sAMAccountName={{login}}))",
});

describe("LDAP settings schema", () => {
  it("applies safe defaults", () => {
    expect(BASE.groupAttribute).toBe("memberOf");
    expect(BASE.uniqueIdAttribute).toBe("objectGUID");
    expect("emailAttribute" in BASE).toBe(false);
    expect(BASE.displayNameAttribute).toBe("displayName");
    expect(BASE.jitProvisioning).toBe(false);
    expect(BASE.startTls).toBe(false);
    expect(BASE.tlsVerify).toBe(true);
    expect(BASE.groupRoleMap).toEqual([]);
    expect(BASE.connectTimeoutMs).toBe(5000);
    expect(BASE.operationTimeoutMs).toBe(10000);
  });

  it("rejects unknown fields, bad role keys, bad attributes and duplicate mappings", () => {
    expect(LdapSettingsInputSchema.safeParse({ ...BASE, unexpected: true }).success).toBe(false);
    expect(
      LdapSettingsInputSchema.safeParse({ ...BASE, groupRoleMap: [{ group: "ops", role: "../../super_admin" }] }).success,
    ).toBe(false);
    expect(LdapSettingsInputSchema.safeParse({ ...BASE, groupAttribute: "memberOf)(uid=*" }).success).toBe(false);
    expect(
      LdapSettingsInputSchema.safeParse({
        ...BASE,
        groupRoleMap: [
          { group: "ops", role: "user" },
          { group: "OPS", role: "USER" },
        ],
      }).success,
    ).toBe(false);
  });

  it("bounds timeouts and accepts an omitted bind password on update", () => {
    expect(LdapSettingsInputSchema.safeParse({ ...BASE, connectTimeoutMs: 999 }).success).toBe(false);
    expect(LdapSettingsInputSchema.safeParse({ ...BASE, operationTimeoutMs: 30_001 }).success).toBe(false);
    const { bindPassword: _ignored, ...withoutPassword } = BASE;
    expect(LdapSettingsInputSchema.safeParse(withoutPassword).success).toBe(true);
  });

  it("rejects a login identifier with control characters", () => {
    expect(DirectoryLoginSchema.safeParse({ identifier: "alice", password: "secret" }).success).toBe(true);
    expect(DirectoryLoginSchema.safeParse({ identifier: "ali\nce", password: "secret" }).success).toBe(false);
    expect(DirectoryLoginSchema.safeParse({ identifier: "alice", password: "" }).success).toBe(false);
  });
});

describe("LDAP security policy", () => {
  it("accepts LDAPS and StartTLS in production", () => {
    expect(validateLdapSecurityPolicy(BASE, { production: true })).toEqual({ ok: true });
    expect(
      validateLdapSecurityPolicy(
        { ...BASE, url: "ldap://dc01.example.com:389", startTls: true },
        { production: true },
      ),
    ).toEqual({ ok: true });
  });

  it("fails closed on plaintext outside loopback and in production", () => {
    const plaintext = { ...BASE, url: "ldap://dc01.example.com:389", startTls: false };
    const external = validateLdapSecurityPolicy(plaintext, { production: false });
    expect(external.ok).toBe(false);
    if (!external.ok) expect(external.code).toBe("LDAP_TLS_REQUIRED");

    const loopbackDev = validateLdapSecurityPolicy(
      { ...plaintext, url: "ldap://127.0.0.1:3389" },
      { production: false },
    );
    expect(loopbackDev).toEqual({ ok: true });

    const loopbackProd = validateLdapSecurityPolicy(
      { ...plaintext, url: "ldap://127.0.0.1:3389" },
      { production: true },
    );
    expect(loopbackProd.ok).toBe(false);
    if (!loopbackProd.ok) expect(loopbackProd.code).toBe("LDAP_TLS_REQUIRED");
  });

  it("requires certificate verification in production", () => {
    const result = validateLdapSecurityPolicy({ ...BASE, tlsVerify: false }, { production: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("LDAP_TLS_VERIFY_REQUIRED");
  });

  it("rejects StartTLS on an ldaps URL and URLs with userinfo, query or fragment", () => {
    const startTls = validateLdapSecurityPolicy({ ...BASE, startTls: true }, { production: true });
    expect(startTls.ok).toBe(false);
    if (!startTls.ok) expect(startTls.code).toBe("LDAP_STARTTLS_INVALID");

    for (const url of [
      "ldaps://user:pass@dc01.example.com:636",
      "ldaps://dc01.example.com:636?x=1",
      "ldaps://dc01.example.com:636#fragment",
      "ldaps://dc01.example.com:636/OU=People",
      "https://dc01.example.com",
    ]) {
      const result = validateLdapSecurityPolicy({ ...BASE, url }, { production: true });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe("LDAP_URL_INVALID");
    }
  });

  it("rejects malformed base DNs, bind principals and filter templates", () => {
    const baseDn = validateLdapSecurityPolicy({ ...BASE, baseDn: "not-a-dn" }, { production: true });
    expect(baseDn.ok).toBe(false);
    if (!baseDn.ok) expect(baseDn.code).toBe("LDAP_BASE_DN_INVALID");

    const bindDn = validateLdapSecurityPolicy({ ...BASE, bindDn: "EXAMPLE\\svc" }, { production: true });
    expect(bindDn.ok).toBe(false);
    if (!bindDn.ok) expect(bindDn.code).toBe("LDAP_BIND_PRINCIPAL_INVALID");

    const filter = validateLdapSecurityPolicy(
      { ...BASE, userFilter: "(&(objectClass=user)(sAMAccountName=admin))" },
      { production: true },
    );
    expect(filter.ok).toBe(false);
    if (!filter.ok) expect(filter.code).toBe("LDAP_FILTER_PLACEHOLDER_MISSING");
  });

  it("accepts an AD UPN service principal", () => {
    expect(validateLdapSecurityPolicy({ ...BASE, bindDn: "svc-netplus@example.com" }, { production: true })).toEqual({
      ok: true,
    });
  });
});
