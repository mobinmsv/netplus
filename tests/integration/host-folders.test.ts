import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, open, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOST_FOLDER_READ_MAX_BYTES } from "@netplus/shared";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FakeAgent } from "../helpers/fake-agent.js";

const PASSWORD = "Host!Folder2026";

interface PortalGrant {
  id: string;
  label: string;
  access: "read" | "write";
  createdAt: string;
}
interface AdminGrant extends PortalGrant {
  userId: string;
  userUsername: string;
  rootPath: string;
}
interface Entry {
  name: string;
  type: "file" | "directory";
  size: number | null;
  modifiedAt: string;
}
interface Listing {
  path: string;
  entries: Entry[];
  truncated: boolean;
}

describe.skipIf(process.platform !== "win32")("host folder grants: admin grant and portal read", () => {
  let server: TestServer;
  let base: string;
  let root: string;
  let outside: string;
  let admin: TestClient;
  let user: TestClient;
  let userId: string;
  let otherUser: TestClient;
  let grantId: string;

  const entriesPath = (id: string, path?: string) =>
    `/api/v1/portal/host-folders/${id}/entries${path === undefined ? "" : `?path=${encodeURIComponent(path)}`}`;
  const filePath = (id: string, path: string) =>
    `/api/v1/portal/host-folders/${id}/file?path=${encodeURIComponent(path)}`;

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), "netplus-host-folders-int-"));
    root = join(base, "grant-root");
    outside = join(base, "outside");
    await mkdir(join(root, "sub"), { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(join(root, "hello.txt"), "hello from the host\n");
    await writeFile(join(root, "sub", "nested.txt"), "nested host file\n");
    await writeFile(join(outside, "secret.txt"), "outside secret\n");
    await symlink(outside, join(root, "escape"), "junction");

    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);

    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!.id;

    userId = await createUserViaAdmin(admin, {
      email: "host-reader@netplus.test",
      displayName: "Host Reader",
      roleId: userRole,
      password: PASSWORD,
    });
    user = new TestClient(server.baseUrl);
    expect((await user.login("host-reader@netplus.test", PASSWORD)).status).toBe(200);

    await createUserViaAdmin(admin, {
      email: "other-reader@netplus.test",
      displayName: "Other Reader",
      roleId: userRole,
      password: PASSWORD,
    });
    otherUser = new TestClient(server.baseUrl);
    expect((await otherUser.login("other-reader@netplus.test", PASSWORD)).status).toBe(200);

    const created = await admin.post<{ grant: AdminGrant }>("/api/v1/admin/host-folders", {
      userId,
      label: "Host Docs",
      rootPath: root,
      access: "read",
    });
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    grantId = created.data.grant.id;
    expect(created.data.grant.rootPath).toBe(await realpath(root));
    expect(created.data.grant.userUsername).toBe("host-reader");

    // Sparse file just over the read cap; truncate avoids writing 10 MB.
    const handle = await open(join(root, "too-big.bin"), "w");
    await handle.truncate(HOST_FOLDER_READ_MAX_BYTES + 1);
    await handle.close();
  });

  afterAll(async () => {
    await server?.close();
    await rm(base, { recursive: true, force: true }).catch(() => undefined);
  });

  it("shows the grant to its user without leaking the host path", async () => {
    const listed = await user.get<{ grants: PortalGrant[] }>("/api/v1/portal/host-folders");
    expect(listed.status).toBe(200);
    expect(listed.data.grants).toEqual([
      expect.objectContaining({ id: grantId, label: "Host Docs", access: "read" }),
    ]);
    expect(JSON.stringify(listed.data)).not.toContain(JSON.stringify(root).slice(1, -1));
    expect(JSON.stringify(listed.data)).not.toContain("rootPath");

    const adminList = await admin.get<{ grants: AdminGrant[] }>("/api/v1/admin/host-folders");
    expect(adminList.status).toBe(200);
    expect(adminList.data.grants.find((grant) => grant.id === grantId)?.rootPath).toBe(await realpath(root));

    const denied = await otherUser.post("/api/v1/admin/host-folders", {
      userId,
      label: "Should Fail",
      rootPath: root,
      access: "read",
    });
    expect(denied.status).toBe(403);
  });

  it("lists directories and files without exposing absolute paths", async () => {
    const listing = await user.get<Listing>(entriesPath(grantId));
    expect(listing.status).toBe(200);
    expect(listing.data.path).toBe("");
    expect(listing.data.truncated).toBe(false);
    expect(listing.data.entries.map((entry) => entry.name).sort()).toEqual([
      "hello.txt",
      "sub",
      "too-big.bin",
    ]);
    expect(listing.data.entries.find((entry) => entry.name === "hello.txt")?.size).toBe("hello from the host\n".length);
    expect(listing.data.entries.find((entry) => entry.name === "escape")).toBeUndefined();
    expect(JSON.stringify(listing.data)).not.toContain(JSON.stringify(root).slice(1, -1));

    const nested = await user.get<Listing>(entriesPath(grantId, "sub"));
    expect(nested.status).toBe(200);
    expect(nested.data.path).toBe("sub");
    expect(nested.data.entries.map((entry) => entry.name)).toEqual(["nested.txt"]);
  });

  it("rejects traversal and junction escapes", async () => {
    expect((await user.get(entriesPath(grantId, ".."))).status).toBe(400);
    expect((await user.get(entriesPath(grantId, "../outside"))).status).toBe(400);
    expect((await user.get(entriesPath(grantId, "sub/../../outside/secret.txt"))).status).toBe(400);
    expect((await user.get(entriesPath(grantId, "escape"))).status).toBe(403);
    expect((await user.get(filePath(grantId, "escape/secret.txt"))).status).toBe(403);
    expect((await user.get(entriesPath(grantId, "C:\\Windows"))).status).toBe(400);
  });

  it("reads allowed files and enforces the 10 MB cap", async () => {
    const file = await user.getBytes(filePath(grantId, "hello.txt"));
    expect(file.status).toBe(200);
    expect(file.bytes.toString()).toBe("hello from the host\n");
    expect(file.headers.get("content-type")).toContain("text/plain");
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");
    expect(file.headers.get("content-security-policy")).toContain("sandbox");

    const nested = await user.getBytes(filePath(grantId, "sub/nested.txt"));
    expect(nested.status).toBe(200);
    expect(nested.bytes.toString()).toBe("nested host file\n");

    const tooBig = await user.getBytes(filePath(grantId, "too-big.bin"));
    expect(tooBig.status).toBe(413);
  });

  it("returns 404 for another user's grant", async () => {
    expect((await otherUser.get(entriesPath(grantId))).status).toBe(404);
    expect((await otherUser.get(filePath(grantId, "hello.txt"))).status).toBe(404);
  });

  it("browses host directories for the admin picker and requires files.manage", async () => {
    const agent = await FakeAgent.enroll(admin, server.baseUrl, "PICKER-HOST", {
      foldersHandler: (message) => ({
        type: "host.folders.result",
        requestId: message.requestId,
        ok: true,
        listing: {
          path: message.path ?? root,
          parent: base,
          entries: [{ name: "sub", path: join(root, "sub") }],
          truncated: false,
        },
      }),
    });
    try {
      const denied = await user.get(`/api/v1/admin/hosts/${agent.hostId}/folders`);
      expect(denied.status).toBe(403);

      const listed = await admin.get<{ listing: { path: string; parent: string; entries: { name: string; path: string }[]; truncated: boolean } }>(
        `/api/v1/admin/hosts/${agent.hostId}/folders?path=${encodeURIComponent(root)}`,
      );
      expect(listed.status).toBe(200);
      expect(listed.data.listing).toEqual({
        path: root,
        parent: base,
        entries: [{ name: "sub", path: join(root, "sub") }],
        truncated: false,
      });
      expect(agent.foldersRequests.at(-1)).toMatchObject({ type: "host.folders.request", path: root });
    } finally {
      await agent.close();
    }
  });

  it("rejects a picker listing when the host agent reports an error", async () => {
    const agent = await FakeAgent.enroll(admin, server.baseUrl, "PICKER-HOST-ERROR", {
      foldersHandler: (message) => ({
        type: "host.folders.result",
        requestId: message.requestId,
        ok: false,
        error: "HOST_FOLDER_MISSING",
      }),
    });
    try {
      const response = await admin.get(`/api/v1/admin/hosts/${agent.hostId}/folders?path=C%3A%5CMissing`);
      expect(response.status).toBe(400);
      expect((response.data as { error?: { code?: string } }).error?.code).toBe("HOST_FOLDER_MISSING");
    } finally {
      await agent.close();
    }
  });

  it("rejects grant creation for relative and missing paths", async () => {
    const relative = await admin.post("/api/v1/admin/host-folders", {
      userId,
      label: "Relative",
      rootPath: "relative\\path",
      access: "read",
    });
    expect(relative.status).toBe(400);
    const missing = await admin.post("/api/v1/admin/host-folders", {
      userId,
      label: "Missing",
      rootPath: join(base, "does-not-exist"),
      access: "read",
    });
    expect(missing.status).toBe(400);
  });

  it("revokes the grant and audits grant/revoke", async () => {
    const revoked = await admin.delete(`/api/v1/admin/host-folders/${grantId}`);
    expect(revoked.status).toBe(200);

    const listed = await user.get<{ grants: PortalGrant[] }>("/api/v1/portal/host-folders");
    expect(listed.data.grants.some((grant) => grant.id === grantId)).toBe(false);
    expect((await user.get(entriesPath(grantId))).status).toBe(404);
    expect((await user.get(filePath(grantId, "hello.txt"))).status).toBe(404);

    const adminList = await admin.get<{ grants: AdminGrant[] }>("/api/v1/admin/host-folders");
    expect(adminList.data.grants.some((grant) => grant.id === grantId)).toBe(false);

    const audits = await server.db.query<{ action: string; count: number }>(
      `SELECT action, count(*)::int AS count FROM audit_events
        WHERE action IN ('host_folder.granted', 'host_folder.revoked')
        GROUP BY action`,
    );
    const byAction = Object.fromEntries(audits.rows.map((row) => [row.action, row.count]));
    expect(byAction["host_folder.granted"] ?? 0).toBeGreaterThanOrEqual(1);
    expect(byAction["host_folder.revoked"] ?? 0).toBe(1);
  });
});
