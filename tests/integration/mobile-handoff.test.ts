import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeAgent } from "../helpers/fake-agent.js";
import { TestClient } from "../helpers/http.js";
import { assign, createApplication, createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { sha256Hex } from "../../apps/api/src/lib/crypto.js";

const OWNER_PASSWORD = "Owner!Pass2026";
const OTHER_PASSWORD = "Other!Pass2026";
const GENERIC_MESSAGE = "پیوند انتقال نشست معتبر نیست";

async function waitUntil<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`condition not met within ${timeoutMs}ms`);
}

describe("secure QR/mobile session handoff", () => {
  let server: TestServer;
  let admin: TestClient;
  let owner: TestClient;
  let ownerPhone: TestClient;
  let other: TestClient;
  let agent: FakeAgent;
  let sessionId = "";
  const rawTokens: string[] = [];

  const countAuthSessions = async (): Promise<number> => {
    const row = await server.db.query<{ count: string }>("SELECT count(*)::text AS count FROM auth_sessions");
    return Number(row.rows[0]?.count ?? 0);
  };

  const mint = async (client: TestClient = owner, targetSessionId = sessionId): Promise<string> => {
    const result = await client.post<{ url: string; expiresAt: string }>(
      `/api/v1/portal/sessions/${targetSessionId}/handoff`,
      {},
    );
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    const token = result.data.url.split("#")[1] ?? "";
    rawTokens.push(token);
    return token;
  };

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;

    const ownerId = await createUserViaAdmin(admin, {
      email: "handoff.owner@test.local",
      displayName: "صاحب نشست",
      roleId: userRole.id,
      password: OWNER_PASSWORD,
    });
    await createUserViaAdmin(admin, {
      email: "handoff.other@test.local",
      displayName: "کاربر دیگر",
      roleId: userRole.id,
      password: OTHER_PASSWORD,
    });

    const applicationId = await createApplication(admin, {
      name: "Handoff App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
    });
    await assign(admin, applicationId, "user", ownerId);

    owner = new TestClient(server.baseUrl);
    expect((await owner.login("handoff.owner@test.local", OWNER_PASSWORD)).status).toBe(200);

    other = new TestClient(server.baseUrl);
    expect((await other.login("handoff.other@test.local", OTHER_PASSWORD)).status).toBe(200);

    agent = await FakeAgent.enroll(admin, server.baseUrl);
    await waitUntil(async () => {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      return hosts.data.hosts.some((host) => host.id === agent.hostId && host.online);
    });

    const launch = await owner.post<{ sessionId: string }>(`/api/v1/__test/legacy/portal/applications/${applicationId}/launch`, {});
    expect(launch.status, JSON.stringify(launch.data)).toBe(201);
    sessionId = launch.data.sessionId;
    await agent.waitForLaunch(5000, 0);
    await waitUntil(async () => {
      const sessions = await owner.get<{ sessions: { id: string; status: string }[] }>("/api/v1/portal/sessions");
      return sessions.data.sessions.some((session) => session.id === sessionId && session.status === "running");
    });

    // A second, independent browser session for the same user: this is the
    // phone that signs in normally and only then redeems the handoff.
    ownerPhone = new TestClient(server.baseUrl);
    expect((await ownerPhone.login("handoff.owner@test.local", OWNER_PASSWORD)).status).toBe(200);
  });

  afterAll(async () => {
    if (agent) await agent.close();
    await server?.close();
  });

  it("mints a fragment URL, stores only the hash, and creates no session or cookie", async () => {
    const sessionsBefore = await countAuthSessions();
    const cookieBefore = owner.cookie;

    const result = await owner.post<{ url: string; expiresAt: string }>(
      `/api/v1/portal/sessions/${sessionId}/handoff`,
      {},
    );
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(result.headers.getSetCookie()).toEqual([]);
    expect(owner.cookie).toBe(cookieBefore);
    expect(await countAuthSessions()).toBe(sessionsBefore);

    const url = result.data.url;
    expect(url.startsWith(`${server.config.PUBLIC_ORIGIN}/handoff#`)).toBe(true);
    expect(url).not.toContain("?");
    const token = url.split("#")[1] ?? "";
    rawTokens.push(token);
    expect(token).toMatch(/^nph1\.[A-Za-z0-9_-]{43}$/);

    const rows = await server.db.query<{ token_hash: string; used_at: Date | null; expires_at: Date }>(
      "SELECT token_hash, used_at, expires_at FROM session_handoffs WHERE token_hash=$1",
      [sha256Hex(token)],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.token_hash).toBe(sha256Hex(token));
    expect(rows.rows[0]?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows.rows[0]?.used_at).toBeNull();
    expect(rows.rows[0]?.token_hash).not.toContain(token);

    const ttl = new Date(result.data.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(115_000);
    expect(ttl).toBeLessThanOrEqual(120_000);

    const audit = await server.db.query<{ detail: string }>(
      "SELECT detail::text AS detail FROM audit_events WHERE action='session.handoff_created' AND object_id=$1",
      [sessionId],
    );
    expect(audit.rows.length).toBeGreaterThan(0);
    expect(audit.rows.at(-1)?.detail ?? "").not.toContain(token);
  });

  it("revokes the previous unused token when a new QR is generated", async () => {
    const first = await mint();
    const second = await mint();

    const stale = await ownerPhone.post<{ error: { code: string; message: string } }>(
      "/api/v1/portal/handoffs/redeem",
      { token: first },
    );
    expect(stale.status).toBe(404);
    expect(stale.data.error.code).toBe("NOT_FOUND");

    const fresh = await ownerPhone.post<{ sessionId: string; wsToken: string }>(
      "/api/v1/portal/handoffs/redeem",
      { token: second },
    );
    expect(fresh.status, JSON.stringify(fresh.data)).toBe(200);
    expect(fresh.data.sessionId).toBe(sessionId);
  });

  it("redeems exactly once, returns a wsToken, and creates no session cookie", async () => {
    const token = await mint();
    const sessionsBefore = await countAuthSessions();
    const cookieBefore = ownerPhone.cookie;

    const redeemed = await ownerPhone.post<{ sessionId: string; wsToken: string; expiresAt: string }>(
      "/api/v1/portal/handoffs/redeem",
      { token },
    );
    expect(redeemed.status, JSON.stringify(redeemed.data)).toBe(200);
    expect(redeemed.headers.get("cache-control")).toBe("no-store");
    expect(redeemed.data.sessionId).toBe(sessionId);
    expect(redeemed.data.wsToken).toMatch(/^np1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(redeemed.headers.getSetCookie()).toEqual([]);
    expect(ownerPhone.cookie).toBe(cookieBefore);
    expect(await countAuthSessions()).toBe(sessionsBefore);

    const row = await server.db.query<{ used_at: Date | null; redeemed_ip: string | null }>(
      "SELECT used_at, redeemed_ip FROM session_handoffs WHERE token_hash=$1",
      [sha256Hex(token)],
    );
    expect(row.rows[0]?.used_at).not.toBeNull();
    expect(row.rows[0]?.redeemed_ip).toBeTruthy();

    const redeemedAudit = await server.db.query<{ detail: string }>(
      "SELECT detail::text AS detail FROM audit_events WHERE action='session.handoff_redeemed' AND object_id=$1",
      [sessionId],
    );
    expect(redeemedAudit.rows.length).toBeGreaterThan(0);
    expect(redeemedAudit.rows.at(-1)?.detail ?? "").not.toContain(token);

    const again = await ownerPhone.post<{ error: { code: string; message: string } }>(
      "/api/v1/portal/handoffs/redeem",
      { token },
    );
    expect(again.status).toBe(404);
    expect(again.data.error.code).toBe("NOT_FOUND");
    expect(again.data.error.message).toBe(GENERIC_MESSAGE);
    expect(again.data.error.message).not.toMatch(/expired|used|منقضی|استفاده/i);

    const rejected = await server.db.query<{ detail: string }>(
      "SELECT detail::text AS detail FROM audit_events WHERE action='session.handoff_rejected'",
    );
    expect(rejected.rows.length).toBeGreaterThan(0);
    expect(rejected.rows.at(-1)?.detail ?? "").not.toContain(token);
  });

  it("allows exactly one of two concurrent redemptions", async () => {
    const token = await mint();
    const [first, second] = await Promise.all([
      owner.post<{ sessionId: string }>("/api/v1/portal/handoffs/redeem", { token }),
      ownerPhone.post<{ sessionId: string }>("/api/v1/portal/handoffs/redeem", { token }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 404]);
  });

  it("rejects an expired token with the same generic response", async () => {
    const token = await mint();
    await server.db.query("UPDATE session_handoffs SET expires_at = now() - interval '1 second' WHERE token_hash=$1", [
      sha256Hex(token),
    ]);

    const expired = await ownerPhone.post<{ error: { code: string; message: string } }>(
      "/api/v1/portal/handoffs/redeem",
      { token },
    );
    expect(expired.status).toBe(404);
    expect(expired.data.error.code).toBe("NOT_FOUND");
    expect(expired.data.error.message).toBe(GENERIC_MESSAGE);

    const unknown = await ownerPhone.post<{ error: { code: string; message: string } }>(
      "/api/v1/portal/handoffs/redeem",
      { token: "nph1.unknown" },
    );
    expect(unknown.status).toBe(404);
    expect(unknown.data.error.code).toBe(expired.data.error.code);
    expect(unknown.data.error.message).toBe(expired.data.error.message);
  });

  it("rejects another user without burning the owner's token", async () => {
    const token = await mint();

    const denied = await other.post<{ error: { code: string; message: string } }>(
      "/api/v1/portal/handoffs/redeem",
      { token },
    );
    expect(denied.status).toBe(404);
    expect(denied.data.error.code).toBe("NOT_FOUND");
    expect(denied.data.error.message).toBe(GENERIC_MESSAGE);

    const unchanged = await server.db.query<{ used_at: Date | null }>(
      "SELECT used_at FROM session_handoffs WHERE token_hash=$1",
      [sha256Hex(token)],
    );
    expect(unchanged.rows[0]?.used_at).toBeNull();

    const stillValid = await ownerPhone.post<{ sessionId: string; wsToken: string }>(
      "/api/v1/portal/handoffs/redeem",
      { token },
    );
    expect(stillValid.status, JSON.stringify(stillValid.data)).toBe(200);
    expect(stillValid.data.sessionId).toBe(sessionId);
  });

  it("requires CSRF for mint and redeem, and authentication for redeem", async () => {
    const sessionsBefore = await countAuthSessions();
    const handoffsBefore = await server.db.query<{ count: string }>("SELECT count(*)::text AS count FROM session_handoffs");

    const mintWithoutCsrf = await owner.request(`/api/v1/portal/sessions/${sessionId}/handoff`, {
      method: "POST",
      body: {},
      csrf: false,
    });
    expect(mintWithoutCsrf.status).toBe(403);
    expect((mintWithoutCsrf.data as { error?: { code?: string } }).error?.code).toBe("CSRF_INVALID");

    const handoffsAfter = await server.db.query<{ count: string }>("SELECT count(*)::text AS count FROM session_handoffs");
    expect(handoffsAfter.rows[0]?.count).toBe(handoffsBefore.rows[0]?.count);

    const token = await mint();
    const redeemWithoutCsrf = await ownerPhone.request("/api/v1/portal/handoffs/redeem", {
      method: "POST",
      body: { token },
      csrf: false,
    });
    expect(redeemWithoutCsrf.status).toBe(403);
    expect((redeemWithoutCsrf.data as { error?: { code?: string } }).error?.code).toBe("CSRF_INVALID");

    const anonymous = new TestClient(server.baseUrl);
    const anonymousRedeem = await anonymous.post("/api/v1/portal/handoffs/redeem", { token });
    expect(anonymousRedeem.status).toBe(401);

    const row = await server.db.query<{ used_at: Date | null }>(
      "SELECT used_at FROM session_handoffs WHERE token_hash=$1",
      [sha256Hex(token)],
    );
    expect(row.rows[0]?.used_at).toBeNull();

    const redeemed = await ownerPhone.post<{ sessionId: string; wsToken: string }>(
      "/api/v1/portal/handoffs/redeem",
      { token },
    );
    expect(redeemed.status, JSON.stringify(redeemed.data)).toBe(200);
    expect(redeemed.data.sessionId).toBe(sessionId);
    expect(await countAuthSessions()).toBe(sessionsBefore);
  });

  it("refuses to mint a handoff for another user's session", async () => {
    const before = await server.db.query<{ count: string }>("SELECT count(*)::text AS count FROM session_handoffs");
    const denied = await other.post(`/api/v1/portal/sessions/${sessionId}/handoff`, {});
    expect(denied.status).toBe(404);
    const after = await server.db.query<{ count: string }>("SELECT count(*)::text AS count FROM session_handoffs");
    expect(after.rows[0]?.count).toBe(before.rows[0]?.count);
  });

  it("audits all handoff outcomes without storing a token", async () => {
    const events = await server.db.query<{ action: string; detail: string }>(
      "SELECT action, detail::text AS detail FROM audit_events WHERE action LIKE 'session.handoff_%'",
    );
    const actions = new Set(events.rows.map((row) => row.action));
    expect(actions.has("session.handoff_created")).toBe(true);
    expect(actions.has("session.handoff_redeemed")).toBe(true);
    expect(actions.has("session.handoff_rejected")).toBe(true);
    for (const row of events.rows) {
      for (const token of rawTokens) expect(row.detail).not.toContain(token);
    }
  });
});
