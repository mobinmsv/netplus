/**
 * Explicit capability truth for the RDP/Guacamole work.
 *
 * `browserClient` and `productRoute` are true because the vendored Apache
 * Guacamole client and the CSRF/ticket/WS product route are implemented and
 * tested in this repository. They do **not** mean a real RDP session exists.
 * `productAvailable` stays false until a real guacd 1.6.x sidecar, a licensed
 * Windows RDS host and the M3 E1 acceptance evidence exist (TR-003 BLOCKED).
 */
export const RDP_GATEWAY_CAPABILITY_TRUTH = {
  /** Server-side ticket/authz, codec, guacd handshake and WS bridge. */
  tunnelScaffold: true,
  /** Only the protocol-accurate fake guacd is used in tests. */
  realGuacdAcceptance: false,
  /** Apache Guacamole 1.6.0 modules are vendored under apps/web. */
  browserClient: true,
  /** No framebuffer has been rendered from a real RDP host. */
  rdpRendering: false,
  /** Mapping is tested; no RDP host/printer has produced a PDF. */
  printing: false,
  audioOutput: false,
  microphone: false,
  driveRedirection: false,
  /** Guacamole 1.6.x has no true RDP multi-monitor. */
  multiMonitor: false,
  /** No RDS Session Host or RDS CALs in this environment. */
  rdsIntegration: false,
  /** HTTP mint + Origin-checked WS route + vendored client are present. */
  productRoute: true,
  /** Overall product capability. Must stay false until TR-003 M3 E1. */
  productAvailable: false,
} as const;

export type RdpGatewayCapabilityTruth = typeof RDP_GATEWAY_CAPABILITY_TRUTH;
