import { describe, expect, it } from "vitest";
import {
  HANDOFF_TOKEN_PREFIX,
  buildHandoffUrl,
  createHandoffToken,
  hashHandoffToken,
} from "../../apps/api/src/services/session-handoff.js";

describe("session handoff token helpers", () => {
  it("creates 256-bit prefixed base64url tokens", () => {
    const tokens = Array.from({ length: 32 }, () => createHandoffToken());
    for (const token of tokens) {
      expect(token.startsWith(HANDOFF_TOKEN_PREFIX)).toBe(true);
      // 32 random bytes encode to 43 base64url characters without padding.
      expect(token.slice(HANDOFF_TOKEN_PREFIX.length)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    expect(new Set(tokens).size).toBe(tokens.length);
  });

  it("hashes to a stable 64-character hex digest", () => {
    const token = createHandoffToken();
    expect(hashHandoffToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashHandoffToken(token)).toBe(hashHandoffToken(token));
    expect(hashHandoffToken(token)).not.toBe(token);
  });

  it("puts the token in a URL fragment, never a query string", () => {
    const token = createHandoffToken();
    const url = buildHandoffUrl("http://localhost:5173", token);
    expect(url).toBe(`http://localhost:5173/handoff#${token}`);
    expect(url).not.toContain("?");
    expect(url.split("#")[1]).toBe(token);
    expect(url).not.toContain(hashHandoffToken(token));

    expect(buildHandoffUrl("https://portal.example.ir/", token)).toBe(`https://portal.example.ir/handoff#${token}`);
  });
});
