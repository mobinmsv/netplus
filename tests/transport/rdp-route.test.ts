/**
 * P-050 / TR-003 M3 route and tunnel tests.
 *
 * These tests prove the server-side slice only: a CSRF-protected one-time
 * ticket, an Origin-checked Guacamole WebSocket route, target authorization
 * and the guacd `select`/`args`/`connect`/`ready` handshake against the
 * protocol-accurate fake guacd. They do not prove RDP pixels, RDS, CALs or a
 * real Apache Guacamole deployment. TR-003 stays BLOCKED.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import websocket from "@fastify/websocket";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import type { Db } from "../../apps/api/src/db/index.js";
import { sha256Hex } from "../../apps/api/src/lib/crypto.js";
import { ApiError } from "../../apps/api/src/lib/errors.js";
import type { AuditInput } from "../../apps/api/src/lib/audit.js";
import { encodeInstruction } from "../../apps/api/src/transport/rdp-gateway/guac-instruction.js";
import type { RdpGatewayConfig } from "../../apps/api/src/transport/rdp-gateway/config.js";
import {
  createRdpGatewayRuntime,
  type RdpGatewayRuntime,
  type RdpRouteConfig,
} from "../../apps/api/src/transport/rdp-gateway/runtime.js";
import type {
  RdpAssignmentDecision,
  RdpTargetRow,
  RdpTargetStore,
} from "../../apps/api/src/transport/rdp-gateway/targets.js";
import { registerRdpRoutes } from "../../apps/api/src/routes/rdp.js";
import { closeSessionSocketsForAuthSession } from "../../apps/api/src/ws/session-sockets.js";
import {
  RDP_GUACAMOLE_SUBPROTOCOL,
  RDP_WS_PATH,
} from "../../packages/shared/src/rdp.js";
import { startFakeGuacd, type FakeGuacd } from "../helpers/fake-guacd.js";

const CSRF = "test-csrf-token";
const SESSION_SECRET = "test-session-secret-that-is-long-enough-123456";
const NOW = 1_800_000_000_000;
const FINGERPRINT =
  "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99";

const TARGET_ID = "11111111-1111-4111-8111-111111111111";
const APP_ID = "22222222-2222-4222-8222-222222222222";
const HOST_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const AUTH_SESSION_ID = "55555555-5555-4555-8555-555555555555";

const POLICY = {
  clipboard: "readwrite",
  fileTransfer: "disabled",
  printing: false,
  audio: false,
  microphone: false,
};

const baseRow: RdpTargetRow = {
  id: TARGET_ID,
  org_id: "org-1",
  host_id: HOST_ID,
  application_id: APP_ID,
  name: "Lab RDS",
  rdp_host: "10.50.0.30",
  rdp_port: 3389,
  domain: "",
  username: "np-user1",
  security: "nla",
  certificate_mode: "pinned",
  certificate_fingerprints: [FINGERPRINT],
  execution_mode: "desktop",
  remote_app_program: "",
  remote_app_arguments: "",
  remote_app_working_directory: "",
  width: 1024,
  height: 768,
  dpi: 96,
  enabled: true,
  created_at: new Date("2026-12-05T00:00:00Z"),
  updated_at: new Date("2026-12-05T00:00:00Z"),
};

interface FakeStore {
  store: RdpTargetStore;
  audits: AuditInput[];
  denyAssignment: () => void;
  allowAssignment: () => void;
}

function createFakeStore(row: RdpTargetRow = baseRow): FakeStore {
  let allowed = true;
  const audits: AuditInput[] = [];
  const decision = (): RdpAssignmentDecision =>
    allowed
      ? { allowed: true, reason: "ALLOWED", policy: POLICY }
      : { allowed: false, reason: "NO_ASSIGNMENT", policy: POLICY };
  return {
    audits,
    denyAssignment: () => {
      allowed = false;
    },
    allowAssignment: () => {
      allowed = true;
    },
    store: {
      async findTarget(orgId, targetId) {
        return orgId === "org-1" && targetId === TARGET_ID ? row : null;
      },
      async listTargets(orgId) {
        return orgId === "org-1" ? [row] : [];
      },
      async evaluateAssignment() {
        return decision();
      },
    },
  };
}

function gatewayConfig(guacdPort: number): RdpGatewayConfig {
  return {
    enabled: true,
    gatewayId: "netplus",
    guacdHost: "127.0.0.1",
    guacdPort,
    ticketTtlSeconds: 30,
    maxSessions: 4,
    idleMs: 60_000,
    maxMs: 600_000,
    allowedTargetIds: [TARGET_ID],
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

interface TestApp {
  app: ReturnType<typeof Fastify>;
  port: number;
  runtime: RdpGatewayRuntime;
  fake: FakeStore;
  close: () => Promise<void>;
}

const cleanup: Array<() => Promise<void>> = [];

async function startTestApp(
  guacdPort: number,
  options: {
    maxConnectionsPerUser?: number;
    maintenanceMode?: boolean;
    targetRow?: RdpTargetRow;
  } = {},
): Promise<TestApp> {
  const fake = createFakeStore(options.targetRow);
  const db = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("SELECT maintenance_mode FROM organizations")) {
        return {
          rows: [{ maintenance_mode: options.maintenanceMode ?? false }],
          rowCount: 1,
        };
      }
      if (sql.includes("SELECT 1 FROM hosts")) {
        return { rows: [{}], rowCount: 1 };
      }
      if (sql.includes("SELECT 1 FROM applications")) {
        return { rows: [{}], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO rdp_targets")) {
        // Build the returned row from the bound values: a placeholder shift in
        // the insert then fails the assertions below.
        const [
          orgId,
          hostId,
          applicationId,
          name,
          rdpHost,
          rdpPort,
          domain,
          username,
          security,
          certificateMode,
          certificateFingerprints,
          executionMode,
          remoteAppProgram,
          remoteAppArguments,
          remoteAppWorkingDirectory,
          width,
          height,
          dpi,
          enabled,
        ] = params;
        return {
          rows: [
            {
              id: "66666666-6666-4666-8666-666666666666",
              org_id: orgId,
              host_id: hostId,
              application_id: applicationId,
              name,
              rdp_host: rdpHost,
              rdp_port: rdpPort,
              domain,
              username,
              security,
              certificate_mode: certificateMode,
              certificate_fingerprints: certificateFingerprints,
              execution_mode: executionMode,
              remote_app_program: remoteAppProgram,
              remote_app_arguments: remoteAppArguments,
              remote_app_working_directory: remoteAppWorkingDirectory,
              width,
              height,
              dpi,
              enabled,
              created_at: new Date("2026-12-05T00:00:00Z"),
              updated_at: new Date("2026-12-05T00:00:00Z"),
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM rdp_targets") && sql.includes("WHERE org_id")) {
        return { rows: [options.targetRow ?? baseRow], rowCount: 1 };
      }
      throw new Error(`unexpected test database query: ${sql}`);
    },
  } as unknown as Db;
  const runtime = createRdpGatewayRuntime(
    gatewayConfig(guacdPort),
    SESSION_SECRET,
    {
      now: () => NOW,
      bootNonce: Buffer.alloc(32, 0x11),
      maxConnectionsPerUser: options.maxConnectionsPerUser ?? 2,
    },
  );
  const config: RdpRouteConfig = {
    rdpGateway: gatewayConfig(guacdPort),
    SESSION_SECRET,
    PUBLIC_ORIGIN: "http://127.0.0.1:5173",
    isProduction: false,
  };
  const app = Fastify({ logger: false });
  await app.register(cookie);
  await app.register(websocket);
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          requestId: req.id,
        },
      });
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode && statusCode < 500) {
      return reply
        .code(statusCode)
        .send({ error: { code: "BAD_REQUEST", requestId: req.id } });
    }
    return reply
      .code(500)
      .send({ error: { code: "INTERNAL_ERROR", requestId: req.id } });
  });
  app.decorateRequest("auth", null);
  app.addHook("preHandler", async (req) => {
    const cookieHeader = String(req.headers.cookie ?? "");
    if (!cookieHeader.includes("np_session=test-session")) return;
    req.auth = {
      sessionId: AUTH_SESSION_ID,
      method: "cookie",
      csrfHash: sha256Hex(CSRF),
      user: {
        id: USER_ID,
        orgId: "org-1",
        email: "user@netplus.test",
        username: "user",
        displayName: "Test User",
        status: "active",
        mustChangePassword: false,
        totpEnabled: false,
        roleKeys: [],
        permissions: ["applications.write"],
      },
    };
  });
  await registerRdpRoutes(app, {
    db,
    config,
    targetStore: fake.store,
    runtime,
    credentialResolver: () => ({
      username: "np-user1",
      password: "not-a-real-password",
    }),
    audit: async (event) => {
      fake.audits.push(event);
    },
    authSessionCheck: async () => true,
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string")
    throw new Error("test app did not bind");
  const port = address.port;
  const close = async () => {
    await app.close();
  };
  cleanup.push(close);
  return { app, port, runtime, fake, close };
}

async function mint(server: TestApp): Promise<string> {
  const response = await server.app.inject({
    method: "POST",
    url: `/api/v1/rdp/targets/${TARGET_ID}/launch`,
    headers: {
      cookie: `np_session=test-session; np_csrf=${CSRF}`,
      "x-csrf-token": CSRF,
    },
  });
  expect(response.statusCode).toBe(201);
  const body = response.json() as {
    ticket: string;
    capabilities: { productAvailable: boolean };
  };
  expect(body.capabilities.productAvailable).toBe(false);
  return body.ticket;
}

function connect(
  server: TestApp,
  ticket: string,
  options: {
    origin?: string | null;
    cookie?: string;
    protocols?: string[];
  } = {},
): WebSocket {
  const socketOptions: { origin?: string; headers: Record<string, string> } = {
    headers: { Cookie: options.cookie ?? "np_session=test-session" },
  };
  if (options.origin !== null) {
    socketOptions.origin = options.origin ?? "http://127.0.0.1:5173";
  }
  return new WebSocket(
    `ws://127.0.0.1:${server.port}${RDP_WS_PATH}?ticket=${encodeURIComponent(ticket)}&target=${TARGET_ID}`,
    options.protocols ?? [RDP_GUACAMOLE_SUBPROTOCOL],
    socketOptions,
  );
}

function nextMessage(socket: WebSocket, timeoutMs = 5_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("timed out waiting for a WebSocket message")),
      timeoutMs,
    );
    socket.once("message", (data) => {
      clearTimeout(timer);
      resolve(data.toString());
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function closeInfo(
  socket: WebSocket,
  timeoutMs = 5_000,
): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("timed out waiting for the WebSocket to close")),
      timeoutMs,
    );
    socket.once("close", (code, reason) => {
      clearTimeout(timer);
      resolve({ code, reason: reason.toString() });
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function waitOpen(socket: WebSocket, timeoutMs = 5_000): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("timed out waiting for the WebSocket to open")),
      timeoutMs,
    );
    socket.once("open", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

afterEach(async () => {
  while (cleanup.length) {
    const close = cleanup.pop();
    if (close) await close().catch(() => undefined);
  }
});

describe("RDP launch ticket route", () => {
  it("mints a one-time ticket for an assigned target and rejects a missing CSRF token", async () => {
    const fake = await startFakeGuacd();
    try {
      const server = await startTestApp(fake.port);
      const response = await server.app.inject({
        method: "POST",
        url: `/api/v1/rdp/targets/${TARGET_ID}/launch`,
        headers: {
          cookie: `np_session=test-session; np_csrf=${CSRF}`,
          "x-csrf-token": CSRF,
        },
      });
      expect(response.statusCode).toBe(201);
      const body = response.json() as {
        ticket: string;
        protocol: string;
        wsPath: string;
        target: { id: string; rdpHost?: string; username?: string };
        capabilities: { rdpRendering: boolean };
      };
      expect(body.ticket.startsWith("np6.")).toBe(true);
      expect(body.protocol).toBe("ironrdp");
      expect(body.wsPath).toBe("/ws/rdp/cleanpath");
      expect(body.target.id).toBe(TARGET_ID);
      expect(body.target).not.toHaveProperty("rdpHost");
      expect(body.target).not.toHaveProperty("username");
      expect(body.capabilities.rdpRendering).toBe(true);

      const denied = await server.app.inject({
        method: "POST",
        url: `/api/v1/rdp/targets/${TARGET_ID}/launch`,
        headers: { cookie: `np_session=test-session; np_csrf=${CSRF}` },
      });
      expect(denied.statusCode).toBe(403);
      expect((denied.json() as { error: { code: string } }).error.code).toBe(
        "CSRF_INVALID",
      );
      expect(
        server.fake.audits.some(
          (entry) => entry.action === "rdp.ticket_minted",
        ),
      ).toBe(true);
    } finally {
      await fake.close();
    }
  });

  it("denies a target without application access and audits the denial", async () => {
    const fake = await startFakeGuacd();
    try {
      const server = await startTestApp(fake.port);
      server.fake.denyAssignment();
      const response = await server.app.inject({
        method: "POST",
        url: `/api/v1/rdp/targets/${TARGET_ID}/launch`,
        headers: {
          cookie: `np_session=test-session; np_csrf=${CSRF}`,
          "x-csrf-token": CSRF,
        },
      });
      expect(response.statusCode).toBe(403);
      expect((response.json() as { error: { code: string } }).error.code).toBe(
        "RDP_TARGET_DENIED",
      );
      const denial = server.fake.audits.find(
        (entry) => entry.action === "rdp.launch_denied",
      );
      expect(denial).toBeDefined();
      expect(denial?.severity).toBe("warning");
      expect((denial?.detail as { reason?: string } | undefined)?.reason).toBe(
        "assignment_denied",
      );
    } finally {
      await fake.close();
    }
  });

  it("denies launches while the organization is in maintenance mode", async () => {
    const fake = await startFakeGuacd();
    try {
      const server = await startTestApp(fake.port, { maintenanceMode: true });
      const response = await server.app.inject({
        method: "POST",
        url: `/api/v1/rdp/targets/${TARGET_ID}/launch`,
        headers: {
          cookie: `np_session=test-session; np_csrf=${CSRF}`,
          "x-csrf-token": CSRF,
        },
      });
      expect(response.statusCode).toBe(503);
      expect((response.json() as { error: { code: string } }).error.code).toBe(
        "MAINTENANCE_MODE",
      );
      const denial = server.fake.audits.find(
        (entry) => entry.action === "rdp.launch_denied",
      );
      expect((denial?.detail as { reason?: string } | undefined)?.reason).toBe(
        "maintenance_mode",
      );
    } finally {
      await fake.close();
    }
  });
});

describe("RDP admin target model", () => {
  it("creates and lists a target without accepting credentials", async () => {
    const fake = await startFakeGuacd();
    try {
      const server = await startTestApp(fake.port);
      const response = await server.app.inject({
        method: "POST",
        url: "/api/v1/admin/rdp/targets",
        headers: {
          cookie: `np_session=test-session; np_csrf=${CSRF}`,
          "x-csrf-token": CSRF,
        },
        payload: {
          name: "Lab target",
          hostId: HOST_ID,
          applicationId: APP_ID,
          rdpHost: "10.50.0.30",
          rdpPort: 3389,
          domain: "",
          username: "np-user1",
          security: "nla",
          certificateMode: "pinned",
          certificateFingerprints: [FINGERPRINT],
          executionMode: "desktop",
          width: 1024,
          height: 768,
          dpi: 96,
          enabled: true,
        },
      });
      expect(response.statusCode).toBe(201);
      const body = response.json() as {
        target: {
          rdpHost: string;
          username: string;
          certificateFingerprints: string[];
        };
      };
      expect(body.target.rdpHost).toBe("10.50.0.30");
      expect(body.target.username).toBe("np-user1");
      expect(body.target.certificateFingerprints[0]).toBe(FINGERPRINT);
      expect(JSON.stringify(body)).not.toContain("password");

      const list = await server.app.inject({
        method: "GET",
        url: "/api/v1/admin/rdp/targets",
        headers: { cookie: `np_session=test-session; np_csrf=${CSRF}` },
      });
      expect(list.statusCode).toBe(200);
      expect((list.json() as { targets: unknown[] }).targets).toHaveLength(1);
    } finally {
      await fake.close();
    }
  });

  it("stores RemoteApp target settings and returns them only on launch", async () => {
    const fake = await startFakeGuacd();
    try {
      const server = await startTestApp(fake.port);
      const headers = {
        cookie: `np_session=test-session; np_csrf=${CSRF}`,
        "x-csrf-token": CSRF,
      };
      const base = {
        name: "RemoteApp Notepad",
        hostId: HOST_ID,
        applicationId: APP_ID,
        rdpHost: "10.50.0.30",
        rdpPort: 3389,
        domain: "",
        username: "np-user1",
        security: "nla",
        certificateMode: "pinned",
        certificateFingerprints: [FINGERPRINT],
        executionMode: "remoteapp",
        width: 1024,
        height: 768,
        dpi: 96,
        enabled: true,
      };
      const missing = await server.app.inject({
        method: "POST",
        url: "/api/v1/admin/rdp/targets",
        headers,
        payload: base,
      });
      expect(missing.statusCode).toBe(400);
      expect((missing.json() as { error: { code: string } }).error.code).toBe("BAD_REQUEST");

      const created = await server.app.inject({
        method: "POST",
        url: "/api/v1/admin/rdp/targets",
        headers,
        payload: {
          ...base,
          remoteAppProgram: "||notepad",
          remoteAppArguments: "readme.txt",
          remoteAppWorkingDirectory: "C:\\\\Temp",
        },
      });
      expect(created.statusCode).toBe(201);
      const createdBody = created.json() as {
        target: {
          executionMode: string;
          remoteAppProgram: string;
          remoteAppArguments: string;
          remoteAppWorkingDirectory: string;
        };
      };
      expect(createdBody.target.executionMode).toBe("remoteapp");
      expect(createdBody.target.remoteAppProgram).toBe("||notepad");
      expect(createdBody.target.remoteAppArguments).toBe("readme.txt");
      expect(createdBody.target.remoteAppWorkingDirectory).toBe("C:\\\\Temp");

      const remoteRow: RdpTargetRow = {
        ...baseRow,
        execution_mode: "remoteapp",
        remote_app_program: "||notepad",
        remote_app_arguments: "readme.txt",
        remote_app_working_directory: "C:\\\\Temp",
      };
      const launchServer = await startTestApp(fake.port, { targetRow: remoteRow });
      const launch = await launchServer.app.inject({
        method: "POST",
        url: `/api/v1/rdp/targets/${TARGET_ID}/launch`,
        headers,
      });
      expect(launch.statusCode).toBe(201);
      const launchBody = launch.json() as {
        mode: string;
        remoteApp: { program: string; arguments: string; workingDirectory: string };
        target: Record<string, unknown>;
      };
      expect(launchBody.mode).toBe("remoteapp");
      expect(launchBody.remoteApp).toEqual({
        program: "||notepad",
        arguments: "readme.txt",
        workingDirectory: "C:\\\\Temp",
      });
      expect(launchBody.target).not.toHaveProperty("remoteAppProgram");
    } finally {
      await fake.close();
    }
  });
});

describe("RDP WebSocket route", () => {
  it("rejects a foreign Origin before the ticket is consumed", async () => {
    const fake = await startFakeGuacd();
    try {
      const server = await startTestApp(fake.port);
      const ticket = await mint(server);
      const socket = connect(server, ticket, { origin: "http://evil.example" });
      const closed = await closeInfo(socket);
      expect(closed.code).toBe(4003);
      expect(closed.reason).toBe("origin_not_allowed");

      // A missing Origin is not treated as "same origin". Browsers always
      // send it on WebSocket upgrades; a non-browser client must not bypass it.
      const missingOrigin = connect(server, ticket, { origin: null });
      const missing = await closeInfo(missingOrigin);
      expect(missing.code).toBe(4003);
      expect(missing.reason).toBe("origin_not_allowed");
      expect(fake.connections).toBe(0);
    } finally {
      await fake.close();
    }
  });

  it("rejects a replayed ticket", async () => {
    const fake = await startFakeGuacd();
    try {
      const server = await startTestApp(fake.port);
      const ticket = await mint(server);
      const first = connect(server, ticket);
      await waitOpen(first);
      const uuid = await nextMessage(first);
      expect(uuid).toMatch(/^0\.,[0-9]+\.[^;]+;$/);
      first.close();

      const second = connect(server, ticket);
      const closed = await closeInfo(second);
      expect(closed.code).toBe(4003);
      expect(closed.reason).toBe("rdp_ticket_replayed");
    } finally {
      await fake.close();
    }
  });

  it("rejects a target that lost authorization after the ticket was minted", async () => {
    const fake = await startFakeGuacd();
    try {
      const server = await startTestApp(fake.port);
      const ticket = await mint(server);
      server.fake.denyAssignment();
      const socket = connect(server, ticket);
      const closed = await closeInfo(socket);
      expect(closed.code).toBe(4003);
      expect(closed.reason).toBe("target_denied");
      expect(fake.connections).toBe(0);
      expect(
        server.fake.audits.some(
          (entry) => entry.action === "rdp.launch_denied",
        ),
      ).toBe(true);
    } finally {
      await fake.close();
    }
  });

  it("enforces the per-user connection cap", async () => {
    const fake = await startFakeGuacd();
    try {
      const server = await startTestApp(fake.port, {
        maxConnectionsPerUser: 1,
      });
      const first = connect(server, await mint(server));
      await waitOpen(first);
      await nextMessage(first);

      const second = connect(server, await mint(server));
      const closed = await closeInfo(second);
      expect(closed.code).toBe(4009);
      expect(closed.reason).toBe("session_limit");
      expect(fake.connections).toBe(1);
      first.close();
    } finally {
      await fake.close();
    }
  });

  it("closes an open tunnel when the portal auth session is revoked", async () => {
    const fake = await startFakeGuacd();
    try {
      const server = await startTestApp(fake.port);
      const socket = connect(server, await mint(server));
      await waitOpen(socket);
      await nextMessage(socket);

      closeSessionSocketsForAuthSession(AUTH_SESSION_ID);
      const closed = await closeInfo(socket);
      expect(closed.code).toBe(4003);
      expect(closed.reason).toBe("auth_session_revoked");
    } finally {
      await fake.close();
    }
  });

  it("bootstraps the Guacamole tunnel against the fake guacd", async () => {
    const fake = await startFakeGuacd();
    try {
      const server = await startTestApp(fake.port);
      const ticket = await mint(server);
      const socket = connect(server, ticket);
      await waitOpen(socket);
      const uuid = await nextMessage(socket);
      expect(uuid).toMatch(/^0\.,[0-9]+\.[0-9a-f-]{36};$/);

      socket.send(encodeInstruction(["size", "1024", "768", "96"]));
      fake.send({ opcode: "sync", args: ["4242"] });
      const sync = await nextMessage(socket);
      expect(sync).toBe(encodeInstruction(["sync", "4242"]));

      const opcodes = fake.received.map((instruction) => instruction.opcode);
      expect(opcodes).toContain("select");
      expect(opcodes).toContain("connect");
      expect(fake.connectValues).toContain("10.50.0.30");
      expect(fake.connectValues).toContain("np-user1");
      expect(fake.connectValues).toContain("not-a-real-password");
      expect(
        server.fake.audits.some(
          (entry) => entry.action === "rdp.session_opened",
        ),
      ).toBe(true);
      socket.close();
    } finally {
      await fake.close();
    }
  });
});

describe("vendored Guacamole browser client", () => {
  const vendorDir = new URL(
    "../../apps/web/src/vendor/guacamole/",
    import.meta.url,
  );
  const read = (name: string) =>
    readFile(fileURLToPath(new URL(name, vendorDir)), "utf8");

  it("carries the Apache-2.0 license, provenance and a matching bundle hash", async () => {
    const [license, notice, provenance, bundle] = await Promise.all([
      read("LICENSE"),
      read("NOTICE"),
      read("PROVENANCE.md"),
      read("guacamole-common.js"),
    ]);
    expect(license).toContain("Apache License");
    expect(license).toContain("Version 2.0");
    expect(notice).toContain("Apache Guacamole");
    expect(provenance).toContain(
      "81f9fd5a7b4377fb0ee295d0d4fec92e9667f2aafaa3d0ed8937f535deabdee4",
    );
    expect(provenance).toContain("guacamole-client-1.6.0.tar.gz");
    // Normalize a CRLF checkout so the provenance hash is repository-portable.
    const hash = createHash("sha256")
      .update(bundle.replace(/\r\n/g, "\n"))
      .digest("hex");
    expect(provenance).toContain(hash);
    expect(bundle).toContain("Guacamole.Client = function");
    expect(bundle).toContain("Guacamole.WebSocketTunnel = function");
  });
});
