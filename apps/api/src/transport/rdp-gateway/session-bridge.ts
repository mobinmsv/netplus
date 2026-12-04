/**
 * Browser <-> guacd tunnel bridge.
 *
 * The browser side speaks the Guacamole WebSocket tunnel envelope:
 *   - the first server message is an internal instruction carrying the tunnel
 *     UUID: `0.,<len>.<uuid>;`
 *   - the browser sends internal ping instructions (`opcode=""`, args
 *     ["ping", timestamp]); the gateway answers them and does not forward them
 *     to guacd
 *   - every other WebSocket text message is exactly one Guacamole instruction
 *
 * Handshake instructions are server-generated and must never be accepted from
 * the browser. The bridge rejects `select`, `args`, `connect`, `ready`,
 * `error`, `argv` and USB opcodes from the client, enforces
 * size/rate/backpressure limits, and closes both sides on timeout, revocation
 * or protocol violation. Audit events carry no clipboard, file, print or
 * credential content.
 */
import { randomUUID } from "node:crypto";

import { RdpGatewayError } from "./errors.js";
import {
  encodeInstruction,
  parseInstruction,
  type GuacInstruction,
} from "./guac-instruction.js";

export interface TunnelPeer {
  send(data: string): void;
  close(code: number, reason: string): void;
  readonly bufferedAmount?: number;
}

export interface TunnelSession {
  readonly connectionId: string;
  send(elements: readonly string[]): void;
  close(): Promise<void>;
  onInstruction(handler: (instruction: GuacInstruction) => void): () => void;
  onClose(handler: (reason: string) => void): () => void;
}

export type TunnelEvent =
  | {
      readonly type: "tunnel_opened";
      readonly uuid: string;
      readonly connectionId: string;
    }
  | { readonly type: "tunnel_closed"; readonly reason: string }
  | { readonly type: "tunnel_protocol_violation"; readonly detail: string }
  | { readonly type: "tunnel_instruction_too_large" }
  | { readonly type: "tunnel_rate_limited" }
  | { readonly type: "tunnel_backpressure" }
  | { readonly type: "tunnel_idle_timeout" }
  | { readonly type: "tunnel_max_duration" };

export interface TunnelOptions {
  readonly uuid?: string;
  readonly maxMessageBytes?: number;
  readonly maxInstructionsPerSecond?: number;
  readonly maxBufferedBytes?: number;
  readonly idleMs?: number;
  readonly maxMs?: number;
  readonly now?: () => number;
  readonly onEvent?: (event: TunnelEvent) => void;
}

export interface GuacamoleTunnelHandle {
  readonly uuid: string;
  readonly closed: boolean;
  /** Called by the WebSocket route for each text message from the browser. */
  handleBrowserMessage(data: string | Buffer): void;
  close(code?: number, reason?: string): void;
}

const RESERVED_CLIENT_OPCODES = new Set([
  "select",
  "args",
  "connect",
  "ready",
  "error",
  // Guacamole can update in-progress connection parameters and redirect USB
  // devices. Neither is implemented or required for this scaffold, and both
  // would let a browser influence server-side session state.
  "argv",
  "usbconnect",
  "usbdata",
  "usbdisconnect",
]);
const DEFAULT_MAX_MESSAGE_BYTES = 1_048_576;
const DEFAULT_MAX_INSTRUCTIONS_PER_SECOND = 600;
const DEFAULT_MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

function validateUuid(value: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 128) {
    throw new RdpGatewayError(
      "rdp_gateway_misconfigured",
      "tunnel UUID is invalid",
    );
  }
  return value;
}

