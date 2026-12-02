import { describe, expect, it } from "vitest";
import { encryptSecret, decryptSecret, hashPassword, verifyPassword, passwordHashNeedsRehash, signCompactToken, verifyCompactToken, generateAgentKeyPair } from "../../apps/api/src/lib/crypto.js";
import { generateTotpSecret, totpCode, verifyTotp, normalizeRecoveryCode, generateRecoveryCodes } from "../../apps/api/src/lib/totp.js";

describe("password hashing", () => {
  it("verifies the correct password and rejects a wrong one", async () => {
    const hash = await hashPassword("Correct!Horse2026");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("Correct!Horse2026", hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
    expect(hash).not.toContain("Correct!Horse2026");
  });

  it("marks legacy N=16384 hashes for upgrade and current hashes as current", async () => {
    const legacy = await hashPassword("Legacy!Horse2026");
    const legacyParts = legacy.split("$");
    const downgraded = [legacyParts[0], "16384", ...legacyParts.slice(2)].join("$");
    expect(passwordHashNeedsRehash(downgraded)).toBe(true);
    expect(passwordHashNeedsRehash(await hashPassword("Current!Horse2026"))).toBe(false);
  });

  it("produces unique salts", async () => {
    const [a, b] = await Promise.all([hashPassword("Same!Password2026"), hashPassword("Same!Password2026")]);
    expect(a).not.toBe(b);
  });
});

describe("compact Ed25519 launch tokens", () => {
  it("verifies a signed token and rejects tampering", async () => {
    const keys = await generateAgentKeyPair();
    const token = signCompactToken({ typ: "launch", sid: "s1", app: "a1", exp: Math.floor(Date.now() / 1000) + 60 }, keys.privateKeyPem);
    expect(verifyCompactToken(token, keys.publicKeyPem).valid).toBe(true);
    const [prefix, body, sig] = token.split(".");
    const tamperedBody = Buffer.from(JSON.stringify({ typ: "launch", sid: "s2", app: "a1", exp: Math.floor(Date.now() / 1000) + 60 })).toString("base64url");
    expect(verifyCompactToken(`${prefix}.${tamperedBody}.${sig}`, keys.publicKeyPem).valid).toBe(false);
    expect(verifyCompactToken(`${prefix}.${body}.AAAA`, keys.publicKeyPem).valid).toBe(false);
  });

  it("rejects expired tokens", async () => {
    const keys = await generateAgentKeyPair();
    const token = signCompactToken({ typ: "launch", exp: Math.floor(Date.now() / 1000) - 5 }, keys.privateKeyPem);
    const result = verifyCompactToken(token, keys.publicKeyPem);
    expect(result.valid).toBe(false);
    expect(result.error).toBe("expired");
  });
});

describe("encrypted MFA secret storage", () => {
  it("round-trips with AES-GCM and rejects a wrong key", () => {
    const encrypted = encryptSecret("GEZDGNBVGY3TQOJQ", "a-strong-session-secret-32-bytes-long");
    expect(encrypted).not.toContain("GEZDGNBVGY3TQOJQ");
    expect(decryptSecret(encrypted, "a-strong-session-secret-32-bytes-long")).toBe("GEZDGNBVGY3TQOJQ");
    expect(() => decryptSecret(encrypted, "another-secret")).toThrow();
  });
});

describe("TOTP (RFC 6238 SHA-1)", () => {
  it("matches the published test vector at 59 seconds", () => {
    // RFC 6238 uses ASCII "12345678901234567890" => base32 secret
    // GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ.
    expect(totpCode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", Math.floor(59 / 30))).toBe("287082");
  });

  it("accepts ±1 step and prevents replay of an already used step", () => {
    const secret = generateTotpSecret();
    const step = Math.floor(Date.now() / 30_000);
    const code = totpCode(secret, step);
    const first = verifyTotp(secret, code, null);
    expect(first.valid).toBe(true);
    expect(first.step).toBe(step);
    expect(verifyTotp(secret, code, step).valid).toBe(false);
    expect(verifyTotp(secret, totpCode(secret, step + 1), step).valid).toBe(true);
  });

  it("normalizes and generates one-time recovery code material", () => {
    expect(normalizeRecoveryCode(" ab-cd ef ")).toBe("ABCDEF");
    const codes = generateRecoveryCodes(10);
    expect(new Set(codes).size).toBe(10);
    expect(codes.every((code) => /^[A-F0-9]{5}-[A-F0-9]{5}-[A-F0-9]{5}-[A-F0-9]{5}$/.test(code))).toBe(true);
  });
});
