/**
 * Guacamole protocol instruction codec.
 *
 * The Guacamole protocol is a length-prefixed text protocol:
 *
 *   opcode,arg1,arg2;
 *   <byte-len>.<value>,<byte-len>.<value>;
 *
 * Lengths are UTF-8 byte counts, not JavaScript string lengths. Instructions
 * are bounded in size and element count so an untrusted peer (browser or
 * guacd) cannot force unbounded allocation. Values containing NUL are rejected
 * because guacd passes them through C strings.
 */
import { RdpGatewayError } from "./errors.js";

export interface GuacInstruction {
  readonly opcode: string;
  readonly args: readonly string[];
}

export interface GuacCodecLimits {
  /** Maximum encoded size of one instruction, including separators. */
  readonly maxInstructionBytes: number;
  /** Maximum number of elements, including the opcode. */
  readonly maxElements: number;
  /** Maximum digits in an element length prefix. */
  readonly maxLengthDigits: number;
  /** Maximum buffered bytes while waiting for a terminator. */
  readonly maxBufferBytes: number;
}

export const DEFAULT_GUAC_LIMITS: GuacCodecLimits = {
  maxInstructionBytes: 1_048_576,
  maxElements: 128,
  maxLengthDigits: 9,
  maxBufferBytes: 4_194_304,
};

const DECODER = new TextDecoder("utf-8", { fatal: true });
const COMMA = 0x2c;
const SEMICOLON = 0x3b;
const DOT = 0x2e;

function assertSafeValue(value: string, label: string): void {
  if (typeof value !== "string") {
    throw new RdpGatewayError(
      "rdp_protocol_error",
      `${label} must be a string`,
    );
  }
  if (value.includes("\u0000")) {
    throw new RdpGatewayError(
      "rdp_protocol_error",
      `${label} must not contain NUL`,
    );
  }
}

/**
 * Encode one Guacamole instruction. The first element is the opcode and may be
 * the empty string, which is reserved for tunnel-internal instructions.
 */
export function encodeInstruction(
  elements: readonly string[],
  limits: Pick<
    GuacCodecLimits,
    "maxInstructionBytes" | "maxElements"
  > = DEFAULT_GUAC_LIMITS,
): string {
  if (elements.length === 0) {
    throw new RdpGatewayError(
      "rdp_protocol_error",
      "instruction must contain an opcode",
    );
  }
  if (elements.length > limits.maxElements) {
    throw new RdpGatewayError(
      "rdp_protocol_error",
      "instruction contains too many elements",
    );
  }

  let encodedBytes = 1; // trailing semicolon
  const parts: string[] = [];
  for (const [index, value] of elements.entries()) {
    assertSafeValue(value, index === 0 ? "opcode" : `argument ${index}`);
    const byteLength = Buffer.byteLength(value, "utf8");
    if (byteLength > limits.maxInstructionBytes) {
      throw new RdpGatewayError(
        "rdp_protocol_error",
        "instruction element is too large",
      );
    }
    encodedBytes += String(byteLength).length + 1 + byteLength;
    if (index > 0) encodedBytes += 1; // comma
    if (encodedBytes > limits.maxInstructionBytes) {
      throw new RdpGatewayError(
        "rdp_protocol_error",
        "instruction is too large",
      );
    }
    parts.push(`${byteLength}.${value}`);
  }
  return `${parts.join(",")};`;
}

interface ParsedElement {
  readonly value: string;
  readonly next: number;
}

/**
 * Incremental parser. It accepts arbitrary chunk boundaries, returns every
 * complete instruction in order, and fails closed on malformed or oversized
 * data. After a failure the instance is permanently failed; callers must drop
 * the connection.
 */
export class GuacInstructionParser {
  private buffer: Buffer = Buffer.alloc(0);
  private failure: RdpGatewayError | null = null;
  private readonly limits: GuacCodecLimits;

  constructor(limits: Partial<GuacCodecLimits> = {}) {
    this.limits = { ...DEFAULT_GUAC_LIMITS, ...limits };
    if (
      this.limits.maxInstructionBytes < 1 ||
      this.limits.maxBufferBytes < this.limits.maxInstructionBytes
    ) {
      throw new RdpGatewayError(
        "rdp_gateway_misconfigured",
        "invalid Guacamole codec limits",
      );
    }
  }

  /** Number of unparsed bytes currently buffered. */
  get pendingBytes(): number {
    return this.buffer.length;
  }

