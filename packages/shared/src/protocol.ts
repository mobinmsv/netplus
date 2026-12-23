/** WebSocket protocol shared by the control plane, browser client and host agent. */

import type { IsolationHealth } from "./isolation.js";
import type { HostCapability, HostDiscoveryReport } from "./discovery.js";
import type {
  HostRdpInfo,
  HostWallpaperResult,
  RemoteAppSyncEntry,
  RemoteAppSyncResult,
} from "./host-management.js";
import type {
  HostAccountsResultMessage,
  WindowsAccountActionPayload,
} from "./windows-accounts.js";
import type { HostFolderListing } from "./host-folders.js";

/** Maximum number of files accepted in one clipboard file-list operation. */
export const CLIPBOARD_FILES_MAX = 20;

/**
 * A file offered to the browser by the remote clipboard. `path` is a real
 * host path; downloading it still goes through the server-mediated transfer
 * policy. It is not a virtual drive or a direct host file access.
 */
export interface ClipboardFileInfo {
  name: string;
  path: string;
  sizeBytes: number;
}

/**
 * One physical display reported by the host agent. `id` is the Windows
 * monitor handle (HMONITOR) for this agent run; it is opaque to the browser
 * and validated server-side against the host's last hello. `name` is the
 * device name (for example `\\.\DISPLAY2`), not a user-facing label.
 */
export interface MonitorInfo {
  id: number;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  primary: boolean;
  scaleFactor: number;
}

export interface AgentLaunchApp {
  id: string;
  name: string;
  kind: "application" | "desktop";
  executablePath: string;
  arguments: string;
  workingDirectory: string;
  environment: Record<string, string>;
  captureMode: "window" | "desktop";
  policy: {
    clipboard: "disabled" | "read" | "write" | "readwrite";
    fileTransfer: "disabled" | "upload" | "download" | "both";
    printing: boolean;
    audio: boolean;
    microphone: boolean;
    webcam: boolean;
    allowedChildProcesses: string[];
    allowedDirectories: string[];
    allowedExtensions: string[];
    fileSizeLimitMb: number;
    network: "allow" | "deny";
    sessionRecording: boolean;
  };
}

