/**
 * Explicit capability truth for the RDP/Guacamole work.
 *
 * Keep this pessimistic. A `true` here means the specific item has been
 * implemented and tested in this repository, not that a commercial RDP lab has
 * accepted it. The admin capability endpoint must not use these values to
 * advertise RDP until the Phase 6 acceptance gates are met.
 */
export const RDP_GATEWAY_CAPABILITY_TRUTH = {
  /** Server-side ticket/authz, codec, guacd handshake and WS bridge scaffold. */
  tunnelScaffold: true,
  /** A protocol-accurate fake guacd is used in tests; no real guacd run here. */
  realGuacdAcceptance: false,
  /** No browser Guacamole client has been vendored into apps/web. */
  browserClient: false,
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
  /** No Fastify route/DB target model is wired in this increment. */
  productRoute: false,
} as const;

export type RdpGatewayCapabilityTruth = typeof RDP_GATEWAY_CAPABILITY_TRUTH;
