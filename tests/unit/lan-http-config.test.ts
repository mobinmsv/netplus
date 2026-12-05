import { describe, expect, it } from "vitest";
import { loadConfig } from "../../apps/api/src/config.js";

const BASE = {
  SESSION_SECRET: "lan-http-test-session-secret-0123456789abcdef",
};

describe("LAN HTTP configuration", () => {
  it("allows a LAN bind with secure cookies disabled only in development", () => {
    const config = loadConfig({
      ...BASE,
      NODE_ENV: "development",
      HOST: "0.0.0.0",
      PUBLIC_ORIGIN: "http://192.168.1.74:18080",
      COOKIE_SECURE: "false",
    });
    expect(config.HOST).toBe("0.0.0.0");
    expect(config.secureCookies).toBe(false);
    expect(config.isProduction).toBe(false);
  });

  it("keeps production fail-closed for insecure cookies", () => {
    expect(() =>
      loadConfig({
        ...BASE,
        NODE_ENV: "production",
        HOST: "0.0.0.0",
        PUBLIC_ORIGIN: "http://192.168.1.74:18080",
        COOKIE_SECURE: "false",
        // Keep WebAuthn valid so the cookie guard is the first failure.
        WEBAUTHN_ORIGIN: "https://portal.example.com",
        WEBAUTHN_RP_ID: "example.com",
      }),
    ).toThrow(/COOKIE_SECURE cannot be disabled in production/);
  });
});
