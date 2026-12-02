import { describe, expect, it } from "vitest";
import { selectHost, type HostCandidate } from "../../apps/api/src/services/broker.js";
import { decodeAgentFrame, encodeAgentFrame } from "@netplus/shared";

function host(id: string, overrides: Partial<HostCandidate> = {}): HostCandidate {
  return { id, status: "online", maintenance: false, weight: 10, activeSessions: 0, ...overrides };
}

describe("load-aware host selection", () => {
  it("returns null when no host is online", () => {
    expect(selectHost([host("a", { status: "offline" }), host("b", { maintenance: true })], null)).toBeNull();
  });

  it("honours a pinned host only when it is usable", () => {
    const candidates = [host("a", { activeSessions: 9 }), host("b")];
    expect(selectHost(candidates, "a")?.id).toBe("a");
    expect(selectHost([host("a", { maintenance: true }), host("b")], "a")).toBeNull();
  });

  it("prefers the lowest sessions/weight ratio, then higher weight", () => {
    expect(selectHost([host("a", { activeSessions: 6, weight: 10 }), host("b", { activeSessions: 2, weight: 10 })], null)?.id).toBe("b");
    expect(selectHost([host("a", { activeSessions: 2, weight: 10 }), host("b", { activeSessions: 1, weight: 10 })], null)?.id).toBe("b");
    expect(selectHost([host("a", { activeSessions: 3, weight: 10 }), host("b", { activeSessions: 1, weight: 3 })], null)?.id).toBe("a");
  });

  it("is deterministic for equal load", () => {
    const candidates = [host("b"), host("a")];
    expect(selectHost(candidates, null)?.id).toBe("a");
    expect(selectHost(candidates.slice().reverse(), null)?.id).toBe("a");
  });
});

describe("agent frame codec", () => {
  it("round-trips a header and image bytes", () => {
    const image = Uint8Array.from([0xff, 0xd8, 1, 2, 3, 4, 0xff, 0xd9]);
    const encoded = encodeAgentFrame(
      {
        type: "frame",
        sessionId: "s-1",
        seq: 9,
        width: 100,
        height: 50,
        format: "jpeg",
        capturedAt: 123,
        sourceRect: { x: 0, y: 0, width: 100, height: 50 },
      },
      image,
    );
    const decoded = decodeAgentFrame(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded!.header.sessionId).toBe("s-1");
    expect(decoded!.header.width).toBe(100);
    expect(Array.from(decoded!.image)).toEqual(Array.from(image));
  });

  it("rejects malformed frames", () => {
    expect(decodeAgentFrame(new Uint8Array([0, 0]))).toBeNull();
    expect(decodeAgentFrame(Uint8Array.from([0, 0, 0, 20, 123]))).toBeNull();
  });
});
