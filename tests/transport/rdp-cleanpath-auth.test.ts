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
import { registerRdpCleanPathWebSocket } from "../../apps/api/src/ws/rdp-cleanpath.js";
import { closeRdpSessionSockets } from "../../apps/api/src/services/rdp-session-sockets.js";
import {
  decodeRdcCleanPathError,
  decodeRdcCleanPathResponse,
  encodeRdcCleanPathRequest,
} from "../../apps/api/src/transport/rdp/rdcleanpath.js";
import { fingerprintDer } from "../../apps/api/src/transport/rdp/rdcleanpath-relay.js";
import { RDP_CLEANPATH_WS_PATH } from "../../packages/shared/src/rdp.js";

const CERT = readFileSync(new URL("./fixtures/rdp-test-cert.pem", import.meta.url));
const KEY = readFileSync(new URL("./fixtures/rdp-test-key.pem", import.meta.url));
const CERT_DER = new X509Certificate(CERT).raw;
const CERT_FINGERPRINT = fingerprintDer(CERT_DER);
const X224_REQUEST = Buffer.from("030000130ee000000000000100080003000000", "hex");
const X224_RESPONSE = Buffer.from("030000130ed000000000000100080003000000", "hex");
const CSRF = "test-csrf-token";
const SESSION_SECRET = "test-session-secret-that-is-long-enough-123456";
const NOW = 1_800_000_000_000;
const LAUNCH_ID = "11111111-1111-4111-8111-111111111111";
const APP_ID = "22222222-2222-4222-8222-222222222222";
const HOST_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const AUTH_SESSION_ID = "55555555-5555-4555-8555-555555555555";
const SESSION_ID = "66666666-6666-4666-8666-666666666666";
const JTI = "77777777-7777-4777-8777-777777777777";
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

interface LaunchRow {
  id: string;
  org_id: string;
  user_id: string;
  auth_session_id: string;
  application_id: string;
  host_id: string;
  session_id: string;
  jti: string;
  mode: "desktop" | "remoteapp";
  rdp_host: string;
  rdp_port: number;
  certificate_sha256: string;
  remote_app_program: string;
  remote_app_arguments: string;
  remote_app_working_directory: string;
  windows_username: string;
  domain: string;
  expires_at: Date;
  consumed_at: Date | null;
  session_status: string;
}

const cleanup: Array<() => Promise<void>> = [];

