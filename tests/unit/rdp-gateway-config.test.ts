import { describe, expect, it } from "vitest";

import { loadConfig } from "../../apps/api/src/config.js";

const BASE = {
  NODE_ENV: "test",
  SESSION_SECRET: "test-session-secret-that-is-long-enough-123456",
};

describe("RDP gateway configuration", () => {
  it("is enabled by default as the RDP-first product path and keeps channels off", () => {
    const config = loadConfig({ ...BASE });
    expect(config.rdpGateway).toMatchObject({
      enabled: true,
      gatewayId: "netplus",
      guacdHost: "127.0.0.1",
      guacdPort: 4822,
      ticketTtlSeconds: 30,
      maxSessions: 20,
      allowedTargetIds: [],
      printing: { enabled: false, licenseAcknowledged: false },
      audioEnabled: false,
      microphoneEnabled: false,
      drive: { enabled: false, root: "" },
      allowLegacySecurity: false,
      allowTofuCertificates: false,
      timezone: "",
    });
    expect(loadConfig({ ...BASE, RDP_GATEWAY_ENABLED: "false" }).rdpGateway.enabled).toBe(false);
  });

  it("parses and de-duplicates a legacy target allow-list without requiring it", () => {
    const config = loadConfig({
      ...BASE,
      RDP_GATEWAY_ENABLED: "true",
      RDP_ALLOWED_TARGETS: "rdp-lab-01, rdp-lab-02\nrdp-lab-01",
    });
    expect(config.rdpGateway.enabled).toBe(true);
    expect(config.rdpGateway.allowedTargetIds).toEqual([
      "rdp-lab-01",
      "rdp-lab-02",
    ]);
  });

  it("refuses to enable printing without the Ghostscript licence acknowledgement", () => {
    expect(() => loadConfig({ ...BASE, RDP_PRINTING_ENABLED: "true" })).toThrow(
      /LICENSE_ACKNOWLEDGED/,
    );
    const config = loadConfig({
      ...BASE,
      RDP_PRINTING_ENABLED: "true",
      RDP_PRINTING_LICENSE_ACKNOWLEDGED: "true",
    });
    expect(config.rdpGateway.printing).toEqual({
      enabled: true,
      licenseAcknowledged: true,
    });
  });

  it("requires a confined absolute drive root when drive redirection is enabled", () => {
    expect(() => loadConfig({ ...BASE, RDP_DRIVE_ENABLED: "true" })).toThrow(
      /DRIVE_ROOT/,
    );
    expect(() =>
      loadConfig({ ...BASE, RDP_DRIVE_ENABLED: "true", RDP_DRIVE_ROOT: "/" }),
    ).toThrow(/confined/);
    expect(() =>
      loadConfig({
        ...BASE,
        RDP_DRIVE_ENABLED: "true",
        RDP_DRIVE_ROOT: "C:\\netplus\\drive",
      }),
    ).toThrow(/confined/);
    expect(() =>
      loadConfig({
        ...BASE,
        RDP_DRIVE_ENABLED: "true",
        RDP_DRIVE_ROOT: "/var/lib/netplus/../etc",
      }),
    ).toThrow(/traversal/);
    const config = loadConfig({
      ...BASE,
      RDP_DRIVE_ENABLED: "true",
      RDP_DRIVE_ROOT: "/var/lib/netplus/drive",
    });
    expect(config.rdpGateway.drive).toEqual({
      enabled: true,
      root: "/var/lib/netplus/drive",
    });
  });

  it("rejects invalid guacd addresses and ticket/session bounds", () => {
    expect(() =>
      loadConfig({ ...BASE, GUACD_HOST: "http://guacd:4822" }),
    ).toThrow(/GUACD_HOST/);
    expect(() => loadConfig({ ...BASE, GUACD_HOST: "guacd host" })).toThrow(
      /GUACD_HOST/,
    );
    expect(() =>
      loadConfig({ ...BASE, RDP_GATEWAY_TICKET_TTL_SECONDS: "61" }),
    ).toThrow();
    expect(() =>
      loadConfig({
        ...BASE,
        RDP_GATEWAY_IDLE_SECONDS: "900",
        RDP_GATEWAY_MAX_SECONDS: "600",
      }),
    ).toThrow(/MAX_SECONDS/);
    expect(() => loadConfig({ ...BASE, RDP_GATEWAY_ID: "bad id!" })).toThrow(
      /GATEWAY_ID/,
    );
  });

  it("keeps legacy security and TOFU off unless explicitly enabled", () => {
    expect(loadConfig({ ...BASE }).rdpGateway.allowLegacySecurity).toBe(false);
    expect(loadConfig({ ...BASE }).rdpGateway.allowTofuCertificates).toBe(
      false,
    );
    const enabled = loadConfig({
      ...BASE,
      RDP_ALLOW_LEGACY_SECURITY: "true",
      RDP_ALLOW_TOFU_CERTIFICATES: "true",
    });
    expect(enabled.rdpGateway.allowLegacySecurity).toBe(true);
    expect(enabled.rdpGateway.allowTofuCertificates).toBe(true);
  });
});
