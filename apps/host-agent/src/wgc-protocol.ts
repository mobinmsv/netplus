/**
 * Framing for the NetPlus Windows Graphics Capture helper.
 *
 * The helper is a separate process. It writes to a per-session named pipe:
 *
 *   u32 headerLength | u32 payloadLength | UTF-8 JSON header | payload bytes
 *
 * Headers are small JSON objects. Capture frames carry a raw RGB payload; the
 * agent encodes JPEG/WebP with sharp, which is faster than GDI+ on the low-end
 * CPUs this agent targets. Keeping the parser pure makes the large-payload
 * framing testable without a Windows host or a real WGC session.
 */

export const WGC_MAX_HEADER_BYTES = 16 * 1024;
/** 4K BGRA is ~33 MB; RGB is ~25 MB. Leave headroom for future formats. */
export const WGC_MAX_PAYLOAD_BYTES = 64 * 1024 * 1024;

export interface WgcWireMessage {
  header: Record<string, unknown>;
  payload: Buffer;
}

export class WgcProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WgcProtocolError";
  }
}

/**
 * Incremental parser that never concatenates a growing frame buffer. Each byte
 * of a large payload is copied once, so a 5 MB frame does not cause O(n^2)
 * work when the named pipe delivers it in 64 KB chunks.
 */
export class WgcMessageParser {
  private lengths = Buffer.alloc(8);
  private lengthsFilled = 0;
  private headerLength = 0;
  private payloadLength = 0;
  private header: Buffer = Buffer.alloc(0);
  private headerFilled = 0;
  private payload: Buffer = Buffer.alloc(0);
  private payloadFilled = 0;

  push(chunk: Buffer): WgcWireMessage[] {
    const messages: WgcWireMessage[] = [];
    let offset = 0;

    while (offset < chunk.length) {
      if (this.lengthsFilled < 8) {
        const take = Math.min(8 - this.lengthsFilled, chunk.length - offset);
        chunk.copy(this.lengths, this.lengthsFilled, offset, offset + take);
        this.lengthsFilled += take;
        offset += take;
        if (this.lengthsFilled < 8) break;
        this.headerLength = this.lengths.readUInt32LE(0);
        this.payloadLength = this.lengths.readUInt32LE(4);
        if (this.headerLength === 0 || this.headerLength > WGC_MAX_HEADER_BYTES) {
          throw new WgcProtocolError(`invalid helper header length ${this.headerLength}`);
        }
        if (this.payloadLength > WGC_MAX_PAYLOAD_BYTES) {
          throw new WgcProtocolError(`invalid helper payload length ${this.payloadLength}`);
        }
        this.header = Buffer.allocUnsafe(this.headerLength);
        this.headerFilled = 0;
        this.payload = Buffer.allocUnsafe(this.payloadLength);
        this.payloadFilled = 0;
        continue;
      }

      if (this.headerFilled < this.headerLength) {
        const take = Math.min(this.headerLength - this.headerFilled, chunk.length - offset);
        chunk.copy(this.header, this.headerFilled, offset, offset + take);
        this.headerFilled += take;
        offset += take;
        continue;
      }

      if (this.payloadFilled < this.payloadLength) {
        const take = Math.min(this.payloadLength - this.payloadFilled, chunk.length - offset);
        chunk.copy(this.payload, this.payloadFilled, offset, offset + take);
        this.payloadFilled += take;
        offset += take;
        continue;
      }

      messages.push(this.emit());
    }

    // A zero-payload message (ready/status) can end exactly on a chunk boundary.
    if (
      this.lengthsFilled === 8 &&
      this.headerFilled === this.headerLength &&
      this.payloadFilled === this.payloadLength
    ) {
      messages.push(this.emit());
    }

    return messages;
  }

  private emit(): WgcWireMessage {
    const header = this.parseHeader();
    const payload = this.payload;
    this.reset();
    return { header, payload };
  }

  private parseHeader(): Record<string, unknown> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.header.toString("utf8"));
    } catch {
      throw new WgcProtocolError("helper header is not valid JSON");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new WgcProtocolError("helper header must be a JSON object");
    }
    return parsed as Record<string, unknown>;
  }

  private reset(): void {
    this.lengthsFilled = 0;
    this.headerLength = 0;
    this.payloadLength = 0;
    this.header = Buffer.alloc(0);
    this.headerFilled = 0;
    this.payload = Buffer.alloc(0);
    this.payloadFilled = 0;
  }
}
