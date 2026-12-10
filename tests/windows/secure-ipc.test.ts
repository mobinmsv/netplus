import { afterAll, describe, expect, it } from "vitest";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  decodeWorkerFrames,
  deriveDirectionalKeys,
  encodeWorkerFrame,
  generateConnectionNonce,
  openWorkerMessagesV3,
  sealWorkerMessageV3,
  supervisorHelloProofV3,
  type SecureParseState,
  type WorkerContext,
} from "../../apps/host-agent/src/worker-protocol.js";
import { WindowsSupervisorPlatform } from "../../apps/host-agent/src/supervisor-platform.js";
import {
  currentUserSid,
  currentWindowsSessionId,
  processAlive,
  processCreationTime,
} from "../../apps/host-agent/src/wts-session.js";

/**
 * Opt-in real-Windows secure IPC test for the worker public pipe.
 *
 * Proves, against a real worker + native pipe guard:
 * - allowed handshake and correlated/concurrent requests;
 * - unauthorized proof, wrong session/SID, malformed and oversized frames do
 *   not kill the worker;
 * - a privileged op is rejected;
 * - replaying a secure frame closes the channel;
 * - the public pipe SDDL is SYSTEM + the session user only (reported by the guard).
 *
 * Run:
 *   pnpm --filter @netplus/host-agent build
 *   NETPLUS_WINDOWS_IPC=1 pnpm exec vitest run --config vitest.windows.config.ts tests/windows/secure-ipc.test.ts
 */

const RUN = process.platform === "win32" && process.env.NETPLUS_WINDOWS_IPC === "1";
const WORKER_SCRIPT = join(process.cwd(), "apps", "host-agent", "dist", "worker.js");
const dirs: string[] = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async (predicate: () => boolean, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(100);
  }
  return false;
};

