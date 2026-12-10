import { describe, expect, it } from "vitest";
import {
  MAX_WORKER_FRAME_BYTES,
  decodeWorkerContext,
  decodeWorkerFrames,
  deriveSessionKey,
  encodeWorkerContext,
  encodeWorkerFrame,
  isWorkerContext,
  isWorkerEndpoint,
  openWorkerMessages,
  sealWorkerMessage,
  workerHandshakeProof,
  verifyWorkerHandshake,
  type SecureParseState,
  type WorkerContext,
} from "../../apps/host-agent/src/worker-protocol.js";

const context: WorkerContext = {
  version: 1,
  hostId: "00000000-0000-4000-8000-000000000001",
  server: "https://control.example.test",
  controlPublicKeyPem: "-----BEGIN PUBLIC KEY-----\nZmFrZQ==\n-----END PUBLIC KEY-----",
  sessionId: "00000000-0000-4000-8000-000000000002",
  userSid: "S-1-5-21-100-200-300-1001",
  allowedPortalUserIds: ["00000000-0000-4000-8000-000000000003"],
  pipeName: "\\\\.\\pipe\\netplus-worker-2-0123456789abcdef0123456789abcdef",
  workerSecret: "a".repeat(64),
  challenge: "b".repeat(64),
  isolationRoots: ["C:\\ProgramData\\NetPlus\\sessions"],
};

describe("worker IPC context", () => {
  it("round-trips a valid context and rejects tampering", () => {
    const encoded = encodeWorkerContext(context);
    expect(decodeWorkerContext(encoded)).toEqual(context);
    expect(decodeWorkerContext(encoded.replace('"userSid":"S-1-', '"userSid":"X-1-'))).toBeNull();
    expect(decodeWorkerContext(encoded.replace('"workerSecret":"a', '"workerSecret":"z'))).toBeNull();
    expect(decodeWorkerContext(undefined)).toBeNull();
    expect(decodeWorkerContext("{}")).toBeNull();
    expect(isWorkerContext({ ...context, controlPublicKeyPem: "private" })).toBe(false);
  });
});

describe("worker mutual handshake", () => {
  const input = {
    secretHex: context.workerSecret,
    challengeHex: context.challenge,
    role: "worker" as const,
    pid: 4242,
    windowsSessionId: 2,
    sessionId: context.sessionId,
    userSid: context.userSid,
  };

  it("binds role, PID, Windows session, remote session and SID", () => {
    const proof = workerHandshakeProof(input);
    expect(verifyWorkerHandshake(proof, proof)).toBe(true);
    expect(verifyWorkerHandshake(proof, workerHandshakeProof({ ...input, pid: 4243 }))).toBe(false);
    expect(verifyWorkerHandshake(proof, workerHandshakeProof({ ...input, windowsSessionId: 3 }))).toBe(false);
    expect(verifyWorkerHandshake(proof, workerHandshakeProof({ ...input, sessionId: "00000000-0000-4000-8000-000000000099" }))).toBe(false);
    expect(verifyWorkerHandshake(proof, workerHandshakeProof({ ...input, userSid: "S-1-5-21-100-200-300-1002" }))).toBe(false);
    expect(verifyWorkerHandshake(proof, workerHandshakeProof({ ...input, role: "supervisor" }))).toBe(false);
    expect(verifyWorkerHandshake(proof, "not-a-proof")).toBe(false);
  });

  it("rejects an invalid secret or non-positive process/session id", () => {
    for (const bad of [
      { ...input, secretHex: "x" },
      { ...input, pid: 0 },
      { ...input, windowsSessionId: 0 },
    ]) {
      expect(() => workerHandshakeProof(bad)).toThrow();
    }
  });
});

describe("worker frame framing", () => {
  it("decodes split and coalesced frames without losing bytes", () => {
    const first = encodeWorkerFrame({ type: "hello", value: 1 });
    const second = encodeWorkerFrame({ type: "ready", value: 2 });
    const split = decodeWorkerFrames(first.subarray(0, 5));
    expect(split.messages).toEqual([]);
    expect(split.rest).toHaveLength(5);
    const rest = Buffer.concat([split.rest, first.subarray(5), second]);
    expect(decodeWorkerFrames(rest).messages).toEqual([
      { type: "hello", value: 1 },
      { type: "ready", value: 2 },
    ]);
  });

  it("rejects an oversized or impossible frame length", () => {
    const huge = Buffer.alloc(4);
    huge.writeUInt32BE(MAX_WORKER_FRAME_BYTES + 1, 0);
    expect(() => decodeWorkerFrames(huge)).toThrow("worker frame length out of bounds");
    const tooSmall = Buffer.alloc(4);
    tooSmall.writeUInt32BE(1, 0);
    expect(() => decodeWorkerFrames(tooSmall)).toThrow("worker frame length out of bounds");
  });
});

describe("secure post-handshake channel", () => {
  const key = deriveSessionKey(context.workerSecret, context.challenge);

  it("round-trips ordered messages and rejects replay/out-of-order frames", () => {
    const state: SecureParseState = { lastSeq: 0 };
    const first = sealWorkerMessage(key, 1, { type: "heartbeat", seq: 1 });
    const second = sealWorkerMessage(key, 2, { type: "status", windows: 3 });
    const parsed = openWorkerMessages(key, state, Buffer.concat([first, second]));
    expect(parsed.messages).toEqual([
      { type: "heartbeat", seq: 1 },
      { type: "status", windows: 3 },
    ]);
    expect(state.lastSeq).toBe(2);
    expect(() => openWorkerMessages(key, state, first)).toThrow(/replayed or out-of-order/);
    const replayState: SecureParseState = { lastSeq: 0 };
    expect(() => openWorkerMessages(key, replayState, Buffer.concat([second, first]))).toThrow();
  });

  it("rejects a tampered body and an oversized frame", () => {
    const state: SecureParseState = { lastSeq: 0 };
    const frame = sealWorkerMessage(key, 1, { type: "status", secret: "x" });
    const tampered = Buffer.from(frame);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => openWorkerMessages(key, state, tampered)).toThrow(/authentication failed/);
    const wrongKey = deriveSessionKey("b".repeat(64), context.challenge);
    expect(() => openWorkerMessages(wrongKey, { lastSeq: 0 }, frame)).toThrow(/authentication failed/);
    expect(() => sealWorkerMessage(key, 1, { type: "x", data: "a".repeat(MAX_WORKER_FRAME_BYTES) })).toThrow();
  });

  it("accepts the AF_UNIX endpoint and rejects traversal/foreign paths", () => {
    expect(isWorkerEndpoint("C:\\ProgramData\\NetPlusHostAgent\\ipc\\2-abcd\\np-2-0123456789abcdef.sock")).toBe(true);
    expect(isWorkerEndpoint("C:\\Users\\x\\..\\evil\\np-2-0123456789abcdef.sock")).toBe(false);
    expect(isWorkerEndpoint("\\\\.\\pipe\\netplus-worker-2-0123456789abcdef0123456789abcdef")).toBe(true);
    expect(isWorkerEndpoint("C:\\tmp\\other.sock")).toBe(false);
  });
});
