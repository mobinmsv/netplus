/**
 * Adapter over the transport that actually ships today: JPEG/WebP frames over
 * the authenticated WebSocket gateway (`apps/api/src/ws/session-sockets.ts`).
 *
 * This class does not open sockets or encode frames itself; it adapts an
 * already-authorized session channel to the common transport contract so that
 * a future media transport can be swapped in without touching call sites.
 */
import type {
  InputEvent,
  SessionTransport,
  TransportCapabilities,
  TransportContext,
  TransportMetrics,
  TransportState,
} from "../types.js";
import { TransportUnavailableError } from "../types.js";

export interface FrameChannel {
  /** Deliver an input event to the host agent. */
  send(event: InputEvent): void | Promise<void>;
  close?(reason: string): void | Promise<void>;
  metrics?(): TransportMetrics;
}

export class WebSocketFrameTransport implements SessionTransport {
  readonly kind = "websocket-frames" as const;

  readonly capabilities: TransportCapabilities = {
    video: "frame-stream",
    audio: false,
    input: true,
    textClipboard: true,
    fileTransfer: false,
    multiMonitor: false,
  };

  #state: TransportState = "idle";
  #channel: FrameChannel | null = null;

  constructor(private readonly openChannel: (context: TransportContext) => FrameChannel) {}

  get state(): TransportState {
    return this.#state;
  }

  async start(context: TransportContext): Promise<void> {
    if (this.#state !== "idle") {
      throw new TransportUnavailableError("transport_already_started", `transport is ${this.#state}`);
    }
    this.#state = "starting";
    try {
      this.#channel = this.openChannel(context);
      this.#state = "ready";
    } catch (error) {
      this.#state = "failed";
      throw error;
    }
  }

  async sendInput(event: InputEvent): Promise<void> {
    if (!this.#channel) {
      throw new TransportUnavailableError("transport_not_started", "start() must be called before sendInput()");
    }
    await this.#channel.send(event);
  }

  metrics(): TransportMetrics {
    return this.#channel?.metrics?.() ?? {};
  }

  async close(reason: string): Promise<void> {
    const channel = this.#channel;
    this.#channel = null;
    this.#state = "closed";
    await channel?.close?.(reason);
  }
}
