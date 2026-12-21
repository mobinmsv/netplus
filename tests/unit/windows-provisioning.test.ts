import { describe, expect, it } from "vitest";
import { isProvisioningHostReady } from "../../apps/api/src/services/windows-provisioning.js";
import type { HostRdpStateRow } from "../../apps/api/src/services/host-rdp.js";

function state(overrides: Partial<HostRdpStateRow> = {}): HostRdpStateRow {
  return {
    host_id: "h1",
    org_id: "o1",
    address: "127.0.0.1",
    rdp_port: 3389,
    certificate_sha256: "a".repeat(64),
    management_elevated: true,
    remoteapp_sync_ok: true,
    remoteapp_synced_paths: [],
    remoteapp_sync_error: null,
    rdp_error: null,
    reported_at: new Date("2026-12-21T00:00:00Z"),
    updated_at: new Date("2026-12-21T00:00:00Z"),
    ...overrides,
  };
}

describe("Windows account provisioning host eligibility", () => {
  it("requires an online, RDP-ready and management-elevated host", () => {
    expect(isProvisioningHostReady(state(), true)).toBe(true);
    expect(isProvisioningHostReady(state(), false)).toBe(false);
    expect(isProvisioningHostReady(null, true)).toBe(false);
    expect(isProvisioningHostReady(state({ management_elevated: false }), true)).toBe(false);
    expect(isProvisioningHostReady(state({ rdp_error: "probe failed" }), true)).toBe(false);
    expect(isProvisioningHostReady(state({ certificate_sha256: "bad" }), true)).toBe(false);
    expect(isProvisioningHostReady(state({ address: "" }), true)).toBe(false);
  });
});
