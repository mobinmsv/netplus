import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import WebSocket from "ws";
import { encodeAgentFrame, type AgentToServer, type ServerToAgent } from "@netplus/shared";
import { verifyCompactToken } from "../../apps/api/src/lib/crypto.js";
import type { TestClient } from "./http.js";

export interface FakeLaunch {
  sessionId: string;
  app: { id: string; name: string; kind: string; executablePath: string };
  ticket: string;
  claims: Record<string, unknown>;
}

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
  private readonly launchWaiters: ((launch: FakeLaunch) => void)[] = [];

  private constructor(hostId: string, controlPublicKey: string, privateKeyPem: string, publicKeyPem: string, socket: WebSocket) {
    this.hostId = hostId;
    this.controlPublicKey = controlPublicKey;
    this.privateKeyPem = privateKeyPem;
    this.publicKeyPem = publicKeyPem;
    this.socket = socket;
  }

  static async enroll(admin: TestClient, baseUrl: string, name = "TEST-HOST"): Promise<FakeAgent> {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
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
        capabilities: { capture: ["window", "desktop"], codecs: ["jpeg"], maxFps: 60, input: true, clipboard: true, fileTransfer: false },
      }),
    });
    const enrollment = (await enrollResponse.json()) as { hostId: string; controlPublicKey: string; error?: { message?: string } };
    if (!enrollResponse.ok) throw new Error(`enroll failed: ${JSON.stringify(enrollment)}`);
    const agent = new FakeAgent(enrollment.hostId, enrollment.controlPublicKey, privateKeyPem, publicKeyPem, null as unknown as WebSocket);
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
    socket.send(JSON.stringify({ type: "hello", hostId: this.hostId, version: "0.1.0", capabilities: ["test"] } satisfies AgentToServer));
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  private onMessage(raw: string): void {
    let message: ServerToAgent;
    try {
      message = JSON.parse(raw) as ServerToAgent;
    } catch {
      return;
    }
    if (message.type === "launch") {
      const verified = verifyCompactToken(message.ticket, this.controlPublicKey);
      if (!verified.valid) return;
      const launch: FakeLaunch = { sessionId: message.sessionId, app: message.app, ticket: message.ticket, claims: verified.payload };
      this.launches.push(launch);
      for (const waiter of this.launchWaiters.splice(0)) waiter(launch);
      this.socket.send(JSON.stringify({ type: "session.status", sessionId: message.sessionId, status: "running", pid: 4242, windowTitle: message.app.name }));
    } else if (message.type === "terminate") {
      this.terminations.push({ sessionId: message.sessionId, reason: message.reason });
      this.socket.send(JSON.stringify({ type: "session.status", sessionId: message.sessionId, status: "ended", reason: message.reason }));
    } else if (message.type === "ping") {
      this.socket.send(JSON.stringify({ type: "pong", ts: message.ts }));
    } else if (message.type === "inventory.request") {
      this.socket.send(
        JSON.stringify({
          type: "inventory.result",
          requestId: message.requestId,
          apps: [{ name: "Fake App", executablePath: "C:\\Fake\\app.exe", version: "1.0", publisher: "Test" }],
          scannedAt: new Date().toISOString(),
        }),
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
