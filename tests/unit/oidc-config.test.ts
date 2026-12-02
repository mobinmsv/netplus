import { describe, expect, it } from "vitest";
import { loadConfig } from "../../apps/api/src/config.js";

const BASE = {
  NODE_ENV: "test",
  SESSION_SECRET: "unit-test-session-secret-0123456789abcdef",
  PUBLIC_ORIGIN: "http://127.0.0.1:5173",
};

describe("OIDC configuration", () => {
  it("stays disabled when no OIDC variable is set", () => {
    const config = loadConfig({ ...BASE });
    expect(config.oidc).toBeNull();
  });

  it("fails startup on a partial configuration instead of half-enabling SSO", () => {
    expect(() => loadConfig({ ...BASE, OIDC_ISSUER: "https://idp.example.com" })).toThrow(
      /OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_REDIRECT_URI must be set together/,
    );
    expect(() => loadConfig({ ...BASE, OIDC_CLIENT_SECRET: "only-a-secret" })).toThrow(/must be set together/);
  });

  it("resolves a public client with PKCE-safe defaults", () => {
    const config = loadConfig({
      ...BASE,
      OIDC_ISSUER: "https://idp.example.com/realms/netplus",
      OIDC_CLIENT_ID: "netplus-portal",
      OIDC_REDIRECT_URI: "https://portal.example.com/api/v1/auth/oidc/callback",
      OIDC_SCOPES: "email profile",
    });
    expect(config.oidc).not.toBeNull();
    expect(config.oidc!.issuer).toBe("https://idp.example.com/realms/netplus");
    expect(config.oidc!.clientSecret).toBeNull();
    // openid is mandatory and is added even when the operator omits it.
    expect(config.oidc!.scopes).toEqual(["openid", "email", "profile"]);
    expect(config.oidc!.autoProvision).toBe(false);
    expect(config.oidc!.autoLinkByEmail).toBe(false);
    expect(config.oidc!.defaultRole).toBe("user");
    expect(config.oidc!.providerName).toBe("SSO");
    expect(config.oidc!.transactionTtlMs).toBe(600_000);
  });

  it("accepts a confidential client and explicit provisioning policy", () => {
    const config = loadConfig({
      ...BASE,
      OIDC_ISSUER: "https://idp.example.com",
      OIDC_CLIENT_ID: "netplus-portal",
      OIDC_CLIENT_SECRET: "super-secret-client-value",
      OIDC_REDIRECT_URI: "https://portal.example.com/api/v1/auth/oidc/callback",
      OIDC_AUTO_PROVISION: "true",
      OIDC_AUTO_LINK_BY_VERIFIED_EMAIL: "true",
      OIDC_DEFAULT_ROLE: "staff",
      OIDC_PROVIDER_NAME: "Entra ID",
      OIDC_TRANSACTION_TTL_SECONDS: "300",
    });
    expect(config.oidc!.clientSecret).toBe("super-secret-client-value");
    expect(config.oidc!.autoProvision).toBe(true);
    expect(config.oidc!.autoLinkByEmail).toBe(true);
    expect(config.oidc!.defaultRole).toBe("staff");
    expect(config.oidc!.providerName).toBe("Entra ID");
    expect(config.oidc!.transactionTtlMs).toBe(300_000);
  });

  it("rejects insecure non-loopback issuer/redirect URLs in production", () => {
    const base = {
      ...BASE,
      NODE_ENV: "production",
      PUBLIC_ORIGIN: "https://portal.example.com",
      SESSION_SECRET: "production-session-secret-0123456789abcdef",
      OIDC_CLIENT_ID: "netplus-portal",
    };
    expect(() =>
      loadConfig({
        ...base,
        OIDC_ISSUER: "http://idp.example.com",
        OIDC_REDIRECT_URI: "https://portal.example.com/api/v1/auth/oidc/callback",
      }),
    ).toThrow(/OIDC_ISSUER must use HTTPS/);
    expect(() =>
      loadConfig({
        ...base,
        OIDC_ISSUER: "http://127.0.0.1:9000",
        OIDC_REDIRECT_URI: "https://portal.example.com/api/v1/auth/oidc/callback",
      }),
    ).toThrow(/OIDC_ISSUER must use HTTPS/);
    expect(() =>
      loadConfig({
        ...base,
        OIDC_ISSUER: "https://idp.example.com",
        OIDC_REDIRECT_URI: "http://portal.example.com/api/v1/auth/oidc/callback",
      }),
    ).toThrow(/OIDC_REDIRECT_URI must use HTTPS/);
  });

  it("rejects redirect URIs that could be confused with the portal root or carry a fragment", () => {
    const base = {
      ...BASE,
      OIDC_ISSUER: "https://idp.example.com",
      OIDC_CLIENT_ID: "netplus-portal",
    };
    expect(() => loadConfig({ ...base, OIDC_REDIRECT_URI: "https://portal.example.com/" })).toThrow(
      /must point at the OIDC callback path/,
    );
    expect(() =>
      loadConfig({ ...base, OIDC_REDIRECT_URI: "https://portal.example.com/callback#fragment" }),
    ).toThrow(/must not contain a fragment/);
    expect(() =>
      loadConfig({ ...base, OIDC_REDIRECT_URI: "https://portal.example.com/callback?state=attacker" }),
    ).toThrow(/must not contain a query string/);
  });

  it("allows plain HTTP only for a loopback development issuer", () => {
    const base = {
      ...BASE,
      OIDC_CLIENT_ID: "netplus-portal",
    };
    expect(() =>
      loadConfig({
        ...base,
        OIDC_ISSUER: "http://idp.example.com",
        OIDC_REDIRECT_URI: "http://127.0.0.1:5173/api/v1/auth/oidc/callback",
      }),
    ).toThrow(/OIDC_ISSUER must use HTTPS/);
    expect(() =>
      loadConfig({
        ...base,
        OIDC_ISSUER: "https://idp.example.com",
        OIDC_REDIRECT_URI: "http://portal.example.com/api/v1/auth/oidc/callback",
      }),
    ).toThrow(/OIDC_REDIRECT_URI must use HTTPS/);
    const config = loadConfig({
      ...base,
      OIDC_ISSUER: "http://127.0.0.1:9000",
      OIDC_REDIRECT_URI: "http://127.0.0.1:5173/api/v1/auth/oidc/callback",
    });
    expect(config.oidc!.issuer.replace(/\/$/, "")).toBe("http://127.0.0.1:9000");
  });
});
