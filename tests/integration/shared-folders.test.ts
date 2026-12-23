import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient, type ApiResult } from "../helpers/http.js";
import { hashPassword } from "../../apps/api/src/lib/crypto.js";
import { sharedBlobPath, sweepSharedFolders } from "../../apps/api/src/services/shared-folders.js";

const PASSWORD = "Shared!Pass2026";
const SMALL = Buffer.from("NetPlus shared-folder fixture\n", "utf8");
const MIB = 1024 * 1024;

interface SharedFileJson {
  id: string;
  name: string;
  sizeBytes: number;
  sha256: string | null;
  status: string;
  error: string | null;
  uploaderId: string;
}
interface SharedFolderJson {
  id: string;
  name: string;
  visibility: string;
  role: "read" | "write";
  quotaBytes: number;
  usedBytes: number;
  fileCount: number;
  ownerId: string;
}
interface FoldersResponse {
  folders: SharedFolderJson[];
  limits: { maxFileSizeMb: number; folderQuotaMb: number; orgQuotaMb: number; trashRetentionDays: number };
}
interface FolderFilesResponse {
  folder: SharedFolderJson;
  files: SharedFileJson[];
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
function code(result: ApiResult): string | undefined {
  return (result.data as { error?: { code?: string } } | null)?.error?.code;
}

describe("shared folders: ACL, quota and lifecycle", () => {
  let server: TestServer;
  let sharedDir: string;
  let admin: TestClient;
  let owner: TestClient;
  let reader: TestClient;
  let writer: TestClient;
  let groupReader: TestClient;
  let outsider: TestClient;
  let otherOrg: TestClient;
  let orgFolder: string;
  let restrictedFolder: string;
  let ownerId: string;

  const uploadsPath = (folderId: string) => `/api/v1/portal/shared-folders/${folderId}/files/uploads`;

  const createUpload = (
    client: TestClient,
    folderId: string,
    filename: string,
    bytes: Uint8Array,
    extra: Record<string, string> = {},
  ) =>
    client.postRaw<{ file?: SharedFileJson; uploadedBytes?: number; error?: { code?: string } }>(uploadsPath(folderId), Buffer.alloc(0), {
      "x-file-name": encodeURIComponent(filename),
      "x-file-size": String(bytes.byteLength),
      ...extra,
    });

  const upload = async (
    client: TestClient,
    folderId: string,
    filename: string,
    bytes: Uint8Array,
    extra: Record<string, string> = {},
  ) => {
    const created = await createUpload(client, folderId, filename, bytes, extra);
    if (created.status !== 200 && created.status !== 201) return created;
    const fileId = created.data.file!.id;
    let offset = created.data.uploadedBytes ?? 0;
    while (offset < bytes.byteLength) {
      const end = Math.min(bytes.byteLength, offset + 64 * 1024);
      const chunk = await client.putRaw<{ receivedBytes?: number; error?: { code?: string } }>(
        `${uploadsPath(folderId)}/${fileId}`,
        bytes.subarray(offset, end),
        { "x-file-offset": String(offset) },
      );
      if (chunk.status !== 200) return chunk;
      offset = chunk.data.receivedBytes ?? end;
    }
    return client.request<{ file?: SharedFileJson; error?: { code?: string } }>(`${uploadsPath(folderId)}/${fileId}/complete`, {
      method: "POST",
      body: {},
      headers: { "x-file-sha256": sha256(bytes) },
    });
  };

  const listFiles = (client: TestClient, folderId: string) =>
    client.get<FolderFilesResponse & { error?: { code?: string } }>(`/api/v1/portal/shared-folders/${folderId}/files`);

  beforeAll(async () => {
    sharedDir = await mkdtemp(join(tmpdir(), "netplus-shared-"));
    server = await createTestServer({
      SHARED_DIR: sharedDir,
      SHARED_FILE_MAX_MB: "4",
      SHARED_FOLDER_QUOTA_MB: "2",
      SHARED_ORG_QUOTA_MB: "3",
      SHARED_TRASH_RETENTION_DAYS: "30",
    });
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);

    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!.id;
    const administratorRole = roles.data.roles.find((role) => role.key === "administrator")!.id;

    const groupRead = await admin.post<{ id: string }>("/api/v1/admin/groups", { name: "shared-readers", description: "read grant" });
    const groupWrite = await admin.post<{ id: string }>("/api/v1/admin/groups", { name: "shared-writers", description: "write grant" });
    admin.expectOk(groupRead);
    admin.expectOk(groupWrite);

    const makeUser = async (email: string, roleId: string, groupIds: string[] = []) => {
      const id = await createUserViaAdmin(admin, { email, displayName: email, roleId, password: PASSWORD, groupIds });
      const client = new TestClient(server.baseUrl);
      expect((await client.login(email, PASSWORD)).status).toBe(200);
      return { id, client };
    };

    const ownerUser = await makeUser("owner@shared.test", userRole);
    owner = ownerUser.client;
    ownerId = ownerUser.id;
    reader = (await makeUser("reader@shared.test", userRole)).client;
    writer = (await makeUser("writer@shared.test", userRole)).client;
    groupReader = (await makeUser("group-reader@shared.test", userRole, [groupRead.data.id])).client;
    (await makeUser("group-writer@shared.test", userRole, [groupWrite.data.id])).client;
    outsider = (await makeUser("outsider@shared.test", userRole)).client;
    const adminUser = await makeUser("files-admin@shared.test", administratorRole);
    (await makeUser("suspended@shared.test", userRole)).client;

    // A second organization proves cross-org requests are indistinguishable
    // from a missing folder rather than leaking its existence.
    const otherOrgRow = await server.db.query<{ id: string }>(
      "INSERT INTO organizations (name, slug) VALUES ('Other Org','other-org') RETURNING id",
    );
    const otherOrgId = otherOrgRow.rows[0]!.id;
    const otherRole = await server.db.query<{ id: string }>(
      "INSERT INTO roles (org_id, key, name, permissions) VALUES ($1,'user','User','{}') RETURNING id",
      [otherOrgId],
    );
    const otherUser = await server.db.query<{ id: string }>(
      `INSERT INTO users (org_id, email, username, display_name, password_hash, status, must_change_password)
       VALUES ($1,'other@shared.test','other','Other',$2,'active',false) RETURNING id`,
      [otherOrgId, await hashPassword(PASSWORD)],
    );
    await server.db.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)", [
      otherUser.rows[0]!.id,
      otherRole.rows[0]!.id,
    ]);
    otherOrg = new TestClient(server.baseUrl);
    expect((await otherOrg.login("other@shared.test", PASSWORD)).status).toBe(200);