  push(chunk: string | Buffer): GuacInstruction[] {
    if (this.failure) throw this.failure;
    const data = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    if (data.length === 0) return [];

    if (this.buffer.length === 0) {
      this.buffer = data;
    } else {
      this.buffer = Buffer.concat([this.buffer, data]);
    }
    if (this.buffer.length > this.limits.maxBufferBytes) {
      this.fail("incoming Guacamole data exceeds the buffer limit");
    }

    const instructions: GuacInstruction[] = [];
    let offset = 0;
    try {
      for (;;) {
        const parsed = this.parseInstruction(offset);
        if (!parsed) break;
        instructions.push(parsed.instruction);
        offset = parsed.next;
      }
    } catch (error) {
      this.failure =
        error instanceof RdpGatewayError
          ? error
          : new RdpGatewayError(
              "rdp_protocol_error",
              "unable to parse Guacamole instruction",
            );
      this.buffer = Buffer.alloc(0);
      throw this.failure;
    }

    if (offset > 0) this.buffer = this.buffer.subarray(offset);
    if (this.buffer.length > this.limits.maxBufferBytes) {
      this.fail("incoming Guacamole data exceeds the buffer limit");
    }
    return instructions;
  }

  reset(): void {
    this.buffer = Buffer.alloc(0);
    this.failure = null;
  }

  private parseInstruction(
    start: number,
  ): { instruction: GuacInstruction; next: number } | null {
    let cursor = start;
    const elements: string[] = [];

    for (;;) {
      const element = this.parseElement(cursor);
      if (!element) return null;
      elements.push(element.value);
      cursor = element.next;
      if (elements.length > this.limits.maxElements) {
        this.fail("Guacamole instruction contains too many elements");
      }

      const separator = this.buffer[cursor];
      if (separator === SEMICOLON) {
        cursor += 1;
        if (cursor - start > this.limits.maxInstructionBytes) {
          this.fail("Guacamole instruction exceeds the size limit");
        }
        const [opcode = "", ...args] = elements;
        return { instruction: { opcode, args }, next: cursor };
      }
      if (separator === COMMA) {
        cursor += 1;
        continue;
      }
      if (separator === undefined) return null;
      this.fail("Guacamole instruction has an invalid separator");
    }
  }

  private parseElement(start: number): ParsedElement | null {
    const dot = this.buffer.indexOf(DOT, start);
    if (dot < 0) {
      if (this.buffer.length - start > this.limits.maxLengthDigits) {
        this.fail("Guacamole element length prefix is too long");
      }
      return null;
    }
    const digitCount = dot - start;
    if (digitCount < 1 || digitCount > this.limits.maxLengthDigits) {
      this.fail("Guacamole element has an invalid length prefix");
    }

    let byteLength = 0;
    for (let index = start; index < dot; index += 1) {
      const byte = this.buffer[index];
      if (byte === undefined || byte < 0x30 || byte > 0x39) {
        this.fail("Guacamole element length is not decimal");
      }
      byteLength = byteLength * 10 + (byte - 0x30);
      if (byteLength > this.limits.maxInstructionBytes) {
        this.fail("Guacamole element exceeds the size limit");
      }
    }

    const valueStart = dot + 1;
    const valueEnd = valueStart + byteLength;
    if (valueEnd >= this.buffer.length) return null;
    const valueBytes = this.buffer.subarray(valueStart, valueEnd);
    let value: string;
    try {
      value = DECODER.decode(valueBytes);
    } catch {
      this.fail("Guacamole element is not valid UTF-8");
    }
    if (value.includes("\u0000")) {
      this.fail("Guacamole element contains NUL");
    }
    return { value, next: valueEnd };
  }

  private fail(message: string): never {
    const error = new RdpGatewayError("rdp_protocol_error", message);
    this.failure = error;
    this.buffer = Buffer.alloc(0);
    throw error;
  }
}

/** Convenience parser for a single, already-complete instruction. */
export function parseInstruction(
  encoded: string | Buffer,
  limits: Partial<GuacCodecLimits> = {},
): GuacInstruction {
  const parser = new GuacInstructionParser(limits);
  const instructions = parser.push(encoded);
  if (instructions.length !== 1 || parser.pendingBytes !== 0) {
    throw new RdpGatewayError(
      "rdp_protocol_error",
      "expected exactly one complete Guacamole instruction",
    );
  }
  return instructions[0]!;
}

const SENSITIVE_OPCODES = new Set([
  "select",
  "args",
  "connect",
  "ready",
  "error",
  "clipboard",
  "file",
  "pipe",
  "argv",
  "blob",
  "body",
  "put",
  "ack",
  "img",
  "audio",
  "video",
]);

/**
 * A log-safe summary of an instruction. Arguments are always omitted: they may
 * contain clipboard text, file names, print data, credentials or tickets.
 */
export function describeInstructionForLog(
  instruction: GuacInstruction,
): string {
  if (instruction.opcode === "") {
    return `internal(${instruction.args.length} args)`;
  }
  if (SENSITIVE_OPCODES.has(instruction.opcode)) {
    return `${instruction.opcode}(${instruction.args.length} args redacted)`;
  }
  return `${instruction.opcode}(${instruction.args.length} args)`;
}
