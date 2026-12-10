import { generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeWorkerFrames,
  deriveDirectionalKeys,
  encodeWorkerFrame,
  generateConnectionNonce,
  openWorkerMessagesV3,
  sealWorkerMessageV3,
  supervisorHelloProofV3,
  verifyWorkerHandshake,
  workerHandshakeProofV3,
  type SecureParseState,
  type WorkerContext,
} from "../../apps/host-agent/src/worker-protocol.js";
import { WindowsSupervisorPlatform } from "../../apps/host-agent/src/supervisor-platform.js";
import {
  currentUserSid,
  currentWindowsSessionId,
  type SpawnedWorkerProcess,
} from "../../apps/host-agent/src/wts-session.js";

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const waitFor = async (predicate: () => boolean, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(100);
  }
  return false;
};

export const connectPipe = async (endpoint: string, timeoutMs = 10_000): Promise<Socket> => {
  const deadline = Date.now() + timeoutMs;
  let last: Error | null = null;
  while (Date.now() < deadline) {
    const socket = await new Promise<Socket | null>((resolve) => {
      const candidate = connect(endpoint);
      candidate.once("error", (error: Error) => {
        last = error;
        candidate.destroy();
        resolve(null);
      });
      candidate.once("connect", () => resolve(candidate));
    });
    if (socket) return socket;
    await sleep(100);
  }
  throw last ?? new Error("pipe connect timeout");
};

export const closed = (socket: Socket, timeoutMs = 5_000): Promise<boolean> =>
  new Promise((resolve) => {
    if (socket.destroyed) return resolve(true);
    const timer = setTimeout(() => resolve(false), timeoutMs);
    socket.once("close", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });

interface Waiter {
  predicate: (message: Record<string, unknown>) => boolean;
  resolve: (message: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export class SecureClient {
  private buffer: Buffer = Buffer.alloc(0);
  private queue: Array<Record<string, unknown>> = [];
  private waiters: Waiter[] = [];
  private sendKey: Buffer | null = null;
  private recvKey: Buffer | null = null;
  private inState: SecureParseState = { lastSeq: 0 };
  private outSeq = 0;
  supervisorNonce = "";
  workerNonce = "";
  lastFrame: Buffer | null = null;

  constructor(
    private readonly socket: Socket,
    private readonly secret: string,
    private readonly challenge: string,
  ) {
    socket.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drain();
    });
    socket.on("close", () => this.failWaiters(new Error("socket_closed")));
    socket.on("error", () => this.failWaiters(new Error("socket_error")));
  }

  private drain(): void {
    try {
      while (this.buffer.length > 0) {
        const before = this.buffer.length;
        if (this.recvKey) {
          const { messages, rest } = openWorkerMessagesV3(this.recvKey, this.inState, this.buffer, "w2s");
          this.buffer = rest;
          for (const message of messages) this.push(message);
        } else {
          const { messages, rest } = decodeWorkerFrames(this.buffer);
          this.buffer = rest;
          for (const message of messages) this.push(message);
        }
        if (this.buffer.length === before) break;
      }
    } catch {
      this.socket.destroy();
    }
  }

  private push(raw: unknown): void {
    const message = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    if (!this.sendKey && message.type === "hello-ok") {
      const workerNonce = String(message.nonce ?? "");
      if (
        Number(message.ipcVersion) !== 3 ||
        !/^[0-9a-f]{64}$/i.test(workerNonce) ||
        !/^[0-9a-f]{64}$/i.test(this.supervisorNonce)
      ) {
        this.socket.destroy();
        return;
      }
      this.workerNonce = workerNonce.toLowerCase();
      const keys = deriveDirectionalKeys(this.secret, this.challenge, this.supervisorNonce, this.workerNonce);
      this.sendKey = keys.s2w;
      this.recvKey = keys.w2s;
      this.outSeq = 0;
      this.inState = { lastSeq: 0 };
    }
    const waiter = this.waiters.find((entry) => entry.predicate(message));
    if (waiter) {
      clearTimeout(waiter.timer);
      this.waiters = this.waiters.filter((entry) => entry !== waiter);
      waiter.resolve(message);
      return;
    }
    this.queue.push(message);
  }

  private failWaiters(error: Error): void {
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.waiters = [];
  }

  next(predicate: (message: Record<string, unknown>) => boolean, timeoutMs = 10_000): Promise<Record<string, unknown>> {
    const existing = this.queue.find(predicate);
    if (existing) {
      this.queue = this.queue.filter((message) => message !== existing);
      return Promise.resolve(existing);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((entry) => entry.timer !== timer);
        reject(new Error("message_timeout"));
      }, timeoutMs);
      this.waiters.push({ predicate, resolve, reject, timer });
    });
  }

  sendSecure(message: Record<string, unknown>): void {
    if (!this.sendKey) throw new Error("secure channel not ready");
    this.outSeq += 1;
    const frame = sealWorkerMessageV3(this.sendKey, this.outSeq, message, "s2w");
    this.socket.write(frame);
    this.lastFrame = frame;
  }

  sendHello(sessionId: string, windowsSessionId: number, userSid: string, pid = process.pid): void {
    this.supervisorNonce = generateConnectionNonce();
    this.socket.write(
      encodeWorkerFrame({
        type: "hello",
        role: "supervisor",
        ipcVersion: 3,
        pid,
        windowsSessionId,
        sessionId,
        userSid,
        challenge: this.challenge,
        nonce: this.supervisorNonce,
        proof: supervisorHelloProofV3({
          secretHex: this.secret,
          challengeHex: this.challenge,
          nonceHex: this.supervisorNonce,
          pid,
          windowsSessionId,
          sessionId,
          userSid,
        }),
        heartbeatIntervalMs: 2_000,
      }),
    );
  }

  async requestRaw(
    op: string,
    args: Record<string, unknown> = {},
    timeoutMs = 10_000,
  ): Promise<Record<string, unknown>> {
    const id = randomUUID();
    this.sendSecure({ type: "request", id, op, args });
    return this.next((message) => message.type === "response" && message.id === id, timeoutMs);
  }

  async request(op: string, args: Record<string, unknown> = {}, timeoutMs = 10_000): Promise<unknown> {
    const response = await this.requestRaw(op, args, timeoutMs);
    if (response.ok !== true) {
      const error = response.error as { code?: string } | undefined;
      throw new Error(error?.code ?? "worker_error");
    }
    return response.result;
  }

  writeRaw(frame: Buffer): void {
    this.socket.write(frame);
  }

  close(): void {
    this.socket.destroy();
  }

  get raw(): Socket {
    return this.socket;
  }
}

