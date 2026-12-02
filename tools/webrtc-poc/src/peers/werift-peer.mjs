/**
 * Node peer backend B: werift (pure TypeScript WebRTC, no native build).
 *
 * werift implements ICE, DTLS, SRTP and SCTP in TypeScript, so it installs on
 * any Node 22 host without prebuilds. It has RTP packetizers but no video
 * encoder: sending a *media* track requires pre-encoded H.264/VP8 payloads from
 * an external encoder (ffmpeg or a Windows capture pipeline). For the POC we
 * therefore use werift for the data-channel path and record that gap honestly.
 */
import { RTCPeerConnection, RTCSessionDescription } from "werift";

export const ENGINE = "werift";
export const SUPPORTS_VIDEO = false;

export function createPeer({
  video = false,
  onIceCandidate = () => {},
  onStateChange = () => {},
  onDataChannel = () => {},
  onData = () => {},
} = {}) {
  if (video) {
    throw new Error(
      "werift cannot send an encoded video track without an external encoder; use data-channel mode",
    );
  }

  const pc = new RTCPeerConnection({ iceServers: [] });
  const metrics = { engine: ENGINE, framesWritten: 0, bytesWritten: 0, dataMessages: 0 };
  const channels = new Set();

  pc.onIceCandidate.subscribe((candidate) => {
    if (candidate) {
      onIceCandidate({
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex,
      });
    }
  });
  pc.connectionStateChange.subscribe((state) => onStateChange("connection", state));
  pc.iceConnectionStateChange.subscribe((state) => onStateChange("ice", state));
  pc.iceGatheringStateChange.subscribe((state) => onStateChange("gathering", state));

  pc.onDataChannel.subscribe((dc) => {
    channels.add(dc);
    onDataChannel(dc);
    dc.onMessage.subscribe((msg) => {
      metrics.dataMessages++;
      onData(msg);
    });
  });

  return {
    engine: ENGINE,
    supportsVideo: SUPPORTS_VIDEO,
    metrics,
    get pc() {
      return pc;
    },
    async acceptOffer(offer) {
      await pc.setRemoteDescription(new RTCSessionDescription(offer.sdp, offer.type));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      return { type: "answer", sdp: pc.localDescription.sdp };
    },
    async addIceCandidate(candidate) {
      await pc.addIceCandidate({
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex,
      });
    },
    sendFrame() {
      return false;
    },
    sendData(payload) {
      let sent = false;
      for (const dc of channels) {
        if (dc.readyState === "open") {
          dc.send(payload);
          sent = true;
        }
      }
      return sent;
    },
    async getStats() {
      try {
        return await pc.getStats();
      } catch {
        return null;
      }
    },
    close() {
      try {
        pc.close();
      } catch {
        /* ignore */
      }
    },
  };
}
