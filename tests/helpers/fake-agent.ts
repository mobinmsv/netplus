import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { resolve } from "node:path";
import WebSocket from "ws";
import { encodeAgentFrame, type AgentToServer, type ServerToAgent } from "@netplus/shared";
import { verifyCompactToken } from "../../apps/api/src/lib/crypto.js";
import type { TestClient } from "./http.js";

export interface FakeLaunch {
  sessionId: string;
  app: { id: string; name: string; kind: string; executablePath: string };
  ticket: string;
  monitorId?: number;
  claims: Record<string, unknown>;
}

export interface FakeFileRequest {
  sessionId: string;
  transferId: string;
  direction: "upload" | "download";
  path: string;
  url?: string;
  filename?: string;
  sha256?: string;
  sizeBytes?: number;
  overwrite?: boolean;
}

export interface FakeUpload {
  transferId: string;
  filename: string;
  bytes: Buffer;
  sha256: string;
}

export interface FakeClipboardFilePaste {
  sessionId: string;
  requestId: string;
  paths: string[];
}

export interface FakeClipboardFileRead {
  sessionId: string;
  requestId: string;
}

export interface FakeDisplayRequest {
  sessionId: string;
  monitorId: number;
}

/** Two deterministic displays used by the protocol-level test agent. */
export const FAKE_MONITORS = [
  { id: 65537, name: "\\\\.\\DISPLAY1", x: 0, y: 0, width: 1920, height: 1080, primary: true, scaleFactor: 1 },
  { id: 65539, name: "\\\\.\\DISPLAY2", x: 1920, y: 0, width: 2560, height: 1440, primary: false, scaleFactor: 1 },
] as const;

/**
 * A protocol-level test agent. It is intentionally a test double: it does not
 * capture a screen. The real Windows agent was exercised separately against
 * the local host; these tests verify control-plane authorization, ticket
 * signing, session lifecycle and framing without pretending to be a session.
 */
export class FakeAgent {
  private readonly privateKeyPem: string;
  readonly publicKeyPem: string;
  readonly hostId: string;
  readonly controlPublicKey: string;
  private readonly socket: WebSocket;
  readonly launches: FakeLaunch[] = [];
  readonly terminations: { sessionId: string; reason: string }[] = [];
  readonly fileRequests: FakeFileRequest[] = [];
  readonly fileUploads: FakeUpload[] = [];
  readonly clipboardFilePastes: FakeClipboardFilePaste[] = [];
  readonly clipboardFileReads: FakeClipboardFileRead[] = [];
  readonly displayRequests: FakeDisplayRequest[] = [];
  /** Every control message the control plane sent, for leak/negative assertions. */
  readonly received: ServerToAgent[] = [];
  /** Account requests received by the fake agent (contains a password on create). */
  readonly accountsRequests: Extract<ServerToAgent, { type: "host.accounts.request" }>[] = [];
  readonly rdpRequests: Extract<ServerToAgent, { type: "host.rdp.request" }>[] = [];
  readonly foldersRequests: Extract<ServerToAgent, { type: "host.folders.request" }>[] = [];
  readonly remoteAppSyncRequests: Extract<ServerToAgent, { type: "host.remoteapp.sync" }>[] = [];
  readonly wallpaperRequests: Extract<ServerToAgent, { type: "host.wallpaper.request" }>[] = [];
  /** Optional live discovery response used by the host-discovery API tests. */
  discoveryHandler:
    | ((message: Extract<ServerToAgent, { type: "host.discovery.request" }>) => Extract<AgentToServer, { type: "host.discovery.result" }>)
    | null = null;
  /** Optional Windows account response used by the account API tests. */
  accountsHandler:
    | ((message: Extract<ServerToAgent, { type: "host.accounts.request" }>) => Extract<AgentToServer, { type: "host.accounts.result" }>)
    | null = null;
  rdpHandler:
    | ((message: Extract<ServerToAgent, { type: "host.rdp.request" }>) => Extract<AgentToServer, { type: "host.rdp.result" }>)
    | null = null;
  foldersHandler:
    | ((message: Extract<ServerToAgent, { type: "host.folders.request" }>) => Extract<AgentToServer, { type: "host.folders.result" }>)
    | null = null;
  remoteAppSyncHandler:
    | ((message: Extract<ServerToAgent, { type: "host.remoteapp.sync" }>) => Extract<AgentToServer, { type: "host.remoteapp.sync.result" }>)
    | null = null;
  wallpaperHandler:
    | ((message: Extract<ServerToAgent, { type: "host.wallpaper.request" }>) => Extract<AgentToServer, { type: "host.wallpaper.result" }>)
    | null = null;
  private readonly fakeAccounts = new Map<string, { sid: string; username: string; domain: string; enabled: boolean; rdp: boolean }>();
  private fakeAccountSeq = 0;
  private readonly downloadFiles = new Map<string, Buffer>();
  private readonly launchWaiters: ((launch: FakeLaunch) => void)[] = [];
  private readonly fileWaiters: ((request: FakeFileRequest) => void)[] = [];

