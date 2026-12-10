import { describe, expect, it } from "vitest";
import { decodeAgentFrame, encodeAgentFrame, type AgentFrameHeader } from "../../packages/shared/src/protocol.js";

describe("partial agent frame header", () => {
  it("round-trips the partial crop metadata without touching the image", () => {
    const header: AgentFrameHeader = {
      type: "frame",
      sessionId: "11111111-1111-4111-8111-111111111111",
      seq: 42,
      width: 100,
      height: 50,
      format: "jpeg",
      capturedAt: 1_700_000_000_000,
      channel: "screen",
      partial: true,
      x: 10,
      y: 20,
      fullWidth: 1600,
      fullHeight: 900,
    };
    const image = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const decoded = decodeAgentFrame(encodeAgentFrame(header, image));
    expect(decoded).not.toBeNull();
    expect(decoded!.header).toMatchObject({
      partial: true,
      x: 10,
      y: 20,
      fullWidth: 1600,
      fullHeight: 900,
      seq: 42,
    });
    expect(Array.from(decoded!.image)).toEqual(Array.from(image));
  });
});
