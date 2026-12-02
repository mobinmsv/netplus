import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestServer, createUserViaAdmin, createApplication, assign, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FakeAgent } from "../helpers/fake-agent.js";

const USER_PASSWORD = "User!Pass2026";
const TOTAL_QUOTA_POLICY = { fileTransfer: "both", allowedExtensions: [".txt"], fileSizeLimitMb: 1 };

async function waitUntil<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`condition not met within ${timeoutMs}ms`);
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

interface HistoryTransfer {
  id: string;
  direction: "upload" | "download";
  filename: string;
  sizeBytes: number;
  status: string;
  sha256: string | null;
  error: string | null;
  remotePath: string | null;
}
interface HistoryResponse {
  transfers: HistoryTransfer[];
  session: { id: string; status: string; hostOnline: boolean };
  policy: { fileTransfer: string; allowedDirectories: string[]; allowedExtensions: string[]; fileSizeLimitMb: number };
}

describe("server-mediated session file transfer", () => {
  let server: TestServer;
  let admin: TestClient;
  let user: TestClient;
  let agent: FakeAgent;
  let downloadDir: string;
  let bothApp: string;
  let uploadOnlyApp: string;
  let disabledApp: string;
  let bothSession: string;
  let uploadOnlySession: string;
  let disabledSession: string;
  let userId: string;

  const upload = async (sessionId: string, filename: string, bytes: Uint8Array, extra: Record<string, string> = {}) =>
    user.postRaw<{ transfer?: HistoryTransfer; error?: { code?: string } }>(
      `/api/v1/portal/sessions/${sessionId}/files/upload`,
      bytes,
      { "x-file-name": filename, "x-file-sha256": sha256(bytes), ...extra },
    );

  const history = (sessionId: string) => user.get<HistoryResponse>(`/api/v1/portal/sessions/${sessionId}/files`);

  const waitForStatus = (sessionId: string, transferId: string, statuses: string[]) =>
    waitUntil(async () => {
      const result = await history(sessionId);
      const transfer = result.data.transfers.find((entry) => entry.id === transferId);
      return transfer && statuses.includes(transfer.status) ? transfer : null;
    });

  beforeAll(async () => {
    downloadDir = await mkdtemp(join(tmpdir(), "netplus-file-transfer-download-"));
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminEmail, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    userId = await createUserViaAdmin(admin, {
      email: "file.user@test.local",
      displayName: "کاربر فایل",
      roleId: userRole.id,
      password: USER_PASSWORD,
    });
    agent = await FakeAgent.enroll(admin, server.baseUrl, "FILE-HOST");
    await waitUntil(async () => {
      const hosts = await admin.get<{ hosts: { id: string; online: boolean }[] }>("/api/v1/admin/hosts");
      return hosts.data.hosts.some((host) => host.id === agent.hostId && host.online);
    });
    bothApp = await createApplication(admin, {
      name: "File Both",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      hostId: agent.hostId,
      policy: { ...TOTAL_QUOTA_POLICY, allowedDirectories: [downloadDir] },
    });
    uploadOnlyApp = await createApplication(admin, {
      name: "File Upload Only",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      hostId: agent.hostId,
      policy: { ...TOTAL_QUOTA_POLICY, fileTransfer: "upload", allowedDirectories: [downloadDir] },
    });
    disabledApp = await createApplication(admin, {
      name: "File Disabled",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      hostId: agent.hostId,
      policy: { ...TOTAL_QUOTA_POLICY, fileTransfer: "disabled", allowedDirectories: [downloadDir] },
    });
    for (const app of [bothApp, uploadOnlyApp, disabledApp]) await assign(admin, app, "user", userId);

    user = new TestClient(server.baseUrl);
    expect((await user.login("file.user@test.local", USER_PASSWORD)).status).toBe(200);

    const launch = async (app: string) => {
      const result = await user.post<{ sessionId: string }>(`/api/v1/portal/applications/${app}/launch`, {});
      expect(result.status, JSON.stringify(result.data)).toBe(201);
      const sessionId = result.data.sessionId;
      // Wait by session id, not by array index: the fake agent can receive the
      // launch message before the HTTP response is handled by the test, which
      // made an index-based waiter skip the first launch and wait forever for
      // a second one that never existed.
      const received = await waitUntil(
        async () => agent.launches.find((entry) => entry.sessionId === sessionId) ?? null,
        10_000,
      );
      expect(received.sessionId).toBe(sessionId);
      await waitUntil(async () => {
        const files = await history(sessionId);
        return files.status === 200 && files.data.session.id === sessionId && files.data.session.status === "running";
      });
      return sessionId;
    };
    bothSession = await launch(bothApp);
    uploadOnlySession = await launch(uploadOnlyApp);
    disabledSession = await launch(disabledApp);
  });

  afterAll(async () => {
    if (agent) await agent.close();
    await server?.close();
    await rm(downloadDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("uploads a file through the API, one-time agent URL and audit trail", async () => {
    const bytes = Buffer.from("hello from the browser\n", "utf8");
    const result = await upload(bothSession, "hello.txt", bytes);
    expect(result.status, JSON.stringify(result.data)).toBe(201);
    const transferId = result.data.transfer!.id;

    const completed = await waitForStatus(bothSession, transferId, ["completed"]);
    expect(completed.sizeBytes).toBe(bytes.byteLength);
    expect(completed.sha256).toBe(sha256(bytes));
    expect(completed.filename).toBe("hello.txt");
    expect(completed.remotePath).toContain("hello.txt");

    const uploaded = await waitUntil(() => agent.fileUploads.find((entry) => entry.transferId === transferId));
    expect(uploaded.bytes.equals(bytes)).toBe(true);
    expect(uploaded.sha256).toBe(sha256(bytes));

    const audit = await waitUntil(async () => {
      const rows = await server.db.query<{ action: string; detail: Record<string, unknown> }>(
        "SELECT action, detail FROM audit_events WHERE object_type='file_transfer' AND object_id=$1 ORDER BY id",
        [transferId],
      );
      return rows.rows.some((row) => row.action === "file.completed") ? rows.rows : null;
    });
    expect(audit.map((row) => row.action)).toEqual(
      expect.arrayContaining(["file.upload_requested", "file.completed"]),
    );
    expect(JSON.stringify(audit)).not.toContain("hello from the browser");
  });

  it("downloads a host file only from an allowed directory and serves it to the owner", async () => {
    const filePath = join(downloadDir, "report.txt");
    const bytes = Buffer.from("downloadable report", "utf8");
    await writeFile(filePath, bytes);
    agent.setDownloadFile(filePath, bytes);

    const request = await user.post<{ transfer?: HistoryTransfer; error?: { code?: string } }>(
      `/api/v1/portal/sessions/${bothSession}/files/download`,
      { path: filePath },
    );
    expect(request.status, JSON.stringify(request.data)).toBe(201);
    const transferId = request.data.transfer!.id;
    const requestMessage = await waitUntil(
      async () => agent.fileRequests.find((entry) => entry.transferId === transferId && entry.direction === "download") ?? null,
    );
    expect(requestMessage.direction).toBe("download");
    expect(requestMessage.path).toBe(filePath);
    const completed = await waitForStatus(bothSession, transferId, ["completed"]);
    expect(completed.sizeBytes).toBe(bytes.byteLength);
    expect(completed.sha256).toBe(sha256(bytes));

    const download = await user.getBytes(`/api/v1/portal/sessions/${bothSession}/files/${transferId}/content`);
    expect(download.status).toBe(200);
    expect(download.bytes.equals(bytes)).toBe(true);
    expect(download.headers.get("content-disposition")).toContain("report.txt");

    const audit = await waitUntil(async () => {
      const rows = await server.db.query<{ action: string }>(
        "SELECT action FROM audit_events WHERE object_type='file_transfer' AND object_id=$1 ORDER BY id",
        [transferId],
      );
      return rows.rows.some((row) => row.action === "file.completed") ? rows.rows : null;
    });
    expect(audit.map((row) => row.action)).toEqual(
      expect.arrayContaining(["file.download_requested", "file.completed", "file.downloaded"]),
    );
  });

  it("denies the disabled direction, the disabled policy and audits file.denied", async () => {
    const bytes = Buffer.from("denied", "utf8");
    const uploadDenied = await upload(disabledSession, "denied.txt", bytes);
    expect(uploadDenied.status).toBe(403);
    expect(uploadDenied.data.error?.code).toBe("FILE_TRANSFER_DIRECTION_DENIED");

    const downloadPath = join(downloadDir, "denied.txt");
    await writeFile(downloadPath, bytes);
    const downloadDenied = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/sessions/${uploadOnlySession}/files/download`,
      { path: downloadPath },
    );
    expect(downloadDenied.status).toBe(403);
    expect(downloadDenied.data.error?.code).toBe("FILE_TRANSFER_DIRECTION_DENIED");

    const deniedAudit = await waitUntil(async () => {
      const rows = await server.db.query<{ action: string }>(
        "SELECT action FROM audit_events WHERE action='file.denied' AND object_id IN ($1,$2)",
        [disabledSession, uploadOnlySession],
      );
      return rows.rows.length >= 2 ? rows.rows : null;
    });
    expect(deniedAudit.length).toBeGreaterThanOrEqual(2);

    // The one-way upload policy still allows upload.
    const allowed = await upload(uploadOnlySession, "allowed.txt", Buffer.from("allowed", "utf8"));
    expect(allowed.status, JSON.stringify(allowed.data)).toBe(201);
  });

  it("rejects traversal names, extension mismatches, oversize bodies and unsafe download paths", async () => {
    const traversalName = await upload(bothSession, "..\\evil.txt", Buffer.from("x"));
    expect(traversalName.status, JSON.stringify(traversalName.data)).toBe(400);
    expect(traversalName.data.error?.code, JSON.stringify(traversalName.data)).toBe("FILE_NAME_INVALID");

    const absoluteName = await upload(bothSession, "C:\\Windows\\evil.txt", Buffer.from("x"));
    expect(absoluteName.status).toBe(400);
    expect(absoluteName.data.error?.code).toBe("FILE_NAME_INVALID");

    const wrongExtension = await upload(bothSession, "payload.exe", Buffer.from("x"));
    expect(wrongExtension.status).toBe(403);
    expect(wrongExtension.data.error?.code).toBe("FILE_EXTENSION_DENIED");

    const tooLarge = Buffer.alloc(1024 * 1024 + 1, 0x41);
    const oversized = await upload(bothSession, "large.txt", tooLarge);
    expect(oversized.status).toBe(413);
    expect(oversized.data.error?.code).toBe("FILE_TOO_LARGE");

    const traversalPath = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/sessions/${bothSession}/files/download`,
      { path: `${downloadDir}\\..\\outside.txt` },
    );
    expect(traversalPath.status).toBe(400);
    expect(traversalPath.data.error?.code).toBe("FILE_PATH_TRAVERSAL");

    const relativePath = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/sessions/${bothSession}/files/download`,
      { path: "report.txt" },
    );
    expect(relativePath.status).toBe(400);
    expect(relativePath.data.error?.code).toBe("FILE_PATH_INVALID");

    const wrongDownloadExtension = await user.post<{ error?: { code?: string } }>(
      `/api/v1/portal/sessions/${bothSession}/files/download`,
      { path: join(downloadDir, "payload.exe") },
    );
    expect(wrongDownloadExtension.status).toBe(403);
    expect(wrongDownloadExtension.data.error?.code).toBe("FILE_EXTENSION_DENIED");
  });

  it("rejects replay of the one-time upload and download tokens", async () => {
    const uploadResult = await upload(bothSession, "replay.txt", Buffer.from("one time", "utf8"));
    expect(uploadResult.status).toBe(201);
    const uploadTransferId = uploadResult.data.transfer!.id;
    await waitForStatus(bothSession, uploadTransferId, ["completed"]);
    const uploadRequest = agent.fileRequests.find((entry) => entry.transferId === uploadTransferId)!;
    expect(uploadRequest.url).toBeTruthy();
    const replayedUpload = await fetch(new URL(uploadRequest.url!, server.baseUrl));
    expect([401, 403, 404, 409, 410]).toContain(replayedUpload.status);

    const filePath = join(downloadDir, "replay.bin.txt");
    const bytes = Buffer.from("download replay", "utf8");
    await writeFile(filePath, bytes);
    agent.setDownloadFile(filePath, bytes);
    const downloadResult = await user.post<{ transfer?: HistoryTransfer }>(
      `/api/v1/portal/sessions/${bothSession}/files/download`,
      { path: filePath },
    );
    expect(downloadResult.status, JSON.stringify(downloadResult.data)).toBe(201);
    const downloadTransferId = downloadResult.data.transfer!.id;
    await waitForStatus(bothSession, downloadTransferId, ["completed"]);
    const downloadRequest = agent.fileRequests.find((entry) => entry.transferId === downloadTransferId)!;
    const replayedDownload = await fetch(new URL(downloadRequest.url!, server.baseUrl), {
      method: "POST",
      headers: { "content-type": "application/octet-stream", "x-file-sha256": sha256(bytes) },
      body: Buffer.from(bytes) as unknown as BodyInit,
    });
    expect([401, 403, 404, 409, 410]).toContain(replayedDownload.status);
  });

  it("does not expose a session file history or content to a different user", async () => {
    const outsider = new TestClient(server.baseUrl);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    const userRole = roles.data.roles.find((role) => role.key === "user")!;
    await createUserViaAdmin(admin, {
      email: "file.outsider@test.local",
      displayName: "کاربر دیگر",
      roleId: userRole.id,
      password: USER_PASSWORD,
    });
    expect((await outsider.login("file.outsider@test.local", USER_PASSWORD)).status).toBe(200);
    const result = await outsider.get(`/api/v1/portal/sessions/${bothSession}/files`);
    expect(result.status).toBe(404);
    const transfer = (await history(bothSession)).data.transfers[0]!;
    const content = await outsider.getBytes(
      `/api/v1/portal/sessions/${bothSession}/files/${transfer.id}/content`,
    );
    expect(content.status).toBe(404);
  });
});
