import { describe, expect, it } from "vitest";

import type { RdpGatewayConfig } from "../../apps/api/src/transport/rdp-gateway/config.js";
import { RdpGatewayError } from "../../apps/api/src/transport/rdp-gateway/errors.js";
import {
  GatewayTicketSigner,
  OneTimeTicketStore,
} from "../../apps/api/src/transport/rdp-gateway/gateway-ticket.js";
import {
  authorizeRdpLaunch,
  openRdpGateway,
  RdpGatewaySessionRegistry,
  type OpenRdpGatewayInput,
} from "../../apps/api/src/transport/rdp-gateway/gateway.js";
import type { GuacdConnection } from "../../apps/api/src/transport/rdp-gateway/guacd-client.js";
import type { GuacInstruction } from "../../apps/api/src/transport/rdp-gateway/guac-instruction.js";
import type { RdpTargetConfig } from "../../apps/api/src/transport/rdp-gateway/guacd-params.js";

const FINGERPRINT =
  "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99";
const NOW = 1_800_000_000_000;

const target: RdpTargetConfig = {
  id: "rdp-lab-01",
  host: "10.50.0.30",
  port: 3389,
  username: "np-user1",
  security: "nla",
  certificateMode: "pinned",
  certificateFingerprints: [FINGERPRINT],
  mode: "desktop",
  width: 1920,
  height: 1080,
  dpi: 96,
};

const config: RdpGatewayConfig = {
  enabled: true,
  gatewayId: "netplus",
  guacdHost: "127.0.0.1",
  guacdPort: 4822,
  ticketTtlSeconds: 30,
  maxSessions: 2,
  idleMs: 900_000,
  maxMs: 28_800_000,
  allowedTargetIds: ["rdp-lab-01"],
  printing: { enabled: false, licenseAcknowledged: false },
  audioEnabled: false,
  microphoneEnabled: false,
  drive: { enabled: false, root: "" },
  allowLegacySecurity: false,
  allowTofuCertificates: false,
  timezone: "UTC",
  maxInstructionBytes: 1_048_576,
};

const signer = new GatewayTicketSigner({
  secret: "test-session-secret-that-is-long-enough-123456",
  ttlSeconds: 30,
  bootNonce: Buffer.alloc(32, 3),
  now: () => NOW,
});

const expected = {
  sessionId: "ses-1",
  userId: "usr-1",
  applicationId: "app-1",
  targetId: "rdp-lab-01",
  gatewayId: "netplus",
};

function input(
  overrides: Partial<OpenRdpGatewayInput> = {},
): OpenRdpGatewayInput {
  const tickets = new OneTimeTicketStore();
  const ticket = signer.mint(expected, NOW);
  return {
    config,
    signer,
    tickets,
    ticket,
    expected,
    target,
    credential: { username: "np-user1", password: "not-a-real-password" },
    policy: {},
    sessionId: "ses-1",
    nowMs: NOW,
    registry: new RdpGatewaySessionRegistry(2),
    ...overrides,
  };
}

function fakeConnection(): GuacdConnection & {
  emitClose: (reason: string) => void;
} {
  const closeHandlers = new Set<(reason: string) => void>();
  let closed = false;
  return {
    connectionId: "$fake",
    protocolVersion: "",
    get closed() {
      return closed;
    },
    send() {},
    close() {
      closed = true;
      for (const handler of closeHandlers) handler("local_close");
      return Promise.resolve();
    },
    onInstruction() {
      return () => undefined;
    },
    onClose(handler) {
      closeHandlers.add(handler);
      return () => closeHandlers.delete(handler);
    },
    emitClose(reason) {
      closed = true;
      for (const handler of closeHandlers) handler(reason);
    },
  };
}

describe("RDP launch authorization", () => {
  it("denies by default when the gateway is disabled", () => {
    expect(() =>
      authorizeRdpLaunch(input({ config: { ...config, enabled: false } })),
    ).toThrowError(expect.objectContaining({ code: "rdp_gateway_disabled" }));
  });

  it("never attempts a guacd connection when the gateway is disabled or has no target", async () => {
    let connected = 0;
    const connect = async () => {
      connected += 1;
      return fakeConnection();
    };
    await expect(
      openRdpGateway(
        input({ config: { ...config, enabled: false }, connect }),
      ),
    ).rejects.toMatchObject({ code: "rdp_gateway_disabled" });
    await expect(
      openRdpGateway(
        input({ config: { ...config, allowedTargetIds: [] }, connect }),
      ),
    ).rejects.toMatchObject({ code: "rdp_target_denied" });
    expect(connected).toBe(0);
  });

  it("denies every target when the allow-list is empty", () => {
    expect(() =>
      authorizeRdpLaunch(
        input({ config: { ...config, allowedTargetIds: [] } }),
      ),
    ).toThrowError(expect.objectContaining({ code: "rdp_target_denied" }));
  });

  it("denies a target outside the server-side allow-list", () => {
    expect(() =>
      authorizeRdpLaunch(
        input({ config: { ...config, allowedTargetIds: ["other"] } }),
      ),
    ).toThrowError(expect.objectContaining({ code: "rdp_target_denied" }));
  });

  it("rejects a ticket for a different user/session/target", () => {
    expect(() =>
      authorizeRdpLaunch(input({ expected: { ...expected, userId: "usr-2" } })),
    ).toThrowError(expect.objectContaining({ code: "rdp_ticket_invalid" }));
  });

  it("consumes a ticket exactly once", () => {
    const options = input();
    const first = authorizeRdpLaunch(options);
    expect(first.audit.targetId).toBe("rdp-lab-01");
    expect(options.tickets.size).toBe(1);
    expect(() => authorizeRdpLaunch(options)).toThrowError(
      expect.objectContaining({ code: "rdp_ticket_replayed" }),
    );
  });

  it("refuses a multi-monitor policy instead of pretending to support it", () => {
    expect(() =>
      authorizeRdpLaunch(input({ policy: { multiMonitor: true } })),
    ).toThrowError(expect.objectContaining({ code: "rdp_policy_denied" }));
  });
});

describe("RDP gateway session accounting", () => {
  it("acquires and releases slots, and enforces the global limit", async () => {
    const registry = new RdpGatewaySessionRegistry(1);
    const connection = fakeConnection();
    const opened = await openRdpGateway(
      input({ registry, connect: async () => connection }),
    );
    expect(registry.activeCount).toBe(1);
    await expect(
      openRdpGateway(
        input({ registry, connect: async () => fakeConnection() }),
      ),
    ).rejects.toMatchObject({
      code: "rdp_session_limit",
    });
    connection.emitClose("guacd_closed");
    expect(registry.activeCount).toBe(0);
    opened.release();
    expect(registry.activeCount).toBe(0);
  });

  it("releases the slot when guacd cannot be reached", async () => {
    const registry = new RdpGatewaySessionRegistry(1);
    await expect(
      openRdpGateway(
        input({
          registry,
          connect: async () => {
            throw new RdpGatewayError("rdp_guacd_unavailable", "no guacd");
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "rdp_guacd_unavailable" });
    expect(registry.activeCount).toBe(0);
  });

  it("does not expose secrets in the authorization audit summary", () => {
    const options = input();
    const authorization = authorizeRdpLaunch(options);
    const serialized = JSON.stringify(authorization.audit);
    expect(serialized).not.toContain("not-a-real-password");
    expect(serialized).not.toContain("np-user1");
    expect(Object.keys(authorization.audit).sort()).toEqual([
      "channels",
      "mode",
      "security",
      "targetId",
    ]);
  });
});