export type ServerToAgent =
  | { type: "hello"; hostId: string; serverTime: string; controlPublicKey: string }
  | { type: "ping"; ts: number }
  | {
      type: "launch";
      sessionId: string;
      ticket: string;
      app: AgentLaunchApp;
      /**
       * Desktop sessions only: capture this monitor instead of silently
       * defaulting to the primary display. The control plane validates the id
       * against the host's last reported monitor list before sending.
       */
      monitorId?: number;
      /** Broker allocation: the linked Windows SID whose Windows session must host this launch. */
      windowsSid?: string;
      limits: { maxSessionSeconds: number; idleSeconds: number };
    }
  | { type: "terminate"; sessionId: string; reason: string }
  | { type: "inventory.request"; requestId: string }
  | { type: "host.discovery.request"; requestId: string; includeUsers: boolean }
  | ({
      type: "host.accounts.request";
      requestId: string;
    } & WindowsAccountActionPayload)
  | { type: "host.rdp.request"; requestId: string }
  | { type: "host.folders.request"; requestId: string; path?: string }
  | { type: "host.remoteapp.sync"; requestId: string; entries: RemoteAppSyncEntry[] }
  | { type: "host.wallpaper.request"; requestId: string; sid: string; username: string }
  | { type: "session.input"; sessionId: string; event: InputEvent }
  | { type: "session.quality"; sessionId: string; quality: QualitySettings }
  | { type: "session.keyframe"; sessionId: string }
  | { type: "session.window"; sessionId: string; action: "resize"; width: number; height: number }
  | { type: "session.window"; sessionId: string; action: "minimize" | "maximize" | "restore" | "close" | "state" | "focus" }
  | {
      type: "session.file";
      sessionId: string;
      transferId: string;
      direction: "upload" | "download";
      /**
       * Upload: validated destination basename inside the agent-managed
       * session directory. Download: the absolute host path requested by the
       * user (the agent enforces allowed directories).
       */
      path: string;
      /**
       * One-time, HMAC-signed URL path relative to the control-plane origin
       * (for example `/api/v1/agent/file-transfers/<id>/content?token=...`).
       * It is never an absolute URL: the agent resolves it against the pinned
       * control-plane server so a forged Host header cannot redirect it.
       */
      url?: string;
      /** Upload destination basename; mirrors `path` for uploads. */
      filename?: string;
      /** Expected SHA-256 for uploads; authoritative for content integrity. */
      sha256?: string;
      sizeBytes?: number;
      /** Explicit user consent to replace an existing file in the session directory. */
      overwrite?: boolean;
      /** ISO timestamp; the agent rejects a message whose token window has expired. */
      expiresAt?: string;
    }
  | { type: "session.clipboard"; sessionId: string; text: string }
  | { type: "session.clipboard.request"; sessionId: string }
  /**
   * Browser → remote file clipboard: paths are the agent-side real paths of
   * files already uploaded through the policy-checked transfer mechanism. The
   * control plane derives them from completed transfer rows; the browser never
   * supplies a host path. The agent re-confines every path to the session
   * transfer directory before touching the Windows clipboard.
   */
  | {
      type: "session.clipboard.files";
      sessionId: string;
      requestId: string;
      paths: string[];
    }
  /** Remote → browser: read the Windows CF_HDROP file list, filtered by policy. */
  | { type: "session.clipboard.files.request"; sessionId: string; requestId: string }
  /**
   * Switch a running desktop session to another monitor. The agent validates
   * that the session is a desktop session and that the monitor still exists,
   * then acknowledges with `session.display.result`.
   */
  | { type: "session.display"; sessionId: string; monitorId: number }
  /** Start/stop a host media helper. The gateway enforces the session policy. */
  | { type: "session.media"; sessionId: string; channel: MediaChannel; action: "start" | "stop"; maxFps?: number; device?: number }
  /** Browser microphone monitor: start/stop, then bounded PCM16 chunks. */
  | { type: "session.mic"; sessionId: string; action: "start" | "stop" }
  | { type: "session.mic.chunk"; sessionId: string; seq: number; sampleRate: number; channels: number; data: string }
  /** Print a browser-supplied screenshot through the real Windows PDF printer. */
  | {
      type: "session.print";
      sessionId: string;
      printJobId: string;
      transferId: string;
      /** Relative one-time agent upload URL for the resulting PDF. */
      url: string;
      title: string;
      imageBase64: string;
      maxPages: number;
      expiresAt?: string;
    }
  | { type: "pong"; ts: number };

/** Coarse pointer shapes reported by the host agent; never a raw handle. */
/** Native window state reported by the host agent, mirrored by the virtual desktop. */
export type RemoteWindowState = "normal" | "maximized" | "minimized" | "closed";

export type CursorShape =
  | "arrow"
  | "ibeam"
  | "hand"
  | "sizeall"
  | "sizenesw"
  | "sizens"
  | "sizewe"
  | "wait"
  | "cross"
  | "help"
  | "no";

/** How the host agent obtained the current frames. Honest, not a claim of RDP. */
export type CaptureSource = "wgc" | "wgc-monitor" | "dxgi-monitor" | "window" | "desktop" | "composited-screen";

/** Host media channels delivered over the authenticated session socket. */
export type MediaChannel = "webcam" | "audio";

/** ICE configuration is produced server-side; no static TURN secret in the browser. */
export interface WebRtcIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface WebRtcAvailability {
  available: boolean;
  iceServers: WebRtcIceServer[];
  codec: "VP8";
  maxWidth: number;
  maxHeight: number;
  maxFps: number;
}

export interface WebRtcCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

/** Effective session policy exposed to the owner UI (deny-by-default server). */
export interface SessionMediaPolicy {
  printing: boolean;
  audio: boolean;
  microphone: boolean;
  webcam: boolean;
  /** Recording is JPEG/WebP only, so the browser keeps the JPEG path when it is on. */
  recording?: boolean;
}

