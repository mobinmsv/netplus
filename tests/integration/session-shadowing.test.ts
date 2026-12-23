import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket, { type RawData } from "ws";
import type { ServerToClient, SessionShadowTicket } from "@netplus/shared";
import { hashPassword } from "../../apps/api/src/lib/crypto.js";
import { expireObservers } from "../../apps/api/src/services/session-observer.js";
import { FakeAgent, FAKE_MONITORS } from "../helpers/fake-agent.js";
import { delay, waitForBinary, waitForClose, waitForMessage } from "../helpers/ws.js";
import { TestClient } from "../helpers/http.js";
import { assign, createApplication, createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";

const USER_PASSWORD = "User!Pass2026";
const OTHER_PASSWORD = "Other!Pass2026";

describe("session shadowing requires explicit owner consent and is read-only/org-scoped", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let agent: FakeAgent;
  let ownerSocket: WebSocket;
  let observerSocket: WebSocket | null = null;
  let sessionId = "";
  let firstShadow!: SessionShadowTicket;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);

    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    const userId = await createUserViaAdmin(admin, {
      email: "shadow.user@test.local",
      displayName: "کاربر سایه",
      roleId: userRole.id,
      password: USER_PASSWORD,
    });
    const applicationId = await createApplication(admin, {
      name: "Shadow App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      policy: { clipboard: "readwrite" },
    });
    await assign(admin, applicationId, "user", userId);

    user = new TestClient(server.baseUrl);
    expect((await user.login("shadow.user@test.local", USER_PASSWORD)).status).toBe(200);

    agent = await FakeAgent.enroll(admin, server.baseUrl);
    const deadline = Date.now() + 8000;
    for (;;) {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      if (hosts.data.hosts.some((host) => host.id === agent.hostId && host.online)) break;
      if (Date.now() > deadline) throw new Error("fake agent did not come online");
      await delay(100);
    }

    const launch = await user.post<{ sessionId: string; wsToken: string }>(
      `/api/v1/__test/legacy/portal/applications/${applicationId}/launch`,
      {},
    );
    expect(launch.status, JSON.stringify(launch.data)).toBe(201);
    sessionId = launch.data.sessionId;
    await agent.waitForLaunch();
    ownerSocket = new WebSocket(
      `${server.baseUrl.replace(/^http/, "ws")}/ws/session/${sessionId}`,
      [`npv1.${launch.data.wsToken}`],
    );
    await waitForMessage(ownerSocket, (message) => message.type === "ready");
    await delay(100);
    expect(
      agent.received.some((message) => message.type === "session.keyframe" && message.sessionId === sessionId),
      "the control plane requests an immediate H.264 keyframe for a new owner socket",
    ).toBe(true);
  });

  afterAll(async () => {
    observerSocket?.close();
    ownerSocket?.close();
    if (agent) await agent.close();
    await server?.close();
  });

  it("denies shadow tickets to a user without sessions.read", async () => {
    const denied = await user.post(`/api/v1/admin/sessions/${sessionId}/shadow`, {});
    expect(denied.status).toBe(403);
  });

  it("issues a ticket with no frame bytes and notifies the owner only when the observer attaches", async () => {
    const response = await admin.post<SessionShadowTicket>(`/api/v1/admin/sessions/${sessionId}/shadow`, {});
    expect(response.status, JSON.stringify(response.data)).toBe(201);
    firstShadow = response.data;
    expect(firstShadow.mode).toBe("read-only");
    expect(firstShadow.ticket).toMatch(/^np1\./);
    expect(firstShadow.observeUrl).toBe(`/admin/sessions/${sessionId}/observe`);
    expect(Object.keys(firstShadow)).not.toContain("frames");
    expect(Object.keys(firstShadow)).not.toContain("frameData");
    // A frame payload would be far larger than this metadata-only response.
    expect(JSON.stringify(firstShadow).length).toBeLessThan(1024);

    const request = waitForMessage(ownerSocket, (message) => message.type === "shadow.request");
    observerSocket = new WebSocket(
      `${server.baseUrl.replace(/^http/, "ws")}/ws/session/${sessionId}`,
      [`npv1.${firstShadow.ticket}`],
    );
    const requestMessage = await request;
    if (requestMessage.type !== "shadow.request") throw new Error("unreachable");
    expect(requestMessage.observerId).toBe(firstShadow.observerId);
    expect(requestMessage.observerLabel).toBeTruthy();

    let preConsentFrame = false;
    observerSocket.on("message", (_data, isBinary) => {
      if (isBinary) preConsentFrame = true;
    });
    agent.sendFrame(sessionId, 10);
    await delay(150);
    expect(preConsentFrame, "no observer frame before owner consent").toBe(false);

    const notice = waitForMessage(
      ownerSocket,
      (message) => message.type === "notice" && message.kind === "observer" && message.observing === true,
    );
    ownerSocket.send(
      JSON.stringify({ type: "shadow.consent", observerId: requestMessage.observerId, approve: true }),
    );
    const ready = await waitForMessage(observerSocket, (message) => message.type === "ready");
    expect(ready.type).toBe("ready");
    if (ready.type === "ready") {
      expect(ready.observer).toBe(true);
      expect(ready.expiresAt).toBe(firstShadow.observeUntil);
    }
    const delivered = await notice;
    if (delivered.type !== "notice") throw new Error("unreachable");
    expect(delivered.message).toContain("مشاهده");
    expect(delivered.observerLabel).toBeTruthy();
  });

  it("denies an observer without delivering ready or any frame", async () => {
    const grant = await admin.post<SessionShadowTicket>(`/api/v1/admin/sessions/${sessionId}/shadow`, {});
    expect(grant.status, JSON.stringify(grant.data)).toBe(201);
    const request = waitForMessage(ownerSocket, (message) => message.type === "shadow.request");
    const deniedObserver = new WebSocket(
      `${server.baseUrl.replace(/^http/, "ws")}/ws/session/${sessionId}`,
      [`npv1.${grant.data.ticket}`],
    );
    const requestMessage = await request;
    if (requestMessage.type !== "shadow.request") throw new Error("unreachable");
    let sawReady = false;
    let sawBinary = false;
    deniedObserver.on("message", (data, isBinary) => {
      if (isBinary) {
        sawBinary = true;
        return;
      }
      try {
        const message = JSON.parse(data.toString()) as ServerToClient;
        if (message.type === "ready") sawReady = true;
      } catch {
        /* ignore */
      }
    });
    const closed = waitForClose(deniedObserver);
    ownerSocket.send(
      JSON.stringify({ type: "shadow.consent", observerId: requestMessage.observerId, approve: false }),
    );
    const close = await closed;
    expect(close.code).toBe(4008);
    expect(close.reason).toBe("observer_denied");
    await delay(150);
    expect(sawReady).toBe(false);
    expect(sawBinary).toBe(false);
    const audits = await server.db.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE object_type='session' AND object_id=$1",
      [sessionId],
    );
    expect(audits.rows.map((entry) => entry.action)).toContain("session.shadow_denied");
  });

  it("does not let the same observer ticket attach a second socket", async () => {
    const replay = new WebSocket(
      `${server.baseUrl.replace(/^http/, "ws")}/ws/session/${sessionId}`,
      [`npv1.${firstShadow.ticket}`],
    );
    const closed = await waitForClose(replay);
    expect(closed.code).toBe(4008);
  });

  it("streams frames and cursor state while rejecting every observer control message", async () => {
    const ownerFrame = waitForBinary(ownerSocket);
    const observerFrame = waitForBinary(observerSocket!);
    agent.sendFrame(sessionId, 11);
    const [forOwner, forObserver] = await Promise.all([ownerFrame, observerFrame]);
    expect(forOwner.byteLength).toBeGreaterThan(4);
    expect(forObserver.byteLength).toBeGreaterThan(4);

    const cursor = waitForMessage(observerSocket!, (message) => message.type === "cursor");
    agent.send({ type: "session.cursor", sessionId, visible: true, x: 0.4, y: 0.6, shape: "arrow" });
    const cursorMessage = await cursor;
    if (cursorMessage.type !== "cursor") throw new Error("unreachable");
    expect(cursorMessage.x).toBe(0.4);
    expect(cursorMessage.y).toBe(0.6);

    const windowState = waitForMessage(observerSocket!, (message) => message.type === "windowState");
    agent.send({ type: "session.windowState", sessionId, state: "maximized" });
    const windowMessage = await windowState;
    if (windowMessage.type !== "windowState") throw new Error("unreachable");
    expect(windowMessage.state).toBe("maximized");

    const denied = waitForMessage(observerSocket!, (message) => message.type === "error" && message.code === "OBSERVER_READ_ONLY");
    observerSocket!.send(JSON.stringify({ type: "input", event: { kind: "key", action: "down", key: "A", code: "KeyA" } }));
    await denied;
    observerSocket!.send(JSON.stringify({ type: "clipboard.set", text: "observer must not type" }));
    observerSocket!.send(JSON.stringify({ type: "clipboard.files.paste", transferIds: ["not-a-transfer"] }));
    observerSocket!.send(JSON.stringify({ type: "window", action: "close" }));
    observerSocket!.send(
      JSON.stringify({ type: "quality", quality: { maxFps: 1, quality: 1, scale: 0.1, preferredFormat: "jpeg" } }),
    );
    observerSocket!.send(JSON.stringify({ type: "resize", width: 320, height: 240 }));
    observerSocket!.send(JSON.stringify({ type: "display.set", monitorId: FAKE_MONITORS[1]!.id }));
    await delay(300);

    const forbidden = new Set([
      "session.input",
      "session.clipboard",
      "session.clipboard.request",
      "session.clipboard.files",
      "session.clipboard.files.request",
      "session.window",
      "session.quality",
      "session.display",
    ]);
    const leaked = agent.received.filter((message) => forbidden.has(message.type) && "sessionId" in message && message.sessionId === sessionId);
    expect(leaked).toEqual([]);

    const pong = waitForMessage(observerSocket!, (message) => message.type === "pong");
    observerSocket!.send(JSON.stringify({ type: "ping", ts: 4242 }));
    expect((await pong).type).toBe("pong");
  });

  it("does not relay clipboard payloads to the observer", async () => {
    const ownerClipboard = waitForMessage(ownerSocket, (message) => message.type === "clipboard");
    let leaked = false;
    const listener = (data: RawData, isBinary: boolean): void => {
      if (isBinary) return;
      try {
        const message = JSON.parse(data.toString()) as ServerToClient;
        if (message.type === "clipboard" || message.type === "clipboard.files") leaked = true;
      } catch {
        /* ignore */
      }
    };
    observerSocket!.on("message", listener);
    agent.send({ type: "session.clipboard", sessionId, text: "observer must not receive this" });
    await ownerClipboard;
    await delay(200);
    observerSocket!.off("message", listener);
    expect(leaked).toBe(false);
  });

  it("records start and input-denial audit evidence", async () => {
    // The denial audit is written just after the error frame is sent.
    await delay(150);
    const audits = await server.db.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE object_type='session' AND object_id=$1",
      [sessionId],
    );
    const actions = audits.rows.map((row) => row.action);
    expect(actions).toContain("session.shadow_requested");
    expect(actions).toContain("session.shadow_started");
    expect(actions).toContain("session.shadow_input_denied");

    const events = await server.db.query<{ type: string }>("SELECT type FROM session_events WHERE session_id=$1", [sessionId]);
    const types = events.rows.map((row) => row.type);
    expect(types).toContain("shadow_requested");
    expect(types).toContain("shadow_started");
    const started = await server.db.query<{ org_id: string }>(
      "SELECT org_id FROM audit_events WHERE action='session.shadow_started' AND object_id=$1 LIMIT 1",
      [sessionId],
    );
    expect(started.rows[0]?.org_id).toBe(server.orgId);
  });

  it("returns 404 when an administrator from another organization tries to shadow", async () => {
    const suffix = randomUUID().slice(0, 8);
    const email = `other.${suffix}@test.local`;
    const otherOrg = (
      await server.db.query<{ id: string }>(
        "INSERT INTO organizations (name, slug) VALUES ($1,$2) RETURNING id",
        ["Other Organization", `other-${suffix}`],
      )
    ).rows[0]!;
    const otherRole = (
      await server.db.query<{ id: string }>(
        "INSERT INTO roles (org_id, key, name, permissions) VALUES ($1,'auditor','Auditor',ARRAY['sessions.read']::text[]) RETURNING id",
        [otherOrg.id],
      )
    ).rows[0]!;
    const passwordHash = await hashPassword(OTHER_PASSWORD);
    const otherUser = (
      await server.db.query<{ id: string }>(
        `INSERT INTO users (org_id, email, username, display_name, password_hash, status, must_change_password)
         VALUES ($1,$2,$3,'Other Admin',$4,'active',false) RETURNING id`,
        [otherOrg.id, email, `other-${suffix}`, passwordHash],
      )
    ).rows[0]!;
    await server.db.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)", [otherUser.id, otherRole.id]);

    const other = new TestClient(server.baseUrl);
    expect((await other.login(email, OTHER_PASSWORD)).status).toBe(200);
    const crossOrg = await other.post(`/api/v1/admin/sessions/${sessionId}/shadow`, {});
    expect(crossOrg.status).toBe(404);
  });

  it("caps concurrent observers, ends them with DELETE and audits the end", async () => {
    const second = await admin.post<SessionShadowTicket>(`/api/v1/admin/sessions/${sessionId}/shadow`, {});
    expect(second.status, JSON.stringify(second.data)).toBe(201);
    const third = await admin.post<{ error?: { code?: string } }>(`/api/v1/admin/sessions/${sessionId}/shadow`, {});
    expect(third.status).toBe(409);
    expect(third.data.error?.code).toBe("OBSERVER_LIMIT");

    const closed = waitForClose(observerSocket!);
    const ended = await admin.delete<{ ok: boolean; ended: number }>(`/api/v1/admin/sessions/${sessionId}/shadow`);
    expect(ended.status).toBe(200);
    expect(ended.data.ended).toBe(2);
    const close = await closed;
    expect(close.code).toBe(4000);

    const row = await server.db.query<{ ended_at: Date | null; end_reason: string | null }>(
      "SELECT ended_at, end_reason FROM session_observers WHERE id=$1",
      [firstShadow.observerId],
    );
    expect(row.rows[0]?.ended_at).not.toBeNull();
    const audits = await server.db.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE object_type='session' AND object_id=$1",
      [sessionId],
    );
    expect(audits.rows.map((entry) => entry.action)).toContain("session.shadow_ended");
  });

  it("auto-expires stale observer rows and audits the expiry", async () => {
    const pending = await admin.post<SessionShadowTicket>(`/api/v1/admin/sessions/${sessionId}/shadow`, {});
    expect(pending.status, JSON.stringify(pending.data)).toBe(201);
    await server.db.query("UPDATE session_observers SET expires_at = now() - interval '1 second' WHERE id=$1", [
      pending.data.observerId,
    ]);

    const expired = await expireObservers(server.db);
    expect(expired).toBeGreaterThanOrEqual(1);
    const row = await server.db.query<{ ended_at: Date | null; end_reason: string | null }>(
      "SELECT ended_at, end_reason FROM session_observers WHERE id=$1",
      [pending.data.observerId],
    );
    expect(row.rows[0]?.ended_at).not.toBeNull();
    expect(row.rows[0]?.end_reason).toBe("expired");
    const audits = await server.db.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE object_type='session' AND object_id=$1",
      [sessionId],
    );
    expect(audits.rows.map((entry) => entry.action)).toContain("session.shadow_expired");
  });

  it("lets the owner stop observation immediately", async () => {
    const grant = await admin.post<SessionShadowTicket>(`/api/v1/admin/sessions/${sessionId}/shadow`, {});
    expect(grant.status, JSON.stringify(grant.data)).toBe(201);
    const request = waitForMessage(ownerSocket, (message) => message.type === "shadow.request");
    const observer = new WebSocket(
      `${server.baseUrl.replace(/^http/, "ws")}/ws/session/${sessionId}`,
      [`npv1.${grant.data.ticket}`],
    );
    const requestMessage = await request;
    if (requestMessage.type !== "shadow.request") throw new Error("unreachable");
    ownerSocket.send(
      JSON.stringify({ type: "shadow.consent", observerId: requestMessage.observerId, approve: true }),
    );
    await waitForMessage(observer, (message) => message.type === "ready");

    const closed = waitForClose(observer);
    ownerSocket.send(JSON.stringify({ type: "shadow.stop" }));
    const close = await closed;
    expect(close.code).toBe(4000);
    expect(close.reason).toBe("owner_denied");

    const row = await server.db.query<{ ended_at: Date | null; end_reason: string | null }>(
      "SELECT ended_at, end_reason FROM session_observers WHERE id=$1",
      [grant.data.observerId],
    );
    expect(row.rows[0]?.ended_at).not.toBeNull();
    expect(row.rows[0]?.end_reason).toBe("owner_denied");
    const audits = await server.db.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE object_type='session' AND object_id=$1",
      [sessionId],
    );
    expect(audits.rows.map((entry) => entry.action)).toContain("session.shadow_stopped_by_owner");
  });

  it("stops observation when the owner disconnects and refuses a new shadow", async () => {
    const pending = await admin.post<SessionShadowTicket>(`/api/v1/admin/sessions/${sessionId}/shadow`, {});
    expect(pending.status, JSON.stringify(pending.data)).toBe(201);
    const request = waitForMessage(ownerSocket, (message) => message.type === "shadow.request");
    const observer = new WebSocket(
      `${server.baseUrl.replace(/^http/, "ws")}/ws/session/${sessionId}`,
      [`npv1.${pending.data.ticket}`],
    );
    const requestMessage = await request;
    if (requestMessage.type !== "shadow.request") throw new Error("unreachable");
    ownerSocket.send(
      JSON.stringify({ type: "shadow.consent", observerId: requestMessage.observerId, approve: true }),
    );
    await waitForMessage(observer, (message) => message.type === "ready");

    const observerClosed = waitForClose(observer);
    const ownerClosed = waitForClose(ownerSocket);
    ownerSocket.close();
    await ownerClosed;
    const close = await observerClosed;
    expect(close.code).toBe(4000);
    expect(close.reason).toBe("owner_disconnected");
    await delay(150);

    const row = await server.db.query<{ ended_at: Date | null; end_reason: string | null }>(
      "SELECT ended_at, end_reason FROM session_observers WHERE id=$1",
      [pending.data.observerId],
    );
    expect(row.rows[0]?.ended_at).not.toBeNull();
    expect(row.rows[0]?.end_reason).toBe("owner_disconnected");

    const noOwner = await admin.post<{ error?: { code?: string } }>(`/api/v1/admin/sessions/${sessionId}/shadow`, {});
    expect(noOwner.status).toBe(409);
    expect(noOwner.data.error?.code).toBe("OWNER_NOT_CONNECTED");
  });
});
