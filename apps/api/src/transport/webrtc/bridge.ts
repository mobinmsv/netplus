import type { WebRtcIceServer } from "@netplus/shared";
import { createWrtcPeer, type WrtcPeer } from "./wrtc-peer.js";
import { jpegToI420 } from "./i420.js";

export interface BridgeSend {
  (message: unknown): void;
}

/**
 * One VP8 media bridge per owner session. Source frames are real agent JPEGs,
 * decoded/resized to I420 in the API; no test pattern exists in this module.
 */
export class WebRtcBridge {
  private constructor(
    private readonly peer: WrtcPeer,
    private readonly send: BridgeSend,
  ) {}

  private busy = false;
  private closed = false;
  private lastFrameAt = 0;
  private frames = 0;
  private lastFrame: { width: number; height: number; data: Uint8Array } | null = null;
  private lastSentAt = 0;
  private ticker: NodeJS.Timeout | null = null;

  static async create(iceServers: WebRtcIceServer[], sdp: string, send: BridgeSend): Promise<WebRtcBridge | null> {
    const peer = await createWrtcPeer(iceServers, {
      onIce: (candidate) => send({ type: "webrtc.ice", candidate }),
      onState: (state) => {
        const mapped = state === "connected" ? "connected" : state === "failed" ? "failed" : state === "closed" ? "closed" : "connecting";
        send({ type: "webrtc.state", state: mapped });
      },
    });
    if (!peer) return null;
    try {
      const answer = await peer.acceptOffer(sdp);
      send({ type: "webrtc.answer", sdp: answer });
      send({ type: "webrtc.state", state: "connecting" });
      const bridge = new WebRtcBridge(peer, send);
      bridge.ticker = setInterval(() => {
        if (bridge.closed || !bridge.lastFrame) return;
        const now = Date.now();
        if (now - bridge.lastSentAt < 33) return;
        bridge.peer.sendFrame(bridge.lastFrame);
        bridge.lastSentAt = now;
        bridge.frames++;
      }, 33);
      bridge.ticker.unref();
      return bridge;
    } catch {
      peer.close();
      return null;
    }
  }

  addIce(candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }): void {
    this.peer.addIce(candidate);
  }

  ingest(jpeg: Uint8Array): void {
    if (this.closed || this.busy) return;
    const now = Date.now();
    if (now - this.lastFrameAt < 33) return; // 30 fps ceiling
    this.busy = true;
    this.lastFrameAt = now;
    void jpegToI420(jpeg)
      .then((frame) => {
        if (this.closed) return;
        this.lastFrame = frame;
        this.peer.sendFrame(frame);
        this.lastSentAt = Date.now();
        this.frames++;
        if (this.frames === 1) this.send({ type: "webrtc.state", state: "connected" });
      })
      .catch((error) => {
      })
      .finally(() => {
        this.busy = false;
      });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    this.peer.close();
    this.send({ type: "webrtc.state", state: "closed" });
  }
}
