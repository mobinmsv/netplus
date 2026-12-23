import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import type { ServerToClient } from "@netplus/shared";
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
  let clipboardApp: string;
  let bothSession: string;
  let uploadOnlySession: string;
  let disabledSession: string;
  let clipboardSession: string;
  let bothWsToken: string;
  let clipboardWsToken: string;
  let userId: string;

  interface UploadResponse {
    transfer?: HistoryTransfer;
    uploadedBytes?: number;
    error?: { code?: string; message?: string; details?: { receivedBytes?: number } };
  }

  const createUpload = (sessionId: string, filename: string, bytes: Uint8Array, extra: Record<string, string> = {}) =>
    user.postRaw<UploadResponse>(`/api/v1/portal/sessions/${sessionId}/files/uploads`, Buffer.alloc(0), {
      "x-file-name": filename,
      "x-file-sha256": sha256(bytes),
      "x-file-size": String(bytes.byteLength),
      ...extra,
    });

  const uploadPath = (sessionId: string, transferId: string) =>
    `/api/v1/portal/sessions/${sessionId}/files/uploads/${transferId}`;

  // The whole suite uses the chunked protocol; tiny payloads are one chunk.
  const upload = async (
    sessionId: string,
    filename: string,
    bytes: Uint8Array,
    extra: Record<string, string> = {},
  ) => {
    const created = await createUpload(sessionId, filename, bytes, extra);
    if (created.status !== 200 && created.status !== 201) return created;
    const transferId = created.data.transfer!.id;
    const chunkBytes = 64 * 1024;
    let offset = created.data.uploadedBytes ?? 0;
    while (offset < bytes.byteLength) {
      const end = Math.min(bytes.byteLength, offset + chunkBytes);
      const chunk = await user.putRaw<UploadResponse>(uploadPath(sessionId, transferId), bytes.subarray(offset, end), {
        "x-file-offset": String(offset),
      });
      if (chunk.status !== 200) return chunk;
      offset = chunk.data.receivedBytes ?? end;
    }
    return user.post<UploadResponse>(`${uploadPath(sessionId, transferId)}/complete`, {});
  };

  const history = (sessionId: string) => user.get<HistoryResponse>(`/api/v1/portal/sessions/${sessionId}/files`);

  const waitForStatus = (sessionId: string, transferId: string, statuses: string[]) =>
    waitUntil(async () => {
      const result = await history(sessionId);
      const transfer = result.data.transfers.find((entry) => entry.id === transferId);
      return transfer && statuses.includes(transfer.status) ? transfer : null;
    });

  const openSessionSocket = async (sessionId: string, wsToken: string) => {
    const socket = new WebSocket(`${server.baseUrl.replace(/^http/, "ws")}/ws/session/${sessionId}`, [`npv1.${wsToken}`]);
    const messages: ServerToClient[] = [];
    socket.on("message", (data, isBinary) => {
      if (isBinary) return;
      try {
        messages.push(JSON.parse(data.toString()) as ServerToClient);
      } catch {
        /* ignore malformed test input */
      }
    });
    await waitUntil(async () => (messages.some((message) => message.type === "ready") ? true : null), 5_000);
    return { socket, messages };
  };

  beforeAll(async () => {
    downloadDir = await mkdtemp(join(tmpdir(), "netplus-file-transfer-download-"));
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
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
    clipboardApp = await createApplication(admin, {
      name: "Clipboard Files",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      hostId: agent.hostId,
      policy: { ...TOTAL_QUOTA_POLICY, clipboard: "readwrite", allowedDirectories: [downloadDir] },
    });
    for (const app of [bothApp, uploadOnlyApp, disabledApp, clipboardApp]) await assign(admin, app, "user", userId);

    user = new TestClient(server.baseUrl);
    expect((await user.login("file.user@test.local", USER_PASSWORD)).status).toBe(200);

    const launch = async (app: string) => {
      const result = await user.post<{ sessionId: string; wsToken: string }>(`/api/v1/__test/legacy/portal/applications/${app}/launch`, {});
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
      return { sessionId, wsToken: result.data.wsToken };
    };
    const both = await launch(bothApp);
    bothSession = both.sessionId;
    bothWsToken = both.wsToken;
    uploadOnlySession = (await launch(uploadOnlyApp)).sessionId;
    disabledSession = (await launch(disabledApp)).sessionId;
    const clipboard = await launch(clipboardApp);
    clipboardSession = clipboard.sessionId;
    clipboardWsToken = clipboard.wsToken;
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

    // The admin transfer browser is metadata-only: it must not expose the
    // agent remote path, hash, spool URL or one-time token.
    const adminTransfers = await admin.get<{
      transfers: { id: string; filename: string; sizeBytes: number; status: string }[];
    }>(`/api/v1/admin/sessions/${bothSession}/transfers`);
    expect(adminTransfers.status).toBe(200);
    const adminRow = adminTransfers.data.transfers.find((entry) => entry.id === transferId);
    expect(adminRow?.filename).toBe("hello.txt");
    expect(adminRow?.sizeBytes).toBe(bytes.byteLength);
    expect(JSON.stringify(adminTransfers.data)).not.toContain("remotePath");
    expect(JSON.stringify(adminTransfers.data)).not.toContain("token");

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

  it("pastes uploaded files into the remote clipboard and returns the remote file list", async () => {
    const bytes = Buffer.from("clipboard paste", "utf8");
    const uploaded = await upload(clipboardSession, "clip-note.txt", bytes);
    expect(uploaded.status, JSON.stringify(uploaded.data)).toBe(201);
    const transferId = uploaded.data.transfer!.id;
    await waitForStatus(clipboardSession, transferId, ["completed"]);

    const { socket, messages } = await openSessionSocket(clipboardSession, clipboardWsToken);
    try {
      socket.send(JSON.stringify({ type: "clipboard.files.paste", transferIds: [transferId] }));
      const paste = await waitUntil(
        async () =>
          agent.clipboardFilePastes.find(
            (entry) => entry.sessionId === clipboardSession && entry.paths.some((path) => path.endsWith("clip-note.txt")),
          ) ?? null,
      );
      expect(paste.paths).toHaveLength(1);
      const ack = await waitUntil(async () => messages.find((message) => message.type === "clipboard.files.result") ?? null);
      expect(ack).toMatchObject({ ok: true, count: 1 });

      socket.send(JSON.stringify({ type: "clipboard.files.read" }));
      const read = await waitUntil(async () => agent.clipboardFileReads.find((entry) => entry.sessionId === clipboardSession) ?? null);
      const remotePath = join(downloadDir, "remote.txt");
      agent.respondClipboardFiles(clipboardSession, read.requestId, [{ path: remotePath, sizeBytes: 6 }]);
      const list = await waitUntil(async () => messages.find((message) => message.type === "clipboard.files") ?? null);
      expect(list.canDownload).toBe(true);
      expect(list.files).toEqual([expect.objectContaining({ name: "remote.txt", path: remotePath, sizeBytes: 6 })]);

      const audit = await waitUntil(async () => {
        const rows = await server.db.query<{ action: string }>(
          "SELECT action FROM audit_events WHERE object_type='session' AND object_id=$1 AND action LIKE 'clipboard.files_%'",
          [clipboardSession],
        );
        return rows.rows.length >= 2 ? rows.rows : null;
      });
      expect(audit.map((row) => row.action)).toEqual(
        expect.arrayContaining(["clipboard.files_paste", "clipboard.files_read"]),
      );
    } finally {
      socket.close();
    }
  });


  it("resumes a multi-chunk upload at the server-confirmed offset", async () => {
    const bytes = Buffer.from(Array.from({ length: 5000 }, (_, index) => index % 251));
    const created = await createUpload(bothSession, "resume.txt", bytes);
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    const transferId = created.data.transfer!.id;
    expect(created.data.uploadedBytes).toBe(0);

    const first = await user.putRaw<UploadResponse>(uploadPath(bothSession, transferId), bytes.subarray(0, 2000), {
      "x-file-offset": "0",
    });
    expect(first.status, JSON.stringify(first.data)).toBe(200);
    expect(first.data.receivedBytes).toBe(2000);

    // A stale/duplicate offset is rejected with the real accepted byte count
    // instead of silently corrupting the spool.
    const wrongOffset = await user.putRaw<UploadResponse>(
      uploadPath(bothSession, transferId),
      bytes.subarray(2000, 3000),
      { "x-file-offset": "0" },
    );
    expect(wrongOffset.status).toBe(409);
    expect(wrongOffset.data.error?.code).toBe("FILE_OFFSET_MISMATCH");
    expect(wrongOffset.data.error?.details?.receivedBytes).toBe(2000);

    const earlyComplete = await user.post<UploadResponse>(`${uploadPath(bothSession, transferId)}/complete`, {});
    expect(earlyComplete.status).toBe(409);
    expect(earlyComplete.data.error?.code).toBe("FILE_INCOMPLETE");

    // Re-requesting the same file resumes the same row and offset.
    const resumed = await createUpload(bothSession, "resume.txt", bytes);
    expect(resumed.status).toBe(200);
    expect(resumed.data.transfer!.id).toBe(transferId);
    expect(resumed.data.uploadedBytes).toBe(2000);

    const rest = await user.putRaw<UploadResponse>(uploadPath(bothSession, transferId), bytes.subarray(2000), {
      "x-file-offset": "2000",
    });
    expect(rest.status).toBe(200);
    expect(rest.data.receivedBytes).toBe(bytes.byteLength);

    const done = await user.post<UploadResponse>(`${uploadPath(bothSession, transferId)}/complete`, {});
    expect(done.status, JSON.stringify(done.data)).toBe(201);
    expect(done.data.transfer!.sha256).toBe(sha256(bytes));
    const completed = await waitForStatus(bothSession, transferId, ["completed"]);
    expect(completed.sizeBytes).toBe(bytes.byteLength);
    const uploaded = await waitUntil(() => agent.fileUploads.find((entry) => entry.transferId === transferId));
    expect(uploaded.bytes.equals(bytes)).toBe(true);

    // A zero-byte file has no chunk and no spool until completion.
    const empty = await upload(bothSession, "empty.txt", Buffer.alloc(0));
    expect(empty.status, JSON.stringify(empty.data)).toBe(201);
    const emptyDone = await waitForStatus(bothSession, empty.data.transfer!.id, ["completed"]);
    expect(emptyDone.sizeBytes).toBe(0);
  });

  it("cancels an active transfer, removes its spool and refuses later chunks", async () => {
    const bytes = Buffer.from("cancel this transfer", "utf8");
    const created = await createUpload(bothSession, "cancel.txt", bytes);
    expect(created.status).toBe(201);
    const transferId = created.data.transfer!.id;
    const part = await user.putRaw<UploadResponse>(uploadPath(bothSession, transferId), bytes.subarray(0, 4), {
      "x-file-offset": "0",
    });
    expect(part.status).toBe(200);

    const cancelled = await user.post<UploadResponse>(
      `/api/v1/portal/sessions/${bothSession}/files/${transferId}/cancel`,
      {},
    );
    expect(cancelled.status, JSON.stringify(cancelled.data)).toBe(200);
    expect(cancelled.data.transfer!.status).toBe("cancelled");
    expect(existsSync(join(server.config.fileTransferDir, `${transferId}.bin`))).toBe(false);

    const later = await user.putRaw<UploadResponse>(uploadPath(bothSession, transferId), bytes.subarray(4), {
      "x-file-offset": "4",
    });
    expect(later.status).toBe(409);
    expect(later.data.error?.code).toBe("TRANSFER_NOT_ACTIVE");

    const finished = await upload(bothSession, "cancel-finished.txt", Buffer.from("finished", "utf8"));
    expect(finished.status, JSON.stringify(finished.data)).toBe(201);
    await waitForStatus(bothSession, finished.data.transfer!.id, ["completed"]);
    const tooLate = await user.post<UploadResponse>(
      `/api/v1/portal/sessions/${bothSession}/files/${finished.data.transfer!.id}/cancel`,
      {},
    );
    expect(tooLate.status).toBe(409);
    expect(tooLate.data.error?.code).toBe("TRANSFER_NOT_CANCELLABLE");

    const audit = await waitUntil(async () => {
      const rows = await server.db.query<{ action: string }>(
        "SELECT action FROM audit_events WHERE action='file.cancelled' AND object_id=$1",
        [transferId],
      );
      return rows.rows.length > 0 ? rows.rows : null;
    });
    expect(audit).toHaveLength(1);
  });

  it("serves a capped inline preview for a text download", async () => {
    const filePath = join(downloadDir, "preview-note.txt");
    const bytes = Buffer.from(`preview body\n${"x".repeat(600 * 1024)}`, "utf8");
    await writeFile(filePath, bytes);
    agent.setDownloadFile(filePath, bytes);
    const request = await user.post<{ transfer?: HistoryTransfer }>(
      `/api/v1/portal/sessions/${bothSession}/files/download`,
      { path: filePath },
    );
    expect(request.status, JSON.stringify(request.data)).toBe(201);
    const transferId = request.data.transfer!.id;
    await waitForStatus(bothSession, transferId, ["completed"]);

    const preview = await user.getBytes(`/api/v1/portal/sessions/${bothSession}/files/${transferId}/content?preview=1`);
    expect(preview.status).toBe(200);
    expect(preview.bytes.length).toBe(512 * 1024);
    expect(preview.headers.get("content-type")).toContain("text/plain");
    expect(preview.headers.get("content-disposition")).toBe("inline");
    expect(preview.headers.get("x-content-type-options")).toBe("nosniff");
    expect(preview.bytes.subarray(0, 11).toString("utf8")).toBe("preview bod");

    const audit = await waitUntil(async () => {
      const rows = await server.db.query<{ action: string }>(
        "SELECT action FROM audit_events WHERE action='file.previewed' AND object_id=$1",
        [transferId],
      );
      return rows.rows.length > 0 ? rows.rows : null;
    });
    expect(audit).toHaveLength(1);
  });

  it("denies file clipboard paste when the clipboard policy is disabled", async () => {
    const uploaded = await upload(bothSession, "clipboard-denied.txt", Buffer.from("denied clipboard", "utf8"));
    expect(uploaded.status, JSON.stringify(uploaded.data)).toBe(201);
    await waitForStatus(bothSession, uploaded.data.transfer!.id, ["completed"]);
    const { socket, messages } = await openSessionSocket(bothSession, bothWsToken);
    try {
      socket.send(JSON.stringify({ type: "clipboard.files.paste", transferIds: [uploaded.data.transfer!.id] }));
      const error = await waitUntil(
        async () =>
          messages.find((message) => message.type === "error" && message.code === "CLIPBOARD_DENIED") ?? null,
      );
      expect(error).toMatchObject({ code: "CLIPBOARD_DENIED" });
      expect(agent.clipboardFilePastes.some((entry) => entry.sessionId === bothSession)).toBe(false);
    } finally {
      socket.close();
    }
  });
});