/** Binary audio header: uint32 JSON length, JSON header, PCM payload. */
export interface AgentAudioHeader {
  type: "audio";
  sessionId: string;
  seq: number;
  capturedAt: number;
  sampleRate: number;
  channels: number;
  encoding: "f32" | "pcm16";
  frames: number;
}

export function encodeAgentAudio(header: AgentAudioHeader, payload: Uint8Array): Uint8Array {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(FRAME_HEADER_BYTES + headerBytes.length + payload.length);
  new DataView(out.buffer).setUint32(0, headerBytes.length, false);
  out.set(headerBytes, FRAME_HEADER_BYTES);
  out.set(payload, FRAME_HEADER_BYTES + headerBytes.length);
  return out;
}

export function decodeAgentAudio(buffer: Uint8Array): { header: AgentAudioHeader; payload: Uint8Array } | null {
  if (buffer.byteLength < FRAME_HEADER_BYTES + 2) return null;
  const headerLength = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength).getUint32(0, false);
  if (headerLength <= 1 || headerLength > 16 * 1024) return null;
  if (buffer.byteLength < FRAME_HEADER_BYTES + headerLength) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(buffer.subarray(FRAME_HEADER_BYTES, FRAME_HEADER_BYTES + headerLength))) as AgentAudioHeader;
    if (header.type !== "audio" || !header.sessionId) return null;
    if (header.channels < 1 || header.channels > 2 || header.sampleRate < 8000 || header.sampleRate > 96000) return null;
    if (header.encoding !== "f32" && header.encoding !== "pcm16") return null;
    return { header, payload: buffer.subarray(FRAME_HEADER_BYTES + headerLength) };
  } catch {
    return null;
  }
}

export type AgentToServer =
  | {
      type: "hello";
      hostId: string;
      version: string;
      capabilities: string[];
      /** Physical displays available to desktop sessions. Empty on headless hosts. */
      monitors?: MonitorInfo[];
      isolation?: IsolationHealth;
      /** Cached discovery/capability summary; refreshed live on demand. */
      hostCapability?: HostCapability;
    }
  | { type: "pong"; ts: number }
  | { type: "inventory.result"; requestId: string; apps: { name: string; executablePath: string; version: string; publisher: string }[]; scannedAt: string }
  | { type: "host.discovery.result"; requestId: string; ok: true; report: HostDiscoveryReport }
  | { type: "host.discovery.result"; requestId: string; ok: false; error: string }
  | { type: "host.rdp.result"; requestId: string; ok: true; info: HostRdpInfo }
  | { type: "host.rdp.result"; requestId: string; ok: false; error: string }
  | { type: "host.folders.result"; requestId: string; ok: true; listing: HostFolderListing }
  | { type: "host.folders.result"; requestId: string; ok: false; error: string }
  | { type: "host.remoteapp.sync.result"; requestId: string; result: RemoteAppSyncResult }
  | { type: "host.wallpaper.result"; requestId: string; result: HostWallpaperResult }
  | HostAccountsResultMessage
  | { type: "session.status"; sessionId: string; status: "launching" | "running" | "disconnected" | "ended" | "failed"; reason?: string; pid?: number; windowTitle?: string }
  | { type: "session.metrics"; sessionId: string; fps: number; encodeMs: number; width: number; height: number; bytesPerSecond: number; captureSource?: CaptureSource; codec?: "jpeg" | "webp" | "h264"; quality?: QualitySettings; auto?: boolean }
  | { type: "session.cursor"; sessionId: string; visible: boolean; x: number; y: number; shape: CursorShape }
  | { type: "session.windowState"; sessionId: string; state: RemoteWindowState }
  | { type: "session.clipboard"; sessionId: string; text: string }
  | {
      type: "session.clipboard.files";
      sessionId: string;
      requestId: string;
      /** Real host files found in the remote clipboard, already policy-filtered. */
      files: { path: string; sizeBytes: number }[];
    }
  | {
      type: "session.clipboard.files.result";
      sessionId: string;
      requestId: string;
      ok: boolean;
      count?: number;
      /** Bounded machine-readable failure code; never file content or paths. */
      error?: string;
    }
  | {
      type: "session.display.result";
      sessionId: string;
      /** The monitor now captured, or the requested id on failure. */
      monitorId: number;
      ok: boolean;
      /** Bounded machine-readable failure code; never a path. */
      error?: string;
    }
  | {
      type: "session.media.result";
      sessionId: string;
      channel: MediaChannel;
      state: "active" | "stopped" | "failed";
      device?: string;
      width?: number;
      height?: number;
      sampleRate?: number;
      channels?: number;
      /** Bounded machine-readable failure code. */
      code?: string;
    }
  | {
      type: "session.mic.result";
      sessionId: string;
      state: "active" | "stopped" | "failed";
      code?: string;
    }
  | {
      type: "session.file.result";
      transferId: string;
      ok: boolean;
      /** Upload: absolute path written inside the session directory. Download: requested path. */
      path?: string;
      sha256?: string;
      sizeBytes?: number;
      /** Bounded machine-readable failure code; never file content. */
      error?: string;
    }
  | { type: "log"; level: "info" | "warn" | "error"; message: string };

