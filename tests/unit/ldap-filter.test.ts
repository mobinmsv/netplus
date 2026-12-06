import { describe, expect, it } from "vitest";
import {
  buildLdapUserFilter,
  escapeLdapFilterValue,
  groupNameFromDn,
  isEmailLike,
  isPlausibleBindPrincipal,
  isPlausibleLdapDn,
  mappedRoleKeysForGroups,
  validateLdapFilterTemplate,
} from "../../packages/shared/src/auth-directory.js";

describe("LDAP filter escaping", () => {
  it("escapes every RFC 4515 metacharacter and control byte", () => {
    expect(escapeLdapFilterValue("a*b(c)d\\e\0f\rg")).toBe("a\\2ab\\28c\\29d\\5ce\\00f\\0dg");
  });

  it("leaves ordinary and non-ASCII characters intact", () => {
    expect(escapeLdapFilterValue("user.name+tag@example.com")).toBe("user.name+tag@example.com");
    expect(escapeLdapFilterValue("کاربر تست")).toBe("کاربر تست");
  });

  it("interpolates only the escaped value into the template", () => {
    expect(
      buildLdapUserFilter("(&(objectClass=user)(sAMAccountName={{login}}))", "*)(sAMAccountName=admin)"),
    ).toBe("(&(objectClass=user)(sAMAccountName=\\2a\\29\\28sAMAccountName=admin\\29))");
  });

  it("rejects an empty, control-character or overlong login", () => {
    expect(() => buildLdapUserFilter("(uid={{login}})", "")).toThrow(/شناسه/);
    expect(() => buildLdapUserFilter("(uid={{login}})", "a\nb")).toThrow(/شناسه/);
    expect(() => buildLdapUserFilter("(uid={{login}})", "x".repeat(255))).toThrow(/شناسه/);
  });
});

describe("LDAP filter template validation", () => {
  it("accepts the AD-style template", () => {
    expect(validateLdapFilterTemplate("(&(objectClass=user)(sAMAccountName={{login}}))")).toEqual({ ok: true });
  });

  it("rejects a template without the placeholder", () => {
    const result = validateLdapFilterTemplate("(&(objectClass=user)(sAMAccountName=admin))");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("LDAP_FILTER_PLACEHOLDER_MISSING");
  });

  it("rejects unknown placeholders, unbalanced parentheses and malformed escapes", () => {
    expect(validateLdapFilterTemplate("(uid={{displayName}})").ok).toBe(false);
    expect(validateLdapFilterTemplate("(&(objectClass=user)(uid={{login}})").ok).toBe(false);
    expect(validateLdapFilterTemplate("uid={{login}}").ok).toBe(false);
    expect(validateLdapFilterTemplate("(uid={{login}})(cn=x)").ok).toBe(false);
    expect(validateLdapFilterTemplate("(uid={{login}}\\zz)").ok).toBe(false);
    expect(validateLdapFilterTemplate("(uid={{login}})\n").ok).toBe(false);
  });

  it("rejects too many placeholders", () => {
    expect(validateLdapFilterTemplate(`(uid=${"{{login}}".repeat(9)})`).ok).toBe(false);
  });
});

describe("directory group mapping", () => {
  it("maps a full group DN and its RDN case-insensitively", () => {
    const groups = ["CN=Domain Users,OU=Groups,DC=example,DC=com", "CN=Netplus Admins,OU=Groups,DC=example,DC=com"];
    const mappings = [
      { group: "domain users", role: "user" },
      { group: "CN=Netplus Admins", role: "administrator" },
    ];
    expect(mappedRoleKeysForGroups(groups, mappings)).toEqual(["user", "administrator"]);
  });

  it("never invents a role for an unmapped group", () => {
    expect(mappedRoleKeysForGroups(["CN=Unknown,OU=Groups,DC=example,DC=com"], [{ group: "other", role: "administrator" }])).toEqual([]);
  });

  it("de-duplicates a role mapped from several groups", () => {
    const groups = ["cn=ops", "cn=ops-secondary"];
    const mappings = [
      { group: "ops", role: "user" },
      { group: "ops-secondary", role: "USER" },
    ];
    expect(mappedRoleKeysForGroups(groups, mappings)).toEqual(["user"]);
  });

  it("extracts and unescapes the first RDN", () => {
    expect(groupNameFromDn("CN=Domain Users,OU=Groups,DC=example,DC=com")).toBe("Domain Users");
    expect(groupNameFromDn("CN=Ops\\, Tier 2,OU=Groups,DC=example,DC=com")).toBe("Ops, Tier 2");
    expect(groupNameFromDn("plain-group")).toBe("plain-group");
  });
});

describe("LDAP DN and identity validation", () => {
  it("accepts plausible DNs and AD UPN bind principals", () => {
    expect(isPlausibleLdapDn("OU=People,DC=example,DC=com")).toBe(true);
    expect(isPlausibleBindPrincipal("CN=svc-netplus,OU=Service,DC=example,DC=com")).toBe(true);
    expect(isPlausibleBindPrincipal("svc-netplus@example.com")).toBe(true);
  });

  it("rejects malformed DNs, control characters and empty values", () => {
    expect(isPlausibleLdapDn("")).toBe(false);
    expect(isPlausibleLdapDn("not-a-dn")).toBe(false);
    expect(isPlausibleLdapDn(",OU=People,DC=example")).toBe(false);
    expect(isPlausibleLdapDn("OU=People,,DC=example")).toBe(false);
    expect(isPlausibleLdapDn("OU=Peo\nple,DC=example")).toBe(false);
    expect(isPlausibleBindPrincipal("svc@example")).toBe(false);
    expect(isPlausibleBindPrincipal("EXAMPLE\\svc")).toBe(false);
  });

  it("accepts only email-shaped directory mail values", () => {
    expect(isEmailLike("user@example.com")).toBe(true);
    expect(isEmailLike("user")).toBe(false);
    expect(isEmailLike("user @example.com")).toBe(false);
  });
});
