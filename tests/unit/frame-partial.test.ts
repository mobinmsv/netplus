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

  it("round-trips a tile atlas manifest", () => {
    const header: AgentFrameHeader = {
      type: "frame",
      sessionId: "11111111-1111-4111-8111-111111111111",
      seq: 43,
      width: 256,
      height: 128,
      format: "jpeg",
      capturedAt: 1_700_000_000_000,
      channel: "screen",
      partial: true,
      atlas: true,
      fullWidth: 1600,
      fullHeight: 900,
      tiles: [
        { x: 128, y: 256, w: 128, h: 128, ax: 0, ay: 0 },
        { x: 384, y: 256, w: 128, h: 128, ax: 128, ay: 0 },
      ],
    };
    const image = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const decoded = decodeAgentFrame(encodeAgentFrame(header, image));
    expect(decoded).not.toBeNull();
    expect(decoded!.header.tiles).toEqual(header.tiles);
    expect(decoded!.header.atlas).toBe(true);
  });
});