export interface InputEvent {
  kind: "mouse" | "key" | "wheel" | "touch";
  action?: "down" | "up" | "move" | "click" | "scroll";
  /** Normalized 0..1 coordinates inside the captured surface. */
  x?: number;
  y?: number;
  button?: number;
  code?: string;
  key?: string;
  text?: string;
  modifiers?: { ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean };
  deltaX?: number;
  deltaY?: number;
}

export interface QualitySettings {
  maxFps: number;
  quality: number;
  scale: number;
  /**
   * `h264` asks the agent for an inter-frame H.264 stream decoded with
   * WebCodecs. The agent falls back to JPEG when it has no encoder; the
   * browser falls back to JPEG when it cannot decode H.264.
   */
  preferredFormat: "jpeg" | "webp" | "h264";
}

export type ClientToServer =
  | { type: "input"; event: InputEvent }
  | { type: "quality"; quality: QualitySettings }
  | { type: "media.start"; channel: MediaChannel; maxFps?: number; device?: number }
  | { type: "media.stop"; channel: MediaChannel }
  | { type: "mic.start" }
  | { type: "mic.stop" }
  | { type: "mic.chunk"; seq: number; sampleRate: number; channels: number; data: string }
  | { type: "webrtc.offer"; sdp: string }
  | { type: "webrtc.ice"; candidate: WebRtcCandidate }
  | { type: "webrtc.stop" }
  | { type: "clipboard.set"; text: string }
  | { type: "clipboard.read" }
  | { type: "clipboard.files.paste"; transferIds: string[] }
  | { type: "clipboard.files.read" }
  | { type: "display.set"; monitorId: number }
  | { type: "resize"; width: number; height: number }
  /** Coarse native window control for the one application window a window session owns. */
  | { type: "window"; action: "minimize" | "maximize" | "restore" | "close" | "state" | "focus" }
  /** Owner-only: stop every read-only observer on this session immediately. */
  | { type: "shadow.stop" }
  /** Owner-only: approve or deny one pending observer before frames are attached. */
  | { type: "shadow.consent"; observerId: string; approve: boolean }
  | { type: "ping"; ts: number };

