import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestServer,
  createUserViaAdmin,
  type TestServer,
} from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";

const PASSWORD = "Network!Plan2026";

interface SettingsBody {
  bindMode: "loopback" | "lan";
  httpPort: number;
  tlsPort: number | null;
  publicOrigin: string;
  firewallOptIn: boolean;
}

interface SettingsResponse {
  settings: SettingsBody & {
    updatedAt: string | null;
    updatedBy: string | null;
  };
  configured: boolean;
  apply: { available: boolean; target: { kind: string; path: string } | null };
  firewall: { managedByApi: boolean; note: string };
}

interface ErrorBody {
  error: { code: string; message: string };
}

const valid: SettingsBody = {
  bindMode: "lan",
  httpPort: 8443,
  tlsPort: 9443,
  publicOrigin: "https://remote.example.com",
  firewallOptIn: true,
};

describe("admin network settings", () => {
  let server: TestServer;
  let admin: TestClient;
  let viewer: TestClient;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect(
      (await admin.login(server.adminUsername, server.adminPassword)).status,
    ).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>(
      "/api/v1/admin/roles",
    );
    const userRole = roles.data.roles.find((role) => role.key === "user");
    expect(userRole).toBeTruthy();
    await createUserViaAdmin(admin, {
      email: "network-viewer@test.local",
      displayName: "Network Viewer",
      roleId: userRole!.id,
      password: PASSWORD,
    });
    viewer = new TestClient(server.baseUrl);
    expect(
      (await viewer.login("network-viewer@test.local", PASSWORD)).status,
    ).toBe(200);
  });

  afterAll(async () => {
    await server?.close();
  });

  it("reports environment defaults and no apply adapter", async () => {
    const result = await admin.get<SettingsResponse>(
      "/api/v1/admin/network-settings",
    );
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    expect(result.data.configured).toBe(false);
    expect(result.data.settings.bindMode).toBe("loopback");
    expect(result.data.settings.httpPort).toBe(8080);
    expect(result.data.settings.tlsPort).toBeNull();
    expect(result.data.settings.publicOrigin).toBe("http://127.0.0.1:5173");
    expect(result.data.settings.firewallOptIn).toBe(false);
    expect(result.data.apply).toEqual({ available: false, target: null });
    expect(result.data.firewall.managedByApi).toBe(false);
  });

  it("requires settings.read/settings.write and CSRF", async () => {
    const read = await viewer.get<ErrorBody>("/api/v1/admin/network-settings");
    expect(read.status).toBe(403);
    expect(read.data.error.code).toBe("PERMISSION_DENIED");

    const write = await viewer.put<ErrorBody>(
      "/api/v1/admin/network-settings",
      valid,
    );
    expect(write.status).toBe(403);

    const csrf = await admin.put<ErrorBody>(
      "/api/v1/admin/network-settings",
      valid,
      false,
    );
    expect(csrf.status).toBe(403);
    expect(csrf.data.error.code).toBe("CSRF_INVALID");

    const applyCsrf = await admin.post<ErrorBody>(
      "/api/v1/admin/network-settings/apply",
      {},
      false,
    );
    expect(applyCsrf.status).toBe(403);
    expect(applyCsrf.data.error.code).toBe("CSRF_INVALID");
  });

  it("rejects invalid plans with deterministic codes", async () => {
    const conflict = await admin.put<ErrorBody>(
      "/api/v1/admin/network-settings",
      { ...valid, tlsPort: 8443 },
    );
    expect(conflict.status).toBe(400);
    expect(conflict.data.error.code).toBe("NETWORK_PORT_CONFLICT");

    const mismatch = await admin.put<ErrorBody>(
      "/api/v1/admin/network-settings",
      {
        ...valid,
        bindMode: "lan",
        publicOrigin: "http://localhost:8443",
      },
    );
    expect(mismatch.status).toBe(400);
    expect(mismatch.data.error.code).toBe("NETWORK_ORIGIN_LOOPBACK_MISMATCH");

    const credentials = await admin.put<ErrorBody>(
      "/api/v1/admin/network-settings",
      {
        ...valid,
        publicOrigin: "https://user:secret@remote.example.com",
      },
    );
    expect(credentials.status).toBe(400);
    expect(credentials.data.error.code).toBe("NETWORK_ORIGIN_CREDENTIALS");
  });

  it("persists a valid plan and audits before/after", async () => {
    const saved = await admin.put<{ saved: boolean; settings: SettingsBody }>(
      "/api/v1/admin/network-settings",
      valid,
    );
    expect(saved.status, JSON.stringify(saved.data)).toBe(200);
    expect(saved.data.settings).toMatchObject(valid);

    const read = await admin.get<SettingsResponse>(
      "/api/v1/admin/network-settings",
    );
    expect(read.status).toBe(200);
    expect(read.data.configured).toBe(true);
    expect(read.data.settings).toMatchObject(valid);
    expect(read.data.settings.updatedBy).toBe(server.adminUsername);
    expect(read.data.settings.updatedAt).toBeTruthy();

    const audit = await server.db.query<{
      action: string;
      detail: { before: SettingsBody; after: SettingsBody };
    }>(
      `SELECT action, detail FROM audit_events
        WHERE org_id=$1 AND action='admin.network_settings_updated'
        ORDER BY created_at DESC LIMIT 1`,
      [server.orgId],
    );
    expect(audit.rows[0]).toBeTruthy();
    expect(audit.rows[0]!.detail.before.bindMode).toBe("loopback");
    expect(audit.rows[0]!.detail.after).toMatchObject(valid);
  });

  it("fails closed on apply without an adapter, audits it, and does not pretend it applied", async () => {
    const apply = await admin.post<ErrorBody>(
      "/api/v1/admin/network-settings/apply",
      {},
    );
    expect(apply.status).toBe(503);
    expect(apply.data.error.code).toBe("NETWORK_APPLY_UNAVAILABLE");

    const audit = await server.db.query<{
      severity: string;
      detail: { code: string };
    }>(
      `SELECT severity, detail FROM audit_events
        WHERE org_id=$1 AND action='admin.network_settings_apply_failed'
        ORDER BY created_at DESC LIMIT 1`,
      [server.orgId],
    );
    expect(audit.rows[0]?.severity).toBe("warning");
    expect(audit.rows[0]?.detail.code).toBe("NETWORK_APPLY_UNAVAILABLE");

    const read = await admin.get<SettingsResponse>(
      "/api/v1/admin/network-settings",
    );
    expect(read.data.settings).toMatchObject(valid);
  });
});