async function startApp(port: number, options: { certSha?: string; mode?: "desktop" | "remoteapp" } = {}) {
  const audits: AuditInput[] = [];
  const state = {
    consumed: false,
    expired: false,
    sessionStatus: "launching",
    endReason: "",
    sessionUpdates: [] as string[],
    authValid: true,
  };
  const row: LaunchRow = {
    id: LAUNCH_ID,
    org_id: "org-1",
    user_id: USER_ID,
    auth_session_id: AUTH_SESSION_ID,
    application_id: APP_ID,
    host_id: HOST_ID,
    session_id: SESSION_ID,
    jti: JTI,
    mode: options.mode ?? "remoteapp",
    rdp_host: "127.0.0.1",
    rdp_port: port,
    certificate_sha256: options.certSha ?? CERT_FINGERPRINT,
    remote_app_program: options.mode === "desktop" ? "" : "C:\\Windows\\System32\\charmap.exe",
    remote_app_arguments: "",
    remote_app_working_directory: "",
    windows_username: "np-user1",
    domain: "TEST",
    expires_at: new Date(NOW + 30_000),
    consumed_at: null,
    session_status: "launching",
  };
  const db = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("FROM rdp_launches l")) {
        return { rows: [{ ...row, session_status: state.sessionStatus }], rowCount: 1 };
      }
      if (sql.includes("UPDATE rdp_launches SET consumed_at")) {
        if (!state.consumed && !state.expired && params[0] === row.id && params[1] === row.jti) {
          state.consumed = true;
          return { rows: [{ id: row.id }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("SELECT consumed_at, expires_at <= now()")) {
        return {
          rows: [{ consumed_at: state.consumed ? new Date() : null, expired: state.expired }],
          rowCount: 1,
        };
      }
      if (sql.includes("UPDATE sessions") && sql.includes("status='running'")) {
        if (state.sessionStatus === "ended") return { rows: [], rowCount: 0 };
        state.sessionStatus = "running";
        state.sessionUpdates.push("running");
        return { rows: [{ id: row.session_id }], rowCount: 1 };
      }
      if (sql.includes("UPDATE sessions") && sql.includes("status='ended'")) {
        state.sessionStatus = "ended";
        state.endReason = String(params[1] ?? "");
        state.sessionUpdates.push(`ended:${state.endReason}`);
        return { rows: [{ id: row.session_id }], rowCount: 1 };
      }
      if (sql.includes("UPDATE sessions") && sql.includes("last_heartbeat_at=now()")) {
        return { rows: [{ id: row.session_id }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO session_events")) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Db;
  const config: RdpRouteConfig = {
    rdpGateway: gatewayConfig(port),
    SESSION_SECRET,
    PUBLIC_ORIGIN: ORIGIN,
    isProduction: false,
  };
  const runtime: RdpGatewayRuntime = createRdpGatewayRuntime(config.rdpGateway, SESSION_SECRET, {
    now: () => NOW,
    bootNonce: Buffer.alloc(32, 0x22),
    maxConnectionsPerUser: 1,
  });
  const ticket = runtime.signer.mint(
    {
      sessionId: row.session_id,
      userId: row.user_id,
      applicationId: row.application_id,
      targetId: row.id,
      gatewayId: config.rdpGateway.gatewayId,
    },
    NOW,
    row.jti,
  );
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
        permissions: [],
      },
    } as never;
  });
  registerRdpCleanPathWebSocket(app, {
    db,
    config,
    runtime,
    audit: async (event) => {
      audits.push(event);
    },
    authSessionCheck: async () => state.authValid,
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no app port");
  const appPort = address.port;
  cleanup.push(async () => {
    await app.close();
  });
  return { app, port: appPort, audits, row, state, ticket, runtime };
}

type Started = Awaited<ReturnType<typeof startApp>>;

function connect(
  server: Started,
  ticket: string,
  options: {
    launch?: string;
    origin?: string | null;
    cookie?: string | null;
  } = {},
): WebSocket {
  const headers: Record<string, string> = {};
  if (options.cookie !== null) headers.Cookie = options.cookie ?? "np_session=test-session";
  const wsOptions: { headers: Record<string, string>; origin?: string } = { headers };
  if (options.origin !== null) wsOptions.origin = options.origin ?? ORIGIN;
  return new WebSocket(
    `ws://127.0.0.1:${server.port}${RDP_CLEANPATH_WS_PATH}?launch=${encodeURIComponent(
      options.launch ?? LAUNCH_ID,
    )}&ticket=${encodeURIComponent(ticket)}`,
    wsOptions,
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

function opened(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("open timeout")), 5_000);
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

function firstMessage(socket: WebSocket): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("message timeout")), 5_000);
    socket.once("message", (data) => {
      clearTimeout(timer);
      resolve(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer));
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn().catch(() => undefined);
});

describe("RDCleanPath launch-bound relay", () => {
  it("enforces Origin, cookie auth, launch ownership and ticket binding", async () => {
    const target = await startFakeTarget();
    cleanup.push(() => target.close());
    const server = await startApp(target.port);

    const noOrigin = connect(server, server.ticket, { origin: null });
    expect(await closeInfo(noOrigin)).toMatchObject({ code: 4003, reason: "origin_not_allowed" });

    const noCookie = connect(server, server.ticket, { cookie: null });
    expect(await closeInfo(noCookie)).toMatchObject({ code: 4003, reason: "cookie_session_required" });

    const forged = connect(server, `${server.ticket}x`);
    expect(await closeInfo(forged)).toMatchObject({ code: 4003, reason: "rdp_ticket_invalid" });

    server.row.user_id = "88888888-8888-4888-8888-888888888888";
    const foreign = connect(server, server.ticket);
    expect(await closeInfo(foreign)).toMatchObject({ code: 4003, reason: "launch_denied" });

    server.row.user_id = USER_ID;
    server.row.jti = "99999999-9999-4999-8999-999999999999";
    const wrongJti = connect(server, server.ticket);
    expect(await closeInfo(wrongJti)).toMatchObject({ code: 4003, reason: "rdp_ticket_invalid" });
  });

  it("denies a browser-supplied destination that differs from the stored launch", async () => {
    const target = await startFakeTarget();
    cleanup.push(() => target.close());
    const server = await startApp(target.port);
    const socket = connect(server, server.ticket);
    await opened(socket);
    const response = firstMessage(socket);
    socket.send(
      encodeRdcCleanPathRequest({
        destination: `127.0.0.1:${target.port + 1}`,
        proxyAuth: server.ticket,
        x224: X224_REQUEST,
      }),
    );
    const error = decodeRdcCleanPathError(await response);
    expect(error.error.errorCode).toBe(16385);
    expect(target.connections).toBe(0);
    await closeInfo(socket).catch(() => undefined);
  });

  it("pins the host certificate without TOFU and records a tunnel error", async () => {
    const target = await startFakeTarget();
    cleanup.push(() => target.close());
    const server = await startApp(target.port, { certSha: "00".repeat(32) });
    const socket = connect(server, server.ticket);
    await opened(socket);
    const response = firstMessage(socket);
    socket.send(
      encodeRdcCleanPathRequest({
        destination: `127.0.0.1:${target.port}`,
        proxyAuth: server.ticket,
        x224: X224_REQUEST,
      }),
    );
    const error = decodeRdcCleanPathError(await response);
    expect(error.error.errorCode).toBe(16386);
    expect(target.connections).toBe(1);
    await closeInfo(socket);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(server.state.consumed).toBe(true);
    expect(server.audits.some((event) => event.action === "rdp.tunnel_error")).toBe(true);
    expect(server.audits.some((event) => event.action === "rdp.session_opened")).toBe(false);
  });

  it("relays an authenticated launch once, updates session lifecycle and rejects replay", async () => {
    const target = await startFakeTarget();
    cleanup.push(() => target.close());
    const server = await startApp(target.port);
    const socket = connect(server, server.ticket);
    await opened(socket);
    const response = firstMessage(socket);
    socket.send(
      encodeRdcCleanPathRequest({
        destination: `127.0.0.1:${target.port}`,
        proxyAuth: server.ticket,
        x224: X224_REQUEST,
      }),
    );
    const decoded = decodeRdcCleanPathResponse(await response);
    expect(decoded.certChain[0]!.equals(CERT_DER)).toBe(true);
    expect(decoded.serverAddr).toBe("127.0.0.1");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(server.state.consumed).toBe(true);
    expect(server.state.sessionStatus).toBe("running");
    expect(server.audits.some((event) => event.action === "rdp.session_opened")).toBe(true);

    // Same ticket/launch cannot be used again.
    const replay = connect(server, server.ticket);
    expect(await closeInfo(replay)).toMatchObject({ code: 4003, reason: "rdp_ticket_replayed" });

    const closed = closeInfo(socket);
    expect(closeRdpSessionSockets(SESSION_ID, "admin_requested")).toBe(1);
    const info = await closed;
    expect(info.code).toBe(4000);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(server.state.sessionStatus).toBe("ended");
    expect(server.state.endReason).toBe("admin_requested");
    expect(server.audits.some((event) => event.action === "rdp.session_closed")).toBe(true);
  });

  it("rejects an expired launch at consume time", async () => {
    const target = await startFakeTarget();
    cleanup.push(() => target.close());
    const server = await startApp(target.port);
    server.state.expired = true;
    const socket = connect(server, server.ticket);
    expect(await closeInfo(socket)).toMatchObject({ code: 4003, reason: "rdp_ticket_expired" });
  });
});
