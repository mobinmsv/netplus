/**
 * Isolated fake guacd for transport tests. It is NOT a Guacamole server and is
 * never used by production code or acceptance evidence. It implements just
 * enough of the 1.6.0 RDP handshake to exercise the gateway's parser, ordering
 * and fail-closed behavior on loopback.
 */
import { createServer, type Server, type Socket } from "node:net";

import {
  encodeInstruction,
  type GuacInstruction,
} from "../../apps/api/src/transport/rdp-gateway/guac-instruction.js";

/** Argument names advertised by Apache Guacamole Server 1.6.0's RDP plugin. */
export const GUACD_160_RDP_ARG_NAMES: readonly string[] = [
  "hostname",
  "port",
  "timeout",
  "domain",
  "username",
  "password",
  "width",
  "height",
  "dpi",
  "initial-program",
  "color-depth",
  "disable-audio",
  "enable-printing",
  "printer-name",
  "enable-drive",
  "drive-name",
  "drive-path",
  "create-drive-path",
  "disable-download",
  "disable-upload",
  "console",
  "console-audio",
  "server-layout",
  "security",
  "ignore-cert",
  "cert-tofu",
  "cert-fingerprints",
  "disable-auth",
  "remote-app",
  "remote-app-dir",
  "remote-app-args",
  "static-channels",
  "client-name",
  "enable-wallpaper",
  "enable-theming",
  "enable-font-smoothing",
  "enable-full-window-drag",
  "enable-desktop-composition",
  "enable-menu-animations",
  "disable-bitmap-caching",
  "disable-offscreen-caching",
  "disable-glyph-caching",
  "disable-gfx",
  "preconnection-id",
  "preconnection-blob",
  "timezone",
  "recording-path",
  "recording-name",
  "recording-exclude-output",
  "recording-exclude-mouse",
  "recording-exclude-touch",
  "recording-include-keys",
  "create-recording-path",
  "recording-write-existing",
  "resize-method",
  "enable-audio-input",
  "enable-touch",
  "read-only",
  "gateway-hostname",
  "gateway-port",
  "gateway-domain",
  "gateway-username",
  "gateway-password",
  "load-balance-info",
  "disable-copy",
  "disable-paste",
  "wol-send-packet",
  "wol-mac-addr",
  "wol-broadcast-addr",
  "wol-udp-port",
  "wol-wait-time",
  "force-lossless",
  "normalize-clipboard",
];

class SimpleParser {
  private buffer = Buffer.alloc(0);

  push(chunk: Buffer): GuacInstruction[] {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const output: GuacInstruction[] = [];
    let offset = 0;
    for (;;) {
      const parsed = this.parseOne(offset);
      if (!parsed) break;
      output.push(parsed.instruction);
      offset = parsed.next;
    }
    if (offset > 0) this.buffer = this.buffer.subarray(offset);
    return output;
  }

  private parseOne(
    start: number,
  ): { instruction: GuacInstruction; next: number } | null {
    let cursor = start;
    const elements: string[] = [];
    for (;;) {
      const dot = this.buffer.indexOf(0x2e, cursor);
      if (dot < 0) return null;
      const lengthText = this.buffer.subarray(cursor, dot).toString("ascii");
      if (!/^[0-9]+$/.test(lengthText))
        throw new Error("fake guacd: bad length");
      const length = Number(lengthText);
      const valueStart = dot + 1;
      const valueEnd = valueStart + length;
      if (valueEnd >= this.buffer.length) return null;
      const separator = this.buffer[valueEnd];
      if (separator !== 0x2c && separator !== 0x3b)
        throw new Error("fake guacd: bad separator");
      elements.push(
        this.buffer.subarray(valueStart, valueEnd).toString("utf8"),
      );
      cursor = valueEnd + 1;
      if (separator === 0x3b) {
        return {
          instruction: { opcode: elements[0] ?? "", args: elements.slice(1) },
          next: cursor,
        };
      }
    }
  }
}

export interface FakeGuacdOptions {
  readonly argNames?: readonly string[];
  readonly readyId?: string;
  readonly fail?: "timeout" | "malformed_args" | "error";
  readonly errorStatus?: number;
  readonly afterReady?: readonly GuacInstruction[];
  readonly onConnect?: (values: readonly string[]) => void;
  readonly delayArgsMs?: number;
}

export interface FakeGuacd {
  readonly port: number;
  readonly received: readonly GuacInstruction[];
  readonly connectValues: readonly string[];
  readonly connections: number;
  send(instruction: GuacInstruction): void;
  close(): Promise<void>;
}

export async function startFakeGuacd(
  options: FakeGuacdOptions = {},
): Promise<FakeGuacd> {
  const sockets = new Set<Socket>();
  const received: GuacInstruction[] = [];
  let connectValues: string[] = [];
  let connections = 0;

  const server: Server = createServer((socket) => {
    connections += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => sockets.delete(socket));
    const parser = new SimpleParser();

    socket.on("data", (chunk: Buffer) => {
      let instructions: GuacInstruction[];
      try {
        instructions = parser.push(chunk);
      } catch {
        socket.destroy();
        return;
      }
      for (const instruction of instructions) {
        received.push(instruction);
        if (instruction.opcode === "select") {
          if (options.fail === "timeout") continue;
          if (options.fail === "error") {
            socket.write(
              encodeInstruction([
                "error",
                "fake connect failure",
                String(options.errorStatus ?? 0x0203),
              ]),
            );
            continue;
          }
          const names =
            options.fail === "malformed_args"
              ? ["hostname", "port"]
              : (options.argNames ?? GUACD_160_RDP_ARG_NAMES);
          const sendArgs = (): void => {
            if (!socket.destroyed)
              socket.write(encodeInstruction(["args", ...names]));
          };
          if (options.delayArgsMs) setTimeout(sendArgs, options.delayArgsMs);
          else sendArgs();
        } else if (instruction.opcode === "connect") {
          connectValues = instruction.args.slice(1);
          options.onConnect?.(connectValues);
          socket.write(
            encodeInstruction(["ready", options.readyId ?? "$fake-connection"]),
          );
          for (const after of options.afterReady ?? []) {
            socket.write(encodeInstruction([after.opcode, ...after.args]));
          }
        } else if (instruction.opcode === "disconnect") {
          socket.end();
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("fake guacd did not bind a TCP port");

  return {
    port: address.port,
    get received() {
      return received;
    },
    get connectValues() {
      return connectValues;
    },
    get connections() {
      return connections;
    },
    send(instruction) {
      for (const socket of sockets) {
        if (!socket.destroyed)
          socket.write(
            encodeInstruction([instruction.opcode, ...instruction.args]),
          );
      }
    },
    close() {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
