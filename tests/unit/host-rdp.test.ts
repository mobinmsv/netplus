import { describe, expect, it } from "vitest";
import { evaluateHostReadiness, type HostRdpStateRow } from "../../apps/api/src/services/host-rdp.js";
import { AgentHub, normalizePeerAddress } from "../../apps/api/src/services/agent-hub.js";

function state(overrides: Partial<HostRdpStateRow> = {}): HostRdpStateRow {
  return {
    host_id: "h1",
    org_id: "o1",
    address: "127.0.0.1",
    rdp_port: 3389,
    certificate_sha256: "a".repeat(64),
    management_elevated: true,
    remoteapp_sync_ok: true,
    remoteapp_synced_paths: ["C:\\Windows\\System32\\notepad.exe"],
    remoteapp_sync_error: null,
    rdp_error: null,
    reported_at: new Date("2026-12-21T00:00:00Z"),
    updated_at: new Date("2026-12-21T00:00:00Z"),
    ...overrides,
  };
}

describe("host RDP readiness", () => {
  it("normalizes agent peer addresses without exposing browser input", () => {
    expect(normalizePeerAddress("::ffff:127.0.0.1")).toBe("127.0.0.1");
    expect(normalizePeerAddress("::1")).toBe("127.0.0.1");
    expect(normalizePeerAddress(" [fe80::1] ")).toBe("fe80::1");
    expect(normalizePeerAddress(null)).toBeNull();
  });

  it("requires online, valid certificate, address and no report error", () => {
    expect(evaluateHostReadiness(state(), true).rdpReady).toBe(true);
    expect(evaluateHostReadiness(state(), false).rdpReady).toBe(false);
    expect(evaluateHostReadiness(state({ address: "" }), true).rdpReady).toBe(false);
    expect(evaluateHostReadiness(state({ certificate_sha256: "bad" }), true).rdpReady).toBe(false);
    expect(evaluateHostReadiness(state({ rdp_error: "probe failed" }), true).rdpReady).toBe(false);
  });

  it("requires elevation, successful allow-list sync and the app path for RemoteApp", () => {
    expect(evaluateHostReadiness(state(), true, "c:\\windows\\system32\\notepad.exe").remoteAppReady).toBe(true);
    expect(evaluateHostReadiness(state(), true, "C:\\Windows\\System32\\charmap.exe").remoteAppReady).toBe(false);
    expect(evaluateHostReadiness(state({ management_elevated: false }), true).remoteAppReady).toBe(false);
    expect(evaluateHostReadiness(state({ remoteapp_sync_ok: false }), true).remoteAppReady).toBe(false);
    expect(evaluateHostReadiness(state(), true).remoteAppReady).toBe(true);
  });

  it("remembers the authenticated agent peer address in the hub", () => {
    const hub = new AgentHub();
    hub.register("h1", "o1", {} as never, "::ffff:127.0.0.1");
    expect(hub.getPeerAddress("h1")).toBe("127.0.0.1");
    hub.unregister("h1");
    expect(hub.getPeerAddress("h1")).toBeNull();
  });
});
