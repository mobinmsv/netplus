/**
 * WebRTC transport descriptor facade.
 *
 * The product media path is the session-gateway bridge in this directory
 * (`bridge.ts` / `registry.ts`); this class is retained for the transport
 * registry and intentionally refuses direct start. It is not the media path.
 *
 * Verified reality (2026-12-02/07):
 *   - a real RTCPeerConnection works between Chromium and Node on this host
 *   - ICE + STUN + DTLS connect, a 640x360 video track is decoded by Chromium
 *     at 12-15 fps with 46-61 ms p50 glass-to-glass latency, and a data channel
 *     round-trips telemetry in 2-4 ms
 *   - forced disconnects reconnect and resume frames
 *
 * NOT verified, and the reason this class refuses to serve sessions:
 *   - the Windows host agent has no H.264/VP8 encoder or RTP packetizer; its
 *     capture path produces JPEG frames from GDI
 *   - there is no server-side media bridge from the agent's capture to a
 *     WebRTC sender, no TURN for real networks, no codec negotiation with the
 *     agent, no multi-session media budget, no recording, no statistics
 *     pipeline, and no security review of a media path that bypasses the
 *     WebSocket authorization gateway
 *
 * Returning fake success here would turn a lab proof into a product claim.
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

export const WEBRTC_POC_EVIDENCE = "tools/webrtc-poc/results (see research/transports/WEBRTC_POC_RESULTS.md)";

export class WebRtcTransport implements SessionTransport {
  readonly kind = "webrtc" as const;

  readonly capabilities: TransportCapabilities = {
    video: "media-track",
    audio: false,
    input: true,
    textClipboard: true,
    fileTransfer: false,
    multiMonitor: false,
  };

  #state: TransportState = "idle";

  get state(): TransportState {
    return this.#state;
  }

  async start(_context: TransportContext): Promise<void> {
    this.#state = "failed";
    throw new TransportUnavailableError(
      "webrtc_requires_session_gateway",
      "WebRTC is served by the authenticated session WS bridge (WEBRTC_ENABLED=1), not by this transport facade. See docs/WEBRTC_TRANSPORT.md.",
    );
  }

  async sendInput(_event: InputEvent): Promise<void> {
    throw new TransportUnavailableError("webrtc_not_integrated", "no WebRTC session exists");
  }

  metrics(): TransportMetrics {
    return {};
  }

  async close(_reason: string): Promise<void> {
    this.#state = "closed";
  }
}
