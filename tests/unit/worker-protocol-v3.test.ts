import { describe, expect, it } from "vitest";
import {
  deriveDirectionalKeys,
  generateConnectionNonce,
  openWorkerMessagesV3,
  sealWorkerMessageV3,
  supervisorHelloProofV3,
  workerHandshakeProofV3,
} from "../../apps/host-agent/src/worker-protocol.js";

const secret = "a".repeat(64);
const challenge = "b".repeat(64);
const sNonce = "c".repeat(64);
const wNonce = "d".repeat(64);

function proof(overrides: Record<string, unknown> = {}) {
  return workerHandshakeProofV3({
    secretHex: secret,
    challengeHex: challenge,
    role: "supervisor",
    peerRole: "worker",
    pid: 42,
    windowsSessionId: 1,
    sessionId: "00000000-0000-4000-8000-000000000001",
    userSid: "S-1-5-21-1-2-3-1001",
    supervisorNonceHex: sNonce,
    workerNonceHex: wNonce,
    ...overrides,
  });
}

describe("IPC v3 core", () => {
  it("binds the supervisor hello proof to nonce, challenge, pid, session and sid", () => {
    const hello = (overrides: Record<string, unknown> = {}) =>
      supervisorHelloProofV3({
        secretHex: secret,
        challengeHex: challenge,
        nonceHex: sNonce,
        pid: 42,
        windowsSessionId: 1,
        sessionId: "00000000-0000-4000-8000-000000000001",
        userSid: "S-1-5-21-1-2-3-1001",
        ...overrides,
      });
    const base = hello();
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(hello({ nonceHex: "e".repeat(64) })).not.toBe(base);
    expect(hello({ challengeHex: "e".repeat(64) })).not.toBe(base);
    expect(hello({ pid: 43 })).not.toBe(base);
    expect(hello({ windowsSessionId: 2 })).not.toBe(base);
    expect(hello({ sessionId: "00000000-0000-4000-8000-000000000002" })).not.toBe(base);
    expect(hello({ userSid: "S-1-5-21-1-2-3-1002" })).not.toBe(base);
    expect(() => hello({ nonceHex: "not-hex" })).toThrow("invalid connection nonce");
  });

  it("derives distinct directional keys bound to both nonces", () => {
    const keys = deriveDirectionalKeys(secret, challenge, sNonce, wNonce);
    expect(keys.s2w.equals(keys.w2s)).toBe(false);
    expect(deriveDirectionalKeys(secret, challenge, sNonce, "e".repeat(64)).s2w.equals(keys.s2w)).toBe(false);
    expect(() => deriveDirectionalKeys(secret, challenge, sNonce, sNonce)).toThrow("nonces must differ");
  });

  it("binds nonces, roles and identity into the proof", () => {
    const base = proof();
    expect(proof({ supervisorNonceHex: "e".repeat(64) })).not.toBe(base);
    expect(proof({ role: "worker", peerRole: "supervisor" })).not.toBe(base);
    expect(proof({ pid: 43 })).not.toBe(base);
    expect(proof({ userSid: "S-1-5-21-1-2-3-1002" })).not.toBe(base);
  });

  it("rejects the wrong direction key or tag", () => {
    const keys = deriveDirectionalKeys(secret, challenge, sNonce, wNonce);
    const frame = sealWorkerMessageV3(keys.s2w, 1, { type: "ping" }, "s2w");
    expect(openWorkerMessagesV3(keys.s2w, { lastSeq: 0 }, frame, "s2w").messages).toHaveLength(1);
    expect(() => openWorkerMessagesV3(keys.w2s, { lastSeq: 0 }, frame, "s2w")).toThrow("authentication failed");
    expect(() => openWorkerMessagesV3(keys.s2w, { lastSeq: 0 }, frame, "w2s")).toThrow("authentication failed");
  });

  it("rejects replay and tampering", () => {
    const keys = deriveDirectionalKeys(secret, challenge, sNonce, wNonce);
    const state = { lastSeq: 0 };
    const one = sealWorkerMessageV3(keys.s2w, 1, { n: 1 }, "s2w");
    openWorkerMessagesV3(keys.s2w, state, one, "s2w");
    expect(() => openWorkerMessagesV3(keys.s2w, state, one, "s2w")).toThrow("replayed");
    const tampered = Buffer.from(one);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => openWorkerMessagesV3(keys.s2w, { lastSeq: 0 }, tampered, "s2w")).toThrow("authentication failed");
  });

  it("generates fresh 32-byte nonces", () => {
    const a = generateConnectionNonce();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(generateConnectionNonce());
  });
});