const connectPipe = async (endpoint: string, timeoutMs = 10_000): Promise<Socket> => {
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

const closed = (socket: Socket, timeoutMs = 5_000): Promise<boolean> =>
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

class SecureClient {
  private buffer: Buffer = Buffer.alloc(0);
  private queue: Array<Record<string, unknown>> = [];
  private waiters: Waiter[] = [];
  private sendKey: Buffer | null = null;
  private recvKey: Buffer | null = null;
  private inState: SecureParseState = { lastSeq: 0 };
  private outSeq = 0;
  supervisorNonce = "";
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
    // Switch synchronously on hello-ok so a secure frame in the same chunk is
    // parsed with the secure parser, mirroring the supervisor.
    if (!this.sendKey && message.type === "hello-ok") {
      const workerNonce = String(message.nonce ?? "");
      expect(Number(message.ipcVersion)).toBe(3);
      expect(workerNonce).toMatch(/^[0-9a-f]{64}$/i);
      if (!/^[0-9a-f]{64}$/i.test(this.supervisorNonce)) {
        this.socket.destroy();
        return;
      }
      const keys = deriveDirectionalKeys(this.secret, this.challenge, this.supervisorNonce, workerNonce);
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

  next(predicate: (message: Record<string, unknown>) => boolean, timeoutMs = 8_000): Promise<Record<string, unknown>> {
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

  writeRaw(frame: Buffer): void {
    this.socket.write(frame);
  }

  get raw(): Socket {
    return this.socket;
  }
}

describe.skipIf(!RUN)("secure worker IPC (real Windows)", () => {
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it("rejects unauthorized/malformed/oversized frames without killing the worker, then serves a valid authenticated channel", async () => {
    if (!existsSync(WORKER_SCRIPT)) throw new Error(`worker bundle missing: ${WORKER_SCRIPT}`);
    const { publicKey } = generateKeyPairSync("ed25519");
    const config = {
      hostId: "00000000-0000-4000-8000-000000000001",
      server: "https://control.example.test",
      controlPublicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    };
    const stateDir = mkdtempSync(join(tmpdir(), "netplus-ipc-"));
    dirs.push(stateDir);
    const platform = new WindowsSupervisorPlatform({
      config,
      workerScript: WORKER_SCRIPT,
      nodePath: process.execPath,
      stateDir,
      logFile: null,
      workerLogFile: join(stateDir, "worker.log"),
    });
    const windowsSessionId = currentWindowsSessionId();
    const session = {
      windowsSessionId,
      station: "Console",
      username: "",
      domain: "",
      userSid: currentUserSid(),
      active: true,
    };
    expect(session.userSid).toBeTruthy();
    const endpoint = platform.createEndpoint(session);
    const secret = "a".repeat(64);
    const challenge = "b".repeat(64);
    const context: WorkerContext = {
      version: 1,
      hostId: config.hostId,
      server: config.server,
      controlPublicKeyPem: config.controlPublicKeyPem,
      sessionId: randomUUID(),
      userSid: session.userSid!,
      allowedPortalUserIds: [],
      pipeName: endpoint,
      workerSecret: secret,
      challenge,
      isolationRoots: [],
    };
    const worker = platform.spawnWorker({ session, context });
    try {
      const workerCreation = processCreationTime(worker.pid);
      expect(processAlive(worker.pid, workerCreation)).toBe(true);

      // 1. Malformed frame (valid length, invalid JSON).
      {
        const socket = await connectPipe(endpoint);
        const frame = Buffer.alloc(4 + 3);
        frame.writeUInt32BE(3, 0);
        frame.write("{{{", 4);
        socket.write(frame);
        expect(await closed(socket, 5_000)).toBe(true);
        expect(processAlive(worker.pid, workerCreation)).toBe(true);
      }
      // 2. Oversized length.
      {
        const socket = await connectPipe(endpoint);
        const frame = Buffer.alloc(4);
        frame.writeUInt32BE(2 * 1024 * 1024, 0);
        socket.write(frame);
        expect(await closed(socket, 5_000)).toBe(true);
        expect(processAlive(worker.pid, workerCreation)).toBe(true);
      }
      // 3. Unauthorized proof.
      {
        const socket = await connectPipe(endpoint);
        socket.write(
          encodeWorkerFrame({
            type: "hello",
            role: "supervisor",
            ipcVersion: 3,
            pid: process.pid,
            windowsSessionId,
            sessionId: context.sessionId,
            userSid: context.userSid,
            challenge,
            nonce: generateConnectionNonce(),
            proof: "f".repeat(64),
          }),
        );
        expect(await closed(socket, 5_000)).toBe(true);
        expect(processAlive(worker.pid, workerCreation)).toBe(true);
      }
      // 4. Wrong session id with a structurally valid proof for that claim.
      {
        const socket = await connectPipe(endpoint);
        const wrongSession = windowsSessionId + 1;
        const nonce = generateConnectionNonce();
        socket.write(
          encodeWorkerFrame({
            type: "hello",
            role: "supervisor",
            ipcVersion: 3,
            pid: process.pid,
            windowsSessionId: wrongSession,
            sessionId: context.sessionId,
            userSid: context.userSid,
            challenge,
            nonce,
            proof: supervisorHelloProofV3({
              secretHex: secret,
              challengeHex: challenge,
              nonceHex: nonce,
              pid: process.pid,
              windowsSessionId: wrongSession,
              sessionId: context.sessionId,
              userSid: context.userSid,
            }),
          }),
        );
        expect(await closed(socket, 5_000)).toBe(true);
        expect(processAlive(worker.pid, workerCreation)).toBe(true);
      }
      // 5. Wrong SID with a valid proof for the wrong SID.
      {
        const socket = await connectPipe(endpoint);
        const wrongSid = "S-1-5-21-0-0-0-9999";
        const nonce = generateConnectionNonce();
        socket.write(
          encodeWorkerFrame({
            type: "hello",
            role: "supervisor",
            ipcVersion: 3,
            pid: process.pid,
            windowsSessionId,
            sessionId: context.sessionId,
            userSid: wrongSid,
            challenge,
            nonce,
            proof: supervisorHelloProofV3({
              secretHex: secret,
              challengeHex: challenge,
              nonceHex: nonce,
              pid: process.pid,
              windowsSessionId,
              sessionId: context.sessionId,
              userSid: wrongSid,
            }),
          }),
        );
        expect(await closed(socket, 5_000)).toBe(true);
        expect(processAlive(worker.pid, workerCreation)).toBe(true);
      }
      // 5b. A v2 hello is rejected even with a valid v3-format proof.
      {
        const socket = await connectPipe(endpoint);
        const nonce = generateConnectionNonce();
        socket.write(
          encodeWorkerFrame({
            type: "hello",
            role: "supervisor",
            ipcVersion: 2,
            pid: process.pid,
            windowsSessionId,
            sessionId: context.sessionId,
            userSid: context.userSid,
            challenge,
            nonce,
            proof: supervisorHelloProofV3({
              secretHex: secret,
              challengeHex: challenge,
              nonceHex: nonce,
              pid: process.pid,
              windowsSessionId,
              sessionId: context.sessionId,
              userSid: context.userSid,
            }),
          }),
        );
        expect(await closed(socket, 5_000)).toBe(true);
        expect(processAlive(worker.pid, workerCreation)).toBe(true);
      }

      // 6. Allowed connection: real handshake over the proxied public pipe.
      const socket = await connectPipe(endpoint);
      const client = new SecureClient(socket, secret, challenge);
      client.sendHello(context.sessionId, windowsSessionId, context.userSid);
      const helloOk = await client.next((message) => message.type === "hello-ok");
      expect(Number(helloOk.windowsSessionId)).toBe(windowsSessionId);

      // 7. Correlated identity request.
      const identityId = randomUUID();
      client.sendSecure({ type: "request", id: identityId, op: "identity", args: {} });
      const identity = await client.next(
        (message) => message.type === "response" && message.id === identityId,
      );
      expect(identity.ok).toBe(true);
      expect((identity.result as { windowsSessionId?: number }).windowsSessionId).toBe(windowsSessionId);

      // 8. Unauthorized privileged op.
      const forbiddenId = randomUUID();
      client.sendSecure({ type: "request", id: forbiddenId, op: "service.elevate", args: {} });
      const forbidden = await client.next(
        (message) => message.type === "response" && message.id === forbiddenId,
      );
      expect(forbidden.ok).toBe(false);
      expect((forbidden.error as { code?: string }).code).toBe("forbidden_op");

      // 9. Concurrent requests are correlated by id.
      const firstId = randomUUID();
      const secondId = randomUUID();
      client.sendSecure({ type: "request", id: firstId, op: "identity", args: {} });
      client.sendSecure({ type: "request", id: secondId, op: "windows", args: { limit: 8 } });
      const firstResponse = await client.next(
        (message) => message.type === "response" && message.id === firstId,
      );
      const secondResponse = await client.next(
        (message) => message.type === "response" && message.id === secondId,
      );
      expect(firstResponse.ok).toBe(true);
      expect(secondResponse.ok).toBe(true);
      expect(Array.isArray((secondResponse.result as { windows?: unknown[] }).windows)).toBe(true);

      // 10. Cancel is acknowledged on the wire.
      const captureId = randomUUID();
      client.sendSecure({ type: "request", id: captureId, op: "capture", args: {} });
      client.sendSecure({ type: "cancel", id: captureId });
      const cancelAck = await client.next((message) => message.type === "cancel-ack" && message.id === captureId);
      expect(cancelAck.id).toBe(captureId);

      // 11. The pipe guard reported an ACL without Everyone/Anonymous.
      const aclFile = join(process.cwd(), "apps", "host-agent", "dist", "native", `worker-${worker.pid}.acl.txt`);
      expect(await waitFor(() => existsSync(aclFile), 5_000)).toBe(true);
      const acl = readFileSync(aclFile, "utf8");
      expect(acl).toMatch(/;;;SY\)/);
      expect(acl).toContain(session.userSid!);
      expect(acl).not.toMatch(/\(A;;[^)]*;;;(WD|AN|BU|AU|IU)\)/);

      // 12. Replaying a secure frame closes the authenticated channel.
      expect(client.lastFrame).not.toBeNull();
      client.writeRaw(client.lastFrame!);
      expect(await closed(socket, 5_000)).toBe(true);
      expect(await waitFor(() => !processAlive(worker.pid, workerCreation), 8_000)).toBe(true);
    } finally {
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
    }
  }, 120_000);
});
