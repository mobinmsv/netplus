/**
 * RDP product surface after the RDP-first foundation: manual RDP target CRUD,
 * manual target launch and the legacy Guacamole route are retired; launches are
 * application-driven and tickets bind the launch/JTI.
 */
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import websocket from "@fastify/websocket";
import { describe, expect, it } from "vitest";
import type { Db } from "../../apps/api/src/db/index.js";
import type { AgentHub } from "../../apps/api/src/services/agent-hub.js";
import type { RdpGatewayConfig } from "../../apps/api/src/transport/rdp-gateway/config.js";
import {
  createRdpGatewayRuntime,
  type RdpRouteConfig,
} from "../../apps/api/src/transport/rdp-gateway/runtime.js";
import { registerRdpRoutes } from "../../apps/api/src/routes/rdp.js";
import { formatRdpDestination } from "../../apps/api/src/services/rdp-launch.js";

const SESSION_SECRET = "test-session-secret-that-is-long-enough-123456";

function gatewayConfig(): RdpGatewayConfig {
  return {
    enabled: true,
    gatewayId: "netplus",
    guacdHost: "127.0.0.1",
    guacdPort: 4822,
    ticketTtlSeconds: 30,
    maxSessions: 4,
    idleMs: 60_000,
    maxMs: 600_000,
    allowedTargetIds: [],
    printing: { enabled: false, licenseAcknowledged: false },
    audioEnabled: false,
    microphoneEnabled: false,
    drive: { enabled: false, root: "" },
    allowLegacySecurity: false,
    allowTofuCertificates: false,
    timezone: "",
    maxInstructionBytes: 1_048_576,
  };
}

async function buildRouteApp() {
  const config: RdpRouteConfig = {
    rdpGateway: gatewayConfig(),
    SESSION_SECRET,
    PUBLIC_ORIGIN: "http://127.0.0.1:5173",
    isProduction: false,
  };
  const app = Fastify({ logger: false });
  await app.register(cookie);
  await app.register(websocket);
  await registerRdpRoutes(app, {
    db: { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as Db,
    config,
    hub: {} as AgentHub,
    audit: async () => undefined,
  });
  return app;
}

describe("retired manual RDP target routes", () => {
  it("does not expose manual target CRUD or manual target launch endpoints", async () => {
    const app = await buildRouteApp();
    for (const request of [
      { method: "GET" as const, url: "/api/v1/admin/rdp/targets" },
      { method: "POST" as const, url: "/api/v1/admin/rdp/targets" },
      { method: "PATCH" as const, url: "/api/v1/admin/rdp/targets/target-1" },
      { method: "DELETE" as const, url: "/api/v1/admin/rdp/targets/target-1" },
      { method: "GET" as const, url: "/api/v1/rdp/targets" },
      { method: "POST" as const, url: "/api/v1/rdp/targets/target-1/launch" },
    ]) {
      const response = await app.inject(request);
      expect(response.statusCode, `${request.method} ${request.url}`).toBe(404);
    }
    await app.close();
  });

  it("does not register the legacy guacd WebSocket route", async () => {
    const app = await buildRouteApp();
    expect(app.hasRoute({ method: "GET", url: "/ws/rdp" })).toBe(false);
    await app.close();
  });
});

describe("RDP ticket and destination contracts", () => {
  it("binds a custom launch JTI to the gateway ticket binding", () => {
    const runtime = createRdpGatewayRuntime(gatewayConfig(), SESSION_SECRET, { now: () => 1_800_000_000_000 });
    expect(runtime.maxConnectionsPerUser).toBe(2);
    const binding = {
      sessionId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
      applicationId: "33333333-3333-4333-8333-333333333333",
      targetId: "44444444-4444-4444-8444-444444444444",
      gatewayId: "netplus",
    };
    const jti = "55555555-5555-4555-8555-555555555555";
    const ticket = runtime.signer.mint(binding, 1_800_000_000_000, jti);
    const verified = runtime.signer.verify(ticket, binding, runtime.tickets, 1_800_000_000_000);
    expect(verified.jti).toBe(jti);
    expect(() => runtime.signer.verify(ticket, binding, runtime.tickets, 1_800_000_000_000)).toThrow(
      /already been used/,
    );
  });

  it("formats IPv4 and IPv6 RDP destinations with brackets", () => {
    expect(formatRdpDestination("127.0.0.1", 3389)).toBe("127.0.0.1:3389");
    expect(formatRdpDestination("fe80::1", 3389)).toBe("[fe80::1]:3389");
    expect(formatRdpDestination("[fe80::1]", 3389)).toBe("[fe80::1]:3389");
  });
});
