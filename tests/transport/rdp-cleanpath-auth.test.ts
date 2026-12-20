import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import net from "node:net";
import tls from "node:tls";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import websocket from "@fastify/websocket";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import type { Db } from "../../apps/api/src/db/index.js";
import { sha256Hex } from "../../apps/api/src/lib/crypto.js";
import type { AuditInput } from "../../apps/api/src/lib/audit.js";
import type { RdpGatewayConfig } from "../../apps/api/src/transport/rdp-gateway/config.js";
import {
  createRdpGatewayRuntime,
  type RdpGatewayRuntime,
  type RdpRouteConfig,
} from "../../apps/api/src/transport/rdp-gateway/runtime.js";
import type {
  RdpTargetRow,
  RdpTargetStore,
} from "../../apps/api/src/transport/rdp-gateway/targets.js";
import { registerRdpRoutes } from "../../apps/api/src/routes/rdp.js";
import {
  decodeRdcCleanPathResponse,
  encodeRdcCleanPathRequest,
} from "../../apps/api/src/transport/rdp/rdcleanpath.js";
import { fingerprintDer } from "../../apps/api/src/transport/rdp/rdcleanpath-relay.js";
import {
  RDP_CLEANPATH_WS_PATH,
  RdpTargetInputSchema,
  type RdpLaunchResponse,
} from "../../packages/shared/src/rdp.js";

const CERT = readFileSync(new URL("./fixtures/rdp-test-cert.pem", import.meta.url));
const KEY = readFileSync(new URL("./fixtures/rdp-test-key.pem", import.meta.url));
const CERT_FINGERPRINT = fingerprintDer(new X509Certificate(CERT).raw);
const X224_REQUEST = Buffer.from("030000130ee000000000000100080003000000", "hex");
const X224_RESPONSE = Buffer.from("030000130ed000000000000100080003000000", "hex");
const CSRF = "test-csrf-token";
const SESSION_SECRET = "test-session-secret-that-is-long-enough-123456";
const NOW = 1_800_000_000_000;
const TARGET_ID = "11111111-1111-4111-8111-111111111111";
const APP_ID = "22222222-2222-4222-8222-222222222222";
const HOST_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const AUTH_SESSION_ID = "55555555-5555-4555-8555-555555555555";
const ORIGIN = "http://127.0.0.1:5173";

interface FakeTarget {
  port: number;
  connections: number;
  close: () => Promise<void>;
}

