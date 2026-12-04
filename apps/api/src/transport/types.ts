/**
 * Transport contracts for NetPlus sessions.
 *
 * These types describe a channel between the browser and a Windows host. They
 * deliberately carry no implementation claims: the only transport wired into
 * the product today is the WebSocket frame stream. WebRTC is proven in
 * `tools/webrtc-poc` but is not integrated with the host agent; RDP has a
 * verified client binary but no browser gateway and no RDS host for acceptance.
 */

export type TransportKind = "websocket-frames" | "webrtc" | "rdp" | "rdp-gateway";

export type TransportState = "idle" | "starting" | "ready" | "degraded" | "closed" | "failed";

/** How pixels reach the browser. */
export type VideoDelivery =
  | "none"
  | "frame-stream" // discrete encoded stills over a control channel (today)
  | "media-track"; // continuous RTP media track (WebRTC, not integrated)

export interface TransportCapabilities {
  readonly video: VideoDelivery;
  readonly audio: boolean;
  readonly input: boolean;
  readonly textClipboard: boolean;
  readonly fileTransfer: boolean;
  readonly multiMonitor: boolean;
}

export interface TransportMetrics {
  readonly fps?: number;
  readonly bitrateKbps?: number;
  readonly latencyMs?: number;
  readonly framesSent?: number;
  readonly bytesSent?: number;
}

export interface TransportContext {
  readonly sessionId: string;
  readonly hostId: string;
  readonly appId: string;
  readonly userId: string;
  readonly signal?: AbortSignal;
}

export type InputEvent =
  | {
      readonly type: "pointer";
      readonly action: "move" | "down" | "up";
      readonly x: number;
      readonly y: number;
      readonly button?: 0 | 1 | 2;
    }
  | { readonly type: "key"; readonly action: "down" | "up"; readonly code: string; readonly key?: string }
  | { readonly type: "wheel"; readonly x: number; readonly y: number; readonly deltaX: number; readonly deltaY: number }
  | { readonly type: "clipboard-text"; readonly text: string };

export interface SessionTransport {
  readonly kind: TransportKind;
  readonly state: TransportState;
  readonly capabilities: TransportCapabilities;
  start(context: TransportContext): Promise<void>;
  sendInput(event: InputEvent): Promise<void>;
  metrics(): TransportMetrics;
  close(reason: string): Promise<void>;
}

/** Thrown when a transport is declared but cannot serve sessions yet. */
export class TransportUnavailableError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "TransportUnavailableError";
    this.code = code;
  }
}

export interface TransportDescriptor {
  readonly kind: TransportKind;
  readonly status: "implemented" | "poc-verified" | "build-only" | "unavailable";
  readonly available: boolean;
  readonly detail: string;
  readonly evidence: string;
}
