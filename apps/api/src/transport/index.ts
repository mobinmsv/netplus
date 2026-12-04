/**
 * Transport layer barrel.
 *
 * Current truth:
 *   - `WebSocketFrameTransport` wraps the shipping frame stream.
 *   - `WebRtcTransport` refuses to start: POC only, not integrated.
 *   - FreeRDP adapter is build-only; no browser delivery, no RDS acceptance.
 */
export * from "./types.js";
export * from "./registry.js";
export { WebSocketFrameTransport, type FrameChannel } from "./websocket-frames/websocket-frames-transport.js";
export { WebRtcTransport, WEBRTC_POC_EVIDENCE } from "./webrtc/webrtc-transport.js";
export {
  buildFreeRdpArgs,
  freeRdpTargetSchema,
  probeFreeRdpVersion,
  redactFreeRdpArgs,
  startFreeRdp,
  type FreeRdpExit,
  type FreeRdpHandle,
  type FreeRdpLaunchOptions,
  type FreeRdpTarget,
  type FreeRdpTargetInput,
} from "./rdp/freerdp-adapter.js";
export * from "./rdp-gateway/index.js";
