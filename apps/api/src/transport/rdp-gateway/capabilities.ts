/**
 * Explicit capability truth for the RDP product slice.
 *
 * The browser now uses the IronRDP WASM client over the RDCleanPath relay. A
 * real Windows desktop session (NLA sign-in, native cursor/input, resize and
 * reconnect) was verified on one lab Windows host; see docs/RDP_IRONRDP.md.
 * `realGuacdAcceptance` stays false for the legacy Guacamole WS path, and
 * `productAvailable` stays false because RemoteApp/RAIL, RDS Session Host +
 * CALs, multi-user isolation, protected-surface handling and an independent
 * security review are still missing (TR-003 not fully closed).
 */
export const RDP_GATEWAY_CAPABILITY_TRUTH = {
  /** Server-side ticket/authz, codec, guacd handshake and WS bridge. */
  tunnelScaffold: true,
  /** Only the protocol-accurate fake guacd is used in tests. */
  realGuacdAcceptance: false,
  /** Vendored Apache Guacamole modules plus the official IronRDP WASM client. */
  browserClient: true,
  /** Real IronRDP desktop rendering verified on one Windows lab host (desktop mode). */
  rdpRendering: true,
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
