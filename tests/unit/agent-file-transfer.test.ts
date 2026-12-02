import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash, generateKeyPairSync } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentLaunchApp, AgentToServer, ServerToAgent } from "@netplus/shared";
import {
  FileTransferError,
  fetchUploadContent,
  postDownloadContent,
  readDownloadFile,
  writeUploadFile,
} from "../../apps/host-agent/src/file-transfer.js";
import { HostAgent } from "../../apps/host-agent/src/agent.js";
import type { AgentConfig } from "../../apps/host-agent/src/config.js";

function agentConfig(): AgentConfig {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    server: "http://127.0.0.1:8080",
    hostId: "00000000-0000-4000-8000-000000000101",
    hostname: "file-host",
    name: "File Host",
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    controlPublicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    enrolledAt: new Date().toISOString(),
  };
}

function launchApp(policy: Partial<AgentLaunchApp["policy"]>): AgentLaunchApp {
  return {
    id: "app-1",
    name: "File App",
    kind: "application",
    executablePath: "C:\\Windows\\System32\\charmap.exe",
    arguments: "",
    workingDirectory: "",
    environment: {},
    captureMode: "window",
    policy: {
      clipboard: "disabled",
      fileTransfer: "both",
      printing: false,
      audio: false,
      microphone: false,
      allowedChildProcesses: [],
      allowedDirectories: [],
      allowedExtensions: [],
      fileSizeLimitMb: 1,
      network: "allow",
      sessionRecording: false,
      ...policy,
    },
  };
}

function fakeSession(id: string, policy: Partial<AgentLaunchApp["policy"]>) {
  return {
    id,
    app: launchApp(policy),
    target: { kind: "desktop", monitor: { x: 0, y: 0, width: 100, height: 100 } },
    process: null,
    quality: { maxFps: 10, quality: 70, scale: 1, preferredFormat: "jpeg" },
    startedAt: Date.now(),
    lastInputAt: Date.now(),
    stopped: false,
    captureTimer: null,
    watchdog: null,
    seq: 0,
    frames: 0,
    bytes: 0,
    encodeMs: 0,
    metricsTimer: null,
    metricsAt: Date.now(),
    lastFrameHash: null,
    lastFrameSentAt: 0,
    windowTitle: "Desktop",
  };
}

async function dispatch(agent: HostAgent, message: ServerToAgent): Promise<void> {
  (agent as unknown as { handleMessage(raw: string): void }).handleMessage(JSON.stringify(message));
  await new Promise((resolve) => setTimeout(resolve, 80));
}

function captureAgentMessages(agent: HostAgent): AgentToServer[] {
  const sent: AgentToServer[] = [];
  (agent as unknown as { send(message: AgentToServer): void }).send = (message: AgentToServer) => {
    sent.push(message);
  };
  return sent;
}

