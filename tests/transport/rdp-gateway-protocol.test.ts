import { describe, expect, it } from "vitest";

import {
  DEFAULT_GUAC_LIMITS,
  describeInstructionForLog,
  encodeInstruction,
  GuacInstructionParser,
  parseInstruction,
} from "../../apps/api/src/transport/rdp-gateway/guac-instruction.js";
import { RdpGatewayError } from "../../apps/api/src/transport/rdp-gateway/errors.js";

describe("Guacamole instruction encoding", () => {
  it("encodes UTF-8 byte lengths, not JavaScript character counts", () => {
    expect(encodeInstruction(["size", "800", "600"])).toBe(
      "4.size,3.800,3.600;",
    );
    expect(encodeInstruction(["", "abc"])).toBe("0.,3.abc;");

    const persian = "سلام";
    const encoded = encodeInstruction(["clipboard", persian]);
    expect(encoded).toBe(
      `9.clipboard,${Buffer.byteLength(persian, "utf8")}.${persian};`,
    );
    expect(parseInstruction(encoded).args[0]).toBe(persian);
  });

  it("allows delimiters inside length-prefixed values", () => {
    const value = "a,b;c.d";
    const encoded = encodeInstruction(["clipboard", value]);
    expect(parseInstruction(encoded)).toEqual({
      opcode: "clipboard",
      args: [value],
    });
  });

  it("rejects NUL and oversized instructions", () => {
    expect(() => encodeInstruction(["clipboard", "a\u0000b"])).toThrow(
      RdpGatewayError,
    );
    expect(() =>
      encodeInstruction(["clipboard", "x".repeat(64)], {
        maxInstructionBytes: 32,
        maxElements: 8,
      }),
    ).toThrow(/too large/);
  });
});

describe("Guacamole instruction parser", () => {
  it("handles arbitrary chunk boundaries and multiple instructions", () => {
    const wire = `${encodeInstruction(["size", "800", "600"])}${encodeInstruction(["sync", "123", "1"])}`;
    const parser = new GuacInstructionParser();
    const instructions = [];
    for (const byte of Buffer.from(wire, "utf8")) {
      instructions.push(...parser.push(Buffer.from([byte])));
    }
    expect(instructions).toEqual([
      { opcode: "size", args: ["800", "600"] },
      { opcode: "sync", args: ["123", "1"] },
    ]);
  });

  it("accepts an empty opcode (tunnel-internal instruction)", () => {
    const parser = new GuacInstructionParser();
    expect(parser.push(encodeInstruction(["", "ping", "42"]))).toEqual([
      { opcode: "", args: ["ping", "42"] },
    ]);
  });

  it("rejects malformed lengths, separators and UTF-8", () => {
    const cases = [
      "x.size,3.800;",
      "4.size,3.800:",
      "4.size,9999999.800;",
      "4.size,1.\u00ff;",
    ];
    for (const wire of cases) {
      const parser = new GuacInstructionParser();
      expect(() => parser.push(Buffer.from(wire, "latin1"))).toThrow(
        RdpGatewayError,
      );
    }
  });

  it("rejects NUL values and excessive element counts", () => {
    expect(() => parseInstruction("4.size,3.a\u0000b;")).toThrow(/NUL/);
    const tooMany = ["op", ...Array.from({ length: 5 }, () => "x")];
    expect(() =>
      encodeInstruction(tooMany, { maxInstructionBytes: 1024, maxElements: 4 }),
    ).toThrow(/too many elements/);
  });

  it("stays failed after a protocol error", () => {
    const parser = new GuacInstructionParser();
    expect(() => parser.push("b.ad;")).toThrow();
    expect(() => parser.push("4.size,3.800;")).toThrow(RdpGatewayError);
  });

  it("enforces the pending-buffer limit while waiting for a terminator", () => {
    const parser = new GuacInstructionParser({
      maxInstructionBytes: 16,
      maxBufferBytes: 16,
    });
    expect(() =>
      parser.push("4.size,6.xxxxxx,6.xxxxxx,6.xxxxxx,6.xxxxxx"),
    ).toThrow(/buffer limit/);
  });

  it("exposes a log summary that never includes arguments", () => {
    const summary = describeInstructionForLog({
      opcode: "clipboard",
      args: ["super-secret-text"],
    });
    expect(summary).toBe("clipboard(1 args redacted)");
    expect(summary).not.toContain("super-secret-text");
    expect(describeInstructionForLog({ opcode: "", args: ["ping", "1"] })).toBe(
      "internal(2 args)",
    );
  });

  it("has safe default limits", () => {
    expect(DEFAULT_GUAC_LIMITS.maxInstructionBytes).toBe(1_048_576);
    expect(DEFAULT_GUAC_LIMITS.maxElements).toBe(128);
  });
});
