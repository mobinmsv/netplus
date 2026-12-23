import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";

describe("application PATCH preserves unspecified security fields", () => {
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

  it("does not re-enable, unschedule, or reset policy when only the name changes", async () => {
    const created = await admin.post<{ id: string }>("/api/v1/admin/applications", {
      name: "Patch Safety App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      enabled: true,
      instanceLimit: 1,
      sessionTimeoutSeconds: 7200,
      idleTimeoutSeconds: 600,
      reuseSessions: true,
      policy: { clipboard: "disabled", printing: false, captureMode: "window" },
      schedule: { days: [1, 2, 3], start: "09:00", end: "17:00", timezone: "Asia/Tehran" },
    });
    expect(created.status, JSON.stringify(created.data)).toBe(201);

    const patched = await admin.patch(`/api/v1/admin/applications/${created.data.id}`, { name: "Patch Safety App Renamed" });
    expect(patched.status).toBe(200);

    const result = await admin.get<{
      application: {
        name: string;
        enabled: boolean;
        instance_limit: number;
        session_timeout_seconds: number;
        idle_timeout_seconds: number;
        reuse_sessions: boolean;
        policy: { clipboard: string; printing: boolean; captureMode: string };
        schedule: { days: number[]; start: string; end: string; timezone: string } | null;
      };
    }>(`/api/v1/admin/applications/${created.data.id}`);
    expect(result.status).toBe(200);
    const app = result.data.application;
    expect(app.name).toBe("Patch Safety App Renamed");
    expect(app.enabled).toBe(true);
    expect(app.instance_limit).toBe(1);
    expect(app.session_timeout_seconds).toBe(7200);
    expect(app.idle_timeout_seconds).toBe(600);
    expect(app.reuse_sessions).toBe(true);
    expect(app.policy.clipboard).toBe("disabled");
    expect(app.policy.printing).toBe(false);
    expect(app.policy.captureMode).toBe("window");
    expect(app.schedule).toMatchObject({ days: [1, 2, 3], start: "09:00", end: "17:00" });
  });

  it("rejects changing a desktop entry to an application without an executable path", async () => {
    const desktop = await admin.post<{ id: string }>("/api/v1/admin/applications", {
      name: "Desktop Entry",
      kind: "desktop",
      executablePath: "",
    });
    expect(desktop.status).toBe(201);

    const invalid = await admin.patch(`/api/v1/admin/applications/${desktop.data.id}`, { kind: "application" });
    expect(invalid.status).toBe(400);
  });
});