describe("host-agent file-transfer path confinement", () => {
  let root: string;
  let allowed: string;
  let outside: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "netplus-agent-ft-"));
    allowed = join(root, "allowed");
    outside = join(root, "outside");
    await mkdir(allowed, { recursive: true });
    await mkdir(outside, { recursive: true });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("writes uploads only inside the per-session directory and verifies content", async () => {
    const bytes = Buffer.from("hello host", "utf8");
    const written = await writeUploadFile(root, "session-1", "note.txt", bytes, false);
    expect(written.path).toBe(join(root, "session-1", "note.txt"));
    expect(written.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(await readFile(written.path)).toEqual(bytes);

    await expect(writeUploadFile(root, "session-1", "note.txt", Buffer.from("again"), false)).rejects.toMatchObject({
      code: "FILE_EXISTS",
    });
    const replaced = await writeUploadFile(root, "session-1", "note.txt", Buffer.from("replaced"), true);
    expect(await readFile(replaced.path, "utf8")).toBe("replaced");

    for (const name of ["..\\escape.txt", "../escape.txt", "C:\\Windows\\escape.txt", "nul.txt"]) {
      await expect(writeUploadFile(root, "session-1", name, bytes, false)).rejects.toBeInstanceOf(FileTransferError);
    }
  });

  it("reads downloads only from allowed directories and enforces extension and size", async () => {
    const insidePath = join(allowed, "report.txt");
    await writeFile(insidePath, "allowed report");
    const read = await readDownloadFile({
      requestedPath: insidePath,
      allowedDirectories: [allowed],
      sessionDirectory: join(root, "session-1"),
      allowedExtensions: [".txt"],
      maxBytes: 1024,
    });
    expect(read.bytes.toString()).toBe("allowed report");
    expect(read.sha256).toHaveLength(64);

    await expect(
      readDownloadFile({
        requestedPath: join(outside, "secret.txt"),
        allowedDirectories: [allowed],
        sessionDirectory: join(root, "session-1"),
        allowedExtensions: [".txt"],
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "FILE_PATH_DENIED" });

    // A sibling directory with a common prefix must not pass a naive startsWith.
    const sibling = `${allowed}-sibling`;
    await mkdir(sibling, { recursive: true });
    await writeFile(join(sibling, "secret.txt"), "sibling");
    await expect(
      readDownloadFile({
        requestedPath: join(sibling, "secret.txt"),
        allowedDirectories: [allowed],
        sessionDirectory: join(root, "session-1"),
        allowedExtensions: [".txt"],
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "FILE_PATH_DENIED" });

    await expect(
      readDownloadFile({
        requestedPath: join(allowed, "payload.exe"),
        allowedDirectories: [allowed],
        sessionDirectory: join(root, "session-1"),
        allowedExtensions: [".txt"],
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "FILE_EXTENSION_DENIED" });

    await expect(
      readDownloadFile({
        requestedPath: `${allowed}\\..\\outside\\secret.txt`,
        allowedDirectories: [allowed],
        sessionDirectory: join(root, "session-1"),
        allowedExtensions: [".txt"],
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "FILE_PATH_TRAVERSAL" });

    await writeFile(join(allowed, "large.txt"), Buffer.alloc(32, 0x41));
    await expect(
      readDownloadFile({
        requestedPath: join(allowed, "large.txt"),
        allowedDirectories: [allowed],
        sessionDirectory: join(root, "session-1"),
        allowedExtensions: [".txt"],
        maxBytes: 8,
      }),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("fetches and posts only on the pinned control-plane origin with size and hash checks", async () => {
    let receivedBody = Buffer.alloc(0);
    let receivedHash = "";
    const httpServer: Server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        receivedBody = Buffer.concat(chunks);
        receivedHash = String(request.headers["x-file-sha256"] ?? "");
        response.writeHead(200, { "content-type": "application/octet-stream" });
        response.end("ok");
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("test server has no port");
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const payload = Buffer.from("control plane bytes");
      const uploadServer = createServer((_request, response) => {
        response.writeHead(200, { "content-type": "application/octet-stream", "content-length": payload.length });
        response.end(payload);
      });
      await new Promise<void>((resolve) => uploadServer.listen(0, "127.0.0.1", resolve));
      const uploadAddress = uploadServer.address();
      if (!uploadAddress || typeof uploadAddress === "string") throw new Error("upload server has no port");
      const uploadBase = `http://127.0.0.1:${uploadAddress.port}`;
      try {
        const fetched = await fetchUploadContent(uploadBase, "/content?token=x", 1024);
        expect(fetched.bytes).toEqual(payload);
        expect(fetched.sha256).toBe(createHash("sha256").update(payload).digest("hex"));

        await expect(fetchUploadContent(uploadBase, "/content?token=x", 4)).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
        await expect(fetchUploadContent(uploadBase, `http://127.0.0.1:1/steal`, 1024)).rejects.toMatchObject({
          code: "FILE_URL_INVALID",
        });
        await expect(fetchUploadContent(uploadBase, "//evil.example/file", 1024)).rejects.toMatchObject({
          code: "FILE_URL_INVALID",
        });
      } finally {
        await new Promise<void>((resolve) => uploadServer.close(() => resolve()));
      }

      const downloadBytes = Buffer.from("host file");
      const downloadHash = createHash("sha256").update(downloadBytes).digest("hex");
      await postDownloadContent(base, "/callback?token=y", downloadBytes, downloadHash);
      expect(receivedBody).toEqual(downloadBytes);
      expect(receivedHash).toBe(downloadHash);
      await expect(postDownloadContent(base, "http://127.0.0.1:1/steal", downloadBytes, downloadHash)).rejects.toMatchObject({
        code: "FILE_URL_INVALID",
      });
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });
});

describe("host-agent file-transfer message gate", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "netplus-agent-gate-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("refuses a direction the session policy does not allow", async () => {
    const agent = new HostAgent(agentConfig(), {
      jtiStorePath: null,
      fileTransferRoot: root,
      isolationRequirement: { mode: "off", requireFileBoundary: false },
    });
    const sent = captureAgentMessages(agent);
    (agent as unknown as { sessions: Map<string, unknown> }).sessions.set(
      "session-denied",
      fakeSession("session-denied", { fileTransfer: "download" }),
    );
    await dispatch(agent, {
      type: "session.file",
      sessionId: "session-denied",
      transferId: "transfer-1",
      direction: "upload",
      path: "note.txt",
      url: "/api/v1/agent/file-transfers/transfer-1/content?token=x",
      filename: "note.txt",
      sha256: "a".repeat(64),
      sizeBytes: 4,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(sent.filter((message) => message.type === "session.file.result")).toEqual([
      expect.objectContaining({ transferId: "transfer-1", ok: false, error: "FILE_TRANSFER_DENIED" }),
    ]);
  });

  it("fails closed on a missing transfer URL and on a download outside allowed directories", async () => {
    const agent = new HostAgent(agentConfig(), {
      jtiStorePath: null,
      fileTransferRoot: root,
      isolationRequirement: { mode: "off", requireFileBoundary: false },
    });
    const sent = captureAgentMessages(agent);
    const allowed = join(root, "allowed");
    await mkdir(allowed, { recursive: true });
    const outside = join(root, "outside");
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, "secret.txt"), "not for this session");
    (agent as unknown as { sessions: Map<string, unknown> }).sessions.set(
      "session-path",
      fakeSession("session-path", { fileTransfer: "both", allowedDirectories: [allowed], allowedExtensions: [".txt"] }),
    );
    await dispatch(agent, {
      type: "session.file",
      sessionId: "session-path",
      transferId: "transfer-no-url",
      direction: "upload",
      path: "note.txt",
      filename: "note.txt",
      sha256: "b".repeat(64),
      sizeBytes: 4,
    });
    await dispatch(agent, {
      type: "session.file",
      sessionId: "session-path",
      transferId: "transfer-outside",
      direction: "download",
      path: join(root, "outside", "secret.txt"),
      filename: "secret.txt",
      url: "/api/v1/agent/file-transfers/transfer-outside/content?token=x",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const results = sent.filter((message) => message.type === "session.file.result");
    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ transferId: "transfer-no-url", ok: false, error: "FILE_URL_INVALID" }),
        expect.objectContaining({ transferId: "transfer-outside", ok: false, error: "FILE_PATH_DENIED" }),
      ]),
    );
  });
});
