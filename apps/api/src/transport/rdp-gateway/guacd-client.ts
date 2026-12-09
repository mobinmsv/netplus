/**
 * Minimal guacd TCP client for the RDP plugin.
 *
 * Handshake (verified against Apache Guacamole Server 1.6.0):
 *
 *   gateway -> guacd: select("rdp")
 *   guacd -> gateway: args(<parameter names>)
 *   gateway -> guacd: size(...), audio(...), image(...), name(...), connect(version, values...)
 *   guacd -> gateway: ready(<connection id>)
 *   ...Guacamole instructions...
 *
 * The client never accepts connection parameters from a browser. It opens a
 * plain TCP socket to a private/loopback guacd address; TLS to guacd is not
 * implemented and must be provided by network isolation until it is.
 */
import { createConnection, type Socket } from "node:net";

import { RdpGatewayError } from "./errors.js";
import {
  DEFAULT_GUAC_LIMITS,
  encodeInstruction,
  GuacInstructionParser,
  type GuacInstruction,
} from "./guac-instruction.js";
import { buildConnectValues, type RdpChannelSummary } from "./guacd-params.js";

export interface GuacdConnectOptions {
  readonly host: string;
  readonly port: number;
  readonly parameters: Readonly<Record<string, string>>;
  readonly channels: RdpChannelSummary;
  readonly handshake: {
    readonly width: number;
    readonly height: number;
    readonly dpi: number;
  };
  readonly audioMimetypes?: readonly string[];
  readonly imageMimetypes?: readonly string[];
  readonly timezone?: string;
  readonly clientName?: string;
  readonly protocolVersion?: string;
  readonly connectTimeoutMs?: number;
  readonly maxInstructionBytes?: number;
  readonly maxSocketBufferBytes?: number;
  /** Security arguments the RDP plugin must advertise (e.g. cert-fingerprints). */
  readonly requiredArgumentNames?: readonly string[];
}

export interface GuacdConnection {
  /** Guacamole connection id returned in the `ready` instruction. */
  readonly connectionId: string;
  readonly protocolVersion: string;
  readonly closed: boolean;
  send(elements: readonly string[]): void;
  close(): Promise<void>;
  onInstruction(handler: (instruction: GuacInstruction) => void): () => void;
  onClose(handler: (reason: string) => void): () => void;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_SOCKET_BUFFER = 8 * 1024 * 1024;
const DEFAULT_AUDIO_MIMETYPES = ["audio/L16", "audio/L8"] as const;
const DEFAULT_IMAGE_MIMETYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

type QueueEntry =
  | { readonly ok: true; readonly instruction: GuacInstruction }
  | { readonly ok: false; readonly error: RdpGatewayError };

/**
 * A tiny async queue used only during the handshake. Post-handshake traffic
 * goes straight to subscribers/pending buffer.
 */
class HandshakeQueue {
  private readonly entries: QueueEntry[] = [];
  private waiter:
    | {
        readonly resolve: (entry: QueueEntry) => void;
      }
    | undefined;
  private ended: QueueEntry | null = null;

  push(entry: QueueEntry): void {
    if (this.ended) return;
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = undefined;
      waiter.resolve(entry);
      return;
    }
    this.entries.push(entry);
  }

  end(entry: QueueEntry): void {
    if (this.ended) return;
    this.ended = entry;
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = undefined;
      waiter.resolve(entry);
    }
  }

  async next(timeoutMs: number): Promise<QueueEntry> {
    const queued = this.entries.shift();
    if (queued) return queued;
    if (this.ended) return this.ended;
    return new Promise<QueueEntry>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = undefined;
        reject(
          new RdpGatewayError(
            "rdp_guacd_timeout",
            "timed out waiting for guacd during the RDP handshake",
          ),
        );
      }, timeoutMs);
      this.waiter = {
        resolve: (entry) => {
          clearTimeout(timer);
          resolve(entry);
        },
      };
    });
  }

  drain(): QueueEntry[] {
    return this.entries.splice(0, this.entries.length);
  }
}

function guacdError(instruction: GuacInstruction): RdpGatewayError {
  const statusRaw = instruction.args[1];
  const status = statusRaw === undefined ? undefined : Number(statusRaw);
  if (status === 0x0202) {
    return new RdpGatewayError(
      "rdp_guacd_timeout",
      "guacd reported an upstream timeout",
      {
        guacdStatus: status,
      },
    );
  }
  if (status === 0x0207 || status === 0x0208) {
    return new RdpGatewayError(
      "rdp_guacd_unavailable",
      "guacd reported that the RDP host is unavailable",
      {
        guacdStatus: status,
      },
    );
  }
  return new RdpGatewayError(
    "rdp_connect_failed",
    "guacd could not establish the RDP connection",
    {
      ...(Number.isFinite(status) && status !== undefined
        ? { guacdStatus: status }
        : {}),
    },
  );
}