async function startFakeTarget(): Promise<FakeTarget> {
  const secureContext = tls.createSecureContext({ key: KEY, cert: CERT });
  let connections = 0;
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    connections += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    let buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 4) return;
      const length = buffer.readUInt16BE(2);
      if (buffer.length < length) return;
      socket.removeListener("data", onData);
      socket.write(X224_RESPONSE);
      const tlsSocket = new tls.TLSSocket(socket, { isServer: true, secureContext });
      tlsSocket.on("error", () => undefined);
      tlsSocket.on("data", (data: Buffer) => tlsSocket.write(Buffer.concat([Buffer.from("echo:"), data])));
    };
    socket.on("data", onData);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no fake target port");
  return {
    port: address.port,
    get connections() {
      return connections;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function gatewayConfig(port: number): RdpGatewayConfig {
  return {
    enabled: true,
    gatewayId: "netplus",
    guacdHost: "127.0.0.1",
    guacdPort: port,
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

const cleanup: Array<() => Promise<void>> = [];

async function startApp(
  port: number,
  options: { tofu?: boolean; allowAssignment?: boolean; authDelayMs?: number } = {},
) {
  const row: RdpTargetRow = {
    id: TARGET_ID,
    org_id: "org-1",
    host_id: HOST_ID,
    application_id: APP_ID,
    name: "Lab RDP",
    rdp_host: "127.0.0.1",
    rdp_port: port,
    domain: "LAB",
    username: "np-user1",
    security: "nla",
    certificate_mode: "pinned",
    certificate_fingerprints: [CERT_FINGERPRINT],
    execution_mode: "desktop",
    remote_app_program: "",
    remote_app_arguments: "",
    remote_app_working_directory: "",
    width: 1280,
    height: 800,
    dpi: 96,
    enabled: true,
    created_at: new Date("2026-12-20T00:00:00Z"),
    updated_at: new Date("2026-12-20T00:00:00Z"),
  };
  const audits: AuditInput[] = [];
  let allowed = options.allowAssignment ?? true;
  const store: RdpTargetStore = {
    async findTarget(orgId, targetId) {
      return orgId === "org-1" && targetId === TARGET_ID ? row : null;
    },
    async listTargets(orgId) {
      return orgId === "org-1" ? [row] : [];
    },
    async evaluateAssignment() {
      return allowed
        ? { allowed: true, reason: "ALLOWED", policy: {} }
        : { allowed: false, reason: "assignment_denied", policy: {} };
    },
  };
  const db = {
    async query(sql: string) {
      if (sql.includes("maintenance_mode")) return { rows: [{ maintenance_mode: false }], rowCount: 1 };
      if (sql.includes("SELECT 1 FROM hosts")) return { rows: [{}], rowCount: 1 };
      if (sql.includes("SELECT 1 FROM applications")) return { rows: [{}], rowCount: 1 };
      if (sql.includes("FROM rdp_targets")) return { rows: [row], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Db;
  const config: RdpRouteConfig = {
    rdpGateway: { ...gatewayConfig(port), allowTofuCertificates: options.tofu ?? false },
    SESSION_SECRET,
    PUBLIC_ORIGIN: ORIGIN,
    isProduction: false,
  };
  const runtime: RdpGatewayRuntime = createRdpGatewayRuntime(config.rdpGateway, SESSION_SECRET, {
    now: () => NOW,
    bootNonce: Buffer.alloc(32, 0x22),
    maxConnectionsPerUser: 1,
  });
  const app = Fastify({ logger: false });
  await app.register(cookie);
  await app.register(websocket);
  app.decorateRequest("auth", null);
  app.addHook("preHandler", async (req) => {
    if (!String(req.headers.cookie ?? "").includes("np_session=test-session")) return;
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
    } as never;
  });
  await registerRdpRoutes(app, {
    db,
    config,
    targetStore: store,
    runtime,
    credentialResolver: () => null,
    audit: async (event) => {
      audits.push(event);
    },
    authSessionCheck: async () => {
      if (options.authDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.authDelayMs));
      }
      return true;
    },
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no app port");
  const appPort = address.port;
  cleanup.push(async () => {
    await app.close();
  });
  return { app, port: appPort, audits, allow: () => { allowed = true; }, deny: () => { allowed = false; }, runtime };
}

async function mint(server: Awaited<ReturnType<typeof startApp>>): Promise<RdpLaunchResponse> {
  const response = await server.app.inject({
    method: "POST",
    url: `/api/v1/rdp/targets/${TARGET_ID}/launch`,
    headers: { cookie: `np_session=test-session; np_csrf=${CSRF}`, "x-csrf-token": CSRF },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json() as RdpLaunchResponse;
}

function connect(
  server: Awaited<ReturnType<typeof startApp>>,
  ticket: string,
  overrides: { target?: string; origin?: string | null; cookie?: string } = {},
): WebSocket {
  const headers: Record<string, string> = { Cookie: overrides.cookie ?? "np_session=test-session" };
  const options: { headers: Record<string, string>; origin?: string } = { headers };
  if (overrides.origin !== null) options.origin = overrides.origin ?? ORIGIN;
  return new WebSocket(
    `ws://127.0.0.1:${server.port}${RDP_CLEANPATH_WS_PATH}?ticket=${encodeURIComponent(ticket)}&target=${encodeURIComponent(overrides.target ?? TARGET_ID)}`,
    options,
  );
}

function closeInfo(socket: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("close timeout")), 5_000);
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

function nextBinary(socket: WebSocket): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("message timeout")), 5_000);
    socket.once("message", (data, isBinary) => {
      clearTimeout(timer);
      if (!isBinary) reject(new Error("expected binary"));
      else resolve(Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer));
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function waitOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
}

afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!().catch(() => undefined);
});

describe("RDCleanPath WebSocket route", () => {
  it("mints an ironrdp launch, authenticates the WS and relays the real handshake", async () => {
    const target = await startFakeTarget();
    cleanup.push(() => target.close());
    const server = await startApp(target.port);
    const launch = await mint(server);
    expect(launch.protocol).toBe("ironrdp");
    expect(launch.wsPath).toBe(RDP_CLEANPATH_WS_PATH);
    expect(launch.destination).toBe(`127.0.0.1:${target.port}`);
    expect(launch.mode).toBe("desktop");
    expect(launch.credentialHint).toEqual({ username: "np-user1", domain: "LAB" });

    const socket = connect(server, launch.ticket);
    await waitOpen(socket);
    socket.send(
      encodeRdcCleanPathRequest({
        destination: `127.0.0.1:${target.port}`,
        proxyAuth: launch.ticket,
        x224: X224_REQUEST,
      }),
    );
    const response = decodeRdcCleanPathResponse(await nextBinary(socket));
    expect(response.x224).toEqual(X224_RESPONSE);
    expect(response.certChain[0]).toEqual(new X509Certificate(CERT).raw);
    expect(response.serverAddr).toBe("127.0.0.1");
    socket.send(Buffer.from("ping"));
    expect((await nextBinary(socket)).toString()).toBe("echo:ping");
    socket.close();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(server.audits.some((entry) => entry.action === "rdp.session_opened")).toBe(true);
  });

  it("rejects replay, missing origin/cookie, wrong target and assignment denial", async () => {
    const target = await startFakeTarget();
    cleanup.push(() => target.close());
    const server = await startApp(target.port);
    const launch = await mint(server);

    const replay1 = connect(server, launch.ticket);
    const closed1 = closeInfo(replay1);
    await waitOpen(replay1);
    replay1.close();
    await closed1;
    const replay2 = connect(server, launch.ticket);
    const closed2 = closeInfo(replay2);
    await waitOpen(replay2);
    expect((await closed2).code).toBe(4003);

    const launchNoOrigin = await mint(server);
    const noOrigin = connect(server, launchNoOrigin.ticket, { origin: null });
    const noOriginInfo = closeInfo(noOrigin);
    await waitOpen(noOrigin);
    expect((await noOriginInfo).reason).toBe("origin_not_allowed");

    const launchNoCookie = await mint(server);
    const noCookie = connect(server, launchNoCookie.ticket, { cookie: "" });
    const noCookieInfo = closeInfo(noCookie);
    await waitOpen(noCookie);
    expect((await noCookieInfo).reason).toBe("cookie_session_required");

    const launchWrongTarget = await mint(server);
    const wrongTarget = connect(server, launchWrongTarget.ticket, { target: "22222222-2222-4222-8222-222222222222" });
    const wrongTargetInfo = closeInfo(wrongTarget);
    await waitOpen(wrongTarget);
    expect((await wrongTargetInfo).reason).toBe("target_denied");

    server.deny();
    const denied = await server.app.inject({
      method: "POST",
      url: `/api/v1/rdp/targets/${TARGET_ID}/launch`,
      headers: { cookie: `np_session=test-session; np_csrf=${CSRF}`, "x-csrf-token": CSRF },
    });
    expect(denied.statusCode).toBe(403);
  });

  it("buffers the first RDCleanPath PDU sent immediately after the WS opens", async () => {
    const target = await startFakeTarget();
    cleanup.push(() => target.close());
    const server = await startApp(target.port, { authDelayMs: 150 });
    const launch = await mint(server);
    const socket = connect(server, launch.ticket);
    socket.on("open", () => {
      socket.send(
        encodeRdcCleanPathRequest({
          destination: `127.0.0.1:${target.port}`,
          proxyAuth: launch.ticket,
          x224: X224_REQUEST,
        }),
      );
    });
    await waitOpen(socket);
    const response = decodeRdcCleanPathResponse(await nextBinary(socket));
    expect(response.x224).toEqual(X224_RESPONSE);
    socket.close();
  });

  it("rejects a mismatched RDCleanPath destination inside the relay with error 16385", async () => {
    const target = await startFakeTarget();
    cleanup.push(() => target.close());
    const server = await startApp(target.port);
    const launch = await mint(server);
    const socket = connect(server, launch.ticket);
    await waitOpen(socket);
    socket.send(
      encodeRdcCleanPathRequest({
        destination: "127.0.0.1:1",
        proxyAuth: launch.ticket,
        x224: X224_REQUEST,
      }),
    );
    const reply = await nextBinary(socket);
    expect(reply.length).toBeGreaterThan(0);
    expect(target.connections).toBe(0);
  });
});
