/**
 * Node peer backend A: @roamhq/wrtc (native libwebrtc).
 *
 * This is the only backend that can send a real video MediaStreamTrack from
 * Node without an external encoder, because it links the actual libwebrtc
 * encoder stack. Frames are generated as I420 in process and pushed through
 * RTCVideoSource.
 */
import wrtc from "@roamhq/wrtc";

const { RTCPeerConnection, MediaStream, nonstandard } = wrtc;

export const ENGINE = "wrtc";
export const SUPPORTS_VIDEO = true;

export function createPeer({
  video = true,
  onIceCandidate = () => {},
  onIceCandidateError = () => {},
  onStateChange = () => {},
  onDataChannel = () => {},
  onData = () => {},
} = {}) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const metrics = { engine: ENGINE, framesWritten: 0, bytesWritten: 0, dataMessages: 0 };
  const channels = new Set();

  let source = null;
  let track = null;

  if (video) {
    source = new nonstandard.RTCVideoSource();
    track = source.createTrack();
    const stream = new MediaStream();
    stream.addTrack(track);
    pc.addTrack(track, stream);
    try {
      const sender = pc.getSenders().find((s) => s.track === track);
      if (sender) {
        const params = sender.getParameters();
        params.encodings = [{ maxBitrate: 2_500_000, maxFramerate: 30 }];
        sender.setParameters(params).catch(() => {});
      }
    } catch {
      /* parameter tuning is best-effort */
    }
  }

  pc.onicecandidate = (event) => {
    if (event.candidate) onIceCandidate(event.candidate);
  };
  // node-webrtc surfaces ICE candidate errors as a separate event.
  pc.onicecandidateerror = (event) => onIceCandidateError(event);

  pc.onconnectionstatechange = () => onStateChange("connection", pc.connectionState);
  pc.oniceconnectionstatechange = () => onStateChange("ice", pc.iceConnectionState);
  pc.onicegatheringstatechange = () => onStateChange("gathering", pc.iceGatheringState);

  pc.ondatachannel = (event) => {
    const dc = event.channel;
    channels.add(dc);
    onDataChannel(dc);
    dc.onmessage = (msg) => {
      metrics.dataMessages++;
      onData(msg.data);
    };
  };

  return {
    engine: ENGINE,
    supportsVideo: SUPPORTS_VIDEO,
    metrics,
    get pc() {
      return pc;
    },
    async acceptOffer(offer) {
      await pc.setRemoteDescription(offer);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      return { type: answer.type, sdp: answer.sdp };
    },
    addIceCandidate(candidate) {
      return pc.addIceCandidate(candidate);
    },
    sendFrame({ width, height, data, timestampMs }) {
      if (!source) return false;
      source.onFrame({ width, height, data });
      metrics.framesWritten++;
      metrics.bytesWritten += data.byteLength;
      metrics.lastFrameAt = timestampMs;
      return true;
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
        track?.stop();
      } catch {
        /* ignore */
      }
      try {
        pc.close();
      } catch {
        /* ignore */
      }
    },
  };
}
