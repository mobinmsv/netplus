import { describe, expect, it } from "vitest";
import {
  signFileTransferToken,
  verifyFileTransferToken,
} from "../../apps/api/src/services/file-transfer-tokens.js";

const SECRET = "unit-test-file-transfer-secret-with-enough-entropy";
const base = {
  tid: "11111111-1111-4111-8111-111111111111",
  sid: "22222222-2222-4222-8222-222222222222",
  dir: "upload" as const,
  host: "33333333-3333-4333-8333-333333333333",
  exp: Math.floor(Date.now() / 1000) + 600,
};

describe("one-time file-transfer HMAC token", () => {
  it("round-trips the bound claims", () => {
    const token = signFileTransferToken(SECRET, base);
    const verified = verifyFileTransferToken(SECRET, token);
    expect(verified.valid).toBe(true);
    if (verified.valid) expect(verified.claims).toMatchObject(base);
  });

  it("rejects a tampered payload or signature and a different secret", () => {
    const token = signFileTransferToken(SECRET, base);
    const [version, body, mac] = token.split(".");
    const payload = JSON.parse(Buffer.from(body!, "base64url").toString("utf8"));
    payload.host = "44444444-4444-4444-8444-444444444444";
    const tamperedBody = Buffer.from(JSON.stringify(payload)).toString("base64url");
    expect(verifyFileTransferToken(SECRET, `${version}.${tamperedBody}.${mac}`)).toMatchObject({
      valid: false,
      error: "bad_signature",
    });
    expect(verifyFileTransferToken(`${SECRET}-different`, token)).toMatchObject({
      valid: false,
      error: "bad_signature",
    });
    expect(verifyFileTransferToken(SECRET, "not-a-token")).toMatchObject({ valid: false, error: "malformed" });
  });

  it("rejects expired tokens and malformed claim shapes", () => {
    const expired = signFileTransferToken(SECRET, { ...base, exp: Math.floor(Date.now() / 1000) - 1 });
    expect(verifyFileTransferToken(SECRET, expired)).toMatchObject({ valid: false, error: "expired" });
    const malformed = signFileTransferToken(SECRET, { ...base, host: "" });
    expect(verifyFileTransferToken(SECRET, malformed)).toMatchObject({ valid: false, error: "bad_claims" });
  });
});
