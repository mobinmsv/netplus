import { describe, expect, it } from "vitest";
import { normalizeDenialIp } from "../../apps/api/src/security/denylist.js";

describe("IP denial normalization (SEC-B)", () => {
  it("normalizes IPv4 input", () => {
    expect(normalizeDenialIp(" 203.0.113.9 ")).toBe("203.0.113.9");
  });

  it("normalizes IPv6 input to its canonical form", () => {
    expect(normalizeDenialIp("2001:0db8:0:0:0:0:0:1")).toBe("2001:db8::1");
  });

  it("rejects an invalid address instead of storing a rule that matches nothing", () => {
    expect(() => normalizeDenialIp("999.1.1.1")).toThrowError(/IP/);
    expect(() => normalizeDenialIp("not-an-ip")).toThrowError(/IP/);
    expect(() => normalizeDenialIp("")).toThrowError(/IP/);
  });
});