export function connectToGuacd(
  options: GuacdConnectOptions,
): Promise<GuacdConnection> {
  const connectTimeoutMs =
    options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const maxInstructionBytes =
    options.maxInstructionBytes ?? DEFAULT_GUAC_LIMITS.maxInstructionBytes;
  const maxSocketBufferBytes =
    options.maxSocketBufferBytes ?? DEFAULT_MAX_SOCKET_BUFFER;
  const protocolVersion = options.protocolVersion ?? "";

  return new Promise<GuacdConnection>((resolve, reject) => {
    let settled = false;
    let ready = false;
    let closed = false;
    let closeReason = "closed";
    let connectionId = "";
    const queue = new HandshakeQueue();
    const parser = new GuacInstructionParser({ maxInstructionBytes });
    const instructionHandlers = new Set<
      (instruction: GuacInstruction) => void
    >();
    const closeHandlers = new Set<(reason: string) => void>();
    const pendingInstructions: GuacInstruction[] = [];

    const socket: Socket = createConnection({
      host: options.host,
      port: options.port,
    });
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 30_000);

    const fail = (error: RdpGatewayError): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(error);
    };

    const finish = (): void => {
      if (settled) return;
      settled = true;
      resolve({
        connectionId,
        protocolVersion,
        get closed() {
          return closed;
        },
        send(elements) {
          if (closed) {
            throw new RdpGatewayError(
              "rdp_guacd_unavailable",
              "guacd connection is closed",
            );
          }
          if (socket.writableLength > maxSocketBufferBytes) {
            socket.destroy();
            throw new RdpGatewayError(
              "rdp_guacd_unavailable",
              "guacd socket backpressure limit exceeded",
            );
          }
          socket.write(
            encodeInstruction(elements, {
              maxInstructionBytes,
              maxElements: DEFAULT_GUAC_LIMITS.maxElements,
            }),
          );
        },
        close() {
          return closeConnection("local_close");
        },
        onInstruction(handler) {
          instructionHandlers.add(handler);
          if (pendingInstructions.length > 0) {
            const buffered = pendingInstructions.splice(
              0,
              pendingInstructions.length,
            );
            for (const instruction of buffered) handler(instruction);
          }
          return () => instructionHandlers.delete(handler);
        },
        onClose(handler) {
          closeHandlers.add(handler);
          if (closed) handler(closeReason);
          return () => closeHandlers.delete(handler);
        },
      });
    };

    const dispatch = (instruction: GuacInstruction): void => {
      if (closed) return;
      if (instructionHandlers.size === 0) {
        pendingInstructions.push(instruction);
        // Bound the pre-subscriber buffer; a client that never attaches must
        // not grow memory without limit.
        if (pendingInstructions.length > 1024) {
          closeConnection("instruction_buffer_limit");
        }
        return;
      }
      for (const handler of instructionHandlers) {
        try {
          handler(instruction);
        } catch {
          closeConnection("handler_error");
          return;
        }
      }
    };

    const markClosed = (reason: string): void => {
      if (closed) return;
      closed = true;
      closeReason = reason;
      queue.end({
        ok: false,
        error: new RdpGatewayError(
          "rdp_guacd_unavailable",
          "guacd connection closed",
        ),
      });
      for (const handler of closeHandlers) {
        try {
          handler(reason);
        } catch {
          // A close observer must not prevent the other observers or the
          // socket teardown from completing.
        }
      }
    };

    const closeConnection = (reason: string): Promise<void> => {
      if (closed) {
        markClosed(reason);
        return Promise.resolve();
      }
      markClosed(reason);
      if (socket.writable) {
        try {
          socket.write(
            encodeInstruction(["disconnect"], {
              maxInstructionBytes,
              maxElements: DEFAULT_GUAC_LIMITS.maxElements,
            }),
          );
        } catch {
          // The socket may already be unwritable; destroy below.
        }
      }
      socket.end();
      return new Promise<void>((resolveClose) => {
        const timer = setTimeout(() => {
          socket.destroy();
          resolveClose();
        }, 500);
        socket.once("close", () => {
          clearTimeout(timer);
          resolveClose();
        });
      });
    };

    socket.on("data", (chunk: Buffer) => {
      let instructions: GuacInstruction[];
      try {
        instructions = parser.push(chunk);
      } catch (error) {
        const failure =
          error instanceof RdpGatewayError
            ? error
            : new RdpGatewayError(
                "rdp_guacd_protocol_error",
                "guacd sent malformed Guacamole data",
              );
        queue.end({ ok: false, error: failure });
        fail(failure);
        return;
      }
      for (const instruction of instructions) {
        if (!ready) {
          queue.push({ ok: true, instruction });
          continue;
        }
        if (instruction.opcode === "error") {
          // Forward the error to the browser and close the guacd side. The
          // browser client handles the error instruction.
          dispatch(instruction);
          void closeConnection("guacd_error");
          continue;
        }
        dispatch(instruction);
      }
    });

    socket.on("error", () => {
      if (!ready) {
        fail(
          new RdpGatewayError(
            "rdp_guacd_unavailable",
            "unable to connect to guacd",
          ),
        );
      } else {
        markClosed("socket_error");
      }
    });

    socket.on("close", () => {
      if (!ready) {
        fail(
          new RdpGatewayError(
            "rdp_guacd_unavailable",
            "guacd closed the connection during the handshake",
          ),
        );
      } else {
        markClosed("guacd_closed");
      }
    });

    const handshake = async (): Promise<void> => {
      socket.setTimeout(connectTimeoutMs, () => {
        fail(
          new RdpGatewayError(
            "rdp_guacd_timeout",
            "timed out connecting to guacd",
          ),
        );
      });

      socket.write(
        encodeInstruction(["select", "rdp"], {
          maxInstructionBytes,
          maxElements: DEFAULT_GUAC_LIMITS.maxElements,
        }),
      );

      const argsEntry = await queue.next(connectTimeoutMs);
      if (!argsEntry.ok) throw argsEntry.error;
      const argsInstruction = argsEntry.instruction;
      if (argsInstruction.opcode === "error") throw guacdError(argsInstruction);
      if (argsInstruction.opcode !== "args") {
        throw new RdpGatewayError(
          "rdp_guacd_protocol_error",
          "guacd did not start with an args instruction",
        );
      }
      const missing = (options.requiredArgumentNames ?? []).filter(
        (name) => !argsInstruction.args.includes(name),
      );
      if (missing.length > 0) {
        throw new RdpGatewayError(
          "rdp_guacd_capability_missing",
          `guacd RDP plugin does not advertise: ${missing.join(", ")}; deploy a certificate-pinning-capable guacd (1.6.x)`,
        );
      }
      const values = buildConnectValues(
        argsInstruction.args,
        options.parameters,
        options.channels,
      );

      const handshakeInstructions: GuacInstruction[] = [
        {
          opcode: "size",
          args: [
            String(options.handshake.width),
            String(options.handshake.height),
            String(options.handshake.dpi),
          ],
        },
        {
          opcode: "audio",
          args: [...(options.audioMimetypes ?? DEFAULT_AUDIO_MIMETYPES)],
        },
        {
          opcode: "image",
          args: [...(options.imageMimetypes ?? DEFAULT_IMAGE_MIMETYPES)],
        },
        ...(options.timezone
          ? [{ opcode: "timezone", args: [options.timezone] }]
          : []),
        { opcode: "name", args: [options.clientName ?? "NetPlus"] },
        { opcode: "connect", args: [protocolVersion, ...values] },
      ];
      for (const instruction of handshakeInstructions) {
        socket.write(
          encodeInstruction([instruction.opcode, ...instruction.args], {
            maxInstructionBytes,
            maxElements: DEFAULT_GUAC_LIMITS.maxElements,
          }),
        );
      }

      for (;;) {
        const entry = await queue.next(connectTimeoutMs);
        if (!entry.ok) throw entry.error;
        const instruction = entry.instruction;
        if (instruction.opcode === "ready") {
          const id = instruction.args[0];
          if (typeof id !== "string" || id.length === 0 || id.length > 128) {
            throw new RdpGatewayError(
              "rdp_guacd_protocol_error",
              "guacd sent an invalid ready instruction",
            );
          }
          connectionId = id;
          ready = true;
          socket.setTimeout(0);
          finish();
          for (const queued of queue.drain()) {
            if (queued.ok) {
              if (queued.instruction.opcode === "error") {
                dispatch(queued.instruction);
                void closeConnection("guacd_error");
              } else {
                dispatch(queued.instruction);
              }
            }
          }
          return;
        }
        if (instruction.opcode === "error") throw guacdError(instruction);
        if (instruction.opcode === "nop") continue;
        throw new RdpGatewayError(
          "rdp_guacd_protocol_error",
          `guacd sent an unexpected instruction during the handshake: ${instruction.opcode || "internal"}`,
        );
      }
    };

    handshake().catch((error: unknown) => {
      const failure =
        error instanceof RdpGatewayError
          ? error
          : new RdpGatewayError(
              "rdp_guacd_protocol_error",
              "guacd handshake failed",
            );
      queue.end({ ok: false, error: failure });
      fail(failure);
    });
  });
}