export interface WorkerTestRig {
  platform: WindowsSupervisorPlatform;
  worker: SpawnedWorkerProcess;
  endpoint: string;
  secret: string;
  challenge: string;
  context: WorkerContext;
  windowsSessionId: number;
  userSid: string;
  stateDir: string;
  dispose(): Promise<void>;
}

export async function startWorkerTestRig(
  options: { capabilities?: { capture: boolean; input: boolean } } = {},
): Promise<WorkerTestRig> {
  const workerScript = join(process.cwd(), "apps", "host-agent", "dist", "worker.js");
  if (!existsSync(workerScript)) throw new Error(`worker bundle missing: ${workerScript}`);
  const { publicKey } = generateKeyPairSync("ed25519");
  const config = {
    hostId: "00000000-0000-4000-8000-000000000001",
    server: "https://control.example.test",
    controlPublicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
  const stateDir = mkdtempSync(join(tmpdir(), "netplus-worker-rig-"));
  const platform = new WindowsSupervisorPlatform({
    config,
    workerScript,
    nodePath: process.execPath,
    stateDir,
    logFile: null,
    workerLogFile: join(stateDir, "worker.log"),
  });
  const windowsSessionId = currentWindowsSessionId();
  const userSid = currentUserSid();
  if (!userSid) throw new Error("cannot resolve the current user SID");
  const session = {
    windowsSessionId,
    station: "Console",
    username: "",
    domain: "",
    userSid,
    active: true,
  };
  const endpoint = platform.createEndpoint(session);
  const secret = "a".repeat(64);
  const challenge = "b".repeat(64);
  const context: WorkerContext = {
    version: 1,
    hostId: config.hostId,
    server: config.server,
    controlPublicKeyPem: config.controlPublicKeyPem,
    sessionId: randomUUID(),
    userSid,
    allowedPortalUserIds: [],
    pipeName: endpoint,
    workerSecret: secret,
    challenge,
    isolationRoots: [],
    capabilities: options.capabilities ?? { capture: true, input: true },
  };
  const worker = platform.spawnWorker({ session, context });
  return {
    platform,
    worker,
    endpoint,
    secret,
    challenge,
    context,
    windowsSessionId,
    userSid,
    stateDir,
    async dispose() {
      try {
        platform.terminateWorker(worker, "test_cleanup");
      } catch {
        /* already gone */
      }
      try {
        platform.closeWorker(worker);
      } catch {
        /* best effort */
      }
      rmSync(stateDir, { recursive: true, force: true });
    },
  };
}

export async function connectAndAuthenticate(rig: WorkerTestRig): Promise<SecureClient> {
  const socket = await connectPipe(rig.endpoint);
  const client = new SecureClient(socket, rig.secret, rig.challenge);
  client.sendHello(rig.context.sessionId, rig.windowsSessionId, rig.userSid);
  const helloOk = await client.next((message) => message.type === "hello-ok");
  if (Number(helloOk.ipcVersion) !== 3) {
    client.close();
    throw new Error("worker hello-ok is not IPC v3");
  }
  if (Number(helloOk.windowsSessionId) !== rig.windowsSessionId) {
    client.close();
    throw new Error("worker answered from the wrong session");
  }
  // Verify the worker's half of the handshake, not just the session id: a
  // compromised worker must prove possession of the per-spawn secret too.
  const expected = workerHandshakeProofV3({
    secretHex: rig.secret,
    challengeHex: rig.challenge,
    role: "worker",
    peerRole: "supervisor",
    pid: Number(helloOk.pid),
    windowsSessionId: Number(helloOk.windowsSessionId),
    sessionId: String(helloOk.sessionId),
    userSid: String(helloOk.userSid),
    supervisorNonceHex: client.supervisorNonce,
    workerNonceHex: String(helloOk.nonce ?? ""),
  });
  if (!verifyWorkerHandshake(expected, String(helloOk.proof ?? ""))) {
    client.close();
    throw new Error("worker hello-ok proof is invalid");
  }
  return client;
}
