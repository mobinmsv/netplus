import type { WebRtcAvailability, WebRtcIceServer } from "@netplus/shared";
import { WebRtcBridge, type BridgeSend } from "./bridge.js";

const bridges = new Map<string, WebRtcBridge>();
const MAX_BRIDGES = 2;

export function webRtcEnabled(): boolean {
  // Opt-in in production; enabled by default in the local development demo so
  // the faster path is actually exercised. WEBRTC_ENABLED=0 still forces WS.
  if (process.env.WEBRTC_ENABLED === "0") return false;
  return process.env.WEBRTC_ENABLED === "1" || process.env.NODE_ENV === "development";
}

export function webRtcIceServers(): WebRtcIceServer[] {
  const raw = process.env.WEBRTC_ICE_SERVERS?.trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is WebRtcIceServer => Boolean(entry) && typeof entry === "object" && "urls" in entry)
      .slice(0, 4);
  } catch {
    return raw
      .split(",")
      .map((url) => url.trim())
      .filter((url) => url.startsWith("stun:") || url.startsWith("turn:") || url.startsWith("turns:"))
      .slice(0, 4)
      .map((urls) => ({ urls }));
  }
}

export function webRtcAvailability(): WebRtcAvailability | undefined {
  if (!webRtcEnabled()) return undefined;
  return {
    available: true,
    iceServers: webRtcIceServers(),
    codec: "VP8",
    maxWidth: 960,
    maxHeight: 540,
    maxFps: 30,
  };
}

export async function startWebRtc(sessionId: string, sdp: string, send: BridgeSend): Promise<boolean> {
  if (!webRtcEnabled()) return false;
  if (!bridges.has(sessionId) && bridges.size >= MAX_BRIDGES) return false;
  bridges.get(sessionId)?.close();
  bridges.delete(sessionId);
  const bridge = await WebRtcBridge.create(webRtcIceServers(), sdp, send);
  if (!bridge) return false;
  bridges.set(sessionId, bridge);
  return true;
}

export function addWebRtcIce(sessionId: string, candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }): void {
  bridges.get(sessionId)?.addIce(candidate);
}

export function ingestWebRtcFrame(sessionId: string, jpeg: Uint8Array): void {
  bridges.get(sessionId)?.ingest(jpeg);
}

export function stopWebRtc(sessionId: string): void {
  const bridge = bridges.get(sessionId);
  bridges.delete(sessionId);
  bridge?.close();
}

export function stopAllWebRtc(): void {
  for (const bridge of bridges.values()) bridge.close();
  bridges.clear();
}
