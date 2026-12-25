import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";

const CAPABILITIES = {
  capture: ["window", "desktop"],
  codecs: ["jpeg", "webp"],
  maxFps: 60,
  input: true,
  clipboard: true,
  fileTransfer: true,
};

describe("one-click host pairing", () => {
  let server: TestServer;
  let admin: TestClient;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
  });

  afterAll(async () => {
    await server?.close();
  });

  it("starts pending, requires approval, and returns the host identity", async () => {
    const { publicKey } = generateKeyPairSync("ed25519");
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const started = await new TestClient(server.baseUrl).post<{
      pairingId: string;
      secret: string;
      approveUrl: string;
    }>("/api/v1/hosts/pair/start", {
      name: "PAIRING-TEST",
      hostname: "pairing-test-host",
      os: "Windows Test",
      version: "0.1.0",
      publicKeyPem,
      capabilities: CAPABILITIES,
    }, false);
    expect(started.status, JSON.stringify(started.data)).toBe(201);
    expect(started.data.approveUrl).toContain(`/pair/${started.data.pairingId}`);

    const pending = await new TestClient(server.baseUrl).get(
      `/api/v1/hosts/pair/status?id=${started.data.pairingId}&secret=${encodeURIComponent(started.data.secret)}`,
    );
    expect(pending.status).toBe(200);
    expect((pending.data as { status: string }).status).toBe("pending");

    // F-020: host credential minting requires a fresh step-up.
    const blocked = await admin.post(`/api/v1/admin/host-pairings/${started.data.pairingId}/approve`, {});
    expect(blocked.status).toBe(403);
    expect((blocked.data as { error?: { code?: string } }).error?.code).toBe("STEP_UP_REQUIRED");
    expect((await admin.post("/api/v1/auth/reauth", { password: server.adminPassword })).status).toBe(200);

    const approved = await admin.post<{ hostId: string }>(
      `/api/v1/admin/host-pairings/${started.data.pairingId}/approve`,
      {},
    );
    expect(approved.status, JSON.stringify(approved.data)).toBe(201);
    expect(approved.data.hostId).toMatch(/^[0-9a-f-]{36}$/);

    const status = await new TestClient(server.baseUrl).get<{
      status: string;
      hostId: string;
      controlPublicKey: string;
    }>(`/api/v1/hosts/pair/status?id=${started.data.pairingId}&secret=${encodeURIComponent(started.data.secret)}`);
    expect(status.status).toBe(200);
    expect(status.data.status).toBe("approved");
    expect(status.data.hostId).toBe(approved.data.hostId);
    expect(status.data.controlPublicKey.length).toBeGreaterThan(50);

    const host = await server.db.query("SELECT name, hostname, org_id FROM hosts WHERE id=$1", [approved.data.hostId]);
    expect(host.rows[0]).toMatchObject({ name: "PAIRING-TEST", hostname: "pairing-test-host" });
  });

  it("always records an administrator-approved pairing as an organization host", async () => {
    const { publicKey } = generateKeyPairSync("ed25519");
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const started = await new TestClient(server.baseUrl).post<{ pairingId: string }>(
      "/api/v1/hosts/pair/start",
      {
        name: "ADMIN-ORG-PC",
        hostname: `admin-org-${Date.now()}`,
        os: "Windows 11 Test",
        version: "0.1.0",
        publicKeyPem,
        capabilities: CAPABILITIES,
      },
      false,
    );
    expect(started.status, JSON.stringify(started.data)).toBe(201);
    if ((await admin.stepUp(server.adminPassword)).status !== 200) {
      // A fresh step-up earlier in this file may already satisfy the window.
      expect((await admin.post("/api/v1/auth/reauth", { password: server.adminPassword })).status).toBe(200);
    }
    const approved = await admin.post<{ scope: string; ownerUserId: string | null; hostId: string }>(
      `/api/v1/host-pairings/${started.data.pairingId}/approve`,
      { scope: "personal" },
    );
    expect(approved.status, JSON.stringify(approved.data)).toBe(201);
    expect(approved.data.scope).toBe("organization");
    expect(approved.data.ownerUserId).toBeNull();
    const row = await server.db.query<{ owner_user_id: string | null }>(
      "SELECT owner_user_id FROM hosts WHERE id=$1",
      [approved.data.hostId],
    );
    expect(row.rows[0]?.owner_user_id).toBeNull();
  });

  it("rejects a status poll with a wrong secret", async () => {
    const { publicKey } = generateKeyPairSync("ed25519");
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const started = await new TestClient(server.baseUrl).post<{ pairingId: string }>(
      "/api/v1/hosts/pair/start",
      {
        name: "PAIRING-SECRET",
        hostname: "pairing-secret-host",
        os: "Windows Test",
        version: "0.1.0",
        publicKeyPem,
        capabilities: CAPABILITIES,
      },
      false,
    );
    const wrong = await new TestClient(server.baseUrl).get(
      `/api/v1/hosts/pair/status?id=${started.data.pairingId}&secret=${"x".repeat(43)}`,
    );
    expect(wrong.status).toBe(404);
  });

  it("replaces the existing host record for the same hostname", async () => {
    const org = await server.db.query<{ org_id: string }>("SELECT org_id FROM users LIMIT 1");
    const oldKey = generateKeyPairSync("ed25519").publicKey
      .export({ type: "spki", format: "pem" })
      .toString();
    const existing = await server.db.query<{ id: string }>(
      `INSERT INTO hosts (org_id, name, hostname, os, version, public_key_pem)
       VALUES ($1,'OLD','replace-host','Windows','0.1.0',$2) RETURNING id`,
      [org.rows[0]!.org_id, oldKey],
    );

    const { publicKey } = generateKeyPairSync("ed25519");
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const started = await new TestClient(server.baseUrl).post<{ pairingId: string }>(
      "/api/v1/hosts/pair/start",
      {
        name: "REPLACED",
        hostname: "replace-host",
        os: "Windows Test",
        version: "0.1.0",
        publicKeyPem,
        capabilities: CAPABILITIES,
      },
      false,
    );
    expect(started.status, JSON.stringify(started.data)).toBe(201);

    // The previous test re-authenticated, so the step-up window is still fresh.
    const approved = await admin.post<{ hostId: string }>(
      `/api/v1/admin/host-pairings/${started.data.pairingId}/approve`,
      {},
    );
    expect(approved.status, JSON.stringify(approved.data)).toBe(201);
    expect(approved.data.hostId).toBe(existing.rows[0]!.id);

    const rows = await server.db.query<{ name: string; public_key_pem: string }>(
      "SELECT name, public_key_pem FROM hosts WHERE hostname='replace-host'",
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ name: "REPLACED", public_key_pem: publicKeyPem });
  });
});
