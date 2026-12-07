import type { WebRtcAvailability } from "@netplus/shared";

/**
 * Browser side of the product WebRTC bridge. The browser is the offerer and
 * pins VP8; the session WebSocket carries signaling and remains the fallback.
 * Input stays on the existing validated session socket.
 */
export interface WebRtcClient {
  handleAnswer(sdp: string): void;
  handleIce(candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }): void;
  stop(): void;
}

export interface StartWebRtcOptions {
  socket: WebSocket;
  availability: WebRtcAvailability;
  video: HTMLVideoElement;
  onState: (state: "connecting" | "connected" | "failed" | "closed") => void;
}

export async function startWebRtc(options: StartWebRtcOptions): Promise<WebRtcClient | null> {
  if (!options.availability.available || typeof RTCPeerConnection === "undefined") return null;
  const pc = new RTCPeerConnection({ iceServers: options.availability.iceServers });
  const transceiver = pc.addTransceiver("video", { direction: "recvonly" });
  try {
    const capabilities = typeof RTCRtpReceiver !== "undefined" ? RTCRtpReceiver.getCapabilities("video") : null;
    const vp8 = capabilities?.codecs.filter((codec) => codec.mimeType.toLowerCase() === "video/vp8") ?? [];
    if (vp8.length > 0 && typeof transceiver.setCodecPreferences === "function") {
      transceiver.setCodecPreferences(vp8);
    }
  } catch {
    /* codec preference is best effort; the SDP still negotiates VP8 */
  }
  options.video.muted = true;
  options.video.playsInline = true;
  pc.ontrack = (event) => {
    options.video.srcObject = event.streams[0] ?? new MediaStream([event.track]);
    // Prefer the smallest playout buffer for interactive remote control. These
    // fields are browser extensions; ignore old browsers that lack them.
    const receiver = event.receiver as RTCRtpReceiver & { jitterBufferTarget?: number; playoutDelayHint?: number };
    if ("jitterBufferTarget" in receiver) receiver.jitterBufferTarget = 0;
    if ("playoutDelayHint" in receiver) receiver.playoutDelayHint = 0;
    void options.video.play().catch(() => undefined);
    options.onState("connected");
  };
  pc.onicecandidate = (event) => {
    if (event.candidate && options.socket.readyState === WebSocket.OPEN) {
      options.socket.send(JSON.stringify({
        type: "webrtc.ice",
        candidate: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
        },
      }));
    }
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "connected") options.onState("connected");
    else if (pc.connectionState === "failed") options.onState("failed");
    else if (pc.connectionState === "closed") options.onState("closed");
    else options.onState("connecting");
  };
  options.onState("connecting");
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  if (options.socket.readyState !== WebSocket.OPEN) {
    pc.close();
    return null;
  }
  options.socket.send(JSON.stringify({ type: "webrtc.offer", sdp: offer.sdp ?? "" }));
  return {
    handleAnswer(sdp: string): void {
      void pc.setRemoteDescription({ type: "answer", sdp }).catch(() => options.onState("failed"));
    },
    handleIce(candidate): void {
      void pc.addIceCandidate(candidate).catch(() => undefined);
    },
    stop(): void {
      try {
        pc.close();
      } catch {
        /* already closed */
      }
    },
  };
}
