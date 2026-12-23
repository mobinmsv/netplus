import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";

const PASSWORD = "Brand!Pass2026";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";

interface ErrorBody {
  error: { code: string; message: string };
}

interface BrandingBody {
  branding: {
    organizationName: string;
    logoUrl: string;
    primaryColor: string;
    theme: string;
    defaultLocale: string;
    announcement: string;
    footerText: string;
    footerUrl: string;
    footerLogoUrl: string;
    loginTitle: string;
    copyrightText: string;
  };
}

describe("branding, custom-domain settings and the role editor", () => {
  let server: TestServer;
  let admin: TestClient;
  let viewer: TestClient;
  let viewerId: string;

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    viewerId = await createUserViaAdmin(admin, {
      email: "brand.viewer@test.local",
      displayName: "Brand Viewer",
      roleId: userRole.id,
      password: PASSWORD,
    });
    viewer = new TestClient(server.baseUrl);
    expect((await viewer.login("brand.viewer@test.local", PASSWORD)).status).toBe(200);
  });

  afterAll(async () => {
    await server.close();
  });

  it("lets an authorized administrator update branding and validates image URLs", async () => {
    const invalid = await admin.patch<ErrorBody>("/api/v1/admin/settings", {
      logoUrl: "javascript:alert(1)",
    });
    expect(invalid.status).toBe(400);
    expect(invalid.data.error.code).toBe("BAD_REQUEST");

    const svg = await admin.patch<ErrorBody>("/api/v1/admin/settings", {
      logoUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    });
    expect(svg.status).toBe(400);

    const saved = await admin.patch("/api/v1/admin/settings", {
      organizationName: "NetPlus Brand Test",
      logoUrl: PNG,
      primaryColor: "#123456",
      theme: "light",
      defaultLocale: "en",
      announcement: "Maintenance <b>notice</b>",
      footerText: "Status",
      footerUrl: "https://example.com/status",
      footerLogoUrl: "https://example.com/logo.png",
      loginTitle: "Sign in",
      loginSubtitle: "Use your corporate account",
      bootTitle: "Starting",
      bootSubtitle: "Please wait",
      copyrightText: "Example Corp",
    });
    expect(saved.status, JSON.stringify(saved.data)).toBe(200);

    const publicBranding = await new TestClient(server.baseUrl).get<BrandingBody>("/api/v1/public/branding");
    expect(publicBranding.status).toBe(200);
    expect(publicBranding.data.branding).toMatchObject({
      organizationName: "NetPlus Brand Test",
      logoUrl: PNG,
      primaryColor: "#123456",
      theme: "light",
      defaultLocale: "en",
      footerText: "Status",
      footerUrl: "https://example.com/status",
      footerLogoUrl: "https://example.com/logo.png",
      loginTitle: "Sign in",
      copyrightText: "Example Corp",
    });

    const audit = await server.db.query<{ detail: { fields?: string[] } }>(
      "SELECT detail FROM audit_events WHERE action='settings.updated' ORDER BY created_at DESC LIMIT 1",
    );
    expect(audit.rows[0]?.detail.fields).toEqual(expect.arrayContaining(["organizationName", "logoUrl", "primaryColor"]));
    expect(JSON.stringify(audit.rows[0]?.detail)).not.toContain("NetPlus Brand Test");
  });

  it("enforces settings permissions on the backend, not just in the React UI", async () => {
    const read = await viewer.get<ErrorBody>("/api/v1/admin/settings");
    expect(read.status).toBe(403);
    const write = await viewer.patch<ErrorBody>("/api/v1/admin/settings", { organizationName: "Nope" });
    expect(write.status).toBe(403);
    expect(write.data.error.code).toBe("PERMISSION_DENIED");
  });

  it("creates, edits and deletes a custom role with audit, and refuses system-role changes", async () => {
    const created = await admin.post<{ id: string }>("/api/v1/admin/roles", {
      key: "brand_reader",
      name: "Brand Reader",
      description: "Read applications",
      permissions: ["applications.read"],
    });
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    const roleId = created.data.id;

    const invalid = await admin.post<ErrorBody>("/api/v1/admin/roles", {
      key: "bad_reader",
      name: "Bad",
      permissions: ["not.a.permission"],
    });
    expect(invalid.status).toBe(400);

    const updated = await admin.patch(`/api/v1/admin/roles/${roleId}`, {
      name: "Brand Reader Updated",
      description: "Read applications and reports",
      permissions: ["applications.read", "reports.read"],
    });
    expect(updated.status).toBe(200);

    const assigned = await admin.patch(`/api/v1/admin/users/${viewerId}`, { roleId });
    expect(assigned.status, JSON.stringify(assigned.data)).toBe(200);

    const inherited = await viewer.get("/api/v1/admin/applications");
    expect(inherited.status).toBe(200);
    const settings = await viewer.get<ErrorBody>("/api/v1/admin/settings");
    expect(settings.status).toBe(403);

    const inUse = await admin.delete<ErrorBody>(`/api/v1/admin/roles/${roleId}`);
    expect(inUse.status).toBe(409);
    expect((inUse.data as unknown as ErrorBody).error.code).toBe("ROLE_IN_USE");

    const roles = await admin.get<{ roles: { id: string; key: string; is_system: boolean }[] }>("/api/v1/admin/roles");
    const systemRole = roles.data.roles.find((role) => role.is_system)!;
    const systemPatch = await admin.patch<ErrorBody>(`/api/v1/admin/roles/${systemRole.id}`, { name: "Changed" });
    expect(systemPatch.status).toBe(409);
    expect((systemPatch.data as unknown as ErrorBody).error.code).toBe("SYSTEM_ROLE");
    const systemDelete = await admin.delete<ErrorBody>(`/api/v1/admin/roles/${systemRole.id}`);
    expect(systemDelete.status).toBe(409);

    const createdAgain = await admin.post<{ id: string }>("/api/v1/admin/roles", {
      key: "temporary_role",
      name: "Temporary",
      permissions: [],
    });
    expect(createdAgain.status).toBe(201);
    const deleted = await admin.delete(`/api/v1/admin/roles/${createdAgain.data.id}`);
    expect(deleted.status).toBe(200);

    const audit = await server.db.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE object_type='role' ORDER BY created_at ASC",
    );
    const actions = audit.rows.map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(["role.created", "role.updated", "role.deleted"]));
  });
});