/** Re-export for callers that only need to type a captured instruction. */
export type { GuacInstruction };

export interface GuacdRdpProbe {
  readonly argumentNames: readonly string[];
  readonly supports: {
    readonly printing: boolean;
    readonly audioOutput: boolean;
    readonly microphone: boolean;
    readonly drive: boolean;
    readonly certificateFingerprints: boolean;
    /** Always false: Guacamole 1.6.x has no true RDP multi-monitor support. */
    readonly multiMonitor: false;
  };
}

/**
 * Probe a live guacd RDP plugin without completing `connect`. This is a real
 * protocol handshake (select -> args), not a TCP ping, and it does not attempt
 * an RDP authentication. It cannot prove Ghostscript is installed, that the
 * RDP host is reachable, or that a licence exists; those require lab
 * acceptance.
 */
export function probeGuacdRdpArguments(options: {
  readonly host: string;
  readonly port: number;
  readonly timeoutMs?: number;
  readonly maxInstructionBytes?: number;
}): Promise<GuacdRdpProbe> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const maxInstructionBytes =
    options.maxInstructionBytes ?? DEFAULT_GUAC_LIMITS.maxInstructionBytes;

  return new Promise<GuacdRdpProbe>((resolve, reject) => {
    const socket = createConnection({ host: options.host, port: options.port });
    const parser = new GuacInstructionParser({ maxInstructionBytes });
    let settled = false;

    const finish = (
      error: RdpGatewayError | null,
      result?: GuacdRdpProbe,
    ): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve(result!);
    };

    const timer = setTimeout(() => {
      finish(
        new RdpGatewayError("rdp_guacd_timeout", "timed out probing guacd"),
      );
    }, timeoutMs);

    socket.setNoDelay(true);
    socket.on("error", () =>
      finish(
        new RdpGatewayError(
          "rdp_guacd_unavailable",
          "unable to connect to guacd",
        ),
      ),
    );
    socket.on("close", () =>
      finish(
        new RdpGatewayError(
          "rdp_guacd_unavailable",
          "guacd closed the probe connection",
        ),
      ),
    );
    socket.on("data", (chunk: Buffer) => {
      let instructions: GuacInstruction[];
      try {
        instructions = parser.push(chunk);
      } catch {
        finish(
          new RdpGatewayError(
            "rdp_guacd_protocol_error",
            "guacd sent malformed data during the probe",
          ),
        );
        return;
      }
      for (const instruction of instructions) {
        if (instruction.opcode === "error") {
          finish(guacdError(instruction));
          return;
        }
        if (instruction.opcode !== "args") {
          finish(
            new RdpGatewayError(
              "rdp_guacd_protocol_error",
              "guacd did not advertise RDP arguments",
            ),
          );
          return;
        }
        const names = [...instruction.args];
        if (!names.includes("hostname") || !names.includes("port")) {
          finish(
            new RdpGatewayError(
              "rdp_guacd_protocol_error",
              "guacd RDP argument list is incomplete",
            ),
          );
          return;
        }
        finish(null, {
          argumentNames: names,
          supports: {
            printing: names.includes("enable-printing"),
            audioOutput: names.includes("disable-audio"),
            microphone: names.includes("enable-audio-input"),
            drive:
              names.includes("enable-drive") && names.includes("drive-path"),
            certificateFingerprints: names.includes("cert-fingerprints"),
            multiMonitor: false,
          },
        });
        return;
      }
    });

    try {
      socket.write(
        encodeInstruction(["select", "rdp"], {
          maxInstructionBytes,
          maxElements: DEFAULT_GUAC_LIMITS.maxElements,
        }),
      );
    } catch {
      finish(
        new RdpGatewayError(
          "rdp_guacd_protocol_error",
          "unable to send the guacd probe",
        ),
      );
    }
  });
}
