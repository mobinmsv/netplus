import { describe, expect, it } from "vitest";
import {
  NETWORK_SETTINGS_CODES,
  validateNetworkSettings,
  type NetworkSettingsView,
} from "@netplus/shared";
import { toNetworkSettingsPayload } from "../../apps/web/src/lib/network-settings.js";

const view: NetworkSettingsView = {
  bindMode: "loopback",
  httpPort: 8080,
  tlsPort: 8443,
  publicOrigin: "http://localhost:8080",
  firewallOptIn: true,
  updatedAt: "2026-12-11T10:00:00.000Z",
  updatedBy: "admin@netplus.local",
};

describe("network settings save payload", () => {
  it("sends only the five contract fields, never GET view metadata", () => {
    const payload = toNetworkSettingsPayload(view, "8443");
    expect(Object.keys(payload).sort()).toEqual([
      "bindMode",
      "firewallOptIn",
      "httpPort",
      "publicOrigin",
      "tlsPort",
    ]);
    expect(payload).toEqual({
      bindMode: "loopback",
      httpPort: 8080,
      tlsPort: 8443,
      publicOrigin: "http://localhost:8080",
      firewallOptIn: true,
    });
    expect(validateNetworkSettings(payload)).toEqual(payload);
  });

  it("reproduces the old failure when the raw GET view is spread in", () => {
    expect(() => validateNetworkSettings(view)).toThrowError(
      expect.objectContaining({ code: NETWORK_SETTINGS_CODES.invalid }),
    );
  });

  it("parses the TLS text input: empty means null, digits mean a port", () => {
    expect(toNetworkSettingsPayload(view, "  ").tlsPort).toBeNull();
    expect(toNetworkSettingsPayload(view, "9443").tlsPort).toBe(9443);
  });
});