  private constructor(hostId: string, controlPublicKey: string, privateKeyPem: string, publicKeyPem: string, socket: WebSocket, private readonly baseUrl: string) {
    this.hostId = hostId;
    this.controlPublicKey = controlPublicKey;
    this.privateKeyPem = privateKeyPem;
    this.publicKeyPem = publicKeyPem;
    this.socket = socket;
  }

  static async enroll(
    admin: TestClient,
    baseUrl: string,
    name = "TEST-HOST",
    options: {
      rdpHandler?: FakeAgent["rdpHandler"];
      foldersHandler?: FakeAgent["foldersHandler"];
      accountsHandler?: FakeAgent["accountsHandler"];
      remoteAppSyncHandler?: FakeAgent["remoteAppSyncHandler"];
      wallpaperHandler?: FakeAgent["wallpaperHandler"];
    } = {},
  ): Promise<FakeAgent> {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    admin.expectOk(await admin.stepUp());
    const tokenResult = await admin.post<{ token: string }>("/api/v1/admin/hosts/enrollment-tokens", { expiresMinutes: 15 });
    admin.expectOk(tokenResult);
    const enrollResponse = await fetch(`${baseUrl}/api/v1/hosts/enroll`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        token: tokenResult.data.token,
        name,
        hostname: `${name.toLowerCase()}-${randomUUID().slice(0, 8)}`,
        os: "Windows Test",
        version: "0.1.0",
        publicKeyPem,
        capabilities: { capture: ["window", "desktop"], codecs: ["jpeg"], maxFps: 60, input: true, clipboard: true, fileTransfer: true },
      }),
    });
    const enrollment = (await enrollResponse.json()) as { hostId: string; controlPublicKey: string; error?: { message?: string } };
    if (!enrollResponse.ok) throw new Error(`enroll failed: ${JSON.stringify(enrollment)}`);
    const agent = new FakeAgent(enrollment.hostId, enrollment.controlPublicKey, privateKeyPem, publicKeyPem, null as unknown as WebSocket, baseUrl);
    agent.rdpHandler = options.rdpHandler ?? null;
    agent.foldersHandler = options.foldersHandler ?? null;
    agent.accountsHandler = options.accountsHandler ?? null;
    agent.remoteAppSyncHandler = options.remoteAppSyncHandler ?? null;
    agent.wallpaperHandler = options.wallpaperHandler ?? null;
    await agent.connect(baseUrl);
    return agent;
  }

  /** Connects a fake agent using credentials approved through host pairing. */
  static async connectApproved(
    baseUrl: string,
    approved: { hostId: string; controlPublicKey: string },
    keys: { privateKeyPem: string; publicKeyPem: string },
  ): Promise<FakeAgent> {
    const agent = new FakeAgent(
      approved.hostId,
      approved.controlPublicKey,
      keys.privateKeyPem,
      keys.publicKeyPem,
      null as unknown as WebSocket,
      baseUrl,
    );
    await agent.connect(baseUrl);
    return agent;
  }

  private async connect(baseUrl: string): Promise<void> {
    const ts = String(Date.now());
    const nonce = randomUUID();
    const sig = sign(null, Buffer.from(`${this.hostId}.${ts}.${nonce}`), createPrivateKey(this.privateKeyPem)).toString("base64url");
    const wsUrl = baseUrl.replace(/^http/, "ws") + `/ws/agent?hostId=${this.hostId}&ts=${ts}&nonce=${nonce}&sig=${encodeURIComponent(sig)}`;
    const socket = new WebSocket(wsUrl);
    (this as { socket: WebSocket }).socket = socket;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("agent websocket connect timed out")), 5000);
      socket.once("open", () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    socket.on("message", (data) => {
      if (Buffer.isBuffer(data)) this.onMessage(data.toString("utf8"));
    });
    socket.send(
      JSON.stringify({
        type: "hello",
        hostId: this.hostId,
        version: "0.1.0",
        capabilities: ["test", "multi-monitor"],
        monitors: FAKE_MONITORS.map((monitor) => ({ ...monitor })),
      } satisfies AgentToServer),
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  private onMessage(raw: string): void {
    let message: ServerToAgent;
    try {
      message = JSON.parse(raw) as ServerToAgent;
    } catch {
      return;
    }
    this.received.push(message);
    if (message.type === "launch") {
      const verified = verifyCompactToken(message.ticket, this.controlPublicKey);
      if (!verified.valid) return;
      const launch: FakeLaunch = {
        sessionId: message.sessionId,
        app: message.app,
        ticket: message.ticket,
        ...(message.monitorId !== undefined ? { monitorId: message.monitorId } : {}),
        claims: verified.payload,
      };
      this.launches.push(launch);
      for (const waiter of this.launchWaiters.splice(0)) waiter(launch);
      this.socket.send(JSON.stringify({ type: "session.status", sessionId: message.sessionId, status: "running", pid: 4242, windowTitle: message.app.name }));
    } else if (message.type === "terminate") {
      this.terminations.push({ sessionId: message.sessionId, reason: message.reason });
      this.socket.send(JSON.stringify({ type: "session.status", sessionId: message.sessionId, status: "ended", reason: message.reason }));
    } else if (message.type === "ping") {
      this.socket.send(JSON.stringify({ type: "pong", ts: message.ts }));
    } else if (message.type === "host.discovery.request") {
      const result = this.discoveryHandler
        ? this.discoveryHandler(message)
        : ({ type: "host.discovery.result", requestId: message.requestId, ok: false, error: "FAKE_DISCOVERY_UNCONFIGURED" } as const);
      this.socket.send(JSON.stringify(result));
    } else if (message.type === "host.rdp.request") {
      this.rdpRequests.push(message);
      const result: Extract<AgentToServer, { type: "host.rdp.result" }> = this.rdpHandler
        ? this.rdpHandler(message)
        : {
            type: "host.rdp.result",
            requestId: message.requestId,
            ok: true,
            info: {
              port: 3389,
              certificateSha256: "ab".repeat(32),
              managementElevated: true,
            },
          };
      this.socket.send(JSON.stringify(result));
    } else if (message.type === "host.folders.request") {
      this.foldersRequests.push(message);
      const result: Extract<AgentToServer, { type: "host.folders.result" }> = this.foldersHandler
        ? this.foldersHandler(message)
        : {
            type: "host.folders.result",
            requestId: message.requestId,
            ok: true,
            listing: {
              path: message.path ?? "",
              parent: null,
              entries: [{ name: "Users", path: "C:\\Users" }],
              truncated: false,
            },
          };
      this.socket.send(JSON.stringify(result));
    } else if (message.type === "host.remoteapp.sync") {
      this.remoteAppSyncRequests.push(message);
      const result: Extract<AgentToServer, { type: "host.remoteapp.sync.result" }> = this.remoteAppSyncHandler
        ? this.remoteAppSyncHandler(message)
        : {
            type: "host.remoteapp.sync.result",
            requestId: message.requestId,
            result: { ok: true, syncedPaths: message.entries.map((entry) => entry.executablePath) },
          };
      this.socket.send(JSON.stringify(result));
    } else if (message.type === "host.wallpaper.request") {
      this.wallpaperRequests.push(message);
      const result: Extract<AgentToServer, { type: "host.wallpaper.result" }> = this.wallpaperHandler
        ? this.wallpaperHandler(message)
        : {
            type: "host.wallpaper.result",
            requestId: message.requestId,
            result: { ok: false, error: "WALLPAPER_UNAVAILABLE" },
          };
      this.socket.send(JSON.stringify(result));
    } else if (message.type === "host.accounts.request") {
      this.accountsRequests.push(message);
      const result: Extract<AgentToServer, { type: "host.accounts.result" }> = this.accountsHandler
        ? this.accountsHandler(message)
        : this.defaultAccountResponse(message);
      this.socket.send(JSON.stringify(result));
    } else if (message.type === "inventory.request") {
      this.socket.send(
        JSON.stringify({
          type: "inventory.result",
          requestId: message.requestId,
          apps: [{ name: "Fake App", executablePath: "C:\\Fake\\app.exe", version: "1.0", publisher: "Test" }],
          scannedAt: new Date().toISOString(),
        }),
      );
    } else if (message.type === "session.file") {
      const request: FakeFileRequest = {
        sessionId: message.sessionId,
        transferId: message.transferId,
        direction: message.direction,
        path: message.path,
        url: message.url,
        filename: message.filename,
        sha256: message.sha256,
        sizeBytes: message.sizeBytes,
        overwrite: message.overwrite,
      };
      this.fileRequests.push(request);
      for (const waiter of this.fileWaiters.splice(0)) waiter(request);
      void this.handleFileRequest(request);
    } else if (message.type === "session.clipboard.files") {
      this.clipboardFilePastes.push({
        sessionId: message.sessionId,
        requestId: message.requestId,
        paths: [...message.paths],
      });
      // The fake agent does not touch a real clipboard. It reports the same
      // typed result the Windows agent sends after setting CF_HDROP.
      this.socket.send(
        JSON.stringify({
          type: "session.clipboard.files.result",
          sessionId: message.sessionId,
          requestId: message.requestId,
          ok: true,
          count: message.paths.length,
        } satisfies AgentToServer),
      );
    } else if (message.type === "session.clipboard.files.request") {
      this.clipboardFileReads.push({ sessionId: message.sessionId, requestId: message.requestId });
    } else if (message.type === "session.display") {
      this.displayRequests.push({ sessionId: message.sessionId, monitorId: message.monitorId });
      const exists = FAKE_MONITORS.some((monitor) => monitor.id === message.monitorId);
      this.socket.send(
        JSON.stringify({
          type: "session.display.result",
          sessionId: message.sessionId,
          monitorId: message.monitorId,
          ok: exists,
          ...(exists ? {} : { error: "DISPLAY_MONITOR_NOT_FOUND" }),
        } satisfies AgentToServer),
      );
    }
  }

  private accountSummary(account: {
    sid: string;
    username: string;
    domain: string;
    enabled: boolean;
    rdp: boolean;
  }): NonNullable<NonNullable<Extract<AgentToServer, { type: "host.accounts.result" }> & { ok: true }>["data"]["account"]> {
    return {
      sid: account.sid,
      username: account.username,
      domain: account.domain,
      accountType: "local",
      enabled: account.enabled,
      description: null,
      local: true,
      groups: account.rdp ? ["Users", "Remote Desktop Users"] : ["Users"],
      administrators: false,
      remoteDesktopUsers: account.rdp,
      sessionIds: [],
      sessionStates: [],
      protectedReason: null,
    };
  }

  private defaultAccountResponse(
    message: Extract<ServerToAgent, { type: "host.accounts.request" }>,
  ): Extract<AgentToServer, { type: "host.accounts.result" }> {
    if (message.action === "create") {
      if (this.fakeAccounts.has(message.payload.username)) {
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: false,
          error: { code: "ACCOUNT_EXISTS", message: "A local account with this name already exists" },
        };
      }
      const account = {
        sid: `S-1-5-21-424242-424242-424242-${1000 + ++this.fakeAccountSeq}`,
        username: message.payload.username,
        domain: "TEST",
        enabled: true,
        rdp: message.payload.rdp,
      };
      this.fakeAccounts.set(account.username, account);
      return {
        type: "host.accounts.result",
        requestId: message.requestId,
        ok: true,
        data: { elevated: true, account: this.accountSummary(account) },
      };
    }
    if (message.action === "list") {
      return {
        type: "host.accounts.result",
        requestId: message.requestId,
        ok: true,
        data: {
          elevated: true,
          accounts: [...this.fakeAccounts.values()].map((account) => this.accountSummary(account)),
        },
      };
    }
    if (message.action === "set-enabled") {
      for (const account of this.fakeAccounts.values()) {
        if (account.sid !== message.payload.sid) continue;
        account.enabled = message.payload.enabled;
        return {
          type: "host.accounts.result",
          requestId: message.requestId,
          ok: true,
          data: { elevated: true, account: this.accountSummary(account) },
        };
      }
      return { type: "host.accounts.result", requestId: message.requestId, ok: true, data: { elevated: true } };
    }
    if (message.action === "delete") {
      for (const [username, account] of this.fakeAccounts) {
        if (account.sid === message.payload.sid) this.fakeAccounts.delete(username);
      }
      return { type: "host.accounts.result", requestId: message.requestId, ok: true, data: { elevated: true } };
    }
    return { type: "host.accounts.result", requestId: message.requestId, ok: true, data: { elevated: true } };
  }

  /** Replies with the typed media result the Windows agent sends. */
  respondMedia(sessionId: string, channel: "audio" | "webcam", state: "active" | "stopped" | "failed", extra: Record<string, unknown> = {}): void {
    this.socket.send(
      JSON.stringify({
        type: "session.media.result",
        sessionId,
        channel,
        state,
        ...extra,
      } satisfies AgentToServer),
    );
  }

  /** Replies with the typed microphone result the Windows agent sends. */
  respondMic(sessionId: string, state: "active" | "stopped" | "failed", code?: string): void {
    this.socket.send(
      JSON.stringify({
        type: "session.mic.result",
        sessionId,
        state,
        ...(code ? { code } : {}),
      } satisfies AgentToServer),
    );
  }

  /** Replies to a clipboard file-list read with the files the test wants exposed. */
  respondClipboardFiles(sessionId: string, requestId: string, files: { path: string; sizeBytes: number }[]): void {
    this.socket.send(
      JSON.stringify({
        type: "session.clipboard.files",
        sessionId,
        requestId,
        files,
      } satisfies AgentToServer),
    );
  }

  /** Provides the bytes a fake download request should return for an exact path. */
  setDownloadFile(path: string, bytes: Uint8Array): void {
    this.downloadFiles.set(path, Buffer.from(bytes));
  }

  private async handleFileRequest(request: FakeFileRequest): Promise<void> {
    try {
      if (!request.url) throw new Error("missing_url");
      const target = new URL(request.url, this.baseUrl);
      if (request.direction === "upload") {
        const response = await fetch(target);
        if (!response.ok) throw new Error(`fetch_${response.status}`);
        const bytes = Buffer.from(await response.arrayBuffer());
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        this.fileUploads.push({
          transferId: request.transferId,
          filename: request.filename ?? request.path,
          bytes,
          sha256,
        });
        this.socket.send(
          JSON.stringify({
            type: "session.file.result",
            transferId: request.transferId,
            ok: true,
            // A real agent reports the absolute path it wrote inside the
            // session directory. The fake root is never created or written.
            path: resolve("/netplus-fake-transfers", request.sessionId, request.filename ?? request.path),
            sha256,
            sizeBytes: bytes.byteLength,
          } satisfies AgentToServer),
        );
        return;
      }
      const bytes = this.downloadFiles.get(request.path);
      if (!bytes) throw new Error("fake_file_not_found");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const response = await fetch(target, {
        method: "POST",
        headers: { "content-type": "application/octet-stream", "x-file-sha256": sha256 },
        body: Buffer.from(bytes) as unknown as BodyInit,
      });
      if (!response.ok) throw new Error(`post_${response.status}`);
      this.socket.send(
        JSON.stringify({
          type: "session.file.result",
          transferId: request.transferId,
          ok: true,
          sha256,
          sizeBytes: bytes.byteLength,
        } satisfies AgentToServer),
      );
    } catch (error) {
      this.socket.send(
        JSON.stringify({
          type: "session.file.result",
          transferId: request.transferId,
          ok: false,
          error: error instanceof Error ? error.message.slice(0, 80) : "fake_transfer_failed",
        } satisfies AgentToServer),
      );
    }
  }

  waitForLaunch(timeoutMs = 5000, index = 0): Promise<FakeLaunch> {
    const existing = this.launches[index];
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("launch did not arrive")), timeoutMs);
      this.launchWaiters.push((launch) => {
        clearTimeout(timer);
        resolve(launch);
      });
    });
  }

  waitForFileRequest(timeoutMs = 5000, index = 0): Promise<FakeFileRequest> {
    const existing = this.fileRequests[index];
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("file request did not arrive")), timeoutMs);
      this.fileWaiters.push((request) => {
        clearTimeout(timer);
        resolve(request);
      });
    });
  }

  waitForDisplayRequest(timeoutMs = 5000, index = 0): Promise<FakeDisplayRequest> {
    const existing = this.displayRequests[index];
    if (existing) return Promise.resolve(existing);
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve, reject) => {
      const poll = () => {
        const found = this.displayRequests[index];
        if (found) {
          resolve(found);
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error("display request did not arrive"));
          return;
        }
        setTimeout(poll, 50);
      };
      poll();
    });
  }

  send(message: AgentToServer): void {
    this.socket.send(JSON.stringify(message));
  }

  sendFrame(sessionId: string, seq = 1): void {
    const header = {
      type: "frame" as const,
      sessionId,
      seq,
      width: 2,
      height: 2,
      format: "jpeg" as const,
      capturedAt: Date.now(),
      sourceRect: { x: 0, y: 0, width: 2, height: 2 },
    };
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    this.socket.send(encodeAgentFrame(header, jpeg), { binary: true });
  }

  /** A syntactically valid H.264/Annex B frame for gateway/recording tests. */
  sendH264Frame(sessionId: string, seq = 1): void {
    const header = {
      type: "frame" as const,
      sessionId,
      seq,
      width: 2,
      height: 2,
      format: "h264" as const,
      key: true,
      capturedAt: Date.now(),
      sourceRect: { x: 0, y: 0, width: 2, height: 2 },
    };
    this.socket.send(encodeAgentFrame(header, Buffer.from([0, 0, 0, 1, 0x65, 0x88])), { binary: true });
  }

  async close(): Promise<void> {
    if (this.socket.readyState === this.socket.CLOSED) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1000);
      this.socket.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      this.socket.close();
    });
  }
}
