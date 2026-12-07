import { createPrivateKey, sign as nodeSign, webcrypto, type JsonWebKey } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  deviceChallengeMessage,
  evaluateDeviceTrust,
  validateDevicePublicKeyJwk,
  verifyDeviceProof,
  type TrustedDevicePolicy,
  type TrustedDevicePublicKeyJwk,
} from "../../apps/api/src/auth/trusted-devices.js";
import { SoftDeviceKey } from "../helpers/soft-device.js";

const BASE_POLICY: TrustedDevicePolicy = { mode: "optional", trustDays: 30 };
const CREATED_AT = new Date("2026-01-01T00:00:00.000Z");

function activeDevice(overrides: Partial<{ status: string; createdAt: Date; lastUserAgent: string; lastIp: string }> = {}) {
  return {
    status: "active",
    createdAt: CREATED_AT,
    lastUserAgent: "Browser/1.0",
    lastIp: "10.0.0.10",
    ...overrides,
  };
}

function evaluate(overrides: Partial<Parameters<typeof evaluateDeviceTrust>[0]> = {}) {
  return evaluateDeviceTrust({
    policy: BASE_POLICY,
    device: activeDevice(),
    userAgent: "Browser/1.0",
    ip: "10.0.0.10",
    totpEnabled: true,
    now: new Date("2026-01-02T00:00:00.000Z"),
    ...overrides,
  });
}

describe("trusted device trust matrix", () => {
  it("trusts an active, unexpired, same-UA device with TOTP enabled", () => {
    const result = evaluate();
    expect(result.trusted).toBe(true);
    expect(result.reason).toBe("trusted");
    expect(result.ipChanged).toBe(false);
    expect(result.expiresAt?.toISOString()).toBe("2026-01-31T00:00:00.000Z");
  });

  it("is off by default policy and never trusts when mode is off", () => {
    expect(evaluate({ policy: { mode: "off", trustDays: 30 } })).toMatchObject({
      trusted: false,
      reason: "policy_off",
    });
  });

  it("rejects an unknown device", () => {
    expect(evaluate({ device: null })).toMatchObject({ trusted: false, reason: "unknown" });
  });

  it("rejects a revoked device", () => {
    expect(evaluate({ device: activeDevice({ status: "revoked" }) })).toMatchObject({
      trusted: false,
      reason: "revoked",
    });
  });

  it("rejects when TOTP has been disabled", () => {
    expect(evaluate({ totpEnabled: false })).toMatchObject({ trusted: false, reason: "totp_disabled" });
  });

  it("steps up when the user agent changes", () => {
    expect(evaluate({ userAgent: "Browser/2.0" })).toMatchObject({
      trusted: false,
      reason: "user_agent_changed",
    });
  });

  it("keeps trust on an IP change but reports the signal", () => {
    const result = evaluate({ ip: "10.0.0.99" });
    expect(result.trusted).toBe(true);
    expect(result.ipChanged).toBe(true);
  });

  it("expires exactly at created_at + trustDays", () => {
    expect(
      evaluate({ now: new Date(CREATED_AT.getTime() + 30 * 86_400_000) }),
    ).toMatchObject({ trusted: false, reason: "expired" });
    expect(
      evaluate({ now: new Date(CREATED_AT.getTime() + 30 * 86_400_000 - 1) }).trusted,
    ).toBe(true);
  });

  it("applies a lowered trustDays policy immediately", () => {
    expect(
      evaluate({
        policy: { mode: "optional", trustDays: 1 },
        now: new Date("2026-01-03T00:00:00.000Z"),
      }),
    ).toMatchObject({ trusted: false, reason: "expired" });
  });
});

