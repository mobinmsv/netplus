import { describe, expect, it } from "vitest";
import { WgcMessageParser, WgcProtocolError, WGC_MAX_HEADER_BYTES, WGC_MAX_PAYLOAD_BYTES } from "../../apps/host-agent/src/wgc-protocol.js";

function encodeMessage(header: unknown, payload: Buffer = Buffer.alloc(0)): Buffer {
  const headerBytes = Buffer.from(JSON.stringify(header), "utf8");
  const lengths = Buffer.alloc(8);
  lengths.writeUInt32LE(headerBytes.length, 0);
  lengths.writeUInt32LE(payload.length, 4);
  return Buffer.concat([lengths, headerBytes, payload]);
}

describe("WgcMessageParser", () => {
  it("parses a ready message with no payload when it ends exactly on a chunk boundary", () => {
    const parser = new WgcMessageParser();
    const messages = parser.push(encodeMessage({ type: "ready", width: 800, height: 600, format: "rgb" }));
    expect(messages).toHaveLength(1);
    expect(messages[0]!.header).toMatchObject({ type: "ready", width: 800, height: 600 });
    expect(messages[0]!.payload.length).toBe(0);
  });

  it("parses multiple messages in one chunk", () => {
    const parser = new WgcMessageParser();
    const first = encodeMessage({ type: "ready" });
    const second = encodeMessage({ type: "frame", width: 2, height: 2 }, Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
    const messages = parser.push(Buffer.concat([first, second]));
    expect(messages.map((message) => message.header.type)).toEqual(["ready", "frame"]);
    expect(messages[1]!.payload).toEqual(Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
  });

  it("reassembles a frame split at every byte", () => {
    const parser = new WgcMessageParser();
    const payload = Buffer.from(Array.from({ length: 300 }, (_, index) => index % 251));
    const encoded = encodeMessage({ type: "frame", width: 10, height: 10, format: "rgb" }, payload);
    const messages = [];
    for (const byte of encoded) {
      messages.push(...parser.push(Buffer.from([byte])));
    }
    expect(messages).toHaveLength(1);
    expect(messages[0]!.payload).toEqual(payload);
  });

  it("keeps a partial frame until the rest arrives", () => {
    const parser = new WgcMessageParser();
    const payload = Buffer.alloc(1024, 7);
    const encoded = encodeMessage({ type: "frame" }, payload);
    expect(parser.push(encoded.subarray(0, 100))).toHaveLength(0);
    expect(parser.push(encoded.subarray(100, encoded.length - 1))).toHaveLength(0);
    const messages = parser.push(encoded.subarray(encoded.length - 1));
    expect(messages).toHaveLength(1);
    expect(messages[0]!.payload.length).toBe(1024);
  });

  it("rejects an invalid header length", () => {
    const parser = new WgcMessageParser();
    const lengths = Buffer.alloc(8);
    lengths.writeUInt32LE(0, 0);
    lengths.writeUInt32LE(0, 4);
    expect(() => parser.push(lengths)).toThrow(WgcProtocolError);
    expect(() => new WgcMessageParser().push(lengths)).toThrow("invalid helper header length 0");
  });

  it("rejects an oversized header length", () => {
    const parser = new WgcMessageParser();
    const lengths = Buffer.alloc(8);
    lengths.writeUInt32LE(WGC_MAX_HEADER_BYTES + 1, 0);
    lengths.writeUInt32LE(0, 4);
    expect(() => parser.push(lengths)).toThrow(WgcProtocolError);
  });

  it("rejects an oversized payload length before allocating", () => {
    const parser = new WgcMessageParser();
    const lengths = Buffer.alloc(8);
    lengths.writeUInt32LE(2, 0);
    lengths.writeUInt32LE(WGC_MAX_PAYLOAD_BYTES + 1, 4);
    expect(() => parser.push(lengths)).toThrow(WgcProtocolError);
  });

  it("rejects non-object JSON headers", () => {
    const parser = new WgcMessageParser();
    const header = Buffer.from("[1,2,3]", "utf8");
    const lengths = Buffer.alloc(8);
    lengths.writeUInt32LE(header.length, 0);
    lengths.writeUInt32LE(0, 4);
    expect(() => parser.push(Buffer.concat([lengths, header]))).toThrow(WgcProtocolError);
  });
});
