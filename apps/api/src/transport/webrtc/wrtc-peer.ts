import type { WebRtcIceServer } from "@netplus/shared";

/**
 * The only module that imports @roamhq/wrtc. It is an optional native
 * dependency: if it is missing, the API reports WebRTC unavailable and the
 * browser keeps the WebSocket frame transport.
 */
export interface WrtcPeer {
  acceptOffer(sdp: string): Promise<string>;
  addIce(candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }): void;
  sendFrame(frame: { width: number; height: number; data: Uint8Array }): void;
  close(): void;
}

export interface WrtcPeerCallbacks {
  onIce: (candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }) => void;
  onState: (state: string) => void;
}

type WrtcModule = {
  RTCPeerConnection: new (config: { iceServers: unknown[] }) => {
    addTrack: (track: unknown, stream: unknown) => void;
    createAnswer: () => Promise<{ sdp?: string }>;
    setLocalDescription: (description: unknown) => Promise<void>;
    setRemoteDescription: (description: unknown) => Promise<void>;
    addIceCandidate: (candidate: unknown) => Promise<void>;
    getSenders: () => { track: unknown; getParameters: () => { encodings?: unknown[] }; setParameters: (params: unknown) => Promise<void> }[];
    onicecandidate: ((event: { candidate?: { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null } }) => void) | null;
    onconnectionstatechange: (() => void) | null;
    connectionState: string;
    close: () => void;
  };
  MediaStream: new () => { addTrack: (track: unknown) => void };
  nonstandard: { RTCVideoSource: new () => { createTrack: () => unknown; onFrame: (frame: { width: number; height: number; data: Uint8Array }) => void } };
};

let modulePromise: Promise<WrtcModule | null> | null = null;

export async function loadWrtc(): Promise<WrtcModule | null> {
  if (!modulePromise) {
    modulePromise = import("@roamhq/wrtc")
      .then((loaded) => ((loaded as { default?: unknown }).default ?? loaded) as WrtcModule)
      .catch(() => null);
  }
  return modulePromise;
}

export async function createWrtcPeer(
  iceServers: WebRtcIceServer[],
  callbacks: WrtcPeerCallbacks,
): Promise<WrtcPeer | null> {
  const wrtc = await loadWrtc();
  if (!wrtc?.RTCPeerConnection || !wrtc.nonstandard?.RTCVideoSource) return null;
  const pc = new wrtc.RTCPeerConnection({ iceServers });
  const source = new wrtc.nonstandard.RTCVideoSource();
  const track = source.createTrack();
  const stream = new wrtc.MediaStream();
  stream.addTrack(track);
  pc.addTrack(track, stream);
  try {
    const sender = pc.getSenders().find((candidate) => candidate.track === track);
    if (sender) {
      const params = sender.getParameters();
      params.encodings = [{ maxBitrate: 2_500_000, maxFramerate: 15 }];
      await sender.setParameters(params).catch(() => undefined);
    }
  } catch {
    /* bitrate tuning is best effort */
  }
  const pending: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }[] = [];
  let remoteSet = false;
  pc.onicecandidate = (event) => {
    if (event.candidate?.candidate) {
      callbacks.onIce({
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
      });
    }
  };
  pc.onconnectionstatechange = () => callbacks.onState(pc.connectionState);
  return {
    async acceptOffer(sdp: string): Promise<string> {
      await pc.setRemoteDescription({ type: "offer", sdp });
      remoteSet = true;
      for (const candidate of pending.splice(0)) {
        await pc.addIceCandidate(candidate).catch(() => undefined);
      }
      const answer = await pc.createAnswer();
      if (!answer.sdp) throw new Error("WebRTC answer has no SDP");
      await pc.setLocalDescription(answer);
      return answer.sdp;
    },
    addIce(candidate): void {
      if (!remoteSet) {
        pending.push(candidate);
        if (pending.length > 100) pending.shift();
        return;
      }
      void pc.addIceCandidate(candidate).catch(() => undefined);
    },
    sendFrame(frame): void {
      source.onFrame(frame);
    },
    close(): void {
      try {
        pc.close();
      } catch {
        /* already closed */
      }
    },
  };
}
