import { describe, expect, it } from "vitest";
import { loadConfig } from "../../apps/api/src/config.js";

describe("WebAuthn relying-party configuration", () => {
  it("derives the RP ID and origin from PUBLIC_ORIGIN", () => {
    const config = loadConfig({ NODE_ENV: "test", PUBLIC_ORIGIN: "https://Portal.Example.com/" });
    expect(config.webauthnRpId).toBe("portal.example.com");
    expect(config.webauthnOrigins).toEqual(["https://portal.example.com"]);
  });

  it("accepts an explicit parent RP ID and multiple origins", () => {
    const config = loadConfig({
      NODE_ENV: "test",
      PUBLIC_ORIGIN: "https://app.example.com",
      WEBAUTHN_RP_ID: "example.com",
      WEBAUTHN_ORIGIN: "https://app.example.com, https://portal.example.com/",
    });
    expect(config.webauthnRpId).toBe("example.com");
    expect(config.webauthnOrigins).toEqual(["https://app.example.com", "https://portal.example.com"]);
  });

  it("rejects an origin that is outside the configured RP ID", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "test",
        PUBLIC_ORIGIN: "https://portal.example.com",
        WEBAUTHN_RP_ID: "other.example.com",
      }),
    ).toThrow(/outside RP ID/);
  });

  it("rejects a malformed RP ID", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "test",
        PUBLIC_ORIGIN: "https://portal.example.com",
        WEBAUTHN_RP_ID: "https://portal.example.com",
      }),
    ).toThrow(/not a valid domain/);
  });

  it("requires HTTPS for non-loopback production origins", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        PUBLIC_ORIGIN: "http://portal.example.com",
        SESSION_SECRET: "x".repeat(48),
      }),
    ).toThrow(/HTTPS/);

    const loopback = loadConfig({
      NODE_ENV: "production",
      PUBLIC_ORIGIN: "http://localhost:8080",
      SESSION_SECRET: "x".repeat(48),
    });
    expect(loopback.webauthnOrigins).toEqual(["http://localhost:8080"]);
    expect(loopback.webauthnRpId).toBe("localhost");
  });
});