    const orgCreated = await owner.post<{ folder: SharedFolderJson }>("/api/v1/portal/shared-folders", {
      name: "Team Files",
      visibility: "org",
    });
    owner.expectOk(orgCreated);
    orgFolder = orgCreated.data.folder.id;

    const restrictedCreated = await owner.post<{ folder: SharedFolderJson }>("/api/v1/portal/shared-folders", {
      name: "Restricted",
      visibility: "restricted",
      grants: [
        { principalType: "user", principalId: (await admin.get<{ users: { id: string; username: string }[] }>("/api/v1/admin/users")).data.users.find((u) => u.username === "reader")!.id, role: "read" },
        { principalType: "user", principalId: (await admin.get<{ users: { id: string; username: string }[] }>("/api/v1/admin/users")).data.users.find((u) => u.username === "writer")!.id, role: "write" },
        { principalType: "group", principalId: groupRead.data.id, role: "read" },
        { principalType: "group", principalId: groupWrite.data.id, role: "write" },
      ],
    });
    owner.expectOk(restrictedCreated);
    restrictedFolder = restrictedCreated.data.folder.id;

    // The administrator override user is exercised later; keep the login for clarity.
    expect(adminUser.id).toBeTruthy();
  });

  afterAll(async () => {
    await server?.close();
    await rm(sharedDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("resolves the ACL matrix: owner, org read, direct/group grants, admin override, read-only and 404s", async () => {
    const folders = await owner.get<FoldersResponse>("/api/v1/portal/shared-folders");
    expect(folders.status).toBe(200);
    expect(folders.data.folders.find((folder) => folder.id === orgFolder)?.role).toBe("write");

    const readerFolders = await reader.get<FoldersResponse>("/api/v1/portal/shared-folders");
    expect(readerFolders.data.folders.some((folder) => folder.id === restrictedFolder)).toBe(true);
    const outsiderFolders = await outsider.get<FoldersResponse>("/api/v1/portal/shared-folders");
    expect(outsiderFolders.data.folders.some((folder) => folder.id === restrictedFolder)).toBe(false);
    expect(outsiderFolders.data.folders.some((folder) => folder.id === orgFolder)).toBe(true);

    expect((await owner.get(`/api/v1/portal/shared-folders/${orgFolder}/files`)).status).toBe(200);
    expect((await reader.get(`/api/v1/portal/shared-folders/${orgFolder}/files`)).status).toBe(200);
    expect((await outsider.get(`/api/v1/portal/shared-folders/${orgFolder}/files`)).status).toBe(200);

    const readerRestricted = await reader.get<FolderFilesResponse>(`/api/v1/portal/shared-folders/${restrictedFolder}/files`);
    expect(readerRestricted.status).toBe(200);
    expect(readerRestricted.data.folder.role).toBe("read");
    expect((await writer.get<FolderFilesResponse>(`/api/v1/portal/shared-folders/${restrictedFolder}/files`)).data.folder.role).toBe("write");
    expect((await groupReader.get<FolderFilesResponse>(`/api/v1/portal/shared-folders/${restrictedFolder}/files`)).status).toBe(200);
    expect((await outsider.get(`/api/v1/portal/shared-folders/${restrictedFolder}/files`)).status).toBe(404);
    expect((await otherOrg.get(`/api/v1/portal/shared-folders/${orgFolder}/files`)).status).toBe(404);

    const adminRestricted = await adminListCheck();
    expect(adminRestricted.status).toBe(200);
    expect(adminRestricted.data.folder.role).toBe("write");

    const denied = await reader.post(`/api/v1/portal/shared-folders/${orgFolder}/files/uploads`, {}, true);
    expect(denied.status).toBe(403);
    expect(code(denied)).toBe("SHARED_FOLDER_READ_ONLY");

    const suspended = new TestClient(server.baseUrl);
    expect((await suspended.login("suspended@shared.test", PASSWORD)).status).toBe(200);
    const suspendedUser = (await admin.get<{ users: { id: string; username: string }[] }>("/api/v1/admin/users")).data.users.find(
      (user) => user.username === "suspended",
    )!;
    expect((await admin.patch(`/api/v1/admin/users/${suspendedUser.id}`, { status: "suspended" })).status).toBe(200);
    expect((await suspended.get(`/api/v1/portal/shared-folders/${orgFolder}/files`)).status).toBe(401);
  });

  const adminListCheck = async () => {
    const adminClient = new TestClient(server.baseUrl);
    expect((await adminClient.login("files-admin@shared.test", PASSWORD)).status).toBe(200);
    return adminClient.get<FolderFilesResponse>(`/api/v1/portal/shared-folders/${restrictedFolder}/files`);
  };

  it("validates names, separators, bidi controls, reserved names and dangerous extensions", async () => {
    const cases: [string, number, string][] = [
      ["../evil.txt", 400, "FILE_NAME_INVALID"],
      ["C:\\Windows\\evil.txt", 400, "FILE_NAME_INVALID"],
      ["invoice\u202Efdp.exe", 400, "FILE_NAME_INVALID"],
      ["CON", 400, "FILE_NAME_RESERVED"],
      ["report.txt.", 400, "FILE_NAME_INVALID"],
      ["payload.exe", 403, "SHARED_FILE_EXTENSION_DENIED"],
    ];
    for (const [name, status, expected] of cases) {
      const result = await createUpload(owner, orgFolder, name, SMALL);
      expect(result.status, name).toBe(status);
      expect(code(result), name).toBe(expected);
    }
  });

  it("uploads, resumes at a 409 offset, downloads and previews", async () => {
    const created = await createUpload(owner, orgFolder, "small.txt", SMALL);
    expect(created.status).toBe(201);
    const fileId = created.data.file!.id;

    const mismatch = await owner.putRaw<{ error?: { code?: string; details?: { receivedBytes?: number } } }>(
      `${uploadsPath(orgFolder)}/${fileId}`,
      SMALL.subarray(0, 3),
      { "x-file-offset": "10" },
    );
    expect(mismatch.status).toBe(409);
    expect(code(mismatch)).toBe("FILE_OFFSET_MISMATCH");
    expect((mismatch.data as { error?: { details?: { receivedBytes?: number } } }).error?.details?.receivedBytes).toBe(0);

    const chunk = await owner.putRaw<{ receivedBytes: number }>(`${uploadsPath(orgFolder)}/${fileId}`, SMALL, {
      "x-file-offset": "0",
    });
    expect(chunk.status).toBe(200);
    expect(chunk.data.receivedBytes).toBe(SMALL.byteLength);

    const completed = await owner.request<{ file: SharedFileJson }>(`${uploadsPath(orgFolder)}/${fileId}/complete`, {
      method: "POST",
      body: {},
      headers: { "x-file-sha256": sha256(SMALL) },
    });
    expect(completed.status).toBe(201);
    expect(completed.data.file.status).toBe("ready");

    const downloaded = await reader.getBytes(`/api/v1/portal/shared-folders/${orgFolder}/files/${fileId}/content`);
    expect(downloaded.status).toBe(200);
    expect(downloaded.bytes.equals(SMALL)).toBe(true);

    const preview = await reader.getBytes(`/api/v1/portal/shared-folders/${orgFolder}/files/${fileId}/content?preview=1`);
    expect(preview.status).toBe(200);
    expect(preview.headers.get("content-type")).toContain("text/plain");
    expect(preview.bytes.equals(SMALL)).toBe(true);

    const empty = Buffer.alloc(0);
    const emptyUpload = await upload(owner, orgFolder, "empty.txt", empty);
    expect(emptyUpload.status).toBe(201);
    const emptyContent = await reader.getBytes(
      `/api/v1/portal/shared-folders/${orgFolder}/files/${(emptyUpload.data as { file: SharedFileJson }).file.id}/content`,
    );
    expect(emptyContent.status).toBe(200);
    expect(emptyContent.bytes.length).toBe(0);

    // Resume: a second start for the same name/size returns the server's
    // confirmed offset, and the upload continues from there.
    const resumeBytes = Buffer.alloc(150 * 1024, 5);
    const resumeStart = await createUpload(owner, orgFolder, "resume.txt", resumeBytes);
    expect(resumeStart.status).toBe(201);
    const resumeId = resumeStart.data.file!.id;
    expect(
      (
        await owner.putRaw(`${uploadsPath(orgFolder)}/${resumeId}`, resumeBytes.subarray(0, 64 * 1024), {
          "x-file-offset": "0",
        })
      ).status,
    ).toBe(200);
    const resumed = await createUpload(owner, orgFolder, "resume.txt", resumeBytes);
    expect(resumed.status).toBe(200);
    expect(resumed.data.uploadedBytes).toBe(64 * 1024);
    let offset = resumed.data.uploadedBytes!;
    while (offset < resumeBytes.byteLength) {
      const end = Math.min(resumeBytes.byteLength, offset + 64 * 1024);
      const chunk = await owner.putRaw(`/api/v1/portal/shared-folders/${orgFolder}/files/uploads/${resumeId}`, resumeBytes.subarray(offset, end), {
        "x-file-offset": String(offset),
      });
      expect(chunk.status).toBe(200);
      offset = (chunk.data as { receivedBytes: number }).receivedBytes;
    }
    const resumedComplete = await owner.request(`/api/v1/portal/shared-folders/${orgFolder}/files/uploads/${resumeId}/complete`, {
      method: "POST",
      body: {},
      headers: { "x-file-sha256": sha256(resumeBytes) },
    });
    expect(resumedComplete.status).toBe(201);
  });

  it("verifies a mismatched sha and keeps the failed row", async () => {
    const bytes = Buffer.from("hash mismatch fixture", "utf8");
    const created = await createUpload(owner, orgFolder, "hash.txt", bytes);
    expect(created.status).toBe(201);
    const fileId = created.data.file!.id;
    const chunk = await owner.putRaw(`${uploadsPath(orgFolder)}/${fileId}`, bytes, { "x-file-offset": "0" });
    expect(chunk.status).toBe(200);
    const completed = await owner.request(`${uploadsPath(orgFolder)}/${fileId}/complete`, {
      method: "POST",
      body: {},
      headers: { "x-file-sha256": "0".repeat(64) },
    });
    expect(completed.status).toBe(400);
    expect(code(completed)).toBe("FILE_HASH_MISMATCH");
    const listed = await listFiles(owner, orgFolder);
    expect(listed.data.files.find((file) => file.id === fileId)?.status).toBe("failed");
  });

  it("rejects over-file, over-folder and concurrent uploads deterministically", async () => {
    const overFile = await createUpload(owner, orgFolder, "too-big.txt", Buffer.alloc(5 * MIB));
    expect(overFile.status).toBe(413);
    expect(code(overFile)).toBe("SHARED_FILE_TOO_LARGE");

    const quotaFolder = await owner.post<{ folder: SharedFolderJson }>("/api/v1/portal/shared-folders", {
      name: "Quota Folder",
      visibility: "org",
    });
    const quotaFolderId = quotaFolder.data.folder.id;
    const big = Buffer.alloc(1.5 * MIB, 3);
    expect((await upload(owner, quotaFolderId, "one.txt", big)).status).toBe(201);
    const second = await createUpload(owner, quotaFolderId, "two.txt", big);
    expect(second.status).toBe(429);
    expect(code(second)).toBe("SHARED_FOLDER_QUOTA");

    const listed = await listFiles(owner, quotaFolderId);
    const firstFile = listed.data.files.find((file) => file.name === "one.txt")!;
    expect((await owner.delete(`/api/v1/portal/shared-folders/${quotaFolderId}/files/${firstFile.id}`)).status).toBe(200);
    expect((await upload(owner, quotaFolderId, "two.txt", big)).status).toBe(201);
    expect((await owner.delete(`/api/v1/portal/shared-folders/${quotaFolderId}`)).status).toBe(200);

    const concurrentFolder = await owner.post<{ folder: SharedFolderJson }>("/api/v1/portal/shared-folders", {
      name: "Concurrent Folder",
      visibility: "org",
    });
    const concurrentFolderId = concurrentFolder.data.folder.id;
    const starts = await Promise.all([
      createUpload(owner, concurrentFolderId, "a.txt", big),
      createUpload(owner, concurrentFolderId, "b.txt", big),
    ]);
    expect(starts.map((result) => result.status).sort()).toEqual([201, 429]);
    expect((await owner.delete(`/api/v1/portal/shared-folders/${concurrentFolderId}`)).status).toBe(200);

    const orgA = await owner.post<{ folder: SharedFolderJson }>("/api/v1/portal/shared-folders", { name: "Org A", visibility: "org" });
    const orgB = await owner.post<{ folder: SharedFolderJson }>("/api/v1/portal/shared-folders", { name: "Org B", visibility: "org" });
    const exact = Buffer.alloc(2 * MIB, 9);
    expect((await upload(owner, orgA.data.folder.id, "exact.txt", exact)).status).toBe(201);
    const orgQuota = await createUpload(owner, orgB.data.folder.id, "over-org.txt", exact);
    expect(orgQuota.status).toBe(429);
    expect(code(orgQuota)).toBe("SHARED_ORG_QUOTA");
  });

  it("enforces overwrite off/on, rename collisions and delete 410", async () => {
    const first = Buffer.from("first version", "utf8");
    const second = Buffer.from("second version", "utf8");
    expect((await upload(owner, orgFolder, "overwrite.txt", first)).status).toBe(201);
    const blocked = await upload(owner, orgFolder, "overwrite.txt", second);
    expect(blocked.status).toBe(409);
    expect(code(blocked)).toBe("FILE_NAME_CONFLICT");
    const replacement = await upload(owner, orgFolder, "overwrite.txt", second, { "x-file-overwrite": "1" });
    expect(replacement.status).toBe(201);
    const overwrittenList = await listFiles(owner, orgFolder);
    expect(
      overwrittenList.data.files.filter((file) => file.name === "overwrite.txt" && file.status === "ready"),
    ).toHaveLength(1);
    const replacementId = replacement.data.file!.id;
    const content = await owner.getBytes(`/api/v1/portal/shared-folders/${orgFolder}/files/${replacementId}/content`);
    expect(content.bytes.equals(second)).toBe(true);

    expect((await upload(owner, orgFolder, "rename-a.txt", first)).status).toBe(201);
    const renameB = await upload(owner, orgFolder, "rename-b.txt", second);
    const renameBId = renameB.data.file!.id;
    const collision = await owner.patch(`/api/v1/portal/shared-folders/${orgFolder}/files/${renameBId}`, { name: "rename-a.txt" });
    expect(collision.status).toBe(409);
    expect(code(collision)).toBe("FILE_NAME_CONFLICT");
    const renamed = await owner.patch<{ file: SharedFileJson }>(`/api/v1/portal/shared-folders/${orgFolder}/files/${renameBId}`, {
      name: "rename-c.txt",
    });
    expect(renamed.status).toBe(200);
    expect(renamed.data.file.name).toBe("rename-c.txt");

    const deleted = await owner.delete(`/api/v1/portal/shared-folders/${orgFolder}/files/${renameBId}`);
    expect(deleted.status).toBe(200);
    const afterDelete = await owner.getBytes(`/api/v1/portal/shared-folders/${orgFolder}/files/${renameBId}/content`);
    expect(afterDelete.status).toBe(410);
    const afterList = await listFiles(owner, orgFolder);
    expect(afterList.data.files.find((file) => file.id === renameBId)).toBeUndefined();
  });

  it("dedupes content by sha and only GCs a blob when no row references it", async () => {
    const bytes = Buffer.from("dedupe fixture content", "utf8");
    const hash = sha256(bytes);
    expect((await upload(owner, orgFolder, "dedupe-a.txt", bytes)).status).toBe(201);
    expect((await upload(owner, orgFolder, "dedupe-b.txt", bytes)).status).toBe(201);
    const blob = sharedBlobPath(server.config, hash);
    expect(existsSync(blob)).toBe(true);

    const files = (await listFiles(owner, orgFolder)).data.files.filter((file) => file.sha256 === hash);
    expect(files).toHaveLength(2);
    for (const file of files) {
      expect((await owner.delete(`/api/v1/portal/shared-folders/${orgFolder}/files/${file.id}`)).status).toBe(200);
    }
    expect(existsSync(blob)).toBe(true);
    await server.db.query("UPDATE shared_files SET deleted_at = now() - interval '31 days' WHERE sha256=$1", [hash]);
    const swept = await sweepSharedFolders(server.db, server.config);
    expect(swept.blobs).toBeGreaterThanOrEqual(1);
    expect(existsSync(blob)).toBe(false);
  });

  it("never lets a read-only user mutate and only the owner deletes a folder", async () => {
    const readOnlyDelete = await reader.delete(`/api/v1/portal/shared-folders/${orgFolder}/files/nope`);
    expect(readOnlyDelete.status).toBe(403);
    expect(code(readOnlyDelete)).toBe("SHARED_FOLDER_READ_ONLY");
    const readOnlyWrite = await upload(reader, orgFolder, "reader.txt", SMALL);
    expect(readOnlyWrite.status).toBe(403);
    expect(code(readOnlyWrite)).toBe("SHARED_FOLDER_READ_ONLY");

    const byOutsider = await outsider.delete(`/api/v1/portal/shared-folders/${orgFolder}`);
    expect(byOutsider.status).toBe(403);
    expect(code(byOutsider)).toBe("SHARED_FOLDER_DELETE_DENIED");

    const disposable = await owner.post<{ folder: SharedFolderJson }>("/api/v1/portal/shared-folders", {
      name: "Disposable",
      visibility: "org",
    });
    expect((await owner.delete(`/api/v1/portal/shared-folders/${disposable.data.folder.id}`)).status).toBe(200);
    expect((await owner.get(`/api/v1/portal/shared-folders/${disposable.data.folder.id}/files`)).status).toBe(404);
  });

  it("records the shared-folder audit trail", async () => {
    const counts = await server.db.query<{ action: string; count: number }>(
      `SELECT action, count(*)::int AS count FROM audit_events WHERE action LIKE 'shared_%' GROUP BY action`,
    );
    const byAction = Object.fromEntries(counts.rows.map((row) => [row.action, row.count]));
    expect(byAction["shared_folder.created"] ?? 0).toBeGreaterThanOrEqual(2);
    expect(byAction["shared_file.uploaded"] ?? 0).toBeGreaterThanOrEqual(2);
    expect(byAction["shared_file.deleted"] ?? 0).toBeGreaterThanOrEqual(2);
    expect(byAction["shared_file.downloaded"] ?? 0).toBeGreaterThanOrEqual(1);
    expect(byAction["shared_file.previewed"] ?? 0).toBeGreaterThanOrEqual(1);
    expect(byAction["shared_folder.deleted"] ?? 0).toBeGreaterThanOrEqual(1);
  });
});

describe("shared folders: fail-closed scanner hook", () => {
  let server: TestServer;
  let sharedDir: string;
  let owner: TestClient;
  let folderId: string;

  beforeAll(async () => {
    sharedDir = await mkdtemp(join(tmpdir(), "netplus-shared-scan-"));
    server = await createTestServer({
      SHARED_DIR: sharedDir,
      SHARED_FILE_MAX_MB: "4",
      SHARED_FOLDER_QUOTA_MB: "2",
      SHARED_ORG_QUOTA_MB: "3",
      FILE_TRANSFER_SCAN_COMMAND: process.execPath,
      FILE_TRANSFER_SCAN_ARGS: JSON.stringify(["-e", "process.exit(1)"]),
    });
    const admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!.id;
    const ownerId = await createUserViaAdmin(admin, {
      email: "scan-owner@shared.test",
      displayName: "Scan Owner",
      roleId: userRole,
      password: PASSWORD,
    });
    owner = new TestClient(server.baseUrl);
    expect((await owner.login("scan-owner@shared.test", PASSWORD)).status).toBe(200);
    const created = await owner.post<{ folder: SharedFolderJson }>("/api/v1/portal/shared-folders", {
      name: "Scanned",
      visibility: "org",
    });
    owner.expectOk(created);
    folderId = created.data.folder.id;
    expect(ownerId).toBeTruthy();
  });

  afterAll(async () => {
    await server?.close();
    await rm(sharedDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("rejects a file when the configured scanner exits non-zero", async () => {
    const bytes = Buffer.from("scan me", "utf8");
    const created = await owner.postRaw<{ file?: SharedFileJson; error?: { code?: string } }>(
      `/api/v1/portal/shared-folders/${folderId}/files/uploads`,
      Buffer.alloc(0),
      {
        "x-file-name": encodeURIComponent("scan.txt"),
        "x-file-size": String(bytes.byteLength),
      },
    );
    expect(created.status).toBe(201);
    const fileId = created.data.file!.id;
    expect(
      (
        await owner.putRaw(`/api/v1/portal/shared-folders/${folderId}/files/uploads/${fileId}`, bytes, {
          "x-file-offset": "0",
        })
      ).status,
    ).toBe(200);
    const completed = await owner.request(`/api/v1/portal/shared-folders/${folderId}/files/uploads/${fileId}/complete`, {
      method: "POST",
      body: {},
      headers: { "x-file-sha256": sha256(bytes) },
    });
    expect(completed.status).toBe(422);
    expect(code(completed)).toBe("FILE_SCAN_REJECTED");
    const listed = await owner.get<FolderFilesResponse>(`/api/v1/portal/shared-folders/${folderId}/files`);
    expect(listed.data.files.find((file) => file.id === fileId)?.status).toBe("rejected");
  });
});