export type ServerToClient =
  | {
      type: "ready";
      sessionId: string;
      width: number;
      height: number;
      transport: "websocket-frames";
      observer?: boolean;
      expiresAt?: string;
      /** Effective media policy for the owner UI; the server still enforces it. */
      policy?: SessionMediaPolicy;
      /** Present only when the product media bridge is enabled and available. */
      webrtc?: WebRtcAvailability;
    }
  | { type: "webrtc.answer"; sdp: string }
  | { type: "webrtc.ice"; candidate: WebRtcCandidate }
  | { type: "webrtc.state"; state: "connecting" | "connected" | "failed" | "closed"; reason?: string }
  | { type: "media.state"; channel: MediaChannel; state: "starting" | "active" | "stopped" | "failed"; device?: string; width?: number; height?: number; sampleRate?: number; channels?: number; code?: string }
  | { type: "mic.state"; state: "starting" | "active" | "stopped" | "failed"; code?: string }
  | { type: "status"; status: string; reason?: string }
  | { type: "metrics"; fps: number; latencyMs: number; bandwidthBps: number; width: number; height: number; captureSource?: CaptureSource; codec?: "jpeg" | "webp" | "h264"; quality?: QualitySettings; auto?: boolean }
  | { type: "cursor"; visible: boolean; x: number; y: number; shape: CursorShape }
  | { type: "windowState"; state: RemoteWindowState }
  | { type: "clipboard"; text: string }
  | { type: "clipboard.files"; files: ClipboardFileInfo[]; canDownload: boolean }
  | { type: "clipboard.files.result"; ok: boolean; count?: number; error?: string }
  /** Current monitor for a desktop session, and every monitor the host reported. */
  | { type: "display"; monitorId: number; monitors: MonitorInfo[] }
  /** Operator message; `kind: "observer"` is the owner notice that someone is watching. */
  | { type: "notice"; kind?: "observer"; observing?: boolean; message: string; observerLabel?: string }
  /** Owner-only consent request: no observer frame is delivered until approved. */
  | { type: "shadow.request"; observerId: string; observerLabel: string; expiresAt: string }
  | { type: "error"; code: string; message: string }
  | { type: "pong"; ts: number };

/** One-time, read-only observation grant. No frame bytes are part of it. */
export interface SessionShadowTicket {
  observerId: string;
  sessionId: string;
  mode: "read-only";
  ticket: string;
  observeUrl: string;
  observeUntil: string;
  ticketExpiresAt: string;
}

/** Binary frame layout: uint32 big-endian JSON header length, JSON header, encoded image. */
export interface FrameTile {
  /** Destination rectangle on the full desktop canvas. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Source rectangle inside the atlas image (width×height of the frame). */
  ax: number;
  ay: number;
}

export interface FrameHeader {
  type: "frame";
  seq: number;
  width: number;
  height: number;
  format: "jpeg" | "webp" | "h264";
  /** H.264 only: this access unit is an IDR and can start a decoder. */
  key?: boolean;
  capturedAt: number;
  /** Screen-space rectangle of the captured window for input mapping diagnostics. */
  sourceRect?: { x: number; y: number; width: number; height: number };
  /**
   * Partial JPEG frame. Missing/full=false is a complete frame.
   * Either a single crop at (x,y) or an atlas of `tiles`.
   */
  partial?: boolean;
  x?: number;
  y?: number;
  fullWidth?: number;
  fullHeight?: number;
  /** Tile atlas: draw each source rect inside the atlas at its canvas rect. */
  tiles?: FrameTile[];
  atlas?: boolean;
}

export const FRAME_HEADER_BYTES = 4;

/** Agent → gateway frame header. The gateway forwards the image to the browser. */
export interface AgentFrameHeader extends FrameHeader {
  sessionId: string;
  /** Screen frames are the default; webcam frames are owner-only and never recorded. */
  channel?: "screen" | "webcam";
}

export function encodeAgentFrame(header: AgentFrameHeader, image: Uint8Array): Uint8Array {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(FRAME_HEADER_BYTES + headerBytes.length + image.length);
  new DataView(out.buffer).setUint32(0, headerBytes.length, false);
  out.set(headerBytes, FRAME_HEADER_BYTES);
  out.set(image, FRAME_HEADER_BYTES + headerBytes.length);
  return out;
}

export function decodeAgentFrame(buffer: Uint8Array): { header: AgentFrameHeader; image: Uint8Array } | null {
  if (buffer.byteLength < FRAME_HEADER_BYTES + 2) return null;
  const headerLength = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength).getUint32(0, false);
  if (headerLength <= 1 || headerLength > 16 * 1024) return null;
  if (buffer.byteLength < FRAME_HEADER_BYTES + headerLength) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(buffer.subarray(FRAME_HEADER_BYTES, FRAME_HEADER_BYTES + headerLength))) as AgentFrameHeader;
    if (!header.sessionId || header.type !== "frame") return null;
    return { header, image: buffer.subarray(FRAME_HEADER_BYTES + headerLength) };
  } catch {
    return null;
  }
}