describe("device public JWK validation", () => {
  it("accepts exactly kty/crv/x/y from a real P-256 key", async () => {
    const key = await SoftDeviceKey.create();
    expect(validateDevicePublicKeyJwk(key.publicJwk)).toEqual(key.publicJwk);
  });

  it("rejects a private JWK containing d", async () => {
    const key = await SoftDeviceKey.create();
    expect(() => validateDevicePublicKeyJwk({ ...key.publicJwk, d: "secret" })).toThrow();
  });

  it.each([
    ["key_ops", { key_ops: ["verify"] }],
    ["ext", { ext: true }],
    ["alg", { alg: "ES256" }],
    ["use", { use: "sig" }],
  ])("rejects the extra member %s", async (_name, extra) => {
    const key = await SoftDeviceKey.create();
    expect(() => validateDevicePublicKeyJwk({ ...key.publicJwk, ...extra })).toThrow();
  });

  it("rejects wrong kty/crv and malformed coordinates", async () => {
    const key = await SoftDeviceKey.create();
    expect(() => validateDevicePublicKeyJwk({ ...key.publicJwk, kty: "RSA" })).toThrow();
    expect(() => validateDevicePublicKeyJwk({ ...key.publicJwk, crv: "P-384" })).toThrow();
    expect(() => validateDevicePublicKeyJwk({ ...key.publicJwk, x: key.publicJwk.x.slice(1) })).toThrow();
    expect(() => validateDevicePublicKeyJwk({ ...key.publicJwk, x: `${key.publicJwk.x}=` })).toThrow();
    expect(() => validateDevicePublicKeyJwk({ ...key.publicJwk, y: `${key.publicJwk.y}!` })).toThrow();
  });

  it("rejects a point that is not on P-256", () => {
    const zero = "A".repeat(43);
    expect(() => validateDevicePublicKeyJwk({ kty: "EC", crv: "P-256", x: zero, y: zero })).toThrow();
  });

  it("rejects arrays, null and primitives", () => {
    expect(() => validateDevicePublicKeyJwk(null)).toThrow();
    expect(() => validateDevicePublicKeyJwk([])).toThrow();
    expect(() => validateDevicePublicKeyJwk("jwk")).toThrow();
  });
});

describe("device proof verification", () => {
  it("verifies a real WebCrypto P-256 P1363 signature", async () => {
    const key = await SoftDeviceKey.create();
    const challenge = "challenge-value";
    const signature = await key.sign(challenge);
    expect(Buffer.from(signature, "base64url")).toHaveLength(64);
    expect(verifyDeviceProof(key.publicJwk, challenge, signature)).toBe(true);
  });

  it("rejects the same signature for a different challenge", async () => {
    const key = await SoftDeviceKey.create();
    const signature = await key.sign("challenge-a");
    expect(verifyDeviceProof(key.publicJwk, "challenge-b", signature)).toBe(false);
  });

  it("rejects a signature from another key", async () => {
    const signer = await SoftDeviceKey.create();
    const other = await SoftDeviceKey.create();
    const signature = await signer.sign("challenge");
    expect(verifyDeviceProof(other.publicJwk, "challenge", signature)).toBe(false);
  });

  it("rejects DER-encoded ECDSA signatures", async () => {
    const pair = (await webcrypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const publicJwk = (await webcrypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
    const privateJwk = (await webcrypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
    const privateKey = createPrivateKey({ key: privateJwk, format: "jwk" });
    const der = nodeSign("sha256", deviceChallengeMessage("challenge"), privateKey);
    expect(der).not.toHaveLength(64);
    expect(verifyDeviceProof(publicJwk, "challenge", der.toString("base64url"))).toBe(false);
  });

  it("rejects non-canonical, padded and truncated signatures", async () => {
    const key = await SoftDeviceKey.create();
    const signature = await key.sign("challenge");
    expect(verifyDeviceProof(key.publicJwk, "challenge", `${signature}=`)).toBe(false);
    expect(verifyDeviceProof(key.publicJwk, "challenge", signature.slice(0, -2))).toBe(false);
    expect(verifyDeviceProof(key.publicJwk, "challenge", "")).toBe(false);
  });
});

describe("device key type narrowing", () => {
  it("accepts the emitted public JWK shape as TrustedDevicePublicKeyJwk", async () => {
    const key = await SoftDeviceKey.create();
    const jwk: TrustedDevicePublicKeyJwk = validateDevicePublicKeyJwk(key.publicJwk);
    expect(jwk.x).toHaveLength(43);
    expect(jwk.y).toHaveLength(43);
  });
});
