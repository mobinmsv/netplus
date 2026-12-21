import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createApplication, assign, createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FakeAgent } from "../helpers/fake-agent.js";
import { fingerprintDer } from "../../apps/api/src/transport/rdp/rdcleanpath-relay.js";
import {
  decodeRdcCleanPathResponse,
  encodeRdcCleanPathRequest,
} from "../../apps/api/src/transport/rdp/rdcleanpath.js";
import type { RdpLaunchResponse } from "../../packages/shared/src/rdp.js";

const CERT = readFileSync(new URL("../transport/fixtures/rdp-test-cert.pem", import.meta.url));
const KEY = readFileSync(new URL("../transport/fixtures/rdp-test-key.pem", import.meta.url));
const CERT_DER = new X509Certificate(CERT).raw;
const CERT_FINGERPRINT = fingerprintDer(CERT_DER);
const X224_REQUEST = Buffer.from("030000130ee000000000000100080003000000", "hex");
const X224_RESPONSE = Buffer.from("030000130ed000000000000100080003000000", "hex");
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
  "base64",
);
const PNG_SHA256 = createHash("sha256").update(PNG_BYTES).digest("hex");
const PASSWORD = "Rdp!Pass2026";

interface FakeTarget {
  port: number;
  connections: number;
  fingerprint: string;
  certDer: Buffer;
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
    fingerprint: CERT_FINGERPRINT,
    certDer: CERT_DER,
    get connections() {
      return connections;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function rdpResult(
  requestId: string,
  target: { port: number; fingerprint: string },
  managementElevated = true,
) {
  return {
    type: "host.rdp.result" as const,
    requestId,
    ok: true as const,
    info: { port: target.port, certificateSha256: target.fingerprint, managementElevated },
  };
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

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe("application-driven RDP launch, wallpaper and relay", () => {
  let server: TestServer;
  let admin: TestClient;
  let userRoleId: string;
  const agents: FakeAgent[] = [];
  const cleanupFns: Array<() => Promise<void>> = [];

  async function enroll(
    name: string,
    target: { port: number; fingerprint: string },
    options: {
      managementElevated?: boolean;
      wallpaper?: boolean;
    } = {},
  ): Promise<FakeAgent> {
    const agent = await FakeAgent.enroll(admin, server.baseUrl, name, {
      rdpHandler: (message) => rdpResult(message.requestId, target, options.managementElevated ?? true),
      ...(options.wallpaper !== false
        ? {
            wallpaperHandler: (message) => ({
              type: "host.wallpaper.result" as const,
              requestId: message.requestId,
              result: {
                ok: true,
                mimeType: "image/png",
                sha256: PNG_SHA256,
                dataBase64: PNG_BYTES.toString("base64"),
              },
            }),
          }
        : {}),
    });
    agents.push(agent);
    return agent;
  }

  async function refreshHost(agent: FakeAgent): Promise<void> {
    const response = await admin.post(`/api/v1/admin/hosts/${agent.hostId}/rdp-readiness/refresh`, {});
    expect(response.status, JSON.stringify(response.data)).toBe(200);
  }

  async function createUser(prefix: string): Promise<{ id: string; email: string; client: TestClient }> {
    const email = `${prefix}@test.local`;
    const id = await createUserViaAdmin(admin, {
      email,
      displayName: prefix,
      roleId: userRoleId,
      password: PASSWORD,
    });
    const client = new TestClient(server.baseUrl);
    const login = await client.login(email, PASSWORD);
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    return { id, email, client };
  }

  async function setupApp(
    name: string,
    kind: "application" | "desktop",
    userId: string | null,
    options: { executablePath?: string; instanceLimit?: number; hostId?: string | null } = {},
  ): Promise<string> {
    const appId = await createApplication(admin, {
      name,
      kind,
      executablePath: options.executablePath ?? "C:\\Windows\\System32\\charmap.exe",
      instanceLimit: options.instanceLimit ?? 2,
      hostId: options.hostId ?? null,
    });
    if (userId) await assign(admin, appId, "user", userId);
    return appId;
  }

  async function waitForSessionStatus(sessionId: string, status: string): Promise<void> {
    const deadline = Date.now() + 5_000;
    for (;;) {
      const row = await server.db.query<{ status: string }>("SELECT status FROM sessions WHERE id=$1", [sessionId]);
      if (row.rows[0]?.status === status) return;
      if (Date.now() > deadline) throw new Error(`session ${sessionId} did not reach ${status}`);
      await sleep(25);
    }
  }

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminEmail, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    userRoleId = roles.data.roles.find((role) => role.key === "user")!.id;
  });

  afterEach(async () => {
    for (const fn of cleanupFns.splice(0)) await fn().catch(() => undefined);
    for (const agent of agents.splice(0)) await agent.close().catch(() => undefined);
    await sleep(80);
  });

  afterAll(async () => {
    await server?.close();
  });

  it("launches a remoteapp with server-resolved host/cert/account and serves a cached authorized wallpaper", async () => {
    const target = await startFakeTarget();
    cleanupFns.push(() => target.close());
    const agent = await enroll("RDP-APP-HOST", target);
    const { id: userId, client: user } = await createUser("rdpapp1");
    const { id: otherId } = await createUser("rdpapp2");
    const other = new TestClient(server.baseUrl);
    expect((await other.login("rdpapp2@test.local", PASSWORD)).status).toBe(200);
    const appId = await setupApp("RDP RemoteApp", "application", userId, {
      executablePath: "C:\\Windows\\System32\\charmap.exe",
    });
    await server.db.query(
      "UPDATE applications SET arguments=$2, working_directory=$3 WHERE id=$1",
      [appId, "/a", "C:\\Windows\\System32"],
    );
    await refreshHost(agent);

    const launch = await user.post<RdpLaunchResponse>(
      `/api/v1/portal/applications/${appId}/launch`,
      {},
    );
    expect(launch.status, JSON.stringify(launch.data)).toBe(201);
    const payload = launch.data;
    expect(payload.protocol).toBe("ironrdp");
    expect(payload.wsPath).toBe("/ws/rdp/cleanpath");
    expect(payload.mode).toBe("remoteapp");
    expect(payload.destination).toBe(`127.0.0.1:${target.port}`);
    expect(payload.launchId).toMatch(/^[0-9a-f-]{36}$/);
    expect(payload.ticket.length).toBeGreaterThan(20);
    expect(payload.remoteApp).toEqual({
      program: "C:\\Windows\\System32\\charmap.exe",
      arguments: "/a",
      workingDirectory: "C:\\Windows\\System32",
    });
    expect(payload.credentialHint?.domain).toBe("TEST");
    expect(payload.credentialHint?.username).toBe("rdpapp1");
    expect(payload.wallpaperUrl).toBe(`/api/v1/rdp/launches/${payload.launchId}/wallpaper`);
    expect(payload.application).toMatchObject({ id: appId, name: "RDP RemoteApp", kind: "application" });
    expect(payload.capabilities.remoteApp).toBe(true);
    expect(JSON.stringify(payload)).not.toContain(PASSWORD);

    const launches = await server.db.query<{
      host_id: string;
      mode: string;
      rdp_host: string;
      rdp_port: number;
      certificate_sha256: string;
      windows_username: string;
      domain: string;
      remote_app_program: string;
      remote_app_arguments: string;
      remote_app_working_directory: string;
      consumed_at: Date | null;
    }>(
      `SELECT host_id, mode, rdp_host, rdp_port, certificate_sha256, windows_username, domain,
              remote_app_program, remote_app_arguments, remote_app_working_directory, consumed_at
         FROM rdp_launches WHERE id=$1`,
      [payload.launchId],
    );
    expect(launches.rows[0]).toMatchObject({
      host_id: agent.hostId,
      mode: "remoteapp",
      rdp_host: "127.0.0.1",
      rdp_port: target.port,
      certificate_sha256: target.fingerprint,
      windows_username: "rdpapp1",
      domain: "TEST",
      remote_app_program: "C:\\Windows\\System32\\charmap.exe",
      remote_app_arguments: "/a",
      remote_app_working_directory: "C:\\Windows\\System32",
      consumed_at: null,
    });
    const session = await server.db.query<{ transport: string; status: string; windows_sid: string | null }>(
      "SELECT s.transport, s.status, s.windows_sid FROM sessions s JOIN rdp_launches l ON l.session_id=s.id WHERE l.id=$1",
      [payload.launchId],
    );
    expect(session.rows[0]).toMatchObject({ transport: "rdp", status: "launching" });
    expect(session.rows[0]!.windows_sid).toMatch(/^S-1-5-21-/);
    const account = await server.db.query<{ sid: string }>(
      "SELECT sid FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2",
      [userId, agent.hostId],
    );
    expect(session.rows[0]!.windows_sid).toBe(account.rows[0]!.sid);

    // Wallpaper is served only to the owning user session and cached.
    const wp = await user.getBytes(payload.wallpaperUrl!);
    expect(wp.status).toBe(200);
    expect(wp.headers.get("content-type")).toContain("image/png");
    expect(wp.headers.get("cache-control")).toBe("private, max-age=300");
    const etag = wp.headers.get("etag");
    expect(etag).toBe(`"${PNG_SHA256}"`);
    expect(wp.bytes.equals(PNG_BYTES)).toBe(true);
    expect(agent.wallpaperRequests).toHaveLength(1);
    expect(agent.wallpaperRequests[0]).toMatchObject({ sid: account.rows[0]!.sid, username: "rdpapp1" });

    const notModified = await fetch(`${server.baseUrl}${payload.wallpaperUrl}`, {
      headers: { cookie: user.cookie, "if-none-match": etag! },
    });
    expect(notModified.status).toBe(304);
    expect(agent.wallpaperRequests).toHaveLength(1);

    const foreign = await other.get(payload.wallpaperUrl!);
    expect(foreign.status).toBe(404);

    const desktopApp = await setupApp("RDP Desktop", "desktop", userId);
    await refreshHost(agent);
    const desktopLaunch = await user.post<RdpLaunchResponse>(
      `/api/v1/portal/applications/${desktopApp}/launch`,
      {},
    );
    expect(desktopLaunch.status, JSON.stringify(desktopLaunch.data)).toBe(201);
    expect(desktopLaunch.data.mode).toBe("desktop");
    expect(desktopLaunch.data.remoteApp).toBeUndefined();
    expect(desktopLaunch.data.wallpaperUrl).toBeUndefined();
    const desktopWallpaper = await user.get(`/api/v1/rdp/launches/${desktopLaunch.data.launchId}/wallpaper`);
    expect(desktopWallpaper.status).toBe(404);
    expect((desktopWallpaper.data as { error?: { code?: string } }).error?.code).toBe("WALLPAPER_UNAVAILABLE");
  });

  it("relays a launch once, updates RDP session lifecycle and closes on termination", async () => {
    const target = await startFakeTarget();
    cleanupFns.push(() => target.close());
    const agent = await enroll("RDP-RELAY-HOST", target);
    const { id: userId, client: user } = await createUser("rdprelay1");
    const appId = await setupApp("RDP Relay App", "application", userId, {
      executablePath: "C:\\Windows\\System32\\notepad.exe",
    });
    await refreshHost(agent);
    const launch = await user.post<RdpLaunchResponse>(`/api/v1/portal/applications/${appId}/launch`, {});
    expect(launch.status, JSON.stringify(launch.data)).toBe(201);
    const payload = launch.data;

    const adminDetail = await admin.get<{ session: { transport: string } }>(
      `/api/v1/admin/sessions/${(await server.db.query<{ session_id: string }>("SELECT session_id FROM rdp_launches WHERE id=$1", [payload.launchId])).rows[0]!.session_id}`,
    );
    expect(adminDetail.status).toBe(200);
    expect(adminDetail.data.session.transport).toBe("rdp");

    const wsBase = server.baseUrl.replace(/^http/, "ws");
    const url = `${wsBase}${payload.wsPath}?launch=${payload.launchId}&ticket=${encodeURIComponent(payload.ticket)}`;
    const socket = new WebSocket(url, {
      headers: { Cookie: user.cookie },
      origin: new URL(server.config.PUBLIC_ORIGIN).origin,
    });
    await opened(socket);
    const response = firstMessage(socket);
    socket.send(
      encodeRdcCleanPathRequest({
        destination: payload.destination,
        proxyAuth: payload.ticket,
        x224: X224_REQUEST,
      }),
    );
    const decoded = decodeRdcCleanPathResponse(await response);
    expect(decoded.certChain[0]!.equals(target.certDer)).toBe(true);
    const sessionId = (
      await server.db.query<{ session_id: string }>("SELECT session_id FROM rdp_launches WHERE id=$1", [
        payload.launchId,
      ])
    ).rows[0]!.session_id;
    await waitForSessionStatus(sessionId, "running");
    const consumed = await server.db.query<{ consumed_at: Date | null }>(
      "SELECT consumed_at FROM rdp_launches WHERE id=$1",
      [payload.launchId],
    );
    expect(consumed.rows[0]!.consumed_at).not.toBeNull();

    const replay = new WebSocket(url, {
      headers: { Cookie: user.cookie },
      origin: new URL(server.config.PUBLIC_ORIGIN).origin,
    });
    expect(await closeInfo(replay)).toMatchObject({ code: 4003, reason: "rdp_ticket_replayed" });

    const closed = closeInfo(socket);
    const terminate = await user.delete(`/api/v1/portal/sessions/${sessionId}`);
    expect(terminate.status, JSON.stringify(terminate.data)).toBe(200);
    const info = await closed;
    expect(info.code).toBe(4000);
    await waitForSessionStatus(sessionId, "ended");
    const ended = await server.db.query<{ end_reason: string | null }>(
      "SELECT end_reason FROM sessions WHERE id=$1",
      [sessionId],
    );
    expect(ended.rows[0]!.end_reason).toBe("user_requested");
    const audits = await server.db.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE action IN ('rdp.session_opened','rdp.session_closed','session.terminated')",
    );
    expect(audits.rows.some((row) => row.action === "rdp.session_opened")).toBe(true);
    expect(audits.rows.some((row) => row.action === "rdp.session_closed")).toBe(true);
  });

  it("fails closed for unassigned apps, unsynced accounts, missing allow-list, unready hosts and pinned offline hosts", async () => {
    const target = await startFakeTarget();
    cleanupFns.push(() => target.close());
    const agent = await enroll("RDP-GUARD-HOST", target);
    const { id: userId, client: user } = await createUser("rdpguard1");
    const appId = await setupApp("RDP Guard App", "application", userId, {
      executablePath: "C:\\Windows\\System32\\charmap.exe",
    });
    const unassigned = await setupApp("RDP Unassigned", "application", null, {
      executablePath: "C:\\Windows\\System32\\notepad.exe",
    });
    await refreshHost(agent);

    const denied = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/applications/${unassigned}/launch`,
      {},
    );
    expect(denied.status).toBe(403);
    expect(denied.data.error?.code).toBe("APPLICATION_ACCESS_DENIED");

    const desktopApp = await setupApp("RDP Guard Desktop", "desktop", userId);
    await refreshHost(agent);
    // Unsynced Windows account fails closed for desktop too.
    await server.db.query(
      "UPDATE user_windows_accounts SET synced_password_version = synced_password_version - 1 WHERE user_id=$1",
      [userId],
    );
    const unsynced = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/applications/${desktopApp}/launch`,
      {},
    );
    expect(unsynced.status).toBe(409);
    expect(unsynced.data.error?.code).toBe("WINDOWS_ACCOUNT_NOT_SYNCED");

    // Login reconciles the missing account on the online eligible host.
    const relogin = await user.login("rdpguard1@test.local", PASSWORD);
    expect(relogin.status, JSON.stringify(relogin.data)).toBe(200);

    agent.remoteAppSyncHandler = (message) => ({
      type: "host.remoteapp.sync.result",
      requestId: message.requestId,
      result: { ok: true, syncedPaths: [] },
    });
    await refreshHost(agent);
    const allowList = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/applications/${appId}/launch`,
      {},
    );
    expect(allowList.status).toBe(409);
    expect(allowList.data.error?.code).toBe("REMOTEAPP_NOT_READY");
    agent.remoteAppSyncHandler = null;
    await refreshHost(agent);
    const allowed = await user.post(`/api/v1/portal/applications/${appId}/launch`, {});
    expect(allowed.status, JSON.stringify(allowed.data)).toBe(201);

    // Elevated management is required for RemoteApp allow-list sync.
    agent.rdpHandler = (message) => rdpResult(message.requestId, target, false);
    await refreshHost(agent);
    const elevatedRequired = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/applications/${appId}/launch`,
      {},
    );
    expect(elevatedRequired.status).toBe(409);
    expect(elevatedRequired.data.error?.code).toBe("REMOTEAPP_NOT_READY");

    // RDP listener probe failure makes even desktop launch unavailable.
    agent.rdpHandler = (message) => ({
      type: "host.rdp.result",
      requestId: message.requestId,
      ok: false,
      error: "RDP_PROBE_FAILED",
    });
    await refreshHost(agent);
    const hostNotReady = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/applications/${desktopApp}/launch`,
      {},
    );
    expect(hostNotReady.status).toBe(503);
    expect(hostNotReady.data.error?.code).toBe("RDP_HOST_NOT_READY");

    // A pinned host that is offline fails closed without falling back.
    agent.rdpHandler = (message) => rdpResult(message.requestId, target, true);
    await refreshHost(agent);
    const offlineHost = await FakeAgent.enroll(admin, server.baseUrl, "RDP-OFFLINE-HOST");
    const offlineHostId = offlineHost.hostId;
    await offlineHost.close();
    await sleep(150);
    const pinned = await setupApp("RDP Pinned", "desktop", userId, { hostId: offlineHostId });
    const pinnedLaunch = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/applications/${pinned}/launch`,
      {},
    );
    expect(pinnedLaunch.status).toBe(503);
    expect(pinnedLaunch.data.error?.code).toBe("NO_HOST_AVAILABLE");
  });

  it("enforces per-application instance limits and the per-user global RDP connection cap", async () => {
    const target = await startFakeTarget();
    cleanupFns.push(() => target.close());
    const agent = await enroll("RDP-LIMIT-HOST", target);
    const { id: userId, client: user } = await createUser("rdplimit1");
    const appA = await setupApp("RDP Limit A", "desktop", userId, { instanceLimit: 1 });
    const appB = await setupApp("RDP Limit B", "desktop", userId, { instanceLimit: 2 });
    const appC = await setupApp("RDP Limit C", "desktop", userId, { instanceLimit: 2 });
    await refreshHost(agent);

    const first = await user.post(`/api/v1/portal/applications/${appA}/launch`, {});
    expect(first.status, JSON.stringify(first.data)).toBe(201);
    const second = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/applications/${appA}/launch`,
      {},
    );
    expect(second.status).toBe(409);
    expect(second.data.error?.code).toBe("INSTANCE_LIMIT");

    const third = await user.post(`/api/v1/portal/applications/${appB}/launch`, {});
    expect(third.status, JSON.stringify(third.data)).toBe(201);
    const fourth = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/applications/${appC}/launch`,
      {},
    );
    expect(fourth.status).toBe(409);
    expect(fourth.data.error?.code).toBe("RDP_SESSION_LIMIT");
  });
});