export function attachGuacamoleTunnel(
  peer: TunnelPeer,
  session: TunnelSession,
  options: TunnelOptions = {},
): GuacamoleTunnelHandle {
  const uuid = validateUuid(options.uuid ?? randomUUID());
  const maxMessageBytes = options.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES;
  const maxInstructionsPerSecond =
    options.maxInstructionsPerSecond ?? DEFAULT_MAX_INSTRUCTIONS_PER_SECOND;
  const maxBufferedBytes =
    options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
  const now = options.now ?? (() => Date.now());
  const idleMs = options.idleMs ?? 900_000;
  const maxMs = options.maxMs ?? 28_800_000;

  let closed = false;
  let lastActivity = now();
  let rateWindowStart = now();
  let rateCount = 0;
  let unsubscribeInstruction: (() => void) | null = null;
  let unsubscribeClose: (() => void) | null = null;
  let idleTimer: NodeJS.Timeout | null = null;
  let maxTimer: NodeJS.Timeout | null = null;

  const emit = (event: TunnelEvent): void => {
    try {
      options.onEvent?.(event);
    } catch {
      // Audit callbacks must not break the tunnel.
    }
  };

  const clearTimers = (): void => {
    if (idleTimer) clearInterval(idleTimer);
    if (maxTimer) clearTimeout(maxTimer);
    idleTimer = null;
    maxTimer = null;
  };

  const close = (code = 1000, reason = "closed"): void => {
    if (closed) return;
    closed = true;
    clearTimers();
    unsubscribeInstruction?.();
    unsubscribeClose?.();
    unsubscribeInstruction = null;
    unsubscribeClose = null;
    try {
      peer.close(code, reason);
    } catch {
      // The peer may already be gone.
    }
    void session.close().catch(() => undefined);
    emit({ type: "tunnel_closed", reason });
  };

  const closeForViolation = (detail: string, code = 1008): void => {
    emit({ type: "tunnel_protocol_violation", detail });
    close(code, detail);
  };

  const sendToPeer = (instruction: GuacInstruction): void => {
    if (closed) return;
    if (
      peer.bufferedAmount !== undefined &&
      peer.bufferedAmount > maxBufferedBytes
    ) {
      emit({ type: "tunnel_backpressure" });
      close(1013, "backpressure");
      return;
    }
    try {
      peer.send(encodeInstruction([instruction.opcode, ...instruction.args]));
    } catch {
      close(1011, "peer_send_failed");
    }
  };

  // The UUID must be the first server message. Send it before subscribing so
  // any instruction already buffered by the guacd client arrives afterwards.
  peer.send(encodeInstruction(["", uuid]));
  emit({ type: "tunnel_opened", uuid, connectionId: session.connectionId });

  const unsubscribe = session.onInstruction((instruction) => {
    lastActivity = now();
    if (closed) return;
    if (instruction.opcode === "error") {
      sendToPeer(instruction);
      close(1011, "guacd_error");
      return;
    }
    sendToPeer(instruction);
  });
  if (closed) unsubscribe();
  else unsubscribeInstruction = unsubscribe;

  const unsubscribeCloseHandler = session.onClose(() => {
    if (!closed) close(1000, "guacd_closed");
  });
  if (closed) unsubscribeCloseHandler();
  else unsubscribeClose = unsubscribeCloseHandler;

  idleTimer = setInterval(
    () => {
      if (closed) return;
      if (now() - lastActivity >= idleMs) {
        emit({ type: "tunnel_idle_timeout" });
        close(1001, "idle_timeout");
      }
    },
    Math.min(1000, Math.max(100, Math.floor(idleMs / 4))),
  );
  idleTimer.unref?.();

  maxTimer = setTimeout(() => {
    if (closed) return;
    emit({ type: "tunnel_max_duration" });
    close(1001, "max_duration");
  }, maxMs);
  maxTimer.unref?.();

  const handleBrowserMessage = (data: string | Buffer): void => {
    if (closed) return;
    const bytes =
      typeof data === "string" ? Buffer.byteLength(data, "utf8") : data.length;
    if (bytes > maxMessageBytes) {
      emit({ type: "tunnel_instruction_too_large" });
      close(1009, "instruction_too_large");
      return;
    }

    const current = now();
    if (current - rateWindowStart >= 1000) {
      rateWindowStart = current;
      rateCount = 0;
    }
    rateCount += 1;
    if (rateCount > maxInstructionsPerSecond) {
      emit({ type: "tunnel_rate_limited" });
      close(1008, "rate_limit");
      return;
    }

    let instruction: GuacInstruction;
    try {
      instruction = parseInstruction(data);
    } catch {
      closeForViolation("malformed_instruction");
      return;
    }

    if (instruction.opcode === "") {
      if (
        instruction.args.length === 2 &&
        instruction.args[0] === "ping" &&
        /^[0-9]{1,16}$/.test(instruction.args[1] ?? "")
      ) {
        // Echo the timestamp, exactly as the Guacamole WebSocket tunnel
        // expects. This is the only internal instruction we accept.
        sendToPeer({ opcode: "", args: ["ping", instruction.args[1]!] });
        return;
      }
      closeForViolation("unsupported_internal_instruction");
      return;
    }

    if (RESERVED_CLIENT_OPCODES.has(instruction.opcode)) {
      // A browser must never inject the server-side guacd handshake.
      closeForViolation("reserved_client_instruction");
      return;
    }

    try {
      session.send([instruction.opcode, ...instruction.args]);
      lastActivity = now();
    } catch {
      close(1011, "guacd_send_failed");
    }
  };

  return {
    uuid,
    get closed() {
      return closed;
    },
    handleBrowserMessage,
    close,
  };
}
